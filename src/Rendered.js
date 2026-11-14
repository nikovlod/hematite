import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Linking, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { parseFrontmatter } from './markdown';
import { syntax } from './appearance';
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
  return { fontSize: size, lineHeight: Math.round(size * 1.35), fontWeight: '700', color: syntax()['heading' + level] };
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
  const palette = syntax();
  const linkStyle = { color: palette.link, textDecorationLine: 'underline' };
  return content.split(INLINE_PATTERN).map((piece, index) => {
    if (index % 2 === 0) return piece;
    if (piece.startsWith('**')) return <Text key={index} style={{ fontWeight: '700', color: palette.bold }}>{piece.slice(2, -2)}</Text>;
    if (piece.startsWith('~~')) return <Text key={index} style={{ textDecorationLine: 'line-through', color: palette.strike }}>{piece.slice(2, -2)}</Text>;
    if (piece.startsWith('==')) return <Text key={index} style={{ backgroundColor: palette.highlight, color: colors.text }}>{piece.slice(2, -2)}</Text>;
    if (piece.startsWith('`')) return <Text key={index} style={{ color: palette.code }}>{piece.slice(1, -1)}</Text>;
    if (piece.startsWith('#')) return <Text key={index} style={{ color: palette.tag }}>{piece}</Text>;
    if (piece.startsWith('[[')) {
      const parts = piece.slice(2, -2).split('|');
      const target = parts[0].split('#')[0].trim();
      return <Text key={index} style={linkStyle} onPress={() => onOpenLink(target)}>{parts.length > 1 ? parts[1] : parts[0]}</Text>;
    }
    if (piece.startsWith('[')) {
      const split = piece.indexOf('](');
      const url = piece.slice(split + 2, -1);
      return <Text key={index} style={linkStyle} onPress={() => Linking.openURL(url)}>{piece.slice(1, split)}</Text>;
    }
    return <Text key={index} style={{ fontStyle: 'italic', color: palette.italic }}>{piece.slice(1, -1)}</Text>;
  });
}

function distance(a, b) {
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

// Full-screen viewer: pinch to zoom, drag when zoomed, double-tap to toggle zoom.
function ZoomView({ source, onClose }) {
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const state = useRef({ scale: 1, x: 0, y: 0, base: { scale: 1, x: 0, y: 0 }, pinch: 0, lastTap: 0 }).current;

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      state.base = { scale: state.scale, x: state.x, y: state.y };
      state.pinch = 0;
    },
    onPanResponderMove: (event, gesture) => {
      const touches = event.nativeEvent.touches;
      if (touches.length >= 2) {
        const current = distance(touches[0], touches[1]);
        if (state.pinch === 0) {
          state.pinch = current;
          state.base.scale = state.scale;
        }
        state.scale = Math.min(6, Math.max(1, state.base.scale * current / state.pinch));
      } else if (state.scale > 1 && state.pinch === 0) {
        state.x = state.base.x + gesture.dx;
        state.y = state.base.y + gesture.dy;
      }
      setView({ scale: state.scale, x: state.x, y: state.y });
    },
    onPanResponderRelease: (event, gesture) => {
      const isTap = Math.abs(gesture.dx) < 8 && Math.abs(gesture.dy) < 8 && state.pinch === 0;
      const now = Date.now();
      if (isTap && now - state.lastTap < 300) {
        state.scale = state.scale > 1 ? 1 : 2.5;
        state.x = 0;
        state.y = 0;
      }
      if (isTap) {
        state.lastTap = now;
      }
      if (state.scale <= 1) {
        state.x = 0;
        state.y = 0;
      }
      setView({ scale: state.scale, x: state.x, y: state.y });
    }
  }), [state]);

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.zoomBackdrop} {...responder.panHandlers}>
        <Image
          source={{ uri: source }}
          resizeMode="contain"
          style={[styles.zoomImage, { transform: [{ translateX: view.x }, { translateY: view.y }, { scale: view.scale }] }]}
        />
        <Pressable style={styles.zoomClose} onPress={onClose} hitSlop={12}>
          <Text style={styles.zoomCloseText}>✕</Text>
        </Pressable>
        <Text style={styles.zoomHint}>Pinch or double-tap to zoom</Text>
      </View>
    </Modal>
  );
}

function EmbeddedImage({ name, attachments, onEdit }) {
  const wanted = decodeURIComponent(name).toLowerCase();
  const baseName = wanted.split('/').pop();
  const attachment = attachments.find(item => item.path.toLowerCase() === wanted)
    || attachments.find(item => item.name.toLowerCase() === baseName);
  const [source, setSource] = useState(attachment ? imageCache.get(attachment.uri) : undefined);
  const [zoomed, setZoomed] = useState(false);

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
  return (
    <View>
      <Pressable onPress={() => setZoomed(true)}>
        <Image source={{ uri: source }} style={styles.image} resizeMode="contain" />
      </Pressable>
      <Pressable style={styles.imageEdit} onPress={onEdit} hitSlop={8}>
        <Text style={styles.imageEditText}>{'</>'}</Text>
      </Pressable>
      {zoomed ? <ZoomView source={source} onClose={() => setZoomed(false)} /> : null}
    </View>
  );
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

function LineBlock({ text, attachments, onOpenLink, onChange, onEdit }) {
  if (text.trim() === '') return <View style={styles.blank} />;
  const image = text.match(/^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$/) || text.match(/^!\[[^\]]*\]\(([^)]+)\)\s*$/);
  if (image) return <EmbeddedImage name={image[1]} attachments={attachments} onEdit={onEdit} />;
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
export function RenderedBlock({ kind, text, attachments, onOpenLink, onChange, onEdit }) {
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
    const body = lines.slice(1, closed ? -1 : undefined);
    const shown = body.length > 200 ? body.slice(0, 200).concat(['… ' + (body.length - 200) + ' more lines (tap to edit)']) : body;
    return <Text style={[styles.codeBlock, { color: syntax().code }]}>{shown.join('\n')}</Text>;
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
  return <LineBlock text={text} attachments={attachments} onOpenLink={onOpenLink} onChange={onChange} onEdit={onEdit} />;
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
  toolLabel: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  imageEdit: { position: 'absolute', top: 10, right: 8, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, backgroundColor: 'rgba(0,0,0,0.65)' },
  imageEditText: { color: '#fff', fontSize: 13, fontFamily: 'monospace' },
  zoomBackdrop: { flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' },
  zoomImage: { width: '100%', height: '100%' },
  zoomClose: { position: 'absolute', top: 44, right: 20, width: 40, height: 40, borderRadius: 20, backgroundColor: '#222', alignItems: 'center', justifyContent: 'center' },
  zoomCloseText: { color: '#fff', fontSize: 18 },
  zoomHint: { position: 'absolute', bottom: 36, color: '#888', fontSize: 13 }
});
