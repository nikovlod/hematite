import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, PanResponder, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from './src/theme';
import { loadSnapshot, saveSnapshot } from './src/storage';
import { pickVault, listNotes, readNote, createNote, renameNote, deleteNote, makeFolder, moveNote, saveImage, vaultName, copyFolderTo } from './src/vault';
import * as ImagePicker from 'expo-image-picker';
import { buildIndex, clearIndex, indexNote, removeFromIndex, resolveLink, rewriteLinks } from './src/notesIndex';
import { byName, folderOf, insertByName } from './src/sorting';
import { applySyntax, applyTables } from './src/appearance';
import Settings from './src/Settings';
import QuickSwitcher from './src/QuickSwitcher';
import NoteList from './src/NoteList';
import Editor from './src/Editor';

const pushRecent = (list, path) => [path].concat(list.filter(item => item !== path)).slice(0, 20);
const remapPath = (list, from, to) => list.map(path => (path === from ? to : path));
const SNAPSHOT_DELAY_MS = 600;
let editorSessions = 0;
// Each opened note gets an editor session. Renaming or moving the note keeps it, so the editor (and the
// keyboard) stays put instead of reloading.
// The id is unique across launches, because the open note's id is kept in the snapshot.
const newSession = () => 'note-' + Date.now().toString(36) + '-' + (editorSessions += 1);

function Main() {
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = useState(null);
  const [screen, setScreen] = useState('editor');
  const [notice, setNotice] = useState('');
  const [indexVersion, setIndexVersion] = useState(0);
  const [jump, setJump] = useState(null);
  const [searchRequest, setSearchRequest] = useState(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const snapshotRef = useRef(null);
  const snapshotTimer = useRef(null);
  const shownNote = useRef(null);

  // The snapshot holds the whole file list, so writing it after every change is slow in a big vault.
  // Changes are batched into one write shortly after, and written at once when the app goes to the background.
  const persistSoon = useCallback(() => {
    clearTimeout(snapshotTimer.current);
    snapshotTimer.current = setTimeout(() => saveSnapshot(snapshotRef.current), SNAPSHOT_DELAY_MS);
  }, []);

  const persistNow = useCallback(() => {
    clearTimeout(snapshotTimer.current);
    if (snapshotRef.current) {
      saveSnapshot(snapshotRef.current);
    }
  }, []);

  const update = useCallback(patch => {
    const next = Object.assign({}, snapshotRef.current, patch);
    snapshotRef.current = next;
    setSnapshot(next);
    persistSoon();
  }, [persistSoon]);

  function showNotice(message) {
    setNotice(message);
    setTimeout(() => setNotice(''), 3000);
  }

  async function refreshVault(vaultUri) {
    try {
      const { notes: files, folders, attachments } = await listNotes(vaultUri);
      if (snapshotRef.current.vaultUri !== vaultUri) {
        return; // The user switched vaults while this scan was running.
      }
      update({ files, folders, attachments });
      await buildIndex(files); // Background read so search and backlinks work.
      setIndexVersion(version => version + 1);
    } catch (error) {
      showNotice('Could not read the vault folder. Choose it again.');
    }
  }

  useEffect(() => {
    async function boot() {
      const saved = await loadSnapshot();
      if (saved.vaultUri && !saved.vaults.some(vault => vault.uri === saved.vaultUri)) {
        saved.vaults = saved.vaults.concat([{ uri: saved.vaultUri, name: vaultName(saved.vaultUri) }]);
      }
      if (saved.lastNote && !saved.lastNote.session) {
        saved.lastNote.session = newSession();
      }
      applySyntax(saved.settings.syntax);
      applyTables(saved.settings.tables);
      snapshotRef.current = saved;
      setSnapshot(saved);
      setScreen(saved.lastNote ? 'editor' : 'list');
      if (saved.vaultUri) {
        refreshVault(saved.vaultUri); // Runs in the background; the UI is already visible.
      }
    }
    boot();
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'settings') {
        setScreen('list');
        return true;
      }
      if (screen === 'list' && snapshotRef.current && snapshotRef.current.lastNote) {
        setScreen('editor');
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [screen]);

  // Swiping left on the notes list goes back to the note you were reading.
  const listSwipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (event, gesture) => Math.abs(gesture.dx) > 24 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
    onPanResponderRelease: (event, gesture) => {
      if (gesture.dx < -70 && snapshotRef.current && snapshotRef.current.lastNote) {
        setScreen('editor');
      }
    }
  }), []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        persistNow();
      }
    });
    return () => subscription.remove();
  }, []);

  function switchVault(uri) {
    const current = snapshotRef.current;
    if (uri === current.vaultUri) {
      setScreen('list');
      return;
    }
    const stash = Object.assign({}, current.stash);
    if (current.vaultUri) {
      stash[current.vaultUri] = { files: current.files, folders: current.folders, attachments: current.attachments, lastNote: current.lastNote, favorites: current.favorites, recent: current.recent };
    }
    const target = Object.assign({ files: [], folders: [], attachments: [], lastNote: null, favorites: [], recent: [] }, stash[uri] || {});
    clearIndex();
    update(Object.assign({ vaultUri: uri, stash }, target));
    setScreen('list');
    refreshVault(uri);
  }

  async function addVault() {
    const uri = await pickVault();
    if (!uri) {
      return;
    }
    const current = snapshotRef.current;
    if (!current.vaults.some(vault => vault.uri === uri)) {
      update({ vaults: current.vaults.concat([{ uri, name: vaultName(uri) }]) });
    }
    switchVault(uri);
  }

  function removeVault(uri) {
    const current = snapshotRef.current;
    const vaults = current.vaults.filter(vault => vault.uri !== uri);
    const stash = Object.assign({}, current.stash);
    delete stash[uri];
    update({ vaults, stash });
    if (uri !== current.vaultUri) {
      return;
    }
    clearIndex();
    const next = vaults[0];
    const target = Object.assign({ files: [], folders: [], attachments: [], lastNote: null, favorites: [], recent: [] }, next && stash[next.uri] ? stash[next.uri] : {});
    update(Object.assign({ vaultUri: next ? next.uri : null }, target));
    setScreen('list');
    if (next) {
      refreshVault(next.uri);
    }
  }

  function changeSyntax(key, color) {
    const overrides = Object.assign({}, snapshotRef.current.settings.syntax, { [key]: color });
    applySyntax(overrides);
    update({ settings: Object.assign({}, snapshotRef.current.settings, { syntax: overrides }) });
  }

  function resetSyntax() {
    applySyntax({});
    update({ settings: Object.assign({}, snapshotRef.current.settings, { syntax: {} }) });
  }

  function changeTable(key, value) {
    const overrides = Object.assign({}, snapshotRef.current.settings.tables, { [key]: value });
    applyTables(overrides);
    update({ settings: Object.assign({}, snapshotRef.current.settings, { tables: overrides }) });
  }

  function resetTables() {
    applyTables({});
    update({ settings: Object.assign({}, snapshotRef.current.settings, { tables: {} }) });
  }

  async function openNote(file, snippet) {
    try {
      const text = await readNote(file.uri);
      indexNote(file.uri, text);
      const open = snapshotRef.current.lastNote;
      const session = open && open.uri === file.uri && open.session ? open.session : newSession();
      update({ lastNote: { uri: file.uri, name: file.name, path: file.path, text, session }, recent: pushRecent(snapshotRef.current.recent, file.path) });
      setJump(snippet ? { uri: file.uri, line: snippet.line, col: snippet.col, length: snippet.length, term: snippet.match } : null);
      setScreen('editor');
    } catch (error) {
      showNotice('Could not open ' + file.name);
    }
  }

  async function createAndOpen(name, folder) {
    const folderPath = folder ? folder.path + '/' : '';
    const existing = snapshotRef.current.files.find(file => file.path.toLowerCase() === (folderPath + name + '.md').toLowerCase());
    if (existing) {
      openNote(existing);
      return;
    }
    try {
      const created = await createNote(folder ? folder.uri : snapshotRef.current.vaultUri, name, folderPath);
      const current = snapshotRef.current;
      update({ files: insertByName(current.files, created), lastNote: Object.assign({ text: '', session: newSession() }, created), recent: pushRecent(current.recent, created.path) });
      setScreen('editor');
    } catch (error) {
      showNotice('Could not create ' + name);
    }
  }

  function newNote(folder) {
    const folderPath = folder ? folder.path + '/' : '';
    const taken = new Set(snapshotRef.current.files.filter(file => folderOf(file.path) === folderPath).map(file => file.name.toLowerCase()));
    let name = 'Untitled';
    let counter = 1;
    while (taken.has(name.toLowerCase())) {
      name = 'Untitled ' + counter;
      counter += 1;
    }
    createAndOpen(name, folder);
  }

  function openLink(target) {
    const current = snapshotRef.current;
    const match = resolveLink(target, current.files, current.lastNote ? current.lastNote.path : '');
    if (match) {
      openNote(match);
      return;
    }
    // A link with a folder ("Projects/Plan") creates the note in that folder when it exists.
    const clean = target.trim().replace(/\.md$/i, '');
    const slash = clean.lastIndexOf('/');
    const folder = slash === -1 ? null : current.folders.find(item => item.path.toLowerCase() === clean.slice(0, slash).toLowerCase()) || null;
    const name = clean.slice(slash + 1);
    if (name === '' || /[\\:*?"<>|]/.test(name)) {
      showNotice('Cannot create a note named ' + clean);
      return;
    }
    createAndOpen(name, folder);
  }

  function handleSaved(uri, text) {
    const current = snapshotRef.current;
    indexNote(uri, text);
    // Ignore saves from a note we have already switched away from.
    if (current.lastNote && current.lastNote.uri === uri) {
      // Update the cache quietly; it is written to disk when you leave the note or background the app.
      snapshotRef.current = Object.assign({}, current, { lastNote: Object.assign({}, current.lastNote, { text }) });
    }
  }

  async function moveCurrent(destination) {
    const current = snapshotRef.current;
    const note = current.lastNote;
    const newPath = (destination ? destination.path + '/' : '') + note.name + '.md';
    if (newPath === note.path) {
      return true;
    }
    if (current.files.some(file => file.path.toLowerCase() === newPath.toLowerCase())) {
      showNotice('That folder already has a note named ' + note.name);
      return false;
    }
    try {
      const moved = await moveNote(current.vaultUri, note, destination, note.text);
      removeFromIndex(note.uri);
      indexNote(moved.uri, note.text);
      const latest = snapshotRef.current;
      const files = insertByName(latest.files.filter(file => file.uri !== note.uri), moved);
      update({ files, lastNote: Object.assign({}, note, moved), favorites: remapPath(latest.favorites, note.path, moved.path), recent: remapPath(latest.recent, note.path, moved.path) });
      return true;
    } catch (error) {
      showNotice('Could not move ' + note.name);
      return false;
    }
  }

  async function removeFolder(folder) {
    const current = snapshotRef.current;
    const prefix = folder.path + '/';
    try {
      await deleteNote(folder.uri);
      current.files.filter(file => file.path.startsWith(prefix)).forEach(file => removeFromIndex(file.uri));
      const openGone = current.lastNote && current.lastNote.path.startsWith(prefix);
      update({
        files: current.files.filter(file => !file.path.startsWith(prefix)),
        folders: current.folders.filter(item => item.path !== folder.path && !item.path.startsWith(prefix)),
        attachments: current.attachments.filter(item => !item.path.startsWith(prefix)),
        lastNote: openGone ? null : current.lastNote
      });
    } catch (error) {
      showNotice('Could not delete folder ' + folder.name);
    }
  }

  async function addImage() {
    const current = snapshotRef.current;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.8 });
      if (result.canceled || !result.assets[0].base64) {
        return null;
      }
      const asset = result.assets[0];
      const isPng = asset.mimeType === 'image/png';
      let folder = current.folders.find(item => item.path === 'attachments');
      if (!folder) {
        const uri = await makeFolder(current.vaultUri, 'attachments');
        folder = { uri, name: 'attachments', path: 'attachments' };
        update({ folders: snapshotRef.current.folders.concat([folder]) });
      }
      const fileName = 'Image ' + Date.now() + (isPng ? '.png' : '.jpg');
      const saved = await saveImage(folder.uri, fileName, asset.base64, isPng ? 'image/png' : 'image/jpeg', 'attachments/');
      update({ attachments: snapshotRef.current.attachments.concat([saved]) });
      return saved.path;
    } catch (error) {
      showNotice('Could not add the image');
      return null;
    }
  }

  async function addFolder(parent, name) {
    const current = snapshotRef.current;
    if (name === '' || /[\\/:*?"<>|]/.test(name)) {
      showNotice('Folder names cannot be empty or contain \\ / : * ? " < > |');
      return;
    }
    try {
      const uri = await makeFolder(parent ? parent.uri : current.vaultUri, name);
      const path = (parent ? parent.path + '/' : '') + name;
      update({ folders: current.folders.concat([{ uri, name, path }]) });
    } catch (error) {
      showNotice('Could not create folder ' + name);
    }
  }

  // Moves several notes into one folder (or the vault root). Notes that would clash by name are skipped.
  async function moveNotes(uris, destination) {
    const vaultUri = snapshotRef.current.vaultUri;
    const folderPath = destination ? destination.path + '/' : '';
    let files = snapshotRef.current.files;
    let lastNote = snapshotRef.current.lastNote;
    let moved = 0;
    let skipped = 0;
    let favorites = snapshotRef.current.favorites;
    let recent = snapshotRef.current.recent;
    for (const uri of uris) {
      const note = files.find(file => file.uri === uri);
      if (!note || folderPath + note.name + '.md' === note.path) {
        continue;
      }
      const newPath = folderPath + note.name + '.md';
      if (files.some(file => file.path.toLowerCase() === newPath.toLowerCase())) {
        skipped += 1;
        continue;
      }
      try {
        const text = await readNote(note.uri);
        const created = await moveNote(vaultUri, note, destination, text);
        removeFromIndex(note.uri);
        indexNote(created.uri, text);
        files = files.filter(file => file.uri !== note.uri).concat([created]);
        if (lastNote && lastNote.uri === note.uri) {
          lastNote = Object.assign({}, lastNote, created, { text });
        }
        moved += 1;
        favorites = remapPath(favorites, note.path, created.path);
        recent = remapPath(recent, note.path, created.path);
      } catch (error) {
        skipped += 1;
      }
    }
    files = files.slice().sort(byName);
    update({ files, lastNote, favorites, recent });
    showNotice('Moved ' + moved + (moved === 1 ? ' note' : ' notes') + (skipped > 0 ? ' · ' + skipped + ' skipped' : ''));
  }

  async function deleteNotes(uris) {
    const gone = new Set();
    await Promise.all(uris.map(async uri => {
      try {
        await deleteNote(uri);
        removeFromIndex(uri);
        gone.add(uri);
      } catch (error) {
        console.warn('Hematite: could not delete', uri, error);
      }
    }));
    const current = snapshotRef.current;
    update({
      files: current.files.filter(file => !gone.has(file.uri)),
      lastNote: current.lastNote && gone.has(current.lastNote.uri) ? null : current.lastNote
    });
    showNotice('Deleted ' + gone.size + (gone.size === 1 ? ' note' : ' notes') + (gone.size < uris.length ? ' · ' + (uris.length - gone.size) + ' failed' : ''));
  }

  function setFavorite(paths, on) {
    const current = snapshotRef.current.favorites;
    const next = on ? current.concat(paths.filter(path => !current.includes(path))) : current.filter(path => !paths.includes(path));
    update({ favorites: next });
  }

  // Android has no rename or move for folders, so the folder is copied, the copy is checked, and then the
  // original is removed. If anything goes wrong the original is left alone.
  async function relocateFolder(folder, destination, newName) {
    const current = snapshotRef.current;
    const name = newName || folder.name;
    const newPath = (destination ? destination.path + '/' : '') + name;
    if (newPath === folder.path) {
      return;
    }
    if (!name || /[\\/:*?"<>|]/.test(name)) {
      showNotice('Folder names cannot be empty or contain \\ / : * ? " < > |');
      return;
    }
    if (newPath.startsWith(folder.path + '/')) {
      showNotice('A folder cannot be moved into itself.');
      return;
    }
    if (current.folders.some(item => item.path.toLowerCase() === newPath.toLowerCase())) {
      showNotice('A folder named ' + name + ' already exists there.');
      return;
    }
    showNotice('Moving "' + folder.name + '"…');
    const prefix = folder.path + '/';
    let target = null;
    try {
      target = await copyFolderTo(folder, destination ? destination.uri : current.vaultUri, name);
      const expected = current.files.filter(file => file.path.startsWith(prefix)).length;
      const copied = await listNotes(target);
      if (copied.notes.length !== expected) {
        throw new Error('The copy is missing notes');
      }
      await deleteNote(folder.uri);
    } catch (error) {
      if (target) {
        try {
          await deleteNote(target);
        } catch (cleanup) {
          console.warn('Hematite: could not remove the partial copy', cleanup);
        }
      }
      showNotice('Could not move the folder. Nothing was changed.');
      return;
    }
    const scan = await listNotes(current.vaultUri);
    const remap = path => (path === folder.path ? newPath : path.startsWith(prefix) ? newPath + '/' + path.slice(prefix.length) : path);
    const open = snapshotRef.current.lastNote;
    let lastNote = open;
    if (open && open.path.startsWith(prefix)) {
      const path = remap(open.path);
      const file = scan.notes.find(item => item.path === path);
      lastNote = file ? Object.assign({}, open, { uri: file.uri, path }) : null;
    }
    clearIndex();
    update({
      files: scan.notes,
      folders: scan.folders,
      attachments: scan.attachments,
      lastNote,
      favorites: snapshotRef.current.favorites.map(remap),
      recent: snapshotRef.current.recent.map(remap)
    });
    buildIndex(scan.notes).then(() => setIndexVersion(version => version + 1));
    showNotice('Moved "' + folder.name + '"');
  }

  function renameFolder(folder, newName) {
    const slash = folder.path.lastIndexOf('/');
    const parent = slash === -1 ? null : snapshotRef.current.folders.find(item => item.path === folder.path.slice(0, slash)) || null;
    relocateFolder(folder, parent, newName);
  }

  function moveFolder(folder, destination) {
    relocateFolder(folder, destination, folder.name);
  }

  // A note was rewritten as a fresh file (see saveNoteText). The editor stays open and keeps its place.
  // `oldUri` is the file that was replaced; it may be the note that was open just before the current one.
  function replaceFile(created, text, oldUri) {
    const current = snapshotRef.current;
    removeFromIndex(oldUri);
    indexNote(created.uri, text);
    const open = current.lastNote && current.lastNote.uri === oldUri ? Object.assign({}, current.lastNote, { uri: created.uri, text }) : current.lastNote;
    update({
      files: current.files.map(file => (file.uri === oldUri ? Object.assign({}, file, { uri: created.uri }) : file)),
      lastNote: open
    });
  }

  function openTag(tag) {
    setSnapshot(snapshotRef.current);
    persistNow();
    setJump(null);
    setSearchRequest({ text: '#' + tag });
    setScreen('list');
  }

  function openDaily() {
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    openLink(now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()));
  }

  async function renameCurrent(newName) {
    const current = snapshotRef.current;
    const note = current.lastNote;
    if (newName === '' || /[\\/:*?"<>|]/.test(newName)) {
      showNotice('Names cannot be empty or contain \\ / : * ? " < > |');
      return false;
    }
    if (newName === note.name) {
      return true;
    }
    // Notes in different folders may share a name; only the same folder must be unique.
    const newPath = folderOf(note.path) + newName + '.md';
    if (current.files.some(file => file.uri !== note.uri && file.path.toLowerCase() === newPath.toLowerCase())) {
      showNotice('This folder already has a note named ' + newName + '.');
      return false;
    }
    try {
      const renamed = await renameNote(current.vaultUri, note, newName, note.text);
      removeFromIndex(note.uri);
      indexNote(renamed.uri, note.text);
      const latest = snapshotRef.current;
      const oldFiles = latest.files;
      const files = insertByName(oldFiles.filter(file => file.uri !== note.uri), renamed);
      const open = latest.lastNote && latest.lastNote.uri === note.uri ? Object.assign({}, latest.lastNote, renamed) : latest.lastNote;
      update({ files, lastNote: open, favorites: remapPath(latest.favorites, note.path, renamed.path), recent: remapPath(latest.recent, note.path, renamed.path) });
      // Links in other notes are updated after the rename shows, so the editor is not kept waiting.
      updateLinks(note, renamed, oldFiles, files);
      return true;
    } catch (error) {
      showNotice('Could not rename ' + note.name);
      return false;
    }
  }

  async function updateLinks(before, after, oldFiles, newFiles) {
    try {
      const { changed, replaced } = await rewriteLinks(before, after, oldFiles, newFiles, snapshotRef.current.vaultUri);
      if (replaced.length > 0) {
        const swaps = new Map(replaced.map(item => [item.from, item.to]));
        const latest = snapshotRef.current;
        update({ files: latest.files.map(file => (swaps.has(file.uri) ? Object.assign({}, file, { uri: swaps.get(file.uri) }) : file)) });
      }
      if (changed > 0) {
        showNotice('Renamed and updated links in ' + changed + (changed === 1 ? ' note' : ' notes'));
      }
    } catch (error) {
      showNotice('Renamed, but some links could not be updated');
    }
  }

  async function deleteCurrent() {
    const current = snapshotRef.current;
    const note = current.lastNote;
    const file = current.files.find(item => item.uri === note.uri);
    // The note leaves the screen straight away; it comes back if the file could not be deleted.
    update({ files: current.files.filter(item => item.uri !== note.uri), lastNote: null });
    setScreen('list');
    try {
      await deleteNote(note.uri);
      removeFromIndex(note.uri);
    } catch (error) {
      if (file) {
        update({ files: insertByName(snapshotRef.current.files, file) });
      }
      showNotice('Could not delete ' + note.name);
    }
  }

  if (!snapshot) {
    return null;
  }

  // The last note shown is kept after it is deleted, so the editor stays mounted (hidden) for the next one.
  if (snapshot.lastNote) {
    if (!snapshot.lastNote.session) {
      snapshot.lastNote.session = newSession(); // notes saved by older versions have none
    }
    shownNote.current = snapshot.lastNote;
  }
  const editorNote = shownNote.current;
  const showingEditor = screen === 'editor' && Boolean(snapshot.lastNote);

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <StatusBar style="light" />
      {screen === 'settings' ? (
        <Settings
          overrides={snapshot.settings.syntax}
          onChange={changeSyntax}
          onReset={resetSyntax}
          tables={snapshot.settings.tables || {}}
          onTableChange={changeTable}
          onTableReset={resetTables}
          onClose={() => setScreen('list')}
        />
      ) : showingEditor ? null : (
        <View style={styles.fill} {...listSwipe.panHandlers}>
        <NoteList
          files={snapshot.files}
          folders={snapshot.folders}
          indexVersion={indexVersion}
          hasVault={Boolean(snapshot.vaultUri)}
          onOpen={openNote}
          onNew={newNote}
          onNewFolder={addFolder}
          onDeleteFolder={removeFolder}
          onDaily={openDaily}
          onPickVault={addVault}
          vaults={snapshot.vaults}
          vaultUri={snapshot.vaultUri}
          onSwitchVault={switchVault}
          onRemoveVault={removeVault}
          onSettings={() => setScreen('settings')}
          searchRequest={searchRequest}
          onSearchHandled={() => setSearchRequest(null)}
          onMoveNotes={moveNotes}
          onDeleteNotes={deleteNotes}
          activePath={snapshot.lastNote ? snapshot.lastNote.path : null}
          favorites={snapshot.favorites}
          onFavorite={setFavorite}
          onSwitcher={() => setSwitcherOpen(true)}
          onRenameFolder={renameFolder}
          onMoveFolder={moveFolder}
        />
        </View>
      )}
      {editorNote ? (
        // The editor stays mounted while the notes list is showing, so opening a note never reloads it.
        <View style={showingEditor ? styles.fill : styles.hidden}>
        <Editor
          visible={showingEditor}
          note={editorNote}
          files={snapshot.files}
          attachments={snapshot.attachments}
          folders={snapshot.folders}
          indexVersion={indexVersion}
          onSaved={handleSaved}
          jump={jump}
          vaultUri={snapshot.vaultUri}
          onReplaced={replaceFile}
          isFavorite={snapshot.lastNote ? snapshot.favorites.includes(snapshot.lastNote.path) : false}
          onToggleFavorite={() => snapshot.lastNote && setFavorite([snapshot.lastNote.path], !snapshot.favorites.includes(snapshot.lastNote.path))}
          onSwitcher={() => setSwitcherOpen(true)}
          onOpenTag={openTag}
          onOpenLink={openLink}
          onOpenNote={openNote}
          onShowList={() => { setSnapshot(snapshotRef.current); persistNow(); setJump(null); setScreen('list'); }}
          onRename={renameCurrent}
          onDelete={deleteCurrent}
          onMove={moveCurrent}
          onAddImage={addImage}
        />
        </View>
      ) : null}
      {switcherOpen ? (
        <QuickSwitcher
          files={snapshot.files}
          favorites={snapshot.favorites}
          recent={snapshot.recent}
          onFavorite={setFavorite}
          onChoose={file => { setSwitcherOpen(false); openNote(file); }}
          onCreate={name => { setSwitcherOpen(false); createAndOpen(name); }}
          onClose={() => setSwitcherOpen(false)}
        />
      ) : null}
      {notice !== '' ? <Text style={styles.notice}>{notice}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  notice: {
    position: 'absolute', left: 16, right: 16, bottom: 32, padding: 12, borderRadius: 8,
    backgroundColor: colors.surface, color: colors.text, borderLeftWidth: 3, borderLeftColor: colors.streak
  }
});

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}
