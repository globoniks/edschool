import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { AppError } from '../middleware/errorHandler.js';

/**
 * Encrypts the credentials schools give us, so that a copy of the database alone
 * does not expose them. `context` ties a value to its row and column: a secret
 * copied to another school's row does not decrypt there.
 */
const key = (): Buffer => {
  const secret = process.env.SETTINGS_ENCRYPTION_KEY ?? '';
  if (secret.length < 32) {
    throw new AppError('Payment settings cannot be stored yet: SETTINGS_ENCRYPTION_KEY is not set on the server', 503);
  }
  return createHash('sha256').update(secret).digest();
};

export function seal(plain: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function open(sealed: string, context: string): string {
  const raw = Buffer.from(sealed, 'base64');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('The saved payment keys can no longer be read. Enter them again in Online payments.', 503);
  }
}

/** Compares without revealing, through timing, how much of a guess was right. */
export function safeEqual(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export const hmacHex = (data: string | Buffer, secret: string) =>
  createHmac('sha256', secret).update(data).digest('hex');
