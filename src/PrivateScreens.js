import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { createKeys } from './privateCrypto';
import { colors } from './theme';

export const MIN_PASSWORD = 8;

export function PasswordInput(props) {
  return (
    <TextInput
      style={styles.input}
      secureTextEntry
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="off"
      importantForAutofill="no"
      placeholderTextColor={colors.muted}
      selectionColor={colors.accent}
      {...props}
    />
  );
}

/**
 * Checks a new password and its repeat.
 * @returns {string} What is wrong, or an empty string.
 */
export function passwordProblem(password, repeat) {
  if (password.length < MIN_PASSWORD) {
    return 'Use at least ' + MIN_PASSWORD + ' characters.';
  }
  return password === repeat ? '' : 'The two passwords are different.';
}

function Button({ title, onPress, busy, disabled }) {
  return (
    <Pressable style={[styles.button, (busy || disabled) && styles.buttonOff]} onPress={onPress} disabled={busy || disabled}>
      {busy ? <ActivityIndicator color={colors.background} /> : <Text style={styles.buttonText}>{title}</Text>}
    </Pressable>
  );
}

function BiometricRow({ value, onChange }) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.body}>Unlock with fingerprint</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent }} />
    </View>
  );
}

function Screen({ children }) {
  return (
    <KeyboardAvoidingView style={styles.fill} behavior="padding">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>{children}</ScrollView>
    </KeyboardAvoidingView>
  );
}

/**
 * Creating a private vault: choose a password, then write down the recovery code. Nothing is saved until
 * the last step.
 */
export function PrivateSetup({ name, canBiometric, onFinish, onCancel }) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [keys, setKeys] = useState(null);
  const [biometric, setBiometric] = useState(canBiometric);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function next() {
    const wrong = passwordProblem(password, repeat);
    setProblem(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      setKeys(await createKeys(password));
    } catch (error) {
      setProblem('Could not prepare the vault: ' + error.message);
    }
    setBusy(false);
  }

  async function finish() {
    setBusy(true);
    if (!await onFinish(keys, biometric)) {
      setProblem('The vault could not be saved. Check that the folder is writable and try again.');
      setBusy(false);
    }
  }

  if (keys) {
    return (
      <Screen>
        <Text style={styles.title}>Your recovery code</Text>
        <Text style={styles.body}>Write this on paper and keep it somewhere safe. It is the only other way into the vault if you forget the password, and it is not shown again.</Text>
        <Text style={styles.code}>{keys.code}</Text>
        {canBiometric ? <BiometricRow value={biometric} onChange={setBiometric} /> : null}
        {problem ? <Text style={styles.problem}>{problem}</Text> : null}
        <Button title="I have written it down" onPress={finish} busy={busy} />
        <Pressable onPress={onCancel}><Text style={styles.link}>Cancel</Text></Pressable>
      </Screen>
    );
  }

  return (
    <Screen>
      <Text style={styles.title}>Private vault in “{name}”</Text>
      <Text style={styles.body}>Notes, images and file names in this vault are encrypted. Other apps cannot read them. Without the password or recovery code they cannot be recovered.</Text>
      <PasswordInput value={password} onChangeText={setPassword} placeholder="Password" autoFocus />
      <PasswordInput value={repeat} onChangeText={setRepeat} placeholder="Repeat password" onSubmitEditing={next} />
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      <Button title="Continue" onPress={next} busy={busy} />
      <Pressable onPress={onCancel}><Text style={styles.link}>Cancel</Text></Pressable>
    </Screen>
  );
}

/**
 * Shown while a private vault is locked.
 */
export function LockScreen({ name, canBiometric, biometricOn, autoPrompt, onPassword, onBiometric, onRecover, vaults, vaultUri, onSwitchVault, onRemoveVault, onAddVault }) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [code, setCode] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const prompted = useRef(false);
  const offerBiometric = canBiometric && biometricOn;

  useEffect(() => {
    if (offerBiometric && autoPrompt && !prompted.current) {
      prompted.current = true;
      onBiometric().catch(error => console.warn('Hematite: fingerprint unlock', error));
    }
  }, []);

  async function run(action, failure) {
    setBusy(true);
    setProblem('');
    try {
      // On success this screen is removed, so there is nothing left to update.
      if (await action()) return;
      setProblem(failure);
    } catch (error) {
      setProblem('Could not open the vault: ' + error.message);
    }
    setBusy(false);
  }

  const unlockNow = () => password && run(() => onPassword(password, remember), 'Wrong password.');

  function recover() {
    const wrong = passwordProblem(password, repeat);
    if (wrong) {
      setProblem(wrong);
      return;
    }
    run(() => onRecover(code, password), 'That recovery code does not match this vault.');
  }

  function confirmRemove() {
    Alert.alert('Remove vault', 'Remove "' + name + '" from Hematite? Your files are not deleted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => onRemoveVault(vaultUri) }
    ]);
  }

  function switchMode() {
    setRecovering(!recovering);
    setPassword('');
    setRepeat('');
    setProblem('');
  }

  return (
    <Screen>
      <Text style={styles.lock}>🔒</Text>
      <Text style={styles.title}>{name}</Text>
      {recovering ? (
        <TextInput
          style={styles.input}
          value={code}
          onChangeText={setCode}
          placeholder="Recovery code"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          selectionColor={colors.accent}
        />
      ) : null}
      <PasswordInput value={password} onChangeText={setPassword} placeholder={recovering ? 'New password' : 'Password'} onSubmitEditing={recovering ? undefined : unlockNow} />
      {recovering ? <PasswordInput value={repeat} onChangeText={setRepeat} placeholder="Repeat new password" onSubmitEditing={recover} /> : null}
      {!recovering && canBiometric && !biometricOn ? <BiometricRow value={remember} onChange={setRemember} /> : null}
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      <Button title={recovering ? 'Set new password' : 'Unlock'} onPress={recovering ? recover : unlockNow} busy={busy} />
      {!recovering && offerBiometric ? (
        <Pressable onPress={() => run(onBiometric, 'Fingerprint unlock did not work. Use your password.')}><Text style={styles.link}>Use fingerprint</Text></Pressable>
      ) : null}
      <Pressable onPress={switchMode}><Text style={styles.link}>{recovering ? 'Back to password' : 'Forgot password?'}</Text></Pressable>

      <View style={styles.others}>
        {vaults.filter(vault => vault.uri !== vaultUri).map(vault => (
          <Pressable key={vault.uri} onPress={() => onSwitchVault(vault.uri)}><Text style={styles.link}>Open “{vault.name}”</Text></Pressable>
        ))}
        <Pressable onPress={onAddVault}><Text style={styles.link}>Add another vault</Text></Pressable>
        <Pressable onPress={confirmRemove}><Text style={styles.muted}>Remove this vault from Hematite (files are kept)</Text></Pressable>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: 24, gap: 14, flexGrow: 1, justifyContent: 'center' },
  lock: { fontSize: 40, textAlign: 'center' },
  title: { color: colors.text, fontSize: 22, fontWeight: '700', textAlign: 'center' },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  muted: { color: colors.muted, fontSize: 13, textAlign: 'center', paddingVertical: 8 },
  input: { height: 48, borderRadius: 10, paddingHorizontal: 14, backgroundColor: colors.surface, color: colors.text, fontSize: 16 },
  code: { color: colors.text, fontSize: 20, fontFamily: 'monospace', textAlign: 'center', padding: 16, borderRadius: 10, backgroundColor: colors.surface },
  problem: { color: colors.streak, fontSize: 14, textAlign: 'center' },
  button: { height: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  buttonOff: { opacity: 0.6 },
  buttonText: { color: colors.background, fontSize: 16, fontWeight: '700' },
  link: { color: colors.accent, fontSize: 15, textAlign: 'center', paddingVertical: 6 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  others: { marginTop: 24, gap: 4 }
});
