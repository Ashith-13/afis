import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Windows visual-regression config.
 * Font rasterisation differs between macOS and Windows, so screenshots taken on one
 * platform cannot be compared on the other. Windows baselines live in their own
 * folder; the macOS baselines in tests/visual-baseline/ are left untouched.
 *
 * Only the screenshot spec runs here. Workflow tests write data and run on their own
 * database via playwright.e2e.config.ts, so they cannot change what is screenshotted.
 */
export default defineConfig({
  ...base,
  testMatch: ['visual.spec.ts'],
  // Seeded local data makes some pages (e.g. 300 wagons) very tall; full-page captures need longer.
  expect: { ...base.expect, timeout: 30_000 },
  snapshotPathTemplate: '{testDir}/visual-baseline-win32/{arg}{ext}',
});
