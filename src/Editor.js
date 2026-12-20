import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, AppState, Keyboard, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View
} from 'react-native';
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system/legacy';
import { readNote, saveNoteText } from './vault';
import { buildVocabulary, findBacklinks } from './notesIndex';
import { extractOutline } from './Rendered';
import { syntax, tables } from './appearance';
import editorHtml from './editorHtml';
import PropertiesSheet from './PropertiesSheet';
import OutlineScreen from './OutlineScreen';
import { dropHeading } from './outlineOps';
import { colors } from './theme';
import { byPath } from './sorting';

const SAVE_DELAY_MS = 2500;
const CALLOUT_TYPES = ['note', 'info', 'tip', 'success', 'warning', 'danger', 'quote'];
const TOOLS = [
  ['↶', 'undo'], ['↷', 'redo'], ['B', 'bold'], ['I', 'italic'], ['</>', 'code'], ['==', 'highlight'],
  ['H', 'heading'], ['•', 'bullet'], ['1.', 'number'], ['☐', 'task'], ['[[ ]]', 'wikilink'],
  ['⇥', 'indent'], ['⇤', 'outdent'], ['▦', 'table'], ['---', 'properties'], ['⎔', 'flowchart'], ['$', 'math'], ['$$', 'mathBlock'], ['❝', 'calloutPicker'], ['🖼', 'image']
];
const TABLE_TOOLS = [['+ Row', 'tableAddRow'], ['+ Column', 'tableAddCol'], ['− Row', 'tableDelRow'], ['− Column', 'tableDelCol']];

// Nesting depth follows the heading hierarchy: an H3 under an H1 sits one level in.
function withDepth(outline) {
  const stack = [];
  return outline.map(item => {
    while (stack.length > 0 && stack[stack.length - 1] >= item.level) {
      stack.pop();
    }
    stack.push(item.level);
    return Object.assign({}, item, { depth: stack.length - 1 });
  });
}

function themeVariables() {
  const palette = syntax();
  const grid = tables();
  return {
    bg: colors.background, surface: colors.surface, text: colors.text, muted: colors.muted,
    accent: colors.accent, border: colors.border,
    h1: palette.heading1, h2: palette.heading2, h3: palette.heading3,
    h4: palette.heading4, h5: palette.heading5, h6: palette.heading6,
    bold: palette.bold, italic: palette.italic, highlight: palette.highlight, code: palette.code,
    link: palette.link, tag: palette.tag, strike: palette.strike,
    'tbl-max': grid.maxWidth + 'vw',
    'tbl-font': grid.fontSize + 'px',
    'tbl-pad-y': grid.padY + 'px',
    'tbl-pad-x': grid.padX + 'px',
    'tbl-border': grid.borders ? '1px solid ' + grid.borderColor : 'none',
    'tbl-head-bg': grid.headerBg,
    'tbl-head-weight': grid.boldHeader ? '700' : '400',
    'tbl-stripe': grid.striped ? 'rgba(255,255,255,0.05)' : 'transparent'
  };
}

function SaveDot({ controller }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    controller.set = setVisible;
    return () => { controller.set = () => {}; };
  }, [controller]);
  return visible ? <Text style={styles.dirty}> ●</Text> : null;
}

export default function Editor({
  note, files, folders, attachments, indexVersion,
  visible, onSaved, onOpenLink, onOpenTag, onOpenNote, onShowList, onRename, onDelete, onMove, onAddImage, jump, vaultUri, onReplaced, isFavorite, onToggleFavorite, onSwitcher
}) {
  const [mode, setMode] = useState('edit');
  const [panel, setPanel] = useState(null);
  const [draftName, setDraftName] = useState(note.name);
  const [ready, setReady] = useState(false);
  const [shownId, setShownId] = useState(null); // the note the editor page has finished loading
  const [inTable, setInTable] = useState(false);
  const [calloutPicker, setCalloutPicker] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);
  const [outlineItems, setOutlineItems] = useState(null);
  const committingRef = useRef(false);
  const [find, setFind] = useState(null);
  const findTimer = useRef(null);
  const jumpRef = useRef(jump);
  jumpRef.current = jump;
  const readyRef = useRef(false);
  const webRef = useRef(null);
  const textRef = useRef(note.text);
  const dirtyRef = useRef(false);
  const timerRef = useRef(null);
  const onSavedRef = useRef(onSaved);
  const replacedRef = useRef(onReplaced);
  const vaultUriRef = useRef(vaultUri);
  // The note whose text is in the editor. A rename or move keeps the same session, so it follows those;
  // opening another note changes it only once the old note's text has been taken care of.
  const loadedRef = useRef(note);
  const lengthRef = useRef(note.text.length);
  const attachmentsRef = useRef(attachments);
  const filesRef = useRef(files);
  const saveDot = useRef({ set() {} }).current;
  onSavedRef.current = onSaved;
  replacedRef.current = onReplaced;
  vaultUriRef.current = vaultUri;
  if (note.session === loadedRef.current.session) {
    loadedRef.current = note;
  }
  attachmentsRef.current = attachments;
  filesRef.current = files;

  const send = useCallback(message => {
    if (webRef.current) {
      webRef.current.injectJavaScript('window.__recv(' + JSON.stringify(JSON.stringify(message)) + ');true;');
    }
  }, []);

  // Writes text to a note and tells the app. Used for the open note and, in the background, for the note
  // that was open just before another one.
  const writeText = useCallback(async (target, text, mightHaveShrunk) => {
    // After a shorter save the file is checked, because some Android versions leave the old tail behind.
    const replacement = await saveNoteText(vaultUriRef.current, target, text, mightHaveShrunk);
    onSavedRef.current(target.uri, text);
    if (replacement) {
      replacedRef.current(replacement, text, target.uri);
    }
  }, []);

  const flush = useCallback(async () => {
    clearTimeout(timerRef.current);
    if (!dirtyRef.current) {
      return;
    }
    dirtyRef.current = false;
    const text = textRef.current;
    const target = loadedRef.current; // Renaming keeps the editor open, so the file is read at save time.
    try {
      await writeText(target, text, text.length < lengthRef.current);
      lengthRef.current = text.length;
      saveDot.set(false);
    } catch (error) {
      dirtyRef.current = true;
      saveDot.set(true); // the dot only appears if saving fails
      console.warn('Hematite: save failed', error);
    }
  }, [saveDot, writeText]);

  function persist() {
    dirtyRef.current = true;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
  }

  // Another note was opened: the old note's unsaved text is saved in the background and the same editor
  // page is pointed at the new note, so nothing has to be loaded again.
  useLayoutEffect(() => {
    const previous = loadedRef.current;
    if (previous.session === note.session) {
      return;
    }
    clearTimeout(timerRef.current);
    clearTimeout(findTimer.current);
    if (dirtyRef.current) {
      const text = textRef.current;
      writeText(previous, text, text.length < lengthRef.current).catch(error => console.warn('Hematite: save failed', error));
    }
    dirtyRef.current = false;
    loadedRef.current = note;
    textRef.current = note.text;
    lengthRef.current = note.text.length;
    saveDot.set(false);
    setMode('edit');
    setPanel(null);
    setDraftName(note.name);
    setRenaming(false);
    setCalloutPicker(false);
    setPropsOpen(false);
    setOutlineItems(null);
    setFind(null);
    setInTable(false);
    if (readyRef.current) {
      send({ type: 'init', id: note.session, text: note.text, theme: themeVariables(), files: filesRef.current.map(file => file.name) });
    }
  }, [note.session]);

  // Hiding the editor (the notes list is showing) must also put the keyboard away.
  useEffect(() => {
    if (!visible) {
      Keyboard.dismiss();
      send({ type: 'cmd', name: 'blur' });
    }
  }, [visible, send]);

  // Pick up changes made elsewhere (for example by git) once the cached text is showing.
  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    let cancelled = false;
    readNote(note.uri).then(fresh => {
      if (cancelled || dirtyRef.current || fresh === textRef.current) {
        return;
      }
      textRef.current = fresh;
      lengthRef.current = fresh.length;
      send({ type: 'setText', text: fresh });
    }).catch(error => console.warn('Hematite: refresh failed', error));
    return () => { cancelled = true; };
  }, [note.uri, visible, send]);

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

  useEffect(() => {
    send({ type: 'files', files: files.map(file => file.name) });
  }, [files, send]);

  // Tags, property names and values used in the vault feed the editor's suggestions.
  useEffect(() => {
    if (ready) {
      send(Object.assign({ type: 'vocab' }, buildVocabulary()));
    }
  }, [ready, indexVersion, send]);

  async function sendImage(id, path) {
    const wanted = decodeURIComponent(path).toLowerCase();
    const list = attachmentsRef.current;
    const found = list.find(item => item.path.toLowerCase() === wanted)
      || list.find(item => item.name.toLowerCase() === wanted.split('/').pop());
    let uri = null;
    if (found) {
      try {
        const data = await FileSystem.readAsStringAsync(found.uri, { encoding: 'base64' });
        const extension = found.name.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
        uri = 'data:image/' + extension + ';base64,' + data;
      } catch (error) {
        console.warn('Hematite: image failed', error);
      }
    }
    send({ type: 'image', id, uri });
  }

  function onMessage(event) {
    let message;
    try {
      message = JSON.parse(event.nativeEvent.data);
    } catch (error) {
      return;
    }
    if (message.type === 'ready') {
      readyRef.current = true;
      setReady(true);
      send({ type: 'init', id: loadedRef.current.session, text: textRef.current, theme: themeVariables(), files: filesRef.current.map(file => file.name) });
    } else if (message.type === 'opened') {
      if (message.id === loadedRef.current.session) {
        setShownId(message.id);
        if (jumpRef.current && jumpRef.current.uri === loadedRef.current.uri) {
          send({ type: 'cmd', name: 'gotoMatch', arg: jumpRef.current });
        }
      }
    } else if (message.type === 'change') {
      if (message.id !== loadedRef.current.session) {
        return; // A late change from the note that was open before.
      }
      textRef.current = message.text;
      persist();
    } else if (message.type === 'context') {
      setInTable(message.inTable);
    } else if (message.type === 'find') {
      setFind(previous => (previous ? Object.assign({}, previous, { count: message.count, index: message.index }) : previous));
    } else if (message.type === 'openLink') {
      onOpenLink(message.target);
    } else if (message.type === 'openUrl') {
      if (/^(https?:|mailto:)/i.test(message.url)) {
        Linking.openURL(message.url).catch(error => console.warn('Hematite: could not open link', error));
      }
    } else if (message.type === 'swipe') {
      if (message.direction === 'right') {
        flush();
        onShowList();
      } else {
        openOutline();
      }
    } else if (message.type === 'editProperties') {
      setPropsOpen(true);
    } else if (message.type === 'openTag') {
      if (typeof message.tag === 'string' && message.tag) {
        flush();
        onOpenTag(message.tag);
      }
    } else if (message.type === 'image') {
      sendImage(message.id, message.path);
    }
  }

  const command = (name, arg) => send({ type: 'cmd', name, arg });

  async function runTool(name) {
    if (name === 'calloutPicker') {
      setCalloutPicker(!calloutPicker);
    } else if (name === 'image') {
      const path = await onAddImage();
      if (path) {
        command('insert', '![[' + path + ']]\n');
      }
    } else {
      command(name);
    }
  }

  function findCommand(name, state) {
    command(name, { query: state.query, replace: state.replace });
  }

  function updateFind(patch) {
    const next = Object.assign({}, find, patch);
    setFind(next);
    if ('query' in patch) {
      clearTimeout(findTimer.current);
      findTimer.current = setTimeout(() => findCommand('find', next), 150);
    }
  }

  function openFind() {
    setPanel(null);
    setFind({ query: '', replace: '', showReplace: false, count: 0, index: 0 });
  }

  function closeFind() {
    clearTimeout(findTimer.current);
    setFind(null);
    command('findClose');
  }

  function buildOutlineItems(text) {
    const headings = extractOutline(text);
    return withDepth(headings);
  }

  function openOutline() {
    setOutlineItems(buildOutlineItems(textRef.current));
  }

  // Drops a dragged heading (with everything under it) at a new position, and maybe a new level.
  function dropOutline(item, gap, shift) {
    const text = textRef.current;
    const headings = extractOutline(text);
    const index = headings.findIndex(heading => heading.line === item.line);
    const next = index >= 0 ? dropHeading(text, headings, index, gap, shift) : null;
    if (next === null) {
      return;
    }
    textRef.current = next;
    persist();
    command('replaceDoc', { text: next });
    setOutlineItems(buildOutlineItems(next));
  }

  const propsVocab = useMemo(() => (propsOpen ? buildVocabulary() : null), [propsOpen]);

  function applyProperties(lines) {
    setPropsOpen(false);
    command('setProperties', { yaml: lines.join('\n') });
  }

  const backlinks = useMemo(
    () => (panel === 'links' ? findBacklinks(note, files) : []),
    [panel, note.name, note.path, files, indexVersion]
  );
  const outline = useMemo(() => (panel === 'outline' ? withDepth(extractOutline(textRef.current)) : []), [panel]);

  function toggleMode() {
    const next = mode === 'edit' ? 'read' : 'edit';
    setMode(next);
    send({ type: 'readOnly', value: next === 'read' });
  }

  // Puts the keyboard in the note. With toEnd the cursor also goes to the end of the text, ready to type
  // after the last line. Android can ignore the first request while another field is closing, so if the
  // keyboard is still not up a moment later it asks again (without moving the cursor a second time).
  function focusEditor(attempt = 0, toEnd = false) {
    if (webRef.current && webRef.current.requestFocus) {
      webRef.current.requestFocus();
    }
    command(toEnd ? 'focusEnd' : 'focus');
    if (attempt < 4) {
      setTimeout(() => {
        if (webRef.current && !Keyboard.isVisible()) {
          focusEditor(attempt + 1);
        }
      }, 120);
    }
  }

  // Tapping the title edits the name in place; Enter or tapping away saves it.
  // Enter moves the cursor into the note straight away, so you can keep typing while the rename finishes.
  // The name field is removed a moment later, after the note has taken over the keyboard; focus is then
  // checked once more in case Android dropped the first hand-off.
  async function commitTitle(event, continueTyping = false) {
    if (committingRef.current) {
      return;
    }
    committingRef.current = true;
    const name = draftName.trim();
    if (continueTyping) {
      focusEditor(0, true);
      setTimeout(() => {
        setRenaming(false);
        setTimeout(() => focusEditor(), 120);
      }, 80);
    } else {
      setRenaming(false);
    }
    try {
      if (name && name !== note.name) {
        await flush();
        const typed = textRef.current;
        await onRename(name);
        if (textRef.current !== typed) {
          persist(); // Typed while the rename was running; saved to the renamed file.
        }
      }
    } finally {
      committingRef.current = false;
    }
  }

  // The menu's Rename waits for the result, since a refused name keeps the field open to try again.
  async function submitRename() {
    await flush();
    if (await onRename(draftName.trim())) {
      setPanel(null);
      setTimeout(() => focusEditor(0, true), 0);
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

  return (
    <KeyboardAvoidingView style={[styles.container, !visible && styles.hidden]} behavior="padding">
      <View style={styles.bar}>
        <Pressable onPress={() => { flush(); onShowList(); }} hitSlop={8}>
          <Text style={styles.barButton}>Notes</Text>
        </Pressable>
        {renaming ? (
          <TextInput
            style={styles.titleInput}
            value={draftName}
            onChangeText={setDraftName}
            onSubmitEditing={event => commitTitle(event, true)}
            onBlur={commitTitle}
            submitBehavior="submit"
            autoFocus
            selectTextOnFocus
            returnKeyType="done"
            selectionColor={colors.accent}
          />
        ) : (
          <Pressable style={styles.titleWrap} onPress={() => { setDraftName(note.name); setRenaming(true); }} hitSlop={6}>
            <Text style={styles.title} numberOfLines={1}>
              {note.name}<SaveDot controller={saveDot} />
            </Text>
          </Pressable>
        )}
        <Pressable onPress={() => setPanel(panel ? null : 'menu')} hitSlop={8}>
          <Text style={styles.barButton}>⋯</Text>
        </Pressable>
      </View>

      {panel ? (
        <View style={styles.panel}>
          <View style={styles.actions}>
            <Pressable onPress={() => { setPanel(null); onToggleFavorite(); }}><Text style={styles.barButton}>{isFavorite ? '★ Favourite' : '☆ Favourite'}</Text></Pressable>
            <Pressable onPress={() => { setPanel(null); onSwitcher(); }}><Text style={styles.barButton}>Jump to…</Text></Pressable>
            <Pressable onPress={() => { setPanel(null); setPropsOpen(true); }}><Text style={styles.barButton}>Properties</Text></Pressable>
            <Pressable onPress={openFind}><Text style={styles.barButton}>Find</Text></Pressable>
            <Pressable onPress={() => setPanel('links')}><Text style={styles.barButton}>Backlinks</Text></Pressable>
            <Pressable onPress={() => { setPanel(null); openOutline(); }}><Text style={styles.barButton}>Outline</Text></Pressable>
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
                <Pressable
                  key={heading.line}
                  onPress={() => { setPanel(null); command('goto', heading.line); }}
                  style={{ marginLeft: heading.depth * 18, paddingLeft: heading.depth > 0 ? 10 : 0, borderLeftWidth: heading.depth > 0 ? 1 : 0, borderLeftColor: colors.border }}
                >
                  <Text style={[styles.listItem, { color: syntax()['heading' + heading.level], fontWeight: heading.depth === 0 ? '700' : '500' }]}>{heading.title}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          {panel === 'move' ? (
            <ScrollView style={styles.list}>
              <Pressable onPress={() => moveTo(null)}><Text style={styles.listItem}>Vault root</Text></Pressable>
              {folders.slice().sort(byPath).map(folder => (
                <Pressable key={folder.uri} onPress={() => moveTo(folder)}>
                  <Text style={styles.listItem}>{folder.path}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}

      {find ? (
        <View style={styles.findBar}>
          <View style={styles.findRow}>
            <TextInput
              style={styles.findInput}
              value={find.query}
              onChangeText={text => updateFind({ query: text })}
              onSubmitEditing={() => findCommand('findNext', find)}
              placeholder="Find in this note"
              placeholderTextColor={colors.muted}
              autoFocus
              autoCorrect={false}
              selectionColor={colors.accent}
            />
            <Text style={styles.findCount}>{find.query ? find.index + '/' + find.count : ''}</Text>
            <Pressable onPress={() => findCommand('findPrev', find)} hitSlop={8}><Text style={styles.barButton}>↑</Text></Pressable>
            <Pressable onPress={() => findCommand('findNext', find)} hitSlop={8}><Text style={styles.barButton}>↓</Text></Pressable>
            <Pressable onPress={() => updateFind({ showReplace: !find.showReplace })} hitSlop={8}><Text style={styles.barButton}>⇄</Text></Pressable>
            <Pressable onPress={closeFind} hitSlop={8}><Text style={styles.barButton}>✕</Text></Pressable>
          </View>
          {find.showReplace ? (
            <View style={styles.findRow}>
              <TextInput
                style={styles.findInput}
                value={find.replace}
                onChangeText={text => updateFind({ replace: text })}
                placeholder="Replace with"
                placeholderTextColor={colors.muted}
                autoCorrect={false}
                selectionColor={colors.accent}
              />
              <Pressable onPress={() => findCommand('replaceOne', find)} hitSlop={8}><Text style={styles.barButton}>Replace</Text></Pressable>
              <Pressable onPress={() => findCommand('replaceAll', find)} hitSlop={8}><Text style={styles.barButton}>All</Text></Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.editorArea}>
        <WebView
          ref={webRef}
          source={{ html: editorHtml }}
          originWhitelist={['*']}
          onMessage={onMessage}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="always"
          setSupportMultipleWindows={false}
          overScrollMode="never"
          hideKeyboardAccessoryView
          keyboardDisplayRequiresUserAction={false}
          style={styles.web}
        />
        {shownId !== note.session ? (
          // Shown for a moment while the editor starts, so the note is never blank.
          <ScrollView style={styles.placeholder} contentContainerStyle={styles.placeholderContent} pointerEvents="none">
            <Text style={styles.placeholderText}>{note.text.slice(0, 4000)}</Text>
          </ScrollView>
        ) : null}
        <Pressable style={styles.fab} onPress={toggleMode} hitSlop={8}>
          <Text style={styles.fabIcon}>{mode === 'edit' ? '📖' : '✎'}</Text>
        </Pressable>
      </View>

      {mode === 'edit' ? (
        <View style={styles.toolbarArea}>
          {calloutPicker ? (
            <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={styles.toolbar} contentContainerStyle={styles.toolbarContent}>
              {CALLOUT_TYPES.map(type => (
                <Pressable key={type} style={styles.chip} onPress={() => { setCalloutPicker(false); command('callout', type); }}>
                  <Text style={styles.chipText}>{type}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          {inTable ? (
            <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={styles.toolbar} contentContainerStyle={styles.toolbarContent}>
              {TABLE_TOOLS.map(([label, name]) => (
                <Pressable key={name} style={styles.chip} onPress={() => command(name)}>
                  <Text style={styles.chipText}>{label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={styles.toolbar} contentContainerStyle={styles.toolbarContent}>
            {TOOLS.map(([label, name]) => (
              <Pressable key={name} style={styles.tool} onPress={() => runTool(name)}>
                <Text style={styles.toolText}>{label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {outlineItems ? (
        <OutlineScreen items={outlineItems} onSelect={heading => command('goto', heading.line)} onDrop={dropOutline} onClose={() => setOutlineItems(null)} />
      ) : null}
      {propsOpen ? (
        <PropertiesSheet text={textRef.current} vocab={propsVocab} onApply={applyProperties} onClose={() => setPropsOpen(false)} />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  hidden: { display: 'none' },
  bar: {
    height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, gap: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border
  },
  barButton: { color: colors.accent, fontSize: 16 },
  danger: { color: colors.streak, fontSize: 16 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  titleWrap: { flex: 1, height: 44, justifyContent: 'center' },
  titleInput: { flex: 1, height: 40, color: colors.text, fontSize: 17, fontWeight: '600', textAlign: 'center', borderBottomWidth: 2, borderBottomColor: colors.accent, paddingVertical: 0 },
  dirty: { color: colors.streak },
  panel: { padding: 14, gap: 12, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 22, rowGap: 10 },
  list: { maxHeight: 240 },
  renameInput: { height: 42, borderRadius: 8, paddingHorizontal: 12, backgroundColor: colors.background, color: colors.text, fontSize: 16 },
  listItem: { color: colors.text, fontSize: 16, paddingVertical: 5 },
  muted: { color: colors.muted, fontSize: 15 },
  findBar: { padding: 10, gap: 8, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  findRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  findInput: { flex: 1, height: 40, borderRadius: 8, paddingHorizontal: 12, backgroundColor: colors.background, color: colors.text, fontSize: 16 },
  findCount: { color: colors.muted, fontSize: 14, minWidth: 44, textAlign: 'right' },
  editorArea: { flex: 1, backgroundColor: colors.background },
  fab: {
    position: 'absolute', right: 16, bottom: 16, width: 52, height: 52, borderRadius: 26,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
    elevation: 6, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }
  },
  fabIcon: { fontSize: 22, color: colors.accent },
  web: { flex: 1, backgroundColor: colors.background },
  placeholder: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.background },
  placeholderContent: { padding: 16 },
  placeholderText: { color: colors.text, fontSize: 17, lineHeight: 27 },
  toolbarArea: { backgroundColor: colors.surface },
  toolbar: { flexGrow: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  toolbarContent: { paddingHorizontal: 8 },
  tool: { minWidth: 48, height: 46, alignItems: 'center', justifyContent: 'center' },
  toolText: { color: colors.text, fontSize: 18 },
  chip: { height: 44, paddingHorizontal: 14, justifyContent: 'center' },
  chipText: { color: colors.accent, fontSize: 16, fontWeight: '600' }
});
