import React, { useMemo, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from './theme';
import { compareText } from './sorting';

const BOUNDARY = ' -_/.';

// How well a query matches some text. Letters may be spread out ("hmpg" matches "home page"),
// but a straight match, a match at the start, and matches at word starts score higher. -1 means no match.
function score(query, text) {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t === q) return 1000;
  const at = t.indexOf(q);
  if (at !== -1) return 500 - at + (at === 0 ? 100 : 0) + (at === 0 || BOUNDARY.includes(t[at - 1]) ? 50 : 0);
  let from = 0;
  let total = 0;
  let run = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, from);
    if (found === -1) return -1;
    run = found === from ? run + 1 : 0;
    total += 1 + run * 2 + (found === 0 || BOUNDARY.includes(t[found - 1]) ? 3 : 0) - (found - from) * 0.1;
    from = found + 1;
  }
  return total;
}

function rank(files, query, favorites, recent) {
  const byPath = new Map(files.map(file => [file.path, file]));
  if (query.trim() === '') {
    const starred = favorites.map(path => byPath.get(path)).filter(Boolean);
    const lately = recent.map(path => byPath.get(path)).filter(file => file && !favorites.includes(file.path));
    return starred.concat(lately).slice(0, 40);
  }
  const needle = query.trim();
  const scored = [];
  files.forEach(file => {
    const best = Math.max(score(needle, file.name) * 2, score(needle, file.path));
    if (best < 0) return;
    const boost = (favorites.includes(file.path) ? 30 : 0) + Math.max(0, 15 - recent.indexOf(file.path));
    scored.push({ file, value: best + (recent.indexOf(file.path) >= 0 ? boost : boost - 15) });
  });
  return scored.sort((a, b) => b.value - a.value || compareText(a.file.name, b.file.name)).slice(0, 40).map(entry => entry.file);
}

/**
 * Jump to any note by typing a few letters. With nothing typed it lists favourites and recent notes.
 */
export default function QuickSwitcher({ files, favorites, recent, onChoose, onCreate, onFavorite, onClose }) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const results = useMemo(() => rank(files, query, favorites, recent), [files, query, favorites, recent]);
  const typed = query.trim();
  // New notes go in the vault root, so only a root note with that name blocks creating one.
  const exact = files.some(file => file.path.toLowerCase() === typed.toLowerCase() + '.md');

  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom }]} behavior="padding">
        <View style={styles.bar}>
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => (results[0] ? onChoose(results[0]) : typed && onCreate(typed))}
            placeholder="Jump to a note…"
            placeholderTextColor={colors.muted}
            autoFocus
            autoCorrect={false}
            returnKeyType="go"
            selectionColor={colors.accent}
          />
          <Pressable onPress={onClose} hitSlop={10}><Text style={styles.cancel}>Cancel</Text></Pressable>
        </View>
        <FlatList
          data={results}
          keyExtractor={file => file.uri}
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews={false}
          ListHeaderComponent={typed === '' && results.length > 0 ? <Text style={styles.label}>Favourites and recent</Text> : null}
          ListEmptyComponent={typed === '' ? <Text style={styles.empty}>Type to find a note. Notes you open or star will appear here.</Text> : null}
          ListFooterComponent={typed !== '' && !exact ? (
            <Pressable style={styles.row} onPress={() => onCreate(typed)}>
              <Text style={styles.create}>Create “{typed}”</Text>
            </Pressable>
          ) : null}
          renderItem={({ item }) => (
            <Pressable style={styles.row} android_ripple={{ color: colors.border }} onPress={() => onChoose(item)}>
              <View style={styles.names}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                {item.path.includes('/') ? <Text style={styles.path} numberOfLines={1}>{item.path}</Text> : null}
              </View>
              <Pressable hitSlop={10} onPress={() => onFavorite([item.path], !favorites.includes(item.path))}>
                <Text style={[styles.star, favorites.includes(item.path) && styles.starOn]}>{favorites.includes(item.path) ? '★' : '☆'}</Text>
              </Pressable>
            </Pressable>
          )}
        />
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingBottom: 8 },
  input: { flex: 1, height: 46, paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.surface, color: colors.text, fontSize: 17 },
  cancel: { color: colors.accent, fontSize: 16 },
  label: { color: colors.muted, fontSize: 13, paddingHorizontal: 18, paddingVertical: 8 },
  empty: { color: colors.muted, padding: 24, textAlign: 'center', lineHeight: 22 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 18, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  names: { flex: 1, paddingVertical: 8 },
  name: { color: colors.text, fontSize: 17 },
  path: { color: colors.muted, fontSize: 13, marginTop: 2 },
  star: { color: colors.muted, fontSize: 22, paddingLeft: 12 },
  starOn: { color: '#E0B84D' },
  create: { color: colors.accent, fontSize: 17 }
});
