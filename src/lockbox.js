// Which folders are private vaults, and the key of the one that is unlocked. The key lives only here, in
// memory. Everything that reads or writes vault files asks `keyFor` first, which throws rather than let
// plain text into a private vault that is locked.
import { openText, sealText } from './privateCrypto';

const roots = new Set();
let active = null; // { root, key }
let generation = 0; // goes up on every lock, so slow background work can tell it is out of date

export function registerPrivate(root) {
  roots.add(root);
}

export function privateRootOf(uri) {
  for (const root of roots) {
    if (uri === root || uri.startsWith(root + '/')) {
      return root;
    }
  }
  return null;
}

export const isUnlocked = root => Boolean(active && active.root === root);

export const lockGeneration = () => generation;

export function unlock(root, key) {
  registerPrivate(root);
  active = { root, key };
}

export function lock() {
  if (active) {
    active.key.fill(0);
    active = null;
    generation += 1;
  }
}

/**
 * The key for a file or folder.
 * @param {string} uri
 * @returns {Uint8Array|null} The vault key, or null for an ordinary vault.
 */
export function keyFor(uri) {
  const root = privateRootOf(uri);
  if (!root) {
    if (uri.endsWith('.hmx')) {
      throw new Error('This file belongs to a private vault');
    }
    return null;
  }
  if (!isUnlocked(root)) {
    throw new Error('The private vault is locked');
  }
  // A copy, so work already under way is not corrupted when locking wipes the stored key.
  return active.key.slice();
}

const EMPTY = { files: [], folders: [], attachments: [], lastNote: null, favorites: [], recent: [] };

/**
 * What may be written to the app's own cache. Nothing from inside a private vault is stored there, except
 * favourites and recent notes, which are encrypted with the vault key.
 * @param {object} snapshot - The in-memory app state.
 * @returns {object} A copy that is safe to save.
 */
export function redact(snapshot) {
  const safe = Object.assign({}, snapshot, { stash: Object.assign({}, snapshot.stash), secrets: Object.assign({}, snapshot.secrets) });
  snapshot.vaults.filter(vault => vault.private).forEach(vault => {
    delete safe.stash[vault.uri];
  });
  const current = snapshot.vaults.find(vault => vault.uri === snapshot.vaultUri);
  if ((current && current.private) || (snapshot.vaultUri && roots.has(snapshot.vaultUri))) {
    delete safe.stash[snapshot.vaultUri];
    if (isUnlocked(snapshot.vaultUri)) {
      safe.secrets[snapshot.vaultUri] = sealText(active.key, JSON.stringify({ favorites: snapshot.favorites, recent: snapshot.recent }));
      snapshot.secrets = safe.secrets; // Kept in the app state too, so later saves after locking still have it.
    }
    Object.assign(safe, EMPTY);
  }
  return safe;
}

/**
 * Reads back the favourites and recent notes of the unlocked vault.
 * @returns {{favorites: string[], recent: string[]}}
 */
export function readSecrets(snapshot, root) {
  const empty = { favorites: [], recent: [] };
  const sealed = snapshot.secrets && snapshot.secrets[root];
  if (!sealed || !isUnlocked(root)) {
    return empty;
  }
  try {
    return Object.assign(empty, JSON.parse(openText(active.key, sealed)));
  } catch (error) {
    return empty; // A different vault was put in the same folder.
  }
}
