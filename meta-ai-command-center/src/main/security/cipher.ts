// Encryption of secrets at rest. In the app this is Electron's safeStorage (DPAPI on Windows,
// Keychain on macOS, libsecret/kwallet on Linux). Tests use an in-memory AES-GCM key.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface Cipher {
  isAvailable(): boolean;
  encrypt(plain: string): string;
  decrypt(cipherB64: string): string;
}

export class EncryptionUnavailableError extends Error {
  constructor() {
    super('הצפנה מאובטחת אינה זמינה במחשב זה (מאגר המפתחות של מערכת ההפעלה לא נמצא). לא ניתן לשמור טוקנים.');
  }
}

/** AES-256-GCM with a key held only in memory. Used by tests and by nothing persistent. */
export class MemoryCipher implements Cipher {
  private key = randomBytes(32);
  isAvailable() { return true; }
  encrypt(plain: string) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
  }
  decrypt(b64: string) {
    const buf = Buffer.from(b64, 'base64');
    const d = createDecipheriv('aes-256-gcm', this.key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  }
}

/** Wraps Electron's safeStorage. Passed in so this module does not import electron. */
export class SafeStorageCipher implements Cipher {
  constructor(private ss: {
    isEncryptionAvailable(): boolean;
    encryptString(s: string): Buffer;
    decryptString(b: Buffer): string;
    getSelectedStorageBackend?: () => string;
  }) {}
  isAvailable() {
    if (!this.ss.isEncryptionAvailable()) return false;
    // On Linux "basic_text" means a hard-coded key: not real protection, so refuse it.
    const backend = this.ss.getSelectedStorageBackend?.();
    return backend !== 'basic_text';
  }
  encrypt(plain: string) {
    if (!this.isAvailable()) throw new EncryptionUnavailableError();
    return this.ss.encryptString(plain).toString('base64');
  }
  decrypt(b64: string) {
    if (!this.isAvailable()) throw new EncryptionUnavailableError();
    return this.ss.decryptString(Buffer.from(b64, 'base64'));
  }
}
