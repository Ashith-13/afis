import { defineConfig, devices } from '@playwright/test';

/**
 * AFIS Playwright configuration.
 * Used for Phase 0B visual-baseline captures and ongoing screenshot regression.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,   // sequential so screenshots land in a deterministic order
  retries: 0,
  timeout: 60_000,
  expect: {
    // tolerance for screenshot comparison — 2 % changed pixels allowed
    toHaveScreenshot: { maxDiffPixelRatio: 0.02 },
  },
  snapshotPathTemplate: '{testDir}/visual-baseline/{arg}{ext}',
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: 'http://localhost:8080',
    viewport: { width: 1440, height: 900 },
    // Disable CSS transitions/animations so screenshots are stable
    reducedMotion: 'reduce',
    // Wait for network to be idle before screenshotting
    actionTimeout: 30_000,
    screenshot: 'off',   // managed manually in tests
    video: 'off',
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  // No webServer block — backend + frontend are started externally by the spec setup
});
