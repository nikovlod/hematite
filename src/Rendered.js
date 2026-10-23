import React, { useEffect, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { parseFrontmatter } from './markdown';
import { colors } from './theme';

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|==[^=\n]+==|\*[^*\n]+\*|`[^`\n]+`|\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\n]+\)|#[A-Za-z][\w/-]*)/;
const CALLOUT_COLORS = {
  warning: '#B4472E', caution: '#B4472E', danger: '#B4472E', error: '#B4472E',
  tip: '#9DB89A', success: '#9DB89A', quote: '#8A9099'
};
const HEADING_SIZES = [30, 26, 22, 19, 18, 17];
const imageCache = new Map();

export function headingStyle(level) {
  const size = HEADING_SIZES[level - 1];
  return { fontSize: size, lineHeight: Math.round(size * 1.35), fontWeight: '700', color: colors.accent };
}

export function splitRow(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
}

export function tableToMarkdown(rows) {
  const line = cells => '| ' + cells.join(' | ') + ' |';
  return [line(rows[0]), '|' + ' --- |'.repeat(rows[0].length)].concat(rows.slice(1).map(line)).join('\n');
}

/**
 * Lists headings with their line number, skipping properties and code fences.
 * @param {string} text - Full note text.
 * @returns {Array<{level: number, title: string, line: number}>}
 */
export function extractOutline(text) {
  const lines = text.split('\n');
  const skip = lines.length - parseFrontmatter(text).body.split('\n').length;
  const outline = [];
  let inFence = false;
  lines.forEach((line, index) => {
    if (index < skip) return;
    if (line.trim().startsWith('```')) inFence = !inFence;
    const heading = !inFence && line.match(/^(#{1,6})\s+(.*)/);
    if (heading) outline.push({ level: heading[1].length, title: heading[2], line: index });
  });
  return outline;
}

export function inlineNodes(content, onOpenLink) {
  return content.split(INLINE_PATTERN).map((piece, index) => {
    if (index % 2 === 0) return piece;
    if (piece.startsWith('**')) return <Text key={index} style={styles.bold}>{piece.slice(2, -2)}</Text>;
    if (piece.startsWith('~~')) return <Text key={index} style={styles.strike}>{piece.slice(2, -2)}</Text>;
    if (piece.startsWith('==')) return <Text key={index} style={styles.highlight}>{piece.slice(2, -2)}</Text>;
    if (piece.startsWith('`')) return <Text key={index} style={styles.code}>{piece.slice(1, -1)}</Text>;
    if (piece.startsWith('#')) return <Text key={index} style={styles.tag}>{piece}</Text>;
    if (piece.startsWith('[[')) {
      const parts = piece.slice(2, -2).split('|');
      const target = parts[0].split('#')[0].trim();
      return <Text key={index} style={styles.link} onPress={() => onOpenLink(target)}>{parts.length > 1 ? parts[1] : parts[0]}</Text>;
    }
    if (piece.startsWith('[')) {
      const split = piece.indexOf('](');
      const url = piece.slice(split + 2, -1);
      return <Text key={index} style={styles.link} onPress={() => Linking.openURL(url)}>{piece.slice(1, split)}</Text>;
    }
    return <Text key={index} style={styles.italic}>{piece.slice(1, -1)}</Text>;
  });
}

function EmbeddedImage({ name, attachments }) {
  const wanted = decodeURIComponent(name).split('/').pop().toLowerCase();
  const attachment = attachments.find(item => item.name.toLowerCase() === wanted);
  const [source, setSource] = useState(attachment ? imageCache.get(attachment.uri) : undefined);

  useEffect(() => {
    if (!attachment || imageCache.has(attachment.uri)) return undefined;
    let cancelled = false;
    FileSystem.readAsStringAsync(attachment.uri, { encoding: 'base64' }).then(data => {
      const extension = attachment.name.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
      const uri = 'data:image/' + extension + ';base64,' + data;
      imageCache.set(attachment.uri, uri);
      if (!cancelled) setSource(uri);
    }).catch(error => console.warn('Hematite: image failed', error));
    return () => { cancelled = true; };
  }, [attachment]);

  if (!attachment) return <Text style={styles.muted}>Missing image: {name}</Text>;
  if (!source) return <Text style={styles.muted}>Loading image…</Text>;
  return <Image source={{ uri: source }} style={styles.image} resizeMode="contain" />;
}

/**
 * A table you edit cell by cell, with buttons to add or remove rows and columns.
 */
export function TableGrid({ text, editable, onChange, onRemove }) {
  const parsed = text.split('\n').filter((line, index) => index !== 1).map(splitRow);
  const cols = Math.max(...parsed.map(row => row.length));
  const rows = parsed.map(row => row.concat(Array(cols - row.length).fill('')));

  function edit(next, force) {
    onChange(tableToMarkdown(next), force);
  }

  return (
    <View style={styles.tableWrap}>
      <ScrollView horizontal keyboardShouldPersistTaps="always">
        <View>
          {rows.map((row, r) => (
            <View key={r} style={[styles.tableRow, r === 0 && styles.tableHead]}>
              {row.map((cell, c) => (
                <TextInput
                  key={c}
                  style={[styles.cell, r === 0 && styles.bold]}
                  value={cell}
                  editable={editable}
                  selectionColor={colors.accent}
                  onChangeText={value => {
                    const next = rows.map(item => item.slice());
                    next[r][c] = value.replace(/[|\n]/g, '');
                    edit(next, false);
                  }}
                />
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      {editable ? (
        <View style={styles.tableTools}>
          <Pressable onPress={() => edit(rows.concat([Array(cols).fill('')]), true)}><Text style={styles.toolLabel}>+ Row</Text></Pressable>
          <Pressable onPress={() => edit(rows.map(row => row.concat([''])), true)}><Text style={styles.toolLabel}>+ Column</Text></Pressable>
          {rows.length > 2 ? <Pressable onPress={() => edit(rows.slice(0, -1), true)}><Text style={styles.toolLabel}>− Row</Text></Pressable> : null}
          {cols > 1 ? <Pressable onPress={() => edit(rows.map(row => row.slice(0, -1)), true)}><Text style={styles.toolLabel}>− Column</Text></Pressable> : null}
          <Pressable onPress={onRemove}><Text style={styles.danger}>Delete table</Text></Pressable>
        </View>
      ) : null}
    </View>
  );
}

function LineBlock({ text, attachments, onOpenLink, onChange }) {
  if (text.trim() === '') return <View style={styles.blank} />;
  const image = text.match(/^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$/) || text.match(/^!\[[^\]]*\]\(([^)]+)\)\s*$/);
  if (image) return <EmbeddedImage name={image[1]} attachments={attachments} />;
  if (/^(-{3,}|\*{3,})\s*$/.test(text)) return <View style={styles.rule} />;

  const heading = text.match(/^(#{1,6})\s+(.*)/);
  if (heading) {
    return <Text style={[styles.paragraph, headingStyle(heading[1].length)]}>{inlineNodes(heading[2], onOpenLink)}</Text>;
  }
  const indent = text.match(/^\s*/)[0].length * 7;
  const task = text.match(/^\s*[-*+] \[([ xX])\] (.*)/);
  if (task) {
    const done = task[1] !== ' ';
    return (
      <Text style={[styles.paragraph, { paddingLeft: indent }, done && styles.done]}>
        <Text onPress={() => onChange(text.replace(/\[[ xX]\]/, mark => (mark === '[ ]' ? '[x]' : '[ ]')))}>{done ? '☑  ' : '☐  '}</Text>
        {inlineNodes(task[2], onOpenLink)}
      </Text>
    );
  }
  const bullet = text.match(/^\s*[-*+] (.*)/);
  if (bullet) return <Text style={[styles.paragraph, { paddingLeft: indent }]}>•  {inlineNodes(bullet[1], onOpenLink)}</Text>;
  const numbered = text.match(/^\s*(\d+)\. (.*)/);
  if (numbered) return <Text style={[styles.paragraph, { paddingLeft: indent }]}>{numbered[1]}.  {inlineNodes(numbered[2], onOpenLink)}</Text>;
  return <Text style={styles.paragraph}>{inlineNodes(text, onOpenLink)}</Text>;
}

/**
 * Shows a block the way it reads, with the markdown marks hidden.
 */
export function RenderedBlock({ kind, text, attachments, onOpenLink, onChange }) {
  if (kind === 'meta') {
    const { properties } = parseFrontmatter(text);
    return (
      <View style={styles.properties}>
        <Text style={styles.muted}>Properties</Text>
        {properties.map(property => (
          <Text key={property.key} style={styles.propertyRow}>
            <Text style={styles.muted}>{property.key}   </Text>{property.value}
          </Text>
        ))}
      </View>
    );
  }
  if (kind === 'code') {
    const lines = text.split('\n');
    const closed = lines.length > 1 && lines[lines.length - 1].trim().startsWith('```');
    return <Text style={styles.codeBlock}>{lines.slice(1, closed ? -1 : undefined).join('\n')}</Text>;
  }
  if (kind === 'callout') {
    const quoted = text.split('\n').map(line => line.replace(/^>\s?/, ''));
    const header = quoted[0].match(/^\[!(\w+)\][+-]?\s*(.*)$/);
    const color = CALLOUT_COLORS[header ? header[1].toLowerCase() : 'quote'] || colors.accent;
    const title = header ? (header[2] || header[1][0].toUpperCase() + header[1].slice(1)) : null;
    return (
      <View style={[styles.callout, { borderLeftColor: color }]}>
        {title ? <Text style={[styles.calloutTitle, { color }]}>{title}</Text> : null}
        {(header ? quoted.slice(1) : quoted).map((line, index) => (
          <Text key={index} style={styles.calloutText}>{inlineNodes(line, onOpenLink)}</Text>
        ))}
      </View>
    );
  }
  return <LineBlock text={text} attachments={attachments} onOpenLink={onOpenLink} onChange={onChange} />;
}

const styles = StyleSheet.create({
  paragraph: { color: colors.text, fontSize: 17, lineHeight: 26, paddingVertical: 3 },
  blank: { height: 32 },
  rule: { height: 1, marginVertical: 14, backgroundColor: colors.border },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through', color: colors.muted },
  highlight: { backgroundColor: '#5A5230', color: colors.text },
  code: { color: '#C9A58B' },
  tag: { color: '#9DB89A' },
  link: { color: colors.accent, textDecorationLine: 'underline' },
  done: { color: colors.muted },
  muted: { color: colors.muted, fontSize: 14 },
  danger: { color: colors.streak, fontSize: 14, fontWeight: '600' },
  image: { width: '100%', height: 240, marginVertical: 6 },
  properties: { padding: 12, borderRadius: 8, gap: 4, backgroundColor: colors.surface, marginBottom: 6 },
  propertyRow: { color: colors.text, fontSize: 15 },
  codeBlock: { padding: 12, borderRadius: 8, marginVertical: 4, backgroundColor: colors.surface, color: '#C9A58B', fontFamily: 'monospace', fontSize: 14, lineHeight: 20 },
  callout: { padding: 12, gap: 4, marginVertical: 4, borderRadius: 6, borderLeftWidth: 3, backgroundColor: colors.surface },
  calloutTitle: { fontSize: 16, fontWeight: '700' },
  calloutText: { color: colors.text, fontSize: 16, lineHeight: 24 },
  tableWrap: { marginVertical: 6, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  tableHead: { backgroundColor: colors.surface },
  cell: { width: 130, minHeight: 44, paddingHorizontal: 10, color: colors.text, fontSize: 15, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
  tableTools: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, padding: 10, backgroundColor: colors.surface },
  toolLabel: { color: colors.accent, fontSize: 14, fontWeight: '600' }
});
