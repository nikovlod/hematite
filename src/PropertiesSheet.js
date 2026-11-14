import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { blankProperty, changeKind, parseProperties, serializeProperties } from './properties';
import { colors } from './theme';

const KINDS = [['text', 'Text'], ['list', 'List'], ['bool', 'Yes/No']];

function Suggestions({ items, onPick }) {
  if (items.length === 0) return null;
  return (
    <View style={styles.chipRow}>
      {items.map(item => (
        <Pressable key={item} style={styles.suggestion} onPress={() => onPick(item)}>
          <Text style={styles.suggestionText}>{item}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function ListEditor({ items, suggestions, stripHash, onChange }) {
  const [draft, setDraft] = useState('');
  const add = value => {
    const clean = (stripHash ? value.replace(/^#/, '') : value).trim();
    if (clean && !items.includes(clean)) onChange(items.concat([clean]));
    setDraft('');
  };
  const needle = draft.toLowerCase();
  const matches = suggestions.filter(item => !items.includes(item) && item.toLowerCase().includes(needle)).slice(0, 8);
  return (
    <View style={styles.stack}>
      <View style={styles.chipRow}>
        {items.map(item => (
          <Pressable key={item} style={styles.chip} onPress={() => onChange(items.filter(other => other !== item))}>
            <Text style={styles.chipText}>{item}  ✕</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        style={styles.input}
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={() => add(draft)}
        placeholder="Add an item and press Enter"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        selectionColor={colors.accent}
      />
      <Suggestions items={matches} onPick={add} />
    </View>
  );
}

function TextEditor({ value, suggestions, onChange }) {
  const needle = value.toLowerCase();
  const matches = suggestions.filter(item => item !== value && item.toLowerCase().startsWith(needle)).slice(0, 6);
  return (
    <View style={styles.stack}>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChange}
        placeholder="Value"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        selectionColor={colors.accent}
      />
      <Suggestions items={matches} onPick={onChange} />
    </View>
  );
}

/**
 * A form for a note's properties. Nothing changes in the note until Done is pressed.
 */
export default function PropertiesSheet({ text, vocab, onApply, onClose }) {
  const insets = useSafeAreaInsets();
  const [props, setProps] = useState(() => parseProperties(text));
  const patch = (index, change) => setProps(previous => previous.map((prop, i) => (i === index ? Object.assign({}, prop, change, { dirty: true }) : prop)));
  const remove = index => setProps(previous => previous.filter((prop, i) => i !== index));
  const used = new Set(props.map(prop => prop.key.toLowerCase()));
  const suggestedKeys = vocab.keys.filter(key => !used.has(key.toLowerCase())).slice(0, 10);

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom }]} behavior="padding">
        <View style={styles.bar}>
          <Pressable onPress={onClose} hitSlop={8}><Text style={styles.link}>Cancel</Text></Pressable>
          <Text style={styles.title}>Properties</Text>
          <Pressable onPress={() => onApply(serializeProperties(props))} hitSlop={8}><Text style={styles.link}>Done</Text></Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          {props.length === 0 ? <Text style={styles.hint}>This note has no properties yet. Add one below.</Text> : null}
          {props.map((prop, index) => (
            <View key={index} style={styles.card}>
              <View style={styles.cardTop}>
                {prop.kind === 'raw' ? (
                  <Text style={styles.keyText}>{prop.key || 'Other lines'}</Text>
                ) : (
                  <TextInput
                    style={styles.keyInput}
                    value={prop.key}
                    onChangeText={value => patch(index, { key: value })}
                    placeholder="name"
                    placeholderTextColor={colors.muted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    selectionColor={colors.accent}
                  />
                )}
                <Pressable onPress={() => remove(index)} hitSlop={8}><Text style={styles.remove}>✕</Text></Pressable>
              </View>
              {prop.kind === 'raw' ? (
                <Text style={styles.hint}>This value has several lines or nested parts. Edit it as text in the note.</Text>
              ) : (
                <View style={styles.kindRow}>
                  {KINDS.map(([kind, label]) => (
                    <Pressable key={kind} style={[styles.kind, prop.kind === kind && styles.kindOn]} onPress={() => patch(index, changeKind(prop, kind))}>
                      <Text style={[styles.kindText, prop.kind === kind && styles.kindTextOn]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {prop.kind === 'text' ? <TextEditor value={prop.value} suggestions={vocab.values[prop.key] || []} onChange={value => patch(index, { value })} /> : null}
              {prop.kind === 'list' ? (
                <ListEditor
                  items={prop.value}
                  suggestions={/^tags?$/i.test(prop.key) ? vocab.tags : (vocab.values[prop.key] || [])}
                  stripHash={/^tags?$/i.test(prop.key)}
                  onChange={value => patch(index, { value })}
                />
              ) : null}
              {prop.kind === 'bool' ? <Switch value={prop.value} onValueChange={value => patch(index, { value })} trackColor={{ true: colors.accent, false: colors.border }} /> : null}
            </View>
          ))}
          <Text style={styles.label}>Add a property</Text>
          <View style={styles.chipRow}>
            {suggestedKeys.map(key => (
              <Pressable key={key} style={styles.suggestion} onPress={() => setProps(previous => previous.concat([blankProperty(key)]))}>
                <Text style={styles.suggestionText}>{key}</Text>
              </Pressable>
            ))}
            <Pressable style={styles.suggestion} onPress={() => setProps(previous => previous.concat([blankProperty('')]))}>
              <Text style={styles.suggestionText}>+ New</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  bar: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  link: { color: colors.accent, fontSize: 16 },
  content: { padding: 16, gap: 14, paddingBottom: 60 },
  hint: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  label: { color: colors.muted, fontSize: 14, marginTop: 8 },
  card: { padding: 12, gap: 10, borderRadius: 12, backgroundColor: colors.surface },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  keyInput: { flex: 1, height: 40, paddingHorizontal: 10, borderRadius: 8, backgroundColor: colors.background, color: colors.accent, fontSize: 16, fontWeight: '600' },
  keyText: { flex: 1, color: colors.accent, fontSize: 16, fontWeight: '600' },
  remove: { color: colors.muted, fontSize: 18 },
  kindRow: { flexDirection: 'row', gap: 8 },
  kind: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: colors.background },
  kindOn: { backgroundColor: colors.accent },
  kindText: { color: colors.muted, fontSize: 13 },
  kindTextOn: { color: colors.background, fontWeight: '600' },
  stack: { gap: 8 },
  input: { height: 42, paddingHorizontal: 12, borderRadius: 8, backgroundColor: colors.background, color: colors.text, fontSize: 16 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#2A3644' },
  chipText: { color: colors.text, fontSize: 14 },
  suggestion: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: colors.border },
  suggestionText: { color: colors.accent, fontSize: 14 }
});
