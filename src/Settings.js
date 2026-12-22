import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { DEFAULT_SYNTAX, DEFAULT_TABLES, SWATCHES, SYNTAX_LABELS } from './appearance';
import { colors } from './theme';
import { PasswordInput, passwordProblem } from './PrivateScreens';

function sampleStyle(key, color) {
  if (key.startsWith('heading')) {
    return { color, fontSize: [30, 26, 22, 19, 18, 17][Number(key.slice(7)) - 1], fontWeight: '700' };
  }
  switch (key) {
    case 'bold': return { color, fontSize: 18, fontWeight: '700' };
    case 'italic': return { color, fontSize: 18, fontStyle: 'italic' };
    case 'highlight': return { backgroundColor: color, color: colors.text, fontSize: 18 };
    case 'strike': return { color, fontSize: 18, textDecorationLine: 'line-through' };
    case 'link': return { color, fontSize: 18, textDecorationLine: 'underline' };
    default: return { color, fontSize: 18 };
  }
}

function HexInput({ value, onValid }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  return (
    <TextInput
      style={styles.hex}
      value={draft}
      maxLength={7}
      autoCapitalize="characters"
      autoCorrect={false}
      onChangeText={text => {
        setDraft(text);
        if (/^#[0-9A-Fa-f]{6}$/.test(text)) {
          onValid(text.toUpperCase());
        }
      }}
    />
  );
}

function Stepper({ label, value, suffix, min, max, step, onChange }) {
  return (
    <View style={styles.settingRow}>
      <Text style={styles.settingLabel}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable style={styles.stepButton} onPress={() => onChange(Math.max(min, value - step))}><Text style={styles.stepText}>−</Text></Pressable>
        <Text style={styles.stepValue}>{value}{suffix}</Text>
        <Pressable style={styles.stepButton} onPress={() => onChange(Math.min(max, value + step))}><Text style={styles.stepText}>+</Text></Pressable>
      </View>
    </View>
  );
}

function ToggleRow({ label, value, onChange }) {
  return (
    <View style={styles.settingRow}>
      <Text style={styles.settingLabel}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent, false: colors.border }} />
    </View>
  );
}

function ColourRow({ label, value, onChange }) {
  return (
    <View style={styles.colourRow}>
      <Text style={styles.settingLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.swatches}>
        {SWATCHES.map(color => (
          <Pressable key={color} onPress={() => onChange(color)} style={[styles.swatch, { backgroundColor: color }, value.toUpperCase() === color && styles.swatchActive]} />
        ))}
        <HexInput value={value} onValid={onChange} />
      </ScrollView>
    </View>
  );
}

function TablePreview({ grid }) {
  const rows = [['Name', 'Type', 'Notes'], ['Alpha', 'Text', 'First row'], ['Beta', 'List', 'Second row']];
  return (
    <View style={[styles.previewBox, grid.borders && { borderColor: grid.borderColor, borderWidth: 1 }]}>
      {rows.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row', backgroundColor: r === 0 ? grid.headerBg : (grid.striped && r % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'transparent') }}>
          {row.map((cell, c) => (
            <Text
              key={c}
              style={{
                flex: 1, paddingVertical: grid.padY, paddingHorizontal: grid.padX, fontSize: grid.fontSize, color: colors.text,
                fontWeight: r === 0 && grid.boldHeader ? '700' : '400', borderColor: grid.borderColor, borderWidth: grid.borders ? StyleSheet.hairlineWidth : 0
              }}
            >
              {cell}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

// Shown only while a private vault is unlocked.
function PrivateVaultSettings({ security }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState('');

  async function change() {
    const wrong = passwordProblem(password, repeat);
    if (wrong) {
      setMessage(wrong);
      return;
    }
    setMessage('Changing…');
    if (await security.onChangePassword(current, password)) {
      setCurrent('');
      setPassword('');
      setRepeat('');
      setMessage('Password changed.');
    } else {
      setMessage('Not changed. Check your current password.');
    }
  }

  return (
    <View style={styles.item}>
      <Text style={styles.section}>Private vault</Text>
      {security.canBiometric ? <ToggleRow label="Unlock with fingerprint" value={security.biometricOn} onChange={security.onBiometricChange} /> : null}
      <PasswordInput value={current} onChangeText={setCurrent} placeholder="Current password" />
      <PasswordInput value={password} onChangeText={setPassword} placeholder="New password" />
      <PasswordInput value={repeat} onChangeText={setRepeat} placeholder="Repeat new password" />
      {message ? <Text style={styles.hint}>{message}</Text> : null}
      <Pressable onPress={change}><Text style={styles.barButton}>Change password</Text></Pressable>
      <Pressable onPress={security.onLock}><Text style={styles.barButton}>Lock now</Text></Pressable>
    </View>
  );
}

export default function Settings({ overrides, onChange, onReset, onClose, tables, onTableChange, onTableReset, security }) {
  const grid = Object.assign({}, DEFAULT_TABLES, tables);
  const resolved = Object.assign({}, DEFAULT_SYNTAX, overrides);
  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Pressable onPress={onClose} hitSlop={8}><Text style={styles.barButton}>Back</Text></Pressable>
        <Text style={styles.title}>Settings</Text>
        <Pressable onPress={onReset} hitSlop={8}><Text style={styles.barButton}>Reset</Text></Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {security ? <PrivateVaultSettings security={security} /> : null}
        <Text style={styles.section}>Markdown colours</Text>
        <Text style={styles.hint}>These are your defaults. They apply to every note and are kept between launches.</Text>
        {SYNTAX_LABELS.map(item => (
          <View key={item.key} style={styles.item}>
            <View style={styles.itemHead}>
              <Text style={styles.label}>{item.label}</Text>
              <Text style={sampleStyle(item.key, resolved[item.key])}>{item.sample}</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.swatches}>
              {SWATCHES.map(color => (
                <Pressable
                  key={color}
                  onPress={() => onChange(item.key, color)}
                  style={[styles.swatch, { backgroundColor: color }, resolved[item.key].toUpperCase() === color && styles.swatchActive]}
                />
              ))}
              <HexInput value={resolved[item.key]} onValid={color => onChange(item.key, color)} />
            </ScrollView>
          </View>
        ))}
        <Text style={styles.section}>Tables</Text>
        <View style={styles.item}>
          <TablePreview grid={grid} />
          <Stepper label="Max column width" suffix="%" value={grid.maxWidth} min={30} max={100} step={5} onChange={value => onTableChange('maxWidth', value)} />
          <Stepper label="Text size" suffix="px" value={grid.fontSize} min={11} max={20} step={1} onChange={value => onTableChange('fontSize', value)} />
          <Stepper label="Row spacing" suffix="px" value={grid.padY} min={0} max={14} step={1} onChange={value => onTableChange('padY', value)} />
          <Stepper label="Column spacing" suffix="px" value={grid.padX} min={4} max={24} step={2} onChange={value => onTableChange('padX', value)} />
          <ToggleRow label="Cell borders" value={grid.borders} onChange={value => onTableChange('borders', value)} />
          <ToggleRow label="Striped rows" value={grid.striped} onChange={value => onTableChange('striped', value)} />
          <ToggleRow label="Bold header" value={grid.boldHeader} onChange={value => onTableChange('boldHeader', value)} />
          <ColourRow label="Header background" value={grid.headerBg} onChange={value => onTableChange('headerBg', value)} />
          <ColourRow label="Border colour" value={grid.borderColor} onChange={value => onTableChange('borderColor', value)} />
          <Pressable onPress={onTableReset}><Text style={styles.barButton}>Reset table settings</Text></Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  bar: {
    height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border
  },
  barButton: { color: colors.accent, fontSize: 16 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  content: { padding: 16, gap: 18 },
  hint: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  item: { gap: 10, padding: 12, borderRadius: 10, backgroundColor: colors.surface },
  itemHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: colors.muted, fontSize: 14 },
  swatches: { alignItems: 'center', gap: 10 },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: 'transparent' },
  swatchActive: { borderColor: colors.text },
  hex: { width: 92, height: 36, borderRadius: 8, paddingHorizontal: 10, backgroundColor: colors.background, color: colors.text, fontSize: 14 },
  section: { color: colors.text, fontSize: 18, fontWeight: '700', marginTop: 10 },
  settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40 },
  settingLabel: { color: colors.text, fontSize: 15 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepButton: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  stepText: { color: colors.accent, fontSize: 20 },
  stepValue: { color: colors.text, fontSize: 15, minWidth: 60, textAlign: 'center' },
  colourRow: { gap: 8 },
  previewBox: { borderRadius: 6, overflow: 'hidden' }
});
