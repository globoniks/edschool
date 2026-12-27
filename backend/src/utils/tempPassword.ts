import { randomInt } from 'crypto';

/** No 0/O or 1/l/I: an admin usually reads this out to someone over the phone. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

export const generateTempPassword = (length = 12): string =>
  Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
