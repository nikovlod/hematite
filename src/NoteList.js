import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { listTags, searchTag, searchVault } from './notesIndex';
import { colors } from './theme';
import { byName, byPath } from './sorting';

const ROW_HEIGHT = 54;

function parentOf(path) {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

function buildRows(files, folders, expanded) {
  const byParent = new Map();
  function bucket(parent) {
    if (!byParent.has(parent)) {
      byParent.set(parent, { folders: [], notes: [] });
    }
    return byParent.get(parent);
  }
  folders.forEach(folder => bucket(parentOf(folder.path)).folders.push(folder));
  files.forEach(file => bucket(parentOf(file.path)).notes.push(file));

  const rows = [];
  function walk(parent, depth) {
    const children = byParent.get(parent);
    if (!children) {
      return;
    }
    children.folders.sort(byName);
    children.folders.forEach(folder => {
      const open = expanded.has(folder.path);
      rows.push({ key: folder.uri, kind: 'folder', depth, item: folder, open });
      if (open) {
        walk(folder.path, depth + 1);
      }
    });
    children.notes.forEach(file => rows.push({ key: file.uri, kind: 'note', depth, item: file }));
  }
  walk('', 0);
  return rows;
}

export default function NoteList({ files, folders, indexVersion, hasVault, onOpen, onNew, onNewFolder, onDeleteFolder, onDaily, onPickVault, vaults, vaultUri, onSwitchVault, onRemoveVault, onSettings, searchRequest, onSearchHandled, onMoveNotes, onDeleteNotes, activePath, favorites, onFavorite, onSwitcher, onRenameFolder, onMoveFolder, onNewPrivate, onLock }) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState('files');
  const [expanded, setExpanded] = useState(() => new Set());
  const [folderPrompt, setFolderPrompt] = useState(null);
  const [folderName, setFolderName] = useState('');
  const [showVaults, setShowVaults] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [moving, setMoving] = useState(false);
  const listRef = useRef(null);
  const scrolledRef = useRef(false);
  const [folderMenu, setFolderMenu] = useState(null);
  const [renamePrompt, setRenamePrompt] = useState(null);
  const [moveFolderFor, setMoveFolderFor] = useState(null);

  // Another screen can ask for a search, for example when a #tag is tapped inside a note.
  useEffect(() => {
    if (searchRequest) {
      setQuery(searchRequest.text);
      setView('files');
      onSearchHandled();
    }
  }, [searchRequest]);

  const needle = useDeferredValue(query.trim().toLowerCase());

  const rows = useMemo(() => {
    if (needle === '' && view === 'favourites') {
      return favorites
        .map(path => files.find(file => file.path === path))
        .filter(Boolean)
        .map(file => ({ key: file.uri, kind: 'result', depth: 0, item: file }));
    }
    if (needle === '') {
      return buildRows(files, folders, expanded);
    }
    if (needle.startsWith('#')) {
      const hits = searchTag(needle.slice(1));
      return files.filter(file => hits.has(file.uri)).map(file => ({ key: file.uri, kind: 'result', depth: 0, item: file }));
    }
    const out = [];
    searchVault(needle, files).forEach(result => {
      out.push({ key: result.file.uri, kind: 'result', depth: 0, item: result.file });
      result.snippets.forEach(snippet => {
        out.push({ key: result.file.uri + ':' + snippet.line, kind: 'match', depth: 0, item: result.file, snippet });
      });
    });
    return out;
  }, [files, folders, expanded, needle, indexVersion, favorites, view]);

  const tags = useMemo(() => (view === 'tags' ? listTags() : []), [view, indexVersion]);

  // Opens the folders that contain the note you are working in, so it is easy to find in the tree.
  useEffect(() => {
    if (!activePath || !activePath.includes('/')) {
      return;
    }
    setExpanded(previous => {
      const next = new Set(previous);
      let folder = '';
      activePath.split('/').slice(0, -1).forEach(part => {
        folder = folder ? folder + '/' + part : part;
        next.add(folder);
      });
      return next;
    });
  }, [activePath]);

  // Once the folders are open, scroll the active note into view (once per visit). The list can change in the
  // meantime, for example when a tag search replaces the tree, so the position is checked again before scrolling.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    if (scrolledRef.current || needle !== '' || !activePath) {
      return undefined;
    }
    const index = rows.findIndex(row => row.kind === 'note' && !row.fav && row.item.path === activePath);
    if (index < 0) {
      return undefined;
    }
    const timer = setTimeout(() => {
      scrolledRef.current = true;
      if (listRef.current && index < rowsRef.current.length) {
        try {
          listRef.current.scrollToIndex({ index, viewPosition: 0.35, animated: false });
        } catch (error) {
          console.warn('Hematite: skipped scrolling to the open note', error);
        }
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [rows, needle, activePath]);

  function expand(folder) {
    setExpanded(previous => new Set(previous).add(folder.path));
  }

  function toggle(folder) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(folder.path)) {
        next.delete(folder.path);
      } else {
        next.add(folder.path);
      }
      return next;
    });
  }

  function openFolderMenu(folder) {
    setFolderMenu(folder);
  }

  function confirmDeleteFolder(folder) {
    const count = files.filter(file => file.path.startsWith(folder.path + '/')).length;
    Alert.alert('Delete folder', 'Delete "' + folder.name + '" and its ' + count + ' notes? This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => onDeleteFolder(folder) }
    ]);
  }

  function confirmRemoveVault(vault) {
    Alert.alert('Remove vault', 'Remove "' + vault.name + '" from Hematite? Your files are not deleted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => { setShowVaults(false); onRemoveVault(vault.uri); } }
    ]);
  }

  // Press and hold a note to start selecting; tap more notes, then move or delete them together.
  function beginSelect(uri) {
    setSelected(new Set([uri]));
    setMoving(false);
  }

  function toggleSelect(uri) {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(uri)) {
        next.delete(uri);
      } else {
        next.add(uri);
      }
      return next;
    });
  }

  function clearSelect() {
    setSelected(new Set());
    setMoving(false);
  }

  function selectAll() {
    setSelected(new Set(rows.filter(row => row.kind !== 'folder' && row.kind !== 'header').map(row => row.item.uri)));
  }

  function favoriteSelected() {
    const paths = files.filter(file => selected.has(file.uri)).map(file => file.path);
    onFavorite(paths, !paths.every(path => favorites.includes(path)));
    clearSelect();
  }

  function moveSelected(destination) {
    onMoveNotes(Array.from(selected), destination);
    clearSelect();
  }

  function confirmDeleteSelected() {
    const uris = Array.from(selected);
    Alert.alert('Delete notes', 'Delete ' + uris.length + (uris.length === 1 ? ' note' : ' notes') + '? This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { onDeleteNotes(uris); clearSelect(); } }
    ]);
  }

  function submitFolder() {
    const { parent } = folderPrompt;
    onNewFolder(parent, folderName.trim());
    if (parent) {
      expand(parent);
    }
    setFolderPrompt(null);
    setFolderName('');
  }

  if (!hasVault) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Choose your vault folder</Text>
        <Text style={styles.emptyBody}>Pick a normal folder such as Documents/Vault. Hematite reads and writes plain markdown files there, so you can sync it with git yourself.</Text>
        <Pressable style={styles.primary} onPress={onPickVault}>
          <Text style={styles.primaryText}>Open vault folder</Text>
        </Pressable>
        <Pressable onPress={onNewPrivate}><Text style={styles.vaultAdd}>Create a private vault</Text></Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {selected.size > 0 ? (
        <View>
          <View style={styles.selectBar}>
            <Text style={styles.selectCount}>{selected.size} selected</Text>
            <Pressable onPress={selectAll} hitSlop={8}><Text style={styles.settingsLink}>All</Text></Pressable>
            <Pressable onPress={() => setMoving(!moving)} hitSlop={8}><Text style={styles.settingsLink}>Move</Text></Pressable>
            <Pressable onPress={favoriteSelected} hitSlop={8}><Text style={styles.settingsLink}>★</Text></Pressable>
            <Pressable onPress={confirmDeleteSelected} hitSlop={8}><Text style={styles.deleteLink}>Delete</Text></Pressable>
            <Pressable onPress={clearSelect} hitSlop={8}><Text style={styles.settingsLink}>✕</Text></Pressable>
          </View>
          {moving ? (
            <ScrollView style={styles.destinations}>
              <Pressable onPress={() => moveSelected(null)}><Text style={styles.destItem}>Vault root</Text></Pressable>
              {folders.slice().sort(byPath).map(folder => (
                <Pressable key={folder.uri} onPress={() => moveSelected(folder)}>
                  <Text style={styles.destItem}>{folder.path}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : (
      <View style={styles.topRow}>
        <Pressable onPress={() => setShowVaults(!showVaults)} hitSlop={8}>
          <Text style={styles.vaultTitle} numberOfLines={1}>{((vaults.find(vault => vault.uri === vaultUri)) || { name: 'Vault' }).name} ▾</Text>
        </Pressable>
        <Pressable onPress={onSettings} hitSlop={8}><Text style={styles.settingsLink}>Settings</Text></Pressable>
      </View>
      )}
      {showVaults ? (
        <View style={styles.vaultPanel}>
          {vaults.map(vault => (
            <Pressable key={vault.uri} onPress={() => { setShowVaults(false); onSwitchVault(vault.uri); }} onLongPress={() => confirmRemoveVault(vault)}>
              <Text style={[styles.vaultItem, vault.uri === vaultUri && styles.vaultActive]}>{vault.name}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { setShowVaults(false); onPickVault(); }}>
            <Text style={styles.vaultAdd}>+ Add vault…</Text>
          </Pressable>
          <Pressable onPress={() => { setShowVaults(false); onNewPrivate(); }}>
            <Text style={styles.vaultAdd}>+ New private vault…</Text>
          </Pressable>
          {onLock ? (
            <Pressable onPress={() => { setShowVaults(false); onLock(); }}>
              <Text style={styles.vaultAdd}>🔒 Lock this vault</Text>
            </Pressable>
          ) : null}
          <Text style={styles.vaultHint}>Long-press a vault to remove it from Hematite.</Text>
        </View>
      ) : null}
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search names, text, or #tags"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
      />
      <View style={styles.chips}>
        <Pressable style={styles.chip} onPress={onSwitcher}><Text style={styles.chipText}>Jump to…</Text></Pressable>
        <Pressable style={styles.chip} onPress={() => onNew(null)}><Text style={styles.chipText}>New note</Text></Pressable>
        <Pressable style={styles.chip} onPress={() => setFolderPrompt({ parent: null })}><Text style={styles.chipText}>New folder</Text></Pressable>
        <Pressable style={styles.chip} onPress={onDaily}><Text style={styles.chipText}>Today</Text></Pressable>
        <Pressable style={styles.chip} onPress={() => setView(view === 'favourites' ? 'files' : 'favourites')}>
          <Text style={styles.chipText}>{view === 'favourites' ? 'Files' : '★ Favourites'}</Text>
        </Pressable>
        <Pressable style={styles.chip} onPress={() => setView(view === 'tags' ? 'files' : 'tags')}>
          <Text style={styles.chipText}>{view === 'tags' ? 'Files' : 'Tags'}</Text>
        </Pressable>
      </View>
      {folderPrompt ? (
        <TextInput
          style={styles.search}
          value={folderName}
          onChangeText={setFolderName}
          onSubmitEditing={submitFolder}
          placeholder={'New folder name' + (folderPrompt.parent ? ' in ' + folderPrompt.parent.name : '')}
          placeholderTextColor={colors.muted}
          autoFocus
          returnKeyType="done"
        />
      ) : null}
      {renamePrompt ? (
        <TextInput
          style={styles.search}
          value={renamePrompt.name}
          onChangeText={name => setRenamePrompt(Object.assign({}, renamePrompt, { name }))}
          onSubmitEditing={() => { onRenameFolder(renamePrompt.folder, renamePrompt.name.trim()); setRenamePrompt(null); }}
          placeholder="Folder name"
          placeholderTextColor={colors.muted}
          autoFocus
          selectTextOnFocus
          returnKeyType="done"
        />
      ) : null}
      {view === 'tags' && needle === '' ? (
        <FlatList
          data={tags}
          removeClippedSubviews={false}
          keyExtractor={entry => entry[0]}
          ListEmptyComponent={<Text style={styles.none}>No tags yet. Add #tags to your notes.</Text>}
          renderItem={({ item }) => (
            <Pressable style={styles.row} android_ripple={{ color: colors.border }} onPress={() => { setQuery('#' + item[0]); setView('files'); }}>
              <Text style={styles.tag}>#{item[0]}  <Text style={styles.path}>{item[1]}</Text></Text>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          ref={listRef}
          onScrollToIndexFailed={() => {}}
          data={rows}
          keyExtractor={row => row.key}
          initialNumToRender={20}
          removeClippedSubviews={false}
          extraData={selected}
          getItemLayout={needle === '' ? (data, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index }) : undefined}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={styles.none}>{needle === '' ? (view === 'favourites' ? 'No favourites yet. Open a note, tap ⋯, then choose Favourite.' : 'This vault has no notes yet.') : 'No notes match.'}</Text>}
          renderItem={({ item: row }) => (
            row.kind === 'header' ? (
              <View style={styles.row}><Text style={styles.sectionLabel}>{row.label}</Text></View>
            ) : row.kind === 'folder' ? (
              <Pressable
                style={[styles.row, { paddingLeft: 16 + row.depth * 18 }]}
                android_ripple={{ color: colors.border }}
                onPress={() => toggle(row.item)}
                onLongPress={() => openFolderMenu(row.item)}
              >
                <Text style={styles.folder}>{row.open ? '▾  ' : '▸  '}{row.item.name}</Text>
              </Pressable>
            ) : (
              <Pressable
                style={[styles.row, { paddingLeft: 16 + row.depth * 18 }, row.kind === 'match' && styles.matchRow, selected.has(row.item.uri) && styles.selectedRow, row.kind !== 'match' && row.item.path === activePath && styles.activeRow]}
                android_ripple={{ color: colors.border }}
                onPress={() => (selected.size > 0 ? toggleSelect(row.item.uri) : onOpen(row.item, row.kind === 'match' ? row.snippet : undefined))}
                onLongPress={() => beginSelect(row.item.uri)}
              >
                {row.kind === 'match' ? (
                  <Text style={styles.snippet} numberOfLines={2}>
                    {row.snippet.before}<Text style={styles.hit}>{row.snippet.match}</Text>{row.snippet.after}
                  </Text>
                ) : (
                  <>
                    <Text style={[styles.name, row.item.path === activePath && styles.activeName]} numberOfLines={1}>{selected.has(row.item.uri) ? '✓  ' : ''}{row.item.name}</Text>
                    {row.kind === 'result' ? <Text style={styles.path} numberOfLines={1}>{row.item.path}</Text> : null}
                  </>
                )}
              </Pressable>
            )
          )}
        />
      )}
      {folderMenu ? (
        <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={() => setFolderMenu(null)}>
          <Pressable style={styles.sheetBackdrop} onPress={() => setFolderMenu(null)}>
            <View style={styles.sheet}>
              <Text style={styles.sheetTitle} numberOfLines={1}>{folderMenu.name}</Text>
              {[
                ['New note here', () => { expand(folderMenu); onNew(folderMenu); }],
                ['New folder here', () => setFolderPrompt({ parent: folderMenu })],
                ['Rename', () => setRenamePrompt({ folder: folderMenu, name: folderMenu.name })],
                ['Move to…', () => setMoveFolderFor(folderMenu)],
                ['Delete folder', () => confirmDeleteFolder(folderMenu), true]
              ].map(([label, run, danger]) => (
                <Pressable key={label} style={styles.sheetRow} onPress={() => { setFolderMenu(null); run(); }}>
                  <Text style={[styles.sheetText, danger && styles.sheetDanger]}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </Pressable>
        </Modal>
      ) : null}
      {moveFolderFor ? (
        <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={() => setMoveFolderFor(null)}>
          <Pressable style={styles.sheetBackdrop} onPress={() => setMoveFolderFor(null)}>
            <View style={styles.sheet}>
              <Text style={styles.sheetTitle} numberOfLines={1}>Move “{moveFolderFor.name}” to</Text>
              <ScrollView style={styles.sheetList}>
                {[null].concat(folders.filter(item => item.path !== moveFolderFor.path && !item.path.startsWith(moveFolderFor.path + '/')).sort(byPath)).map(destination => (
                  <Pressable key={destination ? destination.uri : 'root'} style={styles.sheetRow} onPress={() => { onMoveFolder(moveFolderFor, destination); setMoveFolderFor(null); }}>
                    <Text style={styles.sheetText}>{destination ? destination.path : 'Vault root'}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  search: {
    height: 42, borderRadius: 8, paddingHorizontal: 12, marginHorizontal: 12, marginTop: 12,
    backgroundColor: colors.surface, color: colors.text, fontSize: 16
  },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 14 },
  vaultTitle: { color: colors.text, fontSize: 20, fontWeight: '700', maxWidth: 240 },
  settingsLink: { color: colors.accent, fontSize: 16 },
  vaultPanel: { margin: 12, marginBottom: 0, padding: 12, gap: 4, borderRadius: 10, backgroundColor: colors.surface },
  vaultItem: { color: colors.text, fontSize: 16, paddingVertical: 8 },
  vaultActive: { color: colors.accent, fontWeight: '700' },
  vaultAdd: { color: colors.accent, fontSize: 16, paddingVertical: 8 },
  vaultHint: { color: colors.muted, fontSize: 13, paddingTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 12 },
  sectionLabel: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 28 },
  sheet: { borderRadius: 14, backgroundColor: colors.surface, paddingVertical: 8 },
  sheetTitle: { color: colors.muted, fontSize: 14, paddingHorizontal: 18, paddingVertical: 10 },
  sheetRow: { paddingVertical: 14, paddingHorizontal: 18 },
  sheetText: { color: colors.text, fontSize: 17 },
  sheetDanger: { color: colors.streak },
  sheetList: { maxHeight: 360 },
  chip: { height: 34, paddingHorizontal: 12, borderRadius: 17, justifyContent: 'center', backgroundColor: colors.surface },
  chipText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  primary: { height: 42, paddingHorizontal: 14, borderRadius: 8, justifyContent: 'center', alignSelf: 'flex-start', backgroundColor: colors.accent },
  primaryText: { color: colors.background, fontWeight: '600', fontSize: 15 },
  row: { height: ROW_HEIGHT, paddingHorizontal: 16, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  name: { color: colors.text, fontSize: 17 },
  folder: { color: colors.accent, fontSize: 17, fontWeight: '600' },
  tag: { color: '#9DB89A', fontSize: 17 },
  path: { color: colors.muted, fontSize: 13, marginTop: 2 },
  selectBar: { flexDirection: 'row', alignItems: 'center', gap: 20, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  selectCount: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '700' },
  deleteLink: { color: colors.streak, fontSize: 16 },
  selectedRow: { backgroundColor: '#2A3644' },
  activeRow: { backgroundColor: '#1D2631' },
  activeName: { color: colors.accent, fontWeight: '600' },
  destinations: { maxHeight: 260, margin: 12, marginBottom: 0, padding: 8, borderRadius: 10, backgroundColor: colors.surface },
  destItem: { color: colors.text, fontSize: 16, paddingVertical: 9, paddingHorizontal: 8 },
  matchRow: { height: 'auto', minHeight: 48, paddingVertical: 8, paddingLeft: 32 },
  snippet: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  hit: { color: colors.accent, fontWeight: '700' },
  none: { color: colors.muted, padding: 16 },
  empty: { flex: 1, justifyContent: 'center', padding: 28, gap: 14 },
  emptyTitle: { color: colors.text, fontSize: 22, fontWeight: '600' },
  emptyBody: { color: colors.muted, fontSize: 16, lineHeight: 23 }
});
