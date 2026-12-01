/**
 * encryption.ts
 * Field-Level Encryption for Sensitive Data (PII, Financial)
 * Uses AES-256-GCM for authenticated encryption
 */

import crypto from 'crypto';
import env from '../config/env';

// Encryption configuration
const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32; // 256 bits
const IV_LENGTH = 12;  // 96 bits for GCM
const TAG_LENGTH = 16; // 128 bits
const SALT_LENGTH = 32;

// Master key from environment
const MASTER_KEY = env.ENCRYPTION_MASTER_KEY || env.JWT_SECRET || 'default-master-key-change-in-production';

// Derive encryption key from master key
let derivedKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (derivedKey) return derivedKey;

  // Use PBKDF2 to derive key from master key
  const salt = crypto.createHash('sha256').update('afis-salt-v1').digest(); // Fixed salt for deterministic derivation
  derivedKey = crypto.pbkdf2Sync(MASTER_KEY, salt, 100000, KEY_LENGTH, 'sha256');
  return derivedKey;
}

/**
 * Encrypt a plaintext string
 * Returns: base64(iv + ciphertext + authTag)
 */
export function encrypt(plaintext: string): string {
  if (!plaintext) return '';

  try {
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);

    const authTag = cipher.getAuthTag();

    // Combine: iv + ciphertext + authTag
    const combined = Buffer.concat([iv, ciphertext, authTag]);
    return combined.toString('base64');
  } catch (error) {
    console.error('Encryption failed:', error);
    throw new Error('Encryption failed');
  }
}

/**
 * Decrypt a ciphertext string
 * Expects: base64(iv + ciphertext + authTag)
 */
export function decrypt(ciphertextB64: string): string {
  if (!ciphertextB64) return '';

  try {
    const key = getEncryptionKey();
    const combined = Buffer.from(ciphertextB64, 'base64');

    // Extract components
    const iv = combined.subarray(0, IV_LENGTH);
    const authTag = combined.subarray(combined.length - TAG_LENGTH);
    const ciphertext = combined.subarray(IV_LENGTH, combined.length - TAG_LENGTH);

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return plaintext.toString('utf8');
  } catch (error) {
    console.error('Decryption failed:', error);
    throw new Error('Decryption failed - data may be corrupted or key mismatch');
  }
}

/**
 * Encrypt an object's sensitive fields
 */
export function encryptFields<T extends Record<string, any>>(
  obj: T,
  fields: (keyof T)[]
): T {
  const result = { ...obj };

  for (const field of fields) {
    if (result[field] !== undefined && result[field] !== null) {
      const value = typeof result[field] === 'string'
        ? result[field]
        : JSON.stringify(result[field]);
      (result as any)[field] = encrypt(value);
    }
  }

  return result;
}

/**
 * Decrypt an object's sensitive fields
 */
export function decryptFields<T extends Record<string, any>>(
  obj: T,
  fields: (keyof T)[]
): T {
  const result = { ...obj };

  for (const field of fields) {
    if (result[field] !== undefined && result[field] !== null) {
      try {
        const decrypted = decrypt(result[field] as string);
        // Try to parse as JSON, fallback to string
        try {
          (result as any)[field] = JSON.parse(decrypted);
        } catch {
          (result as any)[field] = decrypted;
        }
      } catch {
        // If decryption fails, leave as is (maybe already plaintext)
        console.warn(`Failed to decrypt field: ${String(field)}`);
      }
    }
  }

  return result;
}

/**
 * Hash sensitive data for indexing/searching (one-way)
 * Uses HMAC-SHA256 with a separate key
 */
const HMAC_KEY = crypto.createHash('sha256').update(MASTER_KEY + '-hmac').digest();

export function hashForIndex(value: string): string {
  return crypto.createHmac('sha256', HMAC_KEY).update(value).digest('hex');
}

/**
 * Generate a secure random token
 */
export function generateSecureToken(length: number = 32): string {
  return crypto.randomBytes(length).toString('hex');
}

/**
 * Generate API key with prefix
 */
export function generateApiKey(prefix: string = 'afis'): string {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  return `${prefix}_${randomPart}`;
}

/**
 * Verify API key format (not cryptographic verification)
 */
export function verifyApiKeyFormat(apiKey: string, prefix: string = 'afis'): boolean {
  return apiKey.startsWith(`${prefix}_`) && apiKey.length > prefix.length + 1;
}

/**
 * Encryption key rotation support
 * In production, implement with key versioning and re-encryption jobs
 */
export interface EncryptionKeyVersion {
  version: number;
  key: Buffer;
  createdAt: Date;
  active: boolean;
}

const keyVersions: EncryptionKeyVersion[] = [];

export function getCurrentKeyVersion(): number {
  return keyVersions.length > 0 ? keyVersions[keyVersions.length - 1].version : 1;
}

export function addKeyVersion(newMasterKey: string): EncryptionKeyVersion {
  const salt = crypto.createHash('sha256').update(`afis-salt-v${keyVersions.length + 1}`).digest();
  const key = crypto.pbkdf2Sync(newMasterKey, salt, 100000, KEY_LENGTH, 'sha256');

  const version: EncryptionKeyVersion = {
    version: keyVersions.length + 1,
    key,
    createdAt: new Date(),
    active: true,
  };

  // Deactivate previous keys
  for (const kv of keyVersions) {
    kv.active = false;
  }

  keyVersions.push(version);
  return version;
}

export function encryptWithVersion(plaintext: string, version: number): string {
  const keyVersion = keyVersions.find(v => v.version === version);
  if (!keyVersion) throw new Error(`Key version ${version} not found`);

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, keyVersion.key, iv);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  // Format: version(1 byte) + iv + ciphertext + authTag
  const versionByte = Buffer.from([version]);
  const combined = Buffer.concat([versionByte, iv, ciphertext, authTag]);
  return combined.toString('base64');
}

export function decryptWithVersion(ciphertextB64: string): string {
  const combined = Buffer.from(ciphertextB64, 'base64');

  // Extract version
  const version = combined[0];
  const keyVersion = keyVersions.find(v => v.version === version);
  if (!keyVersion) throw new Error(`Key version ${version} not found`);

  const iv = combined.subarray(1, 1 + IV_LENGTH);
  const authTag = combined.subarray(combined.length - TAG_LENGTH);
  const ciphertext = combined.subarray(1 + IV_LENGTH, combined.length - TAG_LENGTH);

  const decipher = crypto.createDecipheriv(ALGORITHM, keyVersion.key, iv);
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return plaintext.toString('utf8');
}

export default {
  encrypt,
  decrypt,
  encryptFields,
  decryptFields,
  hashForIndex,
  generateSecureToken,
  generateApiKey,
  verifyApiKeyFormat,
  addKeyVersion,
  getCurrentKeyVersion,
  encryptWithVersion,
  decryptWithVersion,
};