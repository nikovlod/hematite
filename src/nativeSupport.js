import { TurboModuleRegistry } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

/**
 * Whether this build of the app contains the native parts private vaults need. A dev build made before
 * they were added does not, and loading the libraries there would crash, so this is checked first.
 * @returns {boolean}
 */
export function hasPrivateVaultSupport() {
  return Boolean(
    TurboModuleRegistry.get('NitroModules')
    && TurboModuleRegistry.get('QuickBase64')
    && requireOptionalNativeModule('ExpoSecureStore')
    && requireOptionalNativeModule('ExpoScreenCapture')
  );
}
