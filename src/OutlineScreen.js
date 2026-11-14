import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { syntax } from './appearance';
import { colors } from './theme';

const MOVES = [['up', '↑'], ['down', '↓'], ['left', '←'], ['right', '→']];

/**
 * A full-screen outline of a note's headings. It slides in from the right and closes with a
 * left-to-right swipe. Headings with sub-headings can be collapsed, the list can be searched, and in
 * Reorder mode each heading can be moved up or down, or moved out of or into the heading above it.
 */
export default function OutlineScreen({ items, onSelect, onMove, onClose }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const slide = useRef(new Animated.Value(width)).current;
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [reordering, setReordering] = useState(false);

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
    touch.current = { active: !touches || touches.length <= 1, swiping: false, x: pageX, y: pageY, dx: 0, time: Date.now() };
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
    if (needle) {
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
  }, [items, needle, collapsed, parents]);

  const allCollapsed = parents.size > 0 && collapsed.size >= parents.size;

  function toggle(line) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(line)) next.delete(line); else next.add(line);
      return next;
    });
  }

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
          <Pressable onPress={() => setReordering(!reordering)} hitSlop={10}>
            <Text style={styles.link}>{reordering ? 'Done' : 'Reorder'}</Text>
          </Pressable>
        </View>
        <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder="Search headings"
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          selectionColor={colors.accent}
        />
        {reordering ? (
          <Text style={styles.hint}>↑ ↓ move a heading and everything under it. ← moves it out of the heading above, → moves it in.</Text>
        ) : parents.size > 0 && !needle ? (
          <Pressable style={styles.foldRow} onPress={() => setCollapsed(allCollapsed ? new Set() : new Set(parents))}>
            <Text style={styles.link}>{allCollapsed ? 'Expand all' : 'Collapse all'}</Text>
          </Pressable>
        ) : null}
        <FlatList
          data={rows}
          keyExtractor={item => String(item.line)}
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews={false}
          contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={styles.empty}>{needle ? 'No headings match.' : 'This note has no headings.'}</Text>}
          renderItem={({ item }) => {
            const canFold = parents.has(item.line) && !needle;
            return (
              <View style={[styles.row, { paddingLeft: 8 + (needle ? 0 : item.depth * 20) }]}>
                <Pressable style={styles.chevron} hitSlop={6} onPress={() => !swiped.current && canFold && toggle(item.line)}>
                  <Text style={styles.chevronText}>{canFold ? (collapsed.has(item.line) ? '▸' : '▾') : ''}</Text>
                </Pressable>
                <Pressable style={styles.titleBox} onPress={() => !swiped.current && slideOut(() => { onClose(); onSelect(item); })}>
                  <Text
                    numberOfLines={2}
                    style={[styles.title, { color: syntax()['heading' + item.level], fontWeight: item.depth === 0 ? '700' : '500', fontSize: item.depth === 0 ? 18 : 16 }]}
                  >
                    {item.title}
                  </Text>
                </Pressable>
                {reordering ? (
                  <View style={styles.moves}>
                    {MOVES.map(([action, icon]) => (
                      <Pressable
                        key={action}
                        style={[styles.move, !(item.can && item.can[action]) && styles.moveOff]}
                        disabled={!(item.can && item.can[action])}
                        onPress={() => onMove(action, item)}
                      >
                        <Text style={styles.moveText}>{icon}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          }}
        />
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
  list: { paddingBottom: 40 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingRight: 12 },
  chevron: { width: 30, height: 40, alignItems: 'center', justifyContent: 'center' },
  chevronText: { color: colors.muted, fontSize: 16 },
  titleBox: { flex: 1, justifyContent: 'center', paddingVertical: 8 },
  title: { lineHeight: 22 },
  moves: { flexDirection: 'row', gap: 4, marginLeft: 6 },
  move: { width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  moveOff: { opacity: 0.25 },
  moveText: { color: colors.accent, fontSize: 16 },
  empty: { color: colors.muted, padding: 24, textAlign: 'center' }
});
