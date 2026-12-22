import * as FileSystem from 'expo-file-system/legacy';
import { redact } from './lockbox';

const SNAPSHOT_PATH = FileSystem.documentDirectory + 'hematite-snapshot.json';

function emptySnapshot() {
  return { vaultUri: null, vaults: [], stash: {}, settings: { syntax: {}, tables: {} }, files: [], folders: [], attachments: [], lastNote: null, favorites: [], recent: [], secrets: {} };
}

/**
 * Reads the cached app state (vault location, file index, last open note).
 * This one small local file is the only thing read before the first frame.
 * @returns {Promise<{vaultUri: string|null, files: Array, lastNote: object|null}>}
 */
export async function loadSnapshot() {
  try {
    const raw = await FileSystem.readAsStringAsync(SNAPSHOT_PATH);
    return Object.assign(emptySnapshot(), JSON.parse(raw));
  } catch (error) {
    // First launch or unreadable cache: start clean.
    return emptySnapshot();
  }
}

/**
 * Writes the cached app state to disk.
 * @param {object} snapshot - The state to persist.
 * @returns {Promise<void>}
 */
export async function saveSnapshot(snapshot) {
  try {
    await FileSystem.writeAsStringAsync(SNAPSHOT_PATH, JSON.stringify(redact(snapshot)));
  } catch (error) {
    console.warn('Hematite: could not save snapshot', error);
  }
}
