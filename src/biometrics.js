// Fingerprint (or face) unlock. The vault key is kept in Android's Keystore, which only releases it after
// a successful biometric check, and discards it if the enrolled fingerprints change.
import { fromBase64, toBase64 } from './privateCrypto';
import { hasPrivateVaultSupport } from './nativeSupport';

const store = () => require('expo-secure-store');
const itemName = id => 'hematite-vault-' + id;
const options = prompt => ({ requireAuthentication: true, authenticationPrompt: prompt });

export function canUseBiometrics() {
  try {
    return hasPrivateVaultSupport() && store().canUseBiometricAuthentication();
  } catch (error) {
    return false;
  }
}

/**
 * @returns {Promise<boolean>} True when fingerprint unlock is now on.
 */
export async function enableBiometrics(id, key) {
  try {
    await store().setItemAsync(itemName(id), toBase64(key), options('Turn on fingerprint unlock'));
    return true;
  } catch (error) {
    return false; // Cancelled, or no fingerprint enrolled.
  }
}

/**
 * @returns {Promise<Uint8Array|null>} The vault key, or null when cancelled or no longer stored.
 */
export async function keyFromBiometrics(id) {
  try {
    const value = await store().getItemAsync(itemName(id), options('Unlock private vault'));
    return value ? fromBase64(value) : null;
  } catch (error) {
    return null;
  }
}

export async function disableBiometrics(id) {
  try {
    await store().deleteItemAsync(itemName(id));
  } catch (error) {
    console.warn('Hematite: could not remove the fingerprint key', error);
  }
}
