import { createRequire } from 'node:module';
import type sharpFactory from 'sharp';

// The backend's CommonJS compiler sees Sharp's ESM types. Load its callable CommonJS export.
export const sharp = createRequire(__filename)('sharp') as typeof sharpFactory;
