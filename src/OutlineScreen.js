import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, Modal, PanResponder, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { syntax } from './appearance';
import { colors } from './theme';
import { planDrop } from './outlineOps';

const ROW_HEIGHT = 46; // Rows have a fixed height while reordering, so a row's position is just its number times this.
const INDENT = 20; // How far a row is indented per level of depth.
const SHIFT_STEP = 28; // Dragging this far sideways changes the heading's level by one.
const EDGE = 56; // Dragging this close to the top or bottom edge scrolls the list.

// The grip at the end of a row. Touching it and dragging picks the heading up.
function DragHandle({ item, ctl }) {
  const itemRef = useRef(item);
  itemRef.current = item;
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => ctl.start(itemRef.current),
    onPanResponderMove: (event, gesture) => ctl.move(gesture.dx, gesture.dy),
    onPanResponderRelease: () => ctl.end(true),
    onPanResponderTerminate: () => ctl.end(false)
  }), [ctl]);
  return (
    <View style={styles.handle} {...pan.panHandlers}>
      <Text style={styles.handleText}>≡</Text>
    </View>
  );
}

/**
 * A full-screen outline of a note's headings. It slides in from the right and closes with a
 * left-to-right swipe. Headings with sub-headings can be collapsed, the list can be searched, and in
 * Reorder mode each heading has a grip: drag it up or down to move it (with everything under it), and
 * sideways to move it out of or into the heading above.
 */
export default function OutlineScreen({ items, onSelect, onDrop, onClose }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const slide = useRef(new Animated.Value(width)).current;
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [reordering, setReordering] = useState(false);
  const [drag, setDrag] = useState(null); // { line, row, depth }: what is being dragged and where it would land
  const [scrollOffset, setScrollOffset] = useState(0);
  const dragRef = useRef(null);
  const listRef = useRef(null);
  const scrollY = useRef(0);
  const listHeight = useRef(0);
  const contentHeight = useRef(0);
  const ghostX = useRef(new Animated.Value(0)).current;
  const ghostY = useRef(new Animated.Value(0)).current;
  const ctl = useRef({}).current;

  // Headings that have deeper headings directly under them.
  const parents = useMemo(
    () => new Set(items.filter((item, index) => index + 1 < items.length && items[index + 1].depth > item.depth).map(item => item.line)),
    [items]
  );

  useEffect(() => {
    Animated.timing(slide, { toValue: 0, duration: 220, useNativeDriver: true }).start();
  }, [slide]);

  // Line numbers change when headings move, so folded sections are reset.
  useEffect(() => {
    setCollapsed(new Set());
  }, [items]);

  const slideOut = after => Animated.timing(slide, { toValue: width, duration: 180, useNativeDriver: true }).start(after);
  const closeRef = useRef(null);
  closeRef.current = () => slideOut(() => onClose());

  // Raw touch events are used instead of the responder system, so a swipe closes the outline wherever it
  // starts: on the header, the search box, a row or the empty space below the list.
  const touch = useRef({ active: false, swiping: false, x: 0, y: 0, dx: 0, time: 0 });
  const swiped = useRef(false);

  const onTouchStart = event => {
    const { pageX, pageY, touches } = event.nativeEvent;
    // While reordering, sideways drags change a heading's level, so they must not close the outline.
    touch.current = { active: !reordering && (!touches || touches.length <= 1), swiping: false, x: pageX, y: pageY, dx: 0, time: Date.now() };
    swiped.current = false;
  };

  const onTouchMove = event => {
    const state = touch.current;
    if (!state.active) return;
    const dx = event.nativeEvent.pageX - state.x;
    const dy = event.nativeEvent.pageY - state.y;
    if (!state.swiping && dx > 15 && dx > Math.abs(dy) * 1.5) {
      state.swiping = true;
      swiped.current = true;
    }
    if (state.swiping) {
      state.dx = dx;
      slide.setValue(Math.max(0, dx));
    }
  };

  const onTouchEnd = () => {
    const state = touch.current;
    if (!state.active) return;
    state.active = false;
    if (!state.swiping) return;
    if (state.dx > 90 || state.dx / Math.max(1, Date.now() - state.time) > 0.6) {
      closeRef.current();
    } else {
      Animated.spring(slide, { toValue: 0, useNativeDriver: true }).start();
    }
  };

  const needle = query.trim().toLowerCase();
  const rows = useMemo(() => {
    if (needle && !reordering) {
      return items.filter(item => item.title.toLowerCase().includes(needle));
    }
    const visible = [];
    let hiddenBelow = null;
    items.forEach(item => {
      if (hiddenBelow !== null && item.depth > hiddenBelow) return;
      hiddenBelow = null;
      visible.push(item);
      if (collapsed.has(item.line) && parents.has(item.line)) hiddenBelow = item.depth;
    });
    return visible;
  }, [items, needle, collapsed, parents, reordering]);

  const allCollapsed = parents.size > 0 && collapsed.size >= parents.size;

  function toggle(line) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(line)) next.delete(line); else next.add(line);
      return next;
    });
  }

  const indexByLine = useMemo(() => new Map(items.map((item, index) => [item.line, index])), [items]);

  // Works out where the dragged heading would land from where the finger is now.
  ctl.recompute = () => {
    const state = dragRef.current;
    if (!state) return;
    const center = state.startTop + state.dy + ROW_HEIGHT / 2 + scrollY.current;
    const slot = Math.max(0, Math.min(rows.length, Math.ceil((center - ROW_HEIGHT / 2) / ROW_HEIGHT)));
    const index = indexByLine.get(state.line);
    const gap = slot < rows.length ? indexByLine.get(rows[slot].line) : items.length;
    const shift = Math.round(state.dx / SHIFT_STEP);
    const plan = planDrop(items, index, gap, shift);
    const row = plan.target === index ? state.row : slot;
    state.plan = { target: plan.target, shift, same: plan.same };
    if (state.shown.row !== row || state.shown.depth !== plan.depth) {
      state.shown = { row, depth: plan.depth };
      setDrag({ line: state.line, row, depth: plan.depth });
    }
  };

  ctl.start = item => {
    const row = rows.findIndex(candidate => candidate.line === item.line);
    if (row === -1) return;
    const startTop = row * ROW_HEIGHT - scrollY.current;
    ghostX.setValue(0);
    ghostY.setValue(startTop);
    const timer = setInterval(() => {
      const state = dragRef.current;
      if (!state) return;
      const top = state.startTop + state.dy;
      const maxScroll = Math.max(0, contentHeight.current - listHeight.current);
      let next = scrollY.current;
      if (top < EDGE) next -= 14;
      else if (top + ROW_HEIGHT > listHeight.current - EDGE) next += 14;
      next = Math.max(0, Math.min(maxScroll, next));
      if (next !== scrollY.current && listRef.current) {
        listRef.current.scrollToOffset({ offset: next, animated: false });
        scrollY.current = next;
        setScrollOffset(next);
        ctl.recompute();
      }
    }, 16);
    dragRef.current = { line: item.line, row, startTop, dx: 0, dy: 0, timer, plan: null, shown: { row, depth: -2 } };
    ctl.recompute();
  };

  ctl.move = (dx, dy) => {
    const state = dragRef.current;
    if (!state) return;
    state.dx = dx;
    state.dy = dy;
    ghostX.setValue(dx);
    ghostY.setValue(state.startTop + dy);
    ctl.recompute();
  };

  ctl.end = commit => {
    const state = dragRef.current;
    if (!state) return;
    clearInterval(state.timer);
    dragRef.current = null;
    setDrag(null);
    if (commit && state.plan && !state.plan.same) {
      onDrop(items[indexByLine.get(state.line)], state.plan.target, state.plan.shift);
    }
  };

  useEffect(() => () => {
    if (dragRef.current) clearInterval(dragRef.current.timer);
  }, []);

  const selectRef = useRef(null);
  selectRef.current = item => slideOut(() => { onClose(); onSelect(item); });
  const draggedLine = drag ? drag.line : null;

  const renderItem = useCallback(({ item }) => {
    const canFold = parents.has(item.line) && !needle;
    const indent = 8 + (needle && !reordering ? 0 : item.depth * INDENT);
    return (
      <View style={[styles.row, { paddingLeft: indent }, reordering && styles.rowFixed, item.line === draggedLine && styles.rowLifted]}>
        <Pressable style={styles.chevron} hitSlop={6} onPress={() => !swiped.current && canFold && toggle(item.line)}>
          <Text style={styles.chevronText}>{canFold ? (collapsed.has(item.line) ? '▸' : '▾') : ''}</Text>
        </Pressable>
        <Pressable style={styles.titleBox} disabled={reordering} onPress={() => !swiped.current && selectRef.current(item)}>
          <Text
            numberOfLines={reordering ? 1 : 2}
            style={[styles.title, { color: syntax()['heading' + item.level], fontWeight: item.depth === 0 ? '700' : '500', fontSize: item.depth === 0 ? 18 : 16 }]}
          >
            {item.title}
          </Text>
        </Pressable>
        {reordering ? <DragHandle item={item} ctl={ctl} /> : null}
      </View>
    );
  }, [parents, needle, reordering, collapsed, draggedLine, ctl]);

  const dragged = drag ? items[indexByLine.get(drag.line)] : null;

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => closeRef.current()}>
      <Animated.View
        style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom, transform: [{ translateX: slide }] }]}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <View style={styles.bar}>
          <Pressable onPress={() => closeRef.current()} hitSlop={10}><Text style={styles.close}>✕</Text></Pressable>
          <Text style={styles.heading}>Outline</Text>
          <Pressable onPress={() => { if (!dragRef.current) setReordering(!reordering); }} hitSlop={10}>
            <Text style={styles.link}>{reordering ? 'Done' : 'Reorder'}</Text>
          </Pressable>
        </View>
        {reordering ? null : <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder="Search headings"
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          selectionColor={colors.accent}
        />}
        {reordering ? (
          <Text style={styles.hint}>Hold the ≡ grip and drag a heading up or down to move it with everything under it. Drag sideways to move it out of, or into, the heading above.</Text>
        ) : parents.size > 0 && !needle ? (
          <Pressable style={styles.foldRow} onPress={() => setCollapsed(allCollapsed ? new Set() : new Set(parents))}>
            <Text style={styles.link}>{allCollapsed ? 'Expand all' : 'Collapse all'}</Text>
          </Pressable>
        ) : null}
        <View style={styles.listBox} onLayout={event => { listHeight.current = event.nativeEvent.layout.height; }}>
          <FlatList
            ref={listRef}
            data={rows}
            extraData={draggedLine}
            keyExtractor={item => String(item.line)}
            keyboardShouldPersistTaps="handled"
            removeClippedSubviews={false}
            scrollEnabled={!drag}
            scrollEventThrottle={16}
            onScroll={event => {
              scrollY.current = event.nativeEvent.contentOffset.y;
              if (dragRef.current) setScrollOffset(scrollY.current);
            }}
            onContentSizeChange={(width, height) => { contentHeight.current = height; }}
            getItemLayout={reordering ? (data, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index }) : undefined}
            contentContainerStyle={styles.list}
            ListEmptyComponent={<Text style={styles.empty}>{needle ? 'No headings match.' : 'This note has no headings.'}</Text>}
            renderItem={renderItem}
          />
          {drag ? (
            <View
              pointerEvents="none"
              style={[styles.dropLine, { top: drag.row * ROW_HEIGHT - scrollOffset - 1, left: 38 + Math.max(0, drag.depth) * INDENT }]}
            />
          ) : null}
          {dragged ? (
            <Animated.View pointerEvents="none" style={[styles.ghost, { transform: [{ translateX: ghostX }, { translateY: ghostY }] }]}>
              <Text numberOfLines={1} style={[styles.title, { color: syntax()['heading' + dragged.level], fontWeight: '700', fontSize: 16 }]}>{dragged.title}</Text>
            </Animated.View>
          ) : null}
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18 },
  close: { color: colors.accent, fontSize: 22 },
  heading: { color: colors.text, fontSize: 18, fontWeight: '700' },
  link: { color: colors.accent, fontSize: 15 },
  search: { height: 44, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.surface, color: colors.text, fontSize: 16 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18, marginHorizontal: 18, marginBottom: 6 },
  foldRow: { alignSelf: 'flex-end', paddingHorizontal: 18, paddingBottom: 6 },
  listBox: { flex: 1 },
  list: { paddingBottom: 40 },
  rowFixed: { height: ROW_HEIGHT, minHeight: ROW_HEIGHT },
  rowLifted: { opacity: 0.25 },
  handle: { width: 52, height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  handleText: { color: colors.muted, fontSize: 24 },
  dropLine: { position: 'absolute', right: 12, height: 3, borderRadius: 2, backgroundColor: colors.accent },
  ghost: {
    position: 'absolute', top: 0, left: 8, right: 8, height: ROW_HEIGHT, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 10,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.accent, elevation: 8
  },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingRight: 12 },
  chevron: { width: 30, height: 40, alignItems: 'center', justifyContent: 'center' },
  chevronText: { color: colors.muted, fontSize: 16 },
  titleBox: { flex: 1, justifyContent: 'center', paddingVertical: 8 },
  title: { lineHeight: 22 },
  empty: { color: colors.muted, padding: 24, textAlign: 'center' }
});
