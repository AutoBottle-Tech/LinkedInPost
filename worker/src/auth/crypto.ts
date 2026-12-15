import { ConfigError } from '../errors';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Thrown when a stored ciphertext cannot be decrypted (wrong/rotated key or corrupt data). */
export class SecretDecryptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretDecryptError';
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function importAesKey(base64Key: string, usages: Array<'encrypt' | 'decrypt'>): Promise<CryptoKey> {
  let keyBytes: Uint8Array;
  try {
    keyBytes = base64ToBytes(base64Key);
  } catch {
    throw new ConfigError('GITHUB_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  if (keyBytes.byteLength !== 32) {
    throw new ConfigError('GITHUB_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }

  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, usages);
}

export async function encryptSecret(plaintext: string, base64Key: string): Promise<string> {
  const key = await importAesKey(base64Key, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textEncoder.encode(plaintext));

  const payload = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  payload.set(iv, 0);
  payload.set(new Uint8Array(ciphertext), iv.byteLength);
  return bytesToBase64(payload);
}

/** Decrypt a value produced by {@link encryptSecret}; throws {@link SecretDecryptError}(reauthMessage) on failure. */
export async function decryptSecret(ciphertext: string, base64Key: string, reauthMessage: string): Promise<string> {
  const key = await importAesKey(base64Key, ['decrypt']);
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(ciphertext);
  } catch {
    throw new SecretDecryptError(reauthMessage);
  }
  const iv = bytes.slice(0, 12);
  const payload = bytes.slice(12);

  if (iv.byteLength !== 12 || payload.byteLength === 0) {
    throw new SecretDecryptError(reauthMessage);
  }

  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, payload);
    return textDecoder.decode(plaintext);
  } catch {
    throw new SecretDecryptError(reauthMessage);
  }
}
