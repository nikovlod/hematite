import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, AppState, FlatList, Keyboard, KeyboardAvoidingView, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View
} from 'react-native';
import { readNote, writeNote } from './vault';
import { findBacklinks } from './notesIndex';
import {
  LIST_PATTERN, LIST_STRIP, applyTyping, continuation, kindOf, newBlock, parseBlocks, serialize
} from './blocks';
import { RenderedBlock, TableGrid, extractOutline, headingStyle, tableToMarkdown } from './Rendered';
import { colors } from './theme';

const SAVE_DELAY_MS = 600;
const DEFAULT_TABLE = tableToMarkdown([['Column 1', 'Column 2', 'Column 3'], ['', '', ''], ['', '', '']]);

function blockAtLine(blocks, line) {
  let start = 0;
  for (let index = 0; index < blocks.length; index += 1) {
    const count = blocks[index].text.split('\n').length;
    if (line < start + count) {
      return { block: blocks[index], index };
    }
    start += count;
  }
  return { block: blocks[blocks.length - 1], index: blocks.length - 1 };
}

function firstDiffLine(a, b) {
  const left = a.split('\n');
  const right = b.split('\n');
  let line = 0;
  while (line < left.length && line < right.length && left[line] === right[line]) {
    line += 1;
  }
  return line;
}

export default function Editor({
  note, files, folders, attachments, indexVersion,
  onSaved, onOpenLink, onOpenNote, onShowList, onRename, onDelete, onMove, onAddImage
}) {
  const [blocks, setBlocks] = useState(() => parseBlocks(note.text));
  const [mode, setMode] = useState('edit');
  const [dirty, setDirty] = useState(false);
  const [panel, setPanel] = useState(null);
  const [draftName, setDraftName] = useState(note.name);
  const [activeId, setActiveId] = useState(null);
  const [pending, setPending] = useState(null);
  const [caret, setCaret] = useState(0);
  const [scrollTo, setScrollTo] = useState(null);
  const blocksRef = useRef(blocks);
  const textRef = useRef(note.text);
  const dirtyRef = useRef(false);
  const timerRef = useRef(null);
  const onSavedRef = useRef(onSaved);
  const historyRef = useRef({ past: [], future: [], lastPush: 0 });
  const selectionRef = useRef({ start: 0, end: 0 });
  const activeIdRef = useRef(null);
  const listRef = useRef(null);
  onSavedRef.current = onSaved;
  activeIdRef.current = activeId;

  const activeIndex = blocks.findIndex(block => block.id === activeId);
  const activeBlock = activeIndex >= 0 ? blocks[activeIndex] : null;

  const flush = useCallback(async () => {
    clearTimeout(timerRef.current);
    if (!dirtyRef.current) {
      return;
    }
    dirtyRef.current = false;
    try {
      await writeNote(note.uri, textRef.current);
      onSavedRef.current(note.uri, textRef.current);
      setDirty(dirtyRef.current);
    } catch (error) {
      dirtyRef.current = true;
      console.warn('Hematite: save failed', error);
    }
  }, [note.uri]);

  // Show the cached text instantly, then quietly pick up changes made elsewhere.
  useEffect(() => {
    let cancelled = false;
    readNote(note.uri).then(fresh => {
      if (cancelled || dirtyRef.current || fresh === textRef.current) {
        return;
      }
      const parsed = parseBlocks(fresh);
      blocksRef.current = parsed;
      textRef.current = fresh;
      setBlocks(parsed);
    }).catch(error => console.warn('Hematite: refresh failed', error));
    return () => { cancelled = true; };
  }, [note.uri]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        flush();
      }
    });
    return () => {
      subscription.remove();
      flush();
    };
  }, [flush]);

  // When the keyboard opens, bring the block being edited back into view.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidShow', () => {
      if (activeIdRef.current) {
        setScrollTo({ id: activeIdRef.current, nonce: Date.now() });
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!scrollTo) {
      return undefined;
    }
    const timer = setTimeout(() => {
      const index = blocksRef.current.findIndex(block => block.id === scrollTo.id);
      if (index >= 0 && listRef.current) {
        listRef.current.scrollToIndex({ index, viewPosition: 0.3, animated: true });
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [scrollTo]);

  const backlinks = useMemo(
    () => (panel === 'links' ? findBacklinks(note.name, files) : []),
    [panel, note.name, files, indexVersion]
  );
  const outline = useMemo(() => (panel === 'outline' ? extractOutline(serialize(blocks)) : []), [panel, blocks]);

  const linkMatch = activeBlock ? activeBlock.text.slice(0, caret).match(/\[\[([^\]|#\n]*)$/) : null;
  const suggestions = linkMatch
    ? files.filter(file => file.name.toLowerCase().includes(linkMatch[1].toLowerCase())).slice(0, 8)
    : [];

  // ---- history and saving ----
  function persist() {
    dirtyRef.current = true;
    setDirty(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
  }

  // Typing is grouped into one undo step per pause; toolbar actions are always their own step.
  function recordHistory(force) {
    const history = historyRef.current;
    const now = Date.now();
    if (force || history.past.length === 0 || now - history.lastPush > 800) {
      history.past.push(textRef.current);
      if (history.past.length > 200) {
        history.past.shift();
      }
    }
    history.lastPush = now;
    history.future = [];
  }

  function commit(next, force) {
    recordHistory(force === true);
    blocksRef.current = next;
    textRef.current = serialize(next);
    setBlocks(next);
    persist();
  }

  function activate(id, caretAt, scroll) {
    const block = blocksRef.current.find(item => item.id === id);
    const position = caretAt === undefined ? block.text.length : caretAt;
    selectionRef.current = { start: position, end: position };
    setCaret(position);
    setPending({ start: position, end: position });
    setActiveId(id);
    if (scroll) {
      setScrollTo({ id, nonce: Date.now() });
    }
  }

  function setBlockText(id, text, caretAt, force) {
    commit(blocksRef.current.map(block => (block.id === id ? { id, text } : block)), force);
    if (caretAt !== undefined) {
      selectionRef.current = { start: caretAt, end: caretAt };
      setPending({ start: caretAt, end: caretAt });
    }
  }

  function restore(nextText) {
    const previousText = textRef.current;
    const parsed = parseBlocks(nextText);
    historyRef.current.lastPush = 0;
    blocksRef.current = parsed;
    textRef.current = nextText;
    setBlocks(parsed);
    persist();
    const target = blockAtLine(parsed, firstDiffLine(previousText, nextText)).block;
    if (kindOf(target.text, parsed.indexOf(target)) === 'table') {
      setActiveId(null);
    } else {
      activate(target.id, undefined, true);
    }
  }

  function undo() {
    const history = historyRef.current;
    if (history.past.length > 0) {
      history.future.push(textRef.current);
      restore(history.past.pop());
    }
  }

  function redo() {
    const history = historyRef.current;
    if (history.future.length > 0) {
      history.past.push(textRef.current);
      restore(history.future.pop());
    }
  }

  // ---- typing: Enter splits lines, lists continue, brackets close ----
  function splitBlock(block, raw) {
    const parts = raw.split('\n');
    const head = parts[0];
    const tail = parts.slice(1);
    const marker = head.match(LIST_PATTERN);
    if (tail.length === 1 && tail[0] === '') {
      if (marker && head.length === marker[0].length) {
        setBlockText(block.id, '', 0, true); // Enter on an empty list item leaves the list.
        return;
      }
      if (/^```\w*$/.test(head.trim())) {
        setBlockText(block.id, head + '\n\n```', head.length + 1, true);
        return;
      }
    }
    const cont = tail.length === 1 ? continuation(head) : null;
    const created = tail.map((part, index) => newBlock((index === 0 && cont ? cont.prefix : '') + part));
    const last = created[created.length - 1];
    const next = [];
    blocksRef.current.forEach(item => {
      if (item.id === block.id) {
        next.push({ id: item.id, text: head });
        created.forEach(fresh => next.push(fresh));
      } else {
        next.push(item);
      }
    });
    commit(next, true);
    activate(last.id, tail.length === 1 ? (cont ? cont.prefix.length : 0) : last.text.length, true);
  }

  function exitCallout(block, raw) {
    const trimmed = raw.replace(/\n>\s*\n$/, '');
    const fresh = newBlock('');
    const next = [];
    blocksRef.current.forEach(item => {
      next.push(item.id === block.id ? { id: item.id, text: trimmed } : item);
      if (item.id === block.id) next.push(fresh);
    });
    commit(next, true);
    activate(fresh.id, 0, true);
  }

  function handleBlockChange(block, index, raw) {
    const kind = kindOf(block.text, index);
    if (kind === 'line' && raw.includes('\n')) {
      splitBlock(block, raw);
      return;
    }
    if (kind === 'callout' && raw.length > block.text.length && /\n>\s*\n$/.test(raw)) {
      exitCallout(block, raw);
      return;
    }
    if (kind === 'callout' && raw.length > block.text.length && raw.endsWith('\n')) {
      setBlockText(block.id, raw + '> ', raw.length + 2, false);
      return;
    }
    const typed = kind === 'meta' ? null : applyTyping(block.text, raw, selectionRef.current.start);
    if (typed) {
      setBlockText(block.id, typed.text, typed.caret, false);
    } else {
      setBlockText(block.id, raw, undefined, false);
    }
  }

  function handleKeyPress(event, index) {
    const { start, end } = selectionRef.current;
    if (event.nativeEvent.key !== 'Backspace' || start !== 0 || end !== 0 || index === 0) {
      return;
    }
    const previous = blocksRef.current[index - 1];
    if (kindOf(previous.text, index - 1) !== 'line') {
      return;
    }
    const current = blocksRef.current[index];
    const merged = { id: previous.id, text: previous.text + current.text };
    commit(blocksRef.current.filter(item => item.id !== current.id).map(item => (item.id === previous.id ? merged : item)), true);
    activate(previous.id, previous.text.length);
  }

  // ---- toolbar actions ----
  function wrap(before, after) {
    if (!activeBlock) return;
    const { start, end } = selectionRef.current;
    const text = activeBlock.text;
    const next = text.slice(0, start) + before + text.slice(start, end) + after + text.slice(end);
    const caretAt = start === end ? start + before.length : end + before.length + after.length;
    setBlockText(activeBlock.id, next, caretAt, true);
  }

  function cycleHeading() {
    if (!activeBlock) return;
    const text = activeBlock.text;
    const match = text.match(/^(#{1,6}) /);
    const level = match ? match[1].length : 0;
    const next = level >= 3 ? 0 : level + 1;
    const body = match ? text.slice(match[0].length) : text;
    const result = (next ? '#'.repeat(next) + ' ' : '') + body;
    setBlockText(activeBlock.id, result, Math.max(0, selectionRef.current.start + result.length - text.length), true);
  }

  function togglePrefix(prefix) {
    if (!activeBlock) return;
    const text = activeBlock.text;
    const indent = text.match(/^\s*/)[0];
    const rest = text.slice(indent.length);
    const result = indent + (rest.startsWith(prefix) ? rest.slice(prefix.length) : prefix + rest.replace(LIST_STRIP, ''));
    setBlockText(activeBlock.id, result, Math.max(0, selectionRef.current.start + result.length - text.length), true);
  }

  function shiftIndent(amount) {
    if (!activeBlock) return;
    const text = activeBlock.text;
    const result = amount > 0 ? '  ' + text : text.replace(/^ {1,2}/, '');
    setBlockText(activeBlock.id, result, Math.max(0, selectionRef.current.start + result.length - text.length), true);
  }

  function insertBlockAfter(text) {
    const list = blocksRef.current;
    const at = activeIndex >= 0 ? activeIndex + 1 : list.length;
    const next = list.slice(0, at).concat([newBlock(text)], list.slice(at));
    if (at === list.length) {
      next.push(newBlock(''));
    }
    commit(next, true);
    activate(next[at + 1].id, 0, true);
  }

  async function insertImage() {
    const name = await onAddImage();
    if (name) {
      insertBlockAfter('![[' + name + ']]');
    }
  }

  function removeBlock(id) {
    const next = blocksRef.current.filter(block => block.id !== id);
    commit(next.length > 0 ? next : [newBlock('')], true);
  }

  function acceptSuggestion(file) {
    const text = activeBlock.text;
    const start = caret - linkMatch[0].length;
    const end = text.slice(caret, caret + 2) === ']]' ? caret + 2 : caret;
    const link = '[[' + file.name + ']]';
    setBlockText(activeBlock.id, text.slice(0, start) + link + text.slice(end), start + link.length, true);
  }

  function goToHeading(heading) {
    setPanel(null);
    const { block } = blockAtLine(blocksRef.current, heading.line);
    if (mode === 'edit') {
      activate(block.id, undefined, true);
    } else {
      setScrollTo({ id: block.id, nonce: Date.now() });
    }
  }

  async function submitRename() {
    await flush();
    if (await onRename(draftName.trim())) {
      setPanel(null);
    }
  }

  async function moveTo(destination) {
    await flush();
    if (await onMove(destination)) {
      setPanel(null);
    }
  }

  function confirmDelete() {
    Alert.alert('Delete note', 'Delete "' + note.name + '"? This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          clearTimeout(timerRef.current);
          dirtyRef.current = false;
          onDelete();
        }
      }
    ]);
  }

  function toggleMode() {
    setActiveId(null);
    setMode(mode === 'edit' ? 'read' : 'edit');
  }

  function appendLine() {
    const last = blocksRef.current[blocksRef.current.length - 1];
    if (kindOf(last.text, blocksRef.current.length - 1) === 'line' && last.text === '') {
      activate(last.id, 0, true);
      return;
    }
    const fresh = newBlock('');
    commit(blocksRef.current.concat([fresh]), true);
    activate(fresh.id, 0, true);
  }

  const tools = [
    { label: '↶', run: undo },
    { label: '↷', run: redo },
    { label: 'B', run: () => wrap('**', '**'), style: styles.bold },
    { label: 'I', run: () => wrap('*', '*'), style: styles.italic },
    { label: '</>', run: () => wrap('`', '`') },
    { label: 'H', run: cycleHeading },
    { label: '•', run: () => togglePrefix('- ') },
    { label: '1.', run: () => togglePrefix('1. ') },
    { label: '☐', run: () => togglePrefix('- [ ] ') },
    { label: '[[ ]]', run: () => wrap('[[', ']]') },
    { label: '⇥', run: () => shiftIndent(2) },
    { label: '⇤', run: () => shiftIndent(-2) },
    { label: '▦', run: () => insertBlockAfter(DEFAULT_TABLE) },
    { label: '🖼', run: insertImage }
  ];

  function renderBlock({ item: block, index }) {
    const kind = kindOf(block.text, index);
    if (kind === 'table') {
      return (
        <TableGrid
          text={block.text}
          editable={mode === 'edit'}
          onChange={(text, force) => setBlockText(block.id, text, undefined, force)}
          onRemove={() => removeBlock(block.id)}
        />
      );
    }
    if (mode === 'edit' && block.id === activeId) {
      const heading = kind === 'line' ? block.text.match(/^(#{1,6}) /) : null;
      return (
        <TextInput
          autoFocus
          multiline
          value={block.text}
          style={[styles.input, heading && headingStyle(heading[1].length)]}
          onChangeText={raw => handleBlockChange(block, index, raw)}
          onKeyPress={event => handleKeyPress(event, index)}
          onSelectionChange={event => {
            selectionRef.current = event.nativeEvent.selection;
            setCaret(event.nativeEvent.selection.start);
            if (pending) setPending(null);
          }}
          selection={pending || undefined}
          autoCorrect={false}
          textAlignVertical="top"
          selectionColor={colors.accent}
          cursorColor={colors.accent}
          scrollEnabled={false}
        />
      );
    }
    return (
      <Pressable onPress={() => mode === 'edit' && activate(block.id)}>
        <RenderedBlock
          kind={kind}
          text={block.text}
          attachments={attachments}
          onOpenLink={onOpenLink}
          onChange={text => setBlockText(block.id, text, undefined, true)}
        />
      </Pressable>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior="padding">
      <View style={styles.bar}>
        <Pressable onPress={() => { flush(); onShowList(); }} hitSlop={8}>
          <Text style={styles.barButton}>Notes</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {note.name}{dirty ? <Text style={styles.dirty}> ●</Text> : null}
        </Text>
        <Pressable onPress={toggleMode} hitSlop={8}>
          <Text style={styles.barButton}>{mode === 'edit' ? 'Read' : 'Edit'}</Text>
        </Pressable>
        <Pressable onPress={() => setPanel(panel ? null : 'menu')} hitSlop={8}>
          <Text style={styles.barButton}>⋯</Text>
        </Pressable>
      </View>

      {panel ? (
        <View style={styles.panel}>
          <View style={styles.actions}>
            <Pressable onPress={() => setPanel('links')}><Text style={styles.barButton}>Backlinks</Text></Pressable>
            <Pressable onPress={() => setPanel('outline')}><Text style={styles.barButton}>Outline</Text></Pressable>
            <Pressable onPress={() => { setDraftName(note.name); setPanel('rename'); }}><Text style={styles.barButton}>Rename</Text></Pressable>
            <Pressable onPress={() => setPanel('move')}><Text style={styles.barButton}>Move</Text></Pressable>
            <Pressable onPress={confirmDelete}><Text style={styles.danger}>Delete</Text></Pressable>
          </View>
          {panel === 'rename' ? (
            <TextInput
              style={styles.renameInput}
              value={draftName}
              onChangeText={setDraftName}
              onSubmitEditing={submitRename}
              autoFocus
              selectTextOnFocus
              returnKeyType="done"
              selectionColor={colors.accent}
            />
          ) : null}
          {panel === 'links' ? (
            backlinks.length === 0
              ? <Text style={styles.muted}>No other notes link here yet.</Text>
              : backlinks.map(file => (
                <Pressable key={file.uri} onPress={() => onOpenNote(file)}>
                  <Text style={styles.listItem}>{file.name}</Text>
                </Pressable>
              ))
          ) : null}
          {panel === 'outline' ? (
            <ScrollView style={styles.list}>
              {outline.length === 0 ? <Text style={styles.muted}>No headings in this note.</Text> : outline.map(heading => (
                <Pressable key={heading.line} onPress={() => goToHeading(heading)}>
                  <Text style={[styles.listItem, { paddingLeft: (heading.level - 1) * 14 }]}>{heading.title}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          {panel === 'move' ? (
            <ScrollView style={styles.list}>
              <Pressable onPress={() => moveTo(null)}><Text style={styles.listItem}>Vault root</Text></Pressable>
              {folders.slice().sort((a, b) => a.path.localeCompare(b.path)).map(folder => (
                <Pressable key={folder.uri} onPress={() => moveTo(folder)}>
                  <Text style={styles.listItem}>{folder.path}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        data={blocks}
        extraData={activeId + mode}
        keyExtractor={block => block.id}
        renderItem={renderBlock}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={30}
        contentContainerStyle={styles.content}
        onScrollToIndexFailed={info => {
          if (listRef.current) {
            listRef.current.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          }
        }}
        ListFooterComponent={<Pressable style={styles.footer} onPress={() => mode === 'edit' && appendLine()} />}
      />

      {mode === 'edit' ? (
        <View style={styles.toolbarArea}>
          {suggestions.length > 0 ? (
            <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={styles.toolbar} contentContainerStyle={styles.toolbarContent}>
              {suggestions.map(file => (
                <Pressable key={file.uri} style={styles.suggestion} onPress={() => acceptSuggestion(file)}>
                  <Text style={styles.suggestionText}>{file.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={styles.toolbar} contentContainerStyle={styles.toolbarContent}>
            {tools.map(tool => (
              <Pressable key={tool.label} style={styles.tool} onPress={tool.run}>
                <Text style={[styles.toolText, tool.style]}>{tool.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  bar: {
    height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, gap: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border
  },
  barButton: { color: colors.accent, fontSize: 16 },
  danger: { color: colors.streak, fontSize: 16 },
  title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  dirty: { color: colors.streak },
  panel: { padding: 14, gap: 12, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 22, rowGap: 10 },
  list: { maxHeight: 240 },
  renameInput: { height: 42, borderRadius: 8, paddingHorizontal: 12, backgroundColor: colors.background, color: colors.text, fontSize: 16 },
  listItem: { color: colors.text, fontSize: 16, paddingVertical: 5 },
  muted: { color: colors.muted, fontSize: 15 },
  content: { padding: 16, paddingBottom: 24 },
  footer: { minHeight: 240 },
  input: { color: colors.text, fontSize: 17, lineHeight: 26, paddingVertical: 3, paddingHorizontal: 0, minHeight: 32 },
  toolbarArea: { backgroundColor: colors.surface },
  toolbar: { flexGrow: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  toolbarContent: { paddingHorizontal: 8 },
  tool: { minWidth: 48, height: 46, alignItems: 'center', justifyContent: 'center' },
  toolText: { color: colors.text, fontSize: 18 },
  suggestion: { height: 44, paddingHorizontal: 14, justifyContent: 'center' },
  suggestionText: { color: colors.accent, fontSize: 16, textDecorationLine: 'underline' },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' }
});
