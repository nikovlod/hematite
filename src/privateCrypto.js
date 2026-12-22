// The encryption used by private vaults. All of it runs in native code (react-native-quick-crypto):
//
//   password      --scrypt-->  wrapping key  --unwraps-->  vault key (random, 256 bits)
//   recovery code --scrypt-->  wrapping key  --unwraps-->  the same vault key
//   vault key     --AES-256-GCM-->  every note, image, file name and folder name
//
// Changing the password only re-wraps the vault key, so notes never need re-encrypting.

const MAGIC = [0x48, 0x4d, 0x58, 0x31]; // "HMX1"
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 8; // magic + payload length
export const KDF = { N: 65536, r: 8, p: 1 };
const MAX_N = 1 << 20;
// No 0/O or 1/I, so a code copied by hand cannot be misread.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NAME_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
export const MAX_NAME_BYTES = 120; // keeps the encrypted file name under Android's 255 character limit

// Loaded on first use: builds without the native module must still be able to run the rest of the app.
const nodeCrypto = () => require('react-native-quick-crypto').default;
const base64 = () => require('react-native-quick-base64');

const encodeText = text => new TextEncoder().encode(text);
const decodeText = bytes => new TextDecoder().decode(bytes);

export const toBase64 = bytes => base64().fromByteArray(new Uint8Array(bytes));
export const fromBase64 = text => new Uint8Array(base64().toByteArray(text));

export function randomBytes(length) {
  return new Uint8Array(nodeCrypto().randomBytes(length));
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  parts.forEach(part => {
    out.set(part, offset);
    offset += part.length;
  });
  return out;
}

// AES-256-GCM. The result is iv + ciphertext + tag. `purpose` is authenticated too, so data sealed for one
// use (a file name, say) is rejected if it is presented as another.
function seal(key, bytes, purpose) {
  const iv = randomBytes(IV_BYTES);
  const cipher = nodeCrypto().createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(encodeText('hematite:' + purpose));
  // An empty note has nothing to feed in, and native code is not relied on to accept an empty buffer.
  const first = bytes.length ? new Uint8Array(cipher.update(bytes)) : new Uint8Array(0);
  const last = new Uint8Array(cipher.final());
  return join([iv, first, last, new Uint8Array(cipher.getAuthTag())]);
}

function open(key, blob, purpose) {
  if (blob.length < IV_BYTES + TAG_BYTES) {
    throw new Error('Encrypted data is incomplete');
  }
  const decipher = nodeCrypto().createDecipheriv('aes-256-gcm', key, blob.slice(0, IV_BYTES));
  decipher.setAAD(encodeText('hematite:' + purpose));
  decipher.setAuthTag(blob.slice(blob.length - TAG_BYTES));
  const body = blob.slice(IV_BYTES, blob.length - TAG_BYTES);
  const first = body.length ? new Uint8Array(decipher.update(body)) : new Uint8Array(0);
  const last = new Uint8Array(decipher.final()); // throws if the key is wrong or the data was altered
  return join([first, last]);
}

/**
 * Encrypts a file. The length is stored in front, so bytes left over from a longer earlier version
 * (some Android versions do not shorten a file on write) are ignored.
 * @param {Uint8Array} key
 * @param {Uint8Array} bytes
 * @returns {string} Base64 of the file contents.
 */
export function sealFile(key, bytes) {
  const body = seal(key, bytes, 'file');
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC);
  new DataView(header.buffer).setUint32(4, body.length);
  return toBase64(join([header, body]));
}

/**
 * @param {Uint8Array} key
 * @param {string} data - Base64 of the file contents.
 * @returns {Uint8Array} The decrypted bytes.
 */
export function openFile(key, data) {
  const bytes = fromBase64(data);
  if (bytes.length < HEADER_BYTES || MAGIC.some((value, index) => bytes[index] !== value)) {
    throw new Error('Not an encrypted Hematite file');
  }
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4);
  if (HEADER_BYTES + length > bytes.length) {
    throw new Error('Encrypted file is incomplete');
  }
  return open(key, bytes.slice(HEADER_BYTES, HEADER_BYTES + length), 'file');
}

export const sealText = (key, text) => sealFile(key, encodeText(text));
export const openText = (key, data) => decodeText(openFile(key, data));

// Base32 in lower case, because shared storage on Android ignores letter case in file names.
function toBase32(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  bytes.forEach(byte => {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += NAME_ALPHABET[(buffer >>> bits) & 31];
    }
  });
  if (bits > 0) {
    out += NAME_ALPHABET[(buffer << (5 - bits)) & 31];
  }
  return out;
}

function fromBase32(text) {
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text.toLowerCase()) {
    const value = NAME_ALPHABET.indexOf(char);
    if (value === -1) {
      throw new Error('Not an encrypted name');
    }
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >>> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

export function sealName(key, name) {
  const bytes = encodeText(name);
  if (bytes.length > MAX_NAME_BYTES) {
    throw new Error('That name is too long for a private vault');
  }
  return toBase32(seal(key, bytes, 'name'));
}

export const openName = (key, sealed) => decodeText(open(key, fromBase32(sealed), 'name'));

function derive(secret, salt, params) {
  const { N, r, p } = params;
  if (!(N > 1 && N <= MAX_N && r > 0 && r <= 16 && p > 0 && p <= 4)) {
    return Promise.reject(new Error('Unsupported key settings'));
  }
  return new Promise((resolve, reject) => {
    nodeCrypto().scrypt(encodeText(secret), salt, 32, { N, r, p, maxmem: 256 * N * r }, (error, key) => {
      if (error) {
        reject(error);
      } else {
        resolve(new Uint8Array(key));
      }
    });
  });
}

const normalizePassword = password => password.normalize('NFKC');
export const normalizeCode = code => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function wrap(vaultKey, secret, params) {
  const salt = randomBytes(16);
  const wrappingKey = await derive(secret, salt, params);
  return { salt: toBase64(salt), key: toBase64(seal(wrappingKey, vaultKey, 'key')) };
}

// Returns null when the secret is wrong.
async function unwrap(entry, secret, params) {
  const wrappingKey = await derive(secret, fromBase64(entry.salt), params);
  try {
    return open(wrappingKey, fromBase64(entry.key), 'key');
  } catch (error) {
    return null;
  }
}

function recoveryCode() {
  const chars = Array.from(randomBytes(24), byte => CODE_ALPHABET[byte & 31]);
  return chars.join('').match(/.{4}/g).join('-');
}

/**
 * Makes everything a new private vault needs. Nothing is written; the caller saves the header.
 * @param {string} password
 * @param {{N: number, r: number, p: number}} [params]
 * @returns {Promise<{header: object, key: Uint8Array, code: string}>}
 */
export async function createKeys(password, params = KDF) {
  const key = randomBytes(32);
  const code = recoveryCode();
  const header = {
    format: 'hematite-private',
    version: 1,
    id: Array.from(randomBytes(16), byte => byte.toString(16).padStart(2, '0')).join(''),
    kdf: params,
    password: await wrap(key, normalizePassword(password), params),
    recovery: await wrap(key, normalizeCode(code), params)
  };
  return { header, key, code };
}

export const keyFromPassword = (header, password) => unwrap(header.password, normalizePassword(password), header.kdf);

export const keyFromRecoveryCode = (header, code) => unwrap(header.recovery, normalizeCode(code), header.kdf);

/**
 * @returns {Promise<object>} A copy of the header that opens with the new password.
 */
export async function withPassword(header, key, password) {
  return Object.assign({}, header, { password: await wrap(key, normalizePassword(password), header.kdf) });
}
