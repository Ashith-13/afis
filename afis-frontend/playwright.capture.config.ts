import { defineConfig } from '@playwright/test';
import win32 from './playwright.win32.config';

/**
 * Writes fresh screenshots of the visual spec to CAPTURE_DIR (never to the baselines), so a change
 * can be compared region by region before any baseline is updated. Run with --update-snapshots.
 * CAPTURE_DIR must be outside test-results/, which Playwright empties at the start of every run.
 */
const dir = process.env.CAPTURE_DIR;
if (!dir) throw new Error('Set CAPTURE_DIR to a folder outside test-results/');

export default defineConfig({
  ...win32,
  snapshotPathTemplate: `${dir.replace(/\\/g, '/')}/{arg}{ext}`,
});
