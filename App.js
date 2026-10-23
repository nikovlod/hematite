import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { colors } from './src/theme';
import { loadSnapshot, saveSnapshot } from './src/storage';
import { pickVault, listNotes, readNote, createNote, renameNote, deleteNote, makeFolder, moveNote, saveImage } from './src/vault';
import * as ImagePicker from 'expo-image-picker';
import { buildIndex, indexNote, removeFromIndex, rewriteLinks } from './src/notesIndex';
import NoteList from './src/NoteList';
import Editor from './src/Editor';

// Keep the splash up only until the cached snapshot is read, not until the vault is scanned.
SplashScreen.preventAutoHideAsync();

function Main() {
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = useState(null);
  const [screen, setScreen] = useState('editor');
  const [notice, setNotice] = useState('');
  const [indexVersion, setIndexVersion] = useState(0);
  const snapshotRef = useRef(null);

  const update = useCallback(patch => {
    const next = Object.assign({}, snapshotRef.current, patch);
    snapshotRef.current = next;
    setSnapshot(next);
    saveSnapshot(next);
  }, []);

  function showNotice(message) {
    setNotice(message);
    setTimeout(() => setNotice(''), 3000);
  }

  async function refreshVault(vaultUri) {
    try {
      const { notes: files, folders, attachments } = await listNotes(vaultUri);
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
      if (screen === 'list' && snapshotRef.current && snapshotRef.current.lastNote) {
        setScreen('editor');
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [screen]);

  async function chooseVault() {
    const vaultUri = await pickVault();
    if (!vaultUri) {
      return;
    }
    update({ vaultUri, files: [], folders: [], attachments: [], lastNote: null });
    refreshVault(vaultUri);
  }

  async function openNote(file) {
    try {
      const text = await readNote(file.uri);
      indexNote(file.uri, text);
      update({ lastNote: { uri: file.uri, name: file.name, path: file.path, text } });
      setScreen('editor');
    } catch (error) {
      showNotice('Could not open ' + file.name);
    }
  }

  async function createAndOpen(name, folder) {
    const current = snapshotRef.current;
    try {
      const created = await createNote(folder ? folder.uri : current.vaultUri, name, folder ? folder.path + '/' : '');
      const files = current.files.concat([created]).sort((a, b) => a.name.localeCompare(b.name));
      update({ files, lastNote: Object.assign({ text: '' }, created) });
      setScreen('editor');
    } catch (error) {
      showNotice('Could not create ' + name);
    }
  }

  function newNote(folder) {
    const taken = snapshotRef.current.files.map(file => file.name);
    let name = 'Untitled';
    let counter = 1;
    while (taken.includes(name)) {
      name = 'Untitled ' + counter;
      counter += 1;
    }
    createAndOpen(name, folder);
  }

  function openLink(target) {
    const match = snapshotRef.current.files.find(file => file.name.toLowerCase() === target.toLowerCase());
    if (match) {
      openNote(match);
    } else {
      createAndOpen(target);
    }
  }

  function handleSaved(uri, text) {
    const current = snapshotRef.current;
    indexNote(uri, text);
    // Ignore saves from a note we have already switched away from.
    if (current.lastNote && current.lastNote.uri === uri) {
      update({ lastNote: Object.assign({}, current.lastNote, { text }) });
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
      const files = current.files.filter(file => file.uri !== note.uri).concat([moved]).sort((a, b) => a.name.localeCompare(b.name));
      update({ files, lastNote: Object.assign({ text: note.text }, moved) });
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
      const saved = await saveImage(current.vaultUri, 'Image ' + Date.now() + (isPng ? '.png' : '.jpg'), asset.base64, isPng ? 'image/png' : 'image/jpeg');
      update({ attachments: snapshotRef.current.attachments.concat([saved]) });
      return saved.name;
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
    if (current.files.some(file => file.name.toLowerCase() === newName.toLowerCase())) {
      showNotice('A note named ' + newName + ' already exists.');
      return false;
    }
    try {
      const renamed = await renameNote(current.vaultUri, note, newName, note.text);
      const others = current.files.filter(file => file.uri !== note.uri);
      const changed = await rewriteLinks(note.name, newName, others);
      removeFromIndex(note.uri);
      indexNote(renamed.uri, note.text);
      const files = others.concat([renamed]).sort((a, b) => a.name.localeCompare(b.name));
      update({ files, lastNote: Object.assign({ text: note.text }, renamed) });
      if (changed > 0) {
        showNotice('Renamed and updated links in ' + changed + ' notes');
      }
      return true;
    } catch (error) {
      showNotice('Could not rename ' + note.name);
      return false;
    }
  }

  async function deleteCurrent() {
    const current = snapshotRef.current;
    const note = current.lastNote;
    try {
      await deleteNote(note.uri);
      removeFromIndex(note.uri);
      update({ files: current.files.filter(file => file.uri !== note.uri), lastNote: null });
      setScreen('list');
    } catch (error) {
      showNotice('Could not delete ' + note.name);
    }
  }

  if (!snapshot) {
    return null;
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]} onLayout={() => SplashScreen.hideAsync()}>
      <StatusBar style="light" />
      {screen === 'editor' && snapshot.lastNote ? (
        <Editor
          key={snapshot.lastNote.uri}
          note={snapshot.lastNote}
          files={snapshot.files}
          attachments={snapshot.attachments}
          folders={snapshot.folders}
          indexVersion={indexVersion}
          onSaved={handleSaved}
          onOpenLink={openLink}
          onOpenNote={openNote}
          onShowList={() => setScreen('list')}
          onRename={renameCurrent}
          onDelete={deleteCurrent}
          onMove={moveCurrent}
          onAddImage={addImage}
        />
      ) : (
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
          onPickVault={chooseVault}
        />
      )}
      {notice !== '' ? <Text style={styles.notice}>{notice}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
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
