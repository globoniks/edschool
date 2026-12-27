import { config } from 'dotenv';
import { fileURLToPath } from 'url';

/**
 * Reads backend/.env wherever the server is started from: PM2 runs it from the
 * project root. Variables that are already set win.
 */
config();
config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });
