import React, { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { listTags, searchContent, searchTag } from './notesIndex';
import { colors } from './theme';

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
    children.folders.sort((a, b) => a.name.localeCompare(b.name));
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

export default function NoteList({ files, folders, indexVersion, hasVault, onOpen, onNew, onNewFolder, onDeleteFolder, onDaily, onPickVault }) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState('files');
  const [expanded, setExpanded] = useState(() => new Set());
  const [folderPrompt, setFolderPrompt] = useState(null);
  const [folderName, setFolderName] = useState('');

  const needle = query.trim().toLowerCase();

  const rows = useMemo(() => {
    if (needle === '') {
      return buildRows(files, folders, expanded);
    }
    let matches;
    if (needle.startsWith('#')) {
      const hits = searchTag(needle.slice(1));
      matches = files.filter(file => hits.has(file.uri));
    } else {
      const contentHits = needle.length >= 3 ? searchContent(needle) : new Set();
      matches = files.filter(file => file.path.toLowerCase().includes(needle) || contentHits.has(file.uri));
    }
    return matches.map(file => ({ key: file.uri, kind: 'result', depth: 0, item: file }));
  }, [files, folders, expanded, needle, indexVersion]);

  const tags = useMemo(() => (view === 'tags' ? listTags() : []), [view, indexVersion]);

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
    Alert.alert(folder.name, undefined, [
      { text: 'New note here', onPress: () => { expand(folder); onNew(folder); } },
      { text: 'New folder here', onPress: () => setFolderPrompt({ parent: folder }) },
      { text: 'Delete folder', style: 'destructive', onPress: () => confirmDeleteFolder(folder) }
    ], { cancelable: true });
  }

  function confirmDeleteFolder(folder) {
    const count = files.filter(file => file.path.startsWith(folder.path + '/')).length;
    Alert.alert('Delete folder', 'Delete "' + folder.name + '" and its ' + count + ' notes? This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => onDeleteFolder(folder) }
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
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search names, text, or #tags"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
      />
      <View style={styles.chips}>
        <Pressable style={styles.chip} onPress={() => onNew(null)}><Text style={styles.chipText}>New note</Text></Pressable>
        <Pressable style={styles.chip} onPress={() => setFolderPrompt({ parent: null })}><Text style={styles.chipText}>New folder</Text></Pressable>
        <Pressable style={styles.chip} onPress={onDaily}><Text style={styles.chipText}>Today</Text></Pressable>
        <Pressable style={styles.chip} onPress={() => setView(view === 'files' ? 'tags' : 'files')}>
          <Text style={styles.chipText}>{view === 'files' ? 'Tags' : 'Files'}</Text>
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
      {view === 'tags' && needle === '' ? (
        <FlatList
          data={tags}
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
          data={rows}
          keyExtractor={row => row.key}
          initialNumToRender={20}
          getItemLayout={(data, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={styles.none}>{needle === '' ? 'This vault has no notes yet.' : 'No notes match.'}</Text>}
          renderItem={({ item: row }) => (
            row.kind === 'folder' ? (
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
                style={[styles.row, { paddingLeft: 16 + row.depth * 18 }]}
                android_ripple={{ color: colors.border }}
                onPress={() => onOpen(row.item)}
              >
                <Text style={styles.name} numberOfLines={1}>{row.item.name}</Text>
                {row.kind === 'result' ? <Text style={styles.path} numberOfLines={1}>{row.item.path}</Text> : null}
              </Pressable>
            )
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  search: {
    height: 42, borderRadius: 8, paddingHorizontal: 12, marginHorizontal: 12, marginTop: 12,
    backgroundColor: colors.surface, color: colors.text, fontSize: 16
  },
  chips: { flexDirection: 'row', gap: 8, padding: 12 },
  chip: { height: 34, paddingHorizontal: 12, borderRadius: 17, justifyContent: 'center', backgroundColor: colors.surface },
  chipText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  primary: { height: 42, paddingHorizontal: 14, borderRadius: 8, justifyContent: 'center', alignSelf: 'flex-start', backgroundColor: colors.accent },
  primaryText: { color: colors.background, fontWeight: '600', fontSize: 15 },
  row: { height: ROW_HEIGHT, paddingHorizontal: 16, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  name: { color: colors.text, fontSize: 17 },
  folder: { color: colors.accent, fontSize: 17, fontWeight: '600' },
  tag: { color: '#9DB89A', fontSize: 17 },
  path: { color: colors.muted, fontSize: 13, marginTop: 2 },
  none: { color: colors.muted, padding: 16 },
  empty: { flex: 1, justifyContent: 'center', padding: 28, gap: 14 },
  emptyTitle: { color: colors.text, fontSize: 22, fontWeight: '600' },
  emptyBody: { color: colors.muted, fontSize: 16, lineHeight: 23 }
});
