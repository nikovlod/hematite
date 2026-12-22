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
import { LockScreen, PrivateSetup } from './src/PrivateScreens';
import { isUnlocked, keyFor, lock, lockGeneration, readSecrets, registerPrivate, unlock } from './src/lockbox';
import { isEmptyFolder, readHeader, writeHeader } from './src/privateVault';
import { keyFromPassword, keyFromRecoveryCode, withPassword } from './src/privateCrypto';
import { canUseBiometrics, disableBiometrics, enableBiometrics, keyFromBiometrics } from './src/biometrics';
import { hasPrivateVaultSupport } from './src/nativeSupport';
import * as FileSystem from 'expo-file-system/legacy';

const pushRecent = (list, path) => [path].concat(list.filter(item => item !== path)).slice(0, 20);
const remapPath = (list, from, to) => list.map(path => (path === from ? to : path));
const SNAPSHOT_DELAY_MS = 600;
const LOCK_AFTER_MS = 60 * 1000; // a private vault locks after this long away from the app
const emptyVaultState = () => ({ files: [], folders: [], attachments: [], lastNote: null, favorites: [], recent: [] });
const isPrivateVault = (snapshot, uri) => snapshot.vaults.some(vault => vault.uri === uri && vault.private);
const REBUILD_MESSAGE = 'Private vaults need a rebuilt app: run npm run android, or make a new dev build.';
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
  const [unlockedUri, setUnlockedUri] = useState(null);
  const [setup, setSetup] = useState(null); // the folder a new private vault is being made in
  const autoPrompt = useRef(true); // whether the lock screen asks for a fingerprint by itself
  const awaySince = useRef(null);
  const holdLock = useRef(false); // true while the image picker is open
  const lockRef = useRef(null);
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
    const startedAt = lockGeneration();
    try {
      const { notes: files, folders, attachments } = await listNotes(vaultUri);
      if (snapshotRef.current.vaultUri !== vaultUri || lockGeneration() !== startedAt) {
        return; // The user switched vaults or locked this one while the scan was running.
      }
      update({ files, folders, attachments });
      await buildIndex(files); // Background read so search and backlinks work.
      setIndexVersion(version => version + 1);
    } catch (error) {
      if (lockGeneration() !== startedAt) {
        return;
      }
      if (error.privateVault) {
        adoptPrivate(vaultUri);
        return;
      }
      showNotice('Could not read the vault folder. Choose it again.');
    }
  }

  function patchVault(uri, patch) {
    update({ vaults: snapshotRef.current.vaults.map(vault => (vault.uri === uri ? Object.assign({}, vault, patch) : vault)) });
  }

  // Removes everything that came out of the open vault from memory and the screen.
  function forgetContents() {
    clearIndex();
    shownNote.current = null;
    setJump(null);
    setSearchRequest(null);
    setSwitcherOpen(false);
    setNotice('');
    setScreen('list');
  }

  // A folder turned out to be a private vault (made on another phone, say): treat it as locked from now on.
  function adoptPrivate(uri) {
    registerPrivate(uri);
    patchVault(uri, { private: true });
    if (snapshotRef.current.vaultUri === uri) {
      forgetContents();
      update(emptyVaultState());
    }
  }

  function lockNow(promptForFingerprint) {
    if (!isUnlocked(snapshotRef.current.vaultUri)) {
      return;
    }
    autoPrompt.current = promptForFingerprint;
    persistNow(); // Encrypts favourites and recent notes while the key is still here.
    lock();
    forgetContents();
    update(emptyVaultState());
    setUnlockedUri(null);
  }
  lockRef.current = lockNow;

  function openVault(uri, key) {
    unlock(uri, key);
    update(readSecrets(snapshotRef.current, uri));
    setUnlockedUri(uri);
    setScreen('list');
    refreshVault(uri);
  }

  async function turnOnBiometrics(uri, id, key) {
    if (await enableBiometrics(id, key.slice())) {
      patchVault(uri, { biometric: true, id });
    }
  }

  async function unlockWithPassword(password, remember) {
    const uri = snapshotRef.current.vaultUri;
    const header = await readHeader(uri);
    if (!header) {
      throw new Error('the vault header is missing from the folder');
    }
    const key = await keyFromPassword(header, password);
    if (!key || snapshotRef.current.vaultUri !== uri) {
      return false;
    }
    patchVault(uri, { id: header.id });
    openVault(uri, key);
    if (remember) {
      await turnOnBiometrics(uri, header.id, key);
    }
    return true;
  }

  async function unlockWithBiometrics() {
    const uri = snapshotRef.current.vaultUri;
    const vault = snapshotRef.current.vaults.find(item => item.uri === uri);
    const header = await readHeader(uri);
    if (!header || header.id !== vault.id) {
      return false; // A different vault is in this folder now; the stored key is not for it.
    }
    const key = await keyFromBiometrics(vault.id);
    if (!key || snapshotRef.current.vaultUri !== uri) {
      return false;
    }
    openVault(uri, key);
    return true;
  }

  async function recoverVault(code, password) {
    const uri = snapshotRef.current.vaultUri;
    const header = await readHeader(uri);
    const key = header && await keyFromRecoveryCode(header, code);
    if (!key) {
      return false;
    }
    await writeHeader(uri, await withPassword(header, key, password));
    patchVault(uri, { id: header.id });
    openVault(uri, key);
    return true;
  }

  async function changePassword(currentPassword, password) {
    try {
      const uri = snapshotRef.current.vaultUri;
      const header = await readHeader(uri);
      const key = header && await keyFromPassword(header, currentPassword);
      if (!key) {
        return false;
      }
      await writeHeader(uri, await withPassword(header, key, password));
      return true;
    } catch (error) {
      showNotice('Could not change the password');
      return false;
    }
  }

  async function changeBiometrics(on) {
    const uri = snapshotRef.current.vaultUri;
    const header = await readHeader(uri);
    if (!header) {
      return;
    }
    if (!on) {
      await disableBiometrics(header.id);
      patchVault(uri, { biometric: false });
      return;
    }
    // The stored key has to come from somewhere, and only the unlocked vault has it.
    const key = keyFor(uri);
    if (key) {
      await turnOnBiometrics(uri, header.id, key);
    }
  }

  async function newPrivateVault() {
    if (!hasPrivateVaultSupport()) {
      showNotice(REBUILD_MESSAGE);
      return;
    }
    try {
      const uri = await pickVault();
      if (!uri) {
        return;
      }
      if (await readHeader(uri)) {
        openFolder(uri);
      } else if (await isEmptyFolder(uri)) {
        setSetup({ uri, name: vaultName(uri) });
      } else {
        showNotice('Choose an empty folder for a private vault');
      }
    } catch (error) {
      showNotice('Could not read that folder');
    }
  }

  async function finishSetup(keys, biometric) {
    const { uri, name } = setup;
    try {
      await writeHeader(uri, keys.header);
    } catch (error) {
      return false;
    }
    registerPrivate(uri);
    const vaults = snapshotRef.current.vaults.filter(vault => vault.uri !== uri).concat([{ uri, name, private: true, id: keys.header.id }]);
    update({ vaults });
    switchVault(uri);
    update(emptyVaultState());
    openVault(uri, keys.key);
    setSetup(null);
    if (biometric) {
      await turnOnBiometrics(uri, keys.header.id, keys.key);
    }
    return true;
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
      saved.vaults.filter(vault => vault.private).forEach(vault => registerPrivate(vault.uri));
      snapshotRef.current = saved;
      setSnapshot(saved);
      setScreen(saved.lastNote ? 'editor' : 'list');
      if (saved.vaultUri && !isPrivateVault(saved, saved.vaultUri)) {
        refreshVault(saved.vaultUri); // Runs in the background; the UI is already visible.
      }
    }
    boot();
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (setup) {
        setSetup(null);
        return true;
      }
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
  }, [screen, setup]);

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
        awaySince.current = awaySince.current || Date.now();
        return;
      }
      const since = awaySince.current;
      awaySince.current = null;
      if (since && !holdLock.current && Date.now() - since >= LOCK_AFTER_MS) {
        lockRef.current(true);
      }
    });
    return () => subscription.remove();
  }, []);

  // Screenshots and the recent-apps preview are blocked while private content can be on screen.
  const secure = Boolean(unlockedUri) || Boolean(setup);
  useEffect(() => {
    if (!hasPrivateVaultSupport()) {
      return;
    }
    const screenCapture = require('expo-screen-capture');
    (secure ? screenCapture.preventScreenCaptureAsync() : screenCapture.allowScreenCaptureAsync())
      .catch(error => console.warn('Hematite: screen protection', error));
  }, [secure]);

  function switchVault(uri) {
    const current = snapshotRef.current;
    if (uri === current.vaultUri) {
      setScreen('list');
      return;
    }
    const leavingPrivate = isPrivateVault(current, current.vaultUri);
    if (leavingPrivate) {
      lockNow(false);
      shownNote.current = null;
    }
    const latest = snapshotRef.current;
    const stash = Object.assign({}, latest.stash);
    if (latest.vaultUri && !leavingPrivate) {
      stash[latest.vaultUri] = { files: latest.files, folders: latest.folders, attachments: latest.attachments, lastNote: latest.lastNote, favorites: latest.favorites, recent: latest.recent };
    }
    const enteringPrivate = isPrivateVault(latest, uri);
    const target = Object.assign(emptyVaultState(), enteringPrivate ? {} : stash[uri] || {});
    if (enteringPrivate) {
      shownNote.current = null;
      autoPrompt.current = true;
    }
    clearIndex();
    update(Object.assign({ vaultUri: uri, stash }, target));
    setScreen('list');
    if (!enteringPrivate) {
      refreshVault(uri);
    }
  }

  async function addVault() {
    const uri = await pickVault();
    if (!uri) {
      return;
    }
    openFolder(uri);
  }

  async function openFolder(uri) {
    let header = null;
    try {
      header = await readHeader(uri);
    } catch (error) {
      showNotice('Could not read that folder');
      return;
    }
    if (header && !hasPrivateVaultSupport()) {
      showNotice(REBUILD_MESSAGE);
      return;
    }
    const current = snapshotRef.current;
    if (!current.vaults.some(vault => vault.uri === uri)) {
      update({ vaults: current.vaults.concat([{ uri, name: vaultName(uri) }]) });
    }
    if (header) {
      registerPrivate(uri);
      patchVault(uri, { private: true, id: header.id });
      if (snapshotRef.current.vaultUri === uri && !isUnlocked(uri)) {
        adoptPrivate(uri);
      }
    }
    switchVault(uri);
  }

  function removeVault(uri) {
    const current = snapshotRef.current;
    const removed = current.vaults.find(vault => vault.uri === uri);
    if (removed && removed.private) {
      if (removed.id && hasPrivateVaultSupport()) {
        disableBiometrics(removed.id);
      }
      if (uri === current.vaultUri) {
        lockNow(false);
      }
    }
    const latest = snapshotRef.current;
    const vaults = latest.vaults.filter(vault => vault.uri !== uri);
    const stash = Object.assign({}, latest.stash);
    delete stash[uri];
    const secrets = Object.assign({}, latest.secrets);
    delete secrets[uri];
    update({ vaults, stash, secrets });
    if (uri !== latest.vaultUri) {
      return;
    }
    forgetContents();
    const next = vaults[0];
    const saved = next && !next.private ? stash[next.uri] : null;
    const target = Object.assign(emptyVaultState(), saved || {});
    update(Object.assign({ vaultUri: next ? next.uri : null }, target));
    if (next && !next.private) {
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
      showNotice(/too long/.test(error.message) ? error.message : 'Could not create ' + name);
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
    let picked = null;
    try {
      holdLock.current = true; // Choosing a picture takes the app to the background.
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.8 });
      holdLock.current = false;
      picked = result.canceled ? null : result.assets[0].uri;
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
    } finally {
      holdLock.current = false;
      // The picker leaves an unencrypted copy in the app's cache.
      if (picked && isPrivateVault(current, current.vaultUri)) {
        FileSystem.deleteAsync(picked, { idempotent: true }).catch(error => console.warn('Hematite: could not remove the copy', error));
      }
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
      showNotice(/too long/.test(error.message) ? error.message : 'Could not rename ' + note.name);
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

  const frame = [styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }];
  const noticeText = notice !== '' ? <Text style={styles.notice}>{notice}</Text> : null;
  const vault = snapshot.vaults.find(item => item.uri === snapshot.vaultUri);
  const privateOpen = Boolean(vault && vault.private && unlockedUri === vault.uri);

  if (setup) {
    return (
      <View style={frame}>
        <StatusBar style="light" />
        <PrivateSetup name={setup.name} canBiometric={canUseBiometrics()} onFinish={finishSetup} onCancel={() => setSetup(null)} />
        {noticeText}
      </View>
    );
  }
  if (vault && vault.private && !privateOpen) {
    return (
      <View style={frame}>
        <StatusBar style="light" />
        {hasPrivateVaultSupport() ? (
          <LockScreen
            key={vault.uri}
            name={vault.name}
            canBiometric={canUseBiometrics()}
            biometricOn={Boolean(vault.biometric)}
            autoPrompt={autoPrompt.current}
            onPassword={unlockWithPassword}
            onBiometric={unlockWithBiometrics}
            onRecover={recoverVault}
            vaults={snapshot.vaults}
            vaultUri={vault.uri}
            onSwitchVault={switchVault}
            onRemoveVault={removeVault}
            onAddVault={addVault}
          />
        ) : (
          <View style={styles.fill}>
            <Text style={styles.notice}>{REBUILD_MESSAGE}</Text>
          </View>
        )}
        {noticeText}
      </View>
    );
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
    <View style={frame}>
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
          security={privateOpen ? {
            canBiometric: canUseBiometrics(),
            biometricOn: Boolean(vault.biometric),
            onBiometricChange: changeBiometrics,
            onChangePassword: changePassword,
            onLock: () => lockNow(false)
          } : null}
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
          onNewPrivate={newPrivateVault}
          onLock={privateOpen ? () => lockNow(false) : null}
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
      {noticeText}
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
