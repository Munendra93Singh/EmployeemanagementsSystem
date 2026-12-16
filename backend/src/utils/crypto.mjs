import crypto from 'node:crypto';
import { config } from '../config/env.mjs';

function deriveKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest();
}

export function encryptSensitive(plainText, secret = config.encryptionKey) {
  if (plainText === undefined || plainText === null || plainText === '') {
    return '';
  }
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(String(plainText), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSensitive(cipherText, secret = config.encryptionKey) {
  if (!cipherText || typeof cipherText !== 'string') {
    return '';
  }
  if (!cipherText.startsWith('enc:v1:')) {
    return cipherText;
  }
  const parts = cipherText.split(':');
  if (parts.length !== 5) {
    throw new Error('Invalid encrypted payload format');
  }
  const [, , ivB64, tagB64, dataB64] = parts;
  const key = deriveKey(secret);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}
