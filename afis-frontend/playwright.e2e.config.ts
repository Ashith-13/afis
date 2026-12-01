import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Browser end-to-end workflow tests on an ISOLATED stack.
 *
 * These tests create companies, bookings, deliveries, offers and payment attempts, so they
 * run against their own database (afis_e2e, dropped and re-seeded on every run), their own
 * API and their own UI. The screenshot comparison keeps using the untouched afis_local
 * database on 5001/8080.
 *
 * Ports default to 5002 (API) and 8081 (UI); set E2E_API_PORT / E2E_UI_PORT when those are
 * taken by something else on the machine.
 *
 * Prerequisite: the local replica set is running (node afis-backend/scripts/local-mongo.js).
 *   npx playwright test -c playwright.e2e.config.ts
 */
const API_PORT = process.env.E2E_API_PORT || '5002';
const UI_PORT = process.env.E2E_UI_PORT || '8081';
export const E2E_API_URL = `http://localhost:${API_PORT}/api`;
// Specs read this (workers inherit the environment of the main process).
process.env.E2E_API_URL = E2E_API_URL;

export default defineConfig({
  ...base,
  testMatch: ['booking-workflow.spec.ts', 'company-portal.spec.ts', 'operator-workflow.spec.ts', 'wagon-allocation.spec.ts'],
  // Specs share the operator account and the wagon pool, so they run one at a time.
  workers: 1,
  snapshotPathTemplate: '{testDir}/__e2e-snapshots__/{arg}{ext}',
  use: { ...base.use, baseURL: `http://localhost:${UI_PORT}` },
  webServer: [
    {
      command: 'node ../afis-backend/scripts/e2e-backend.js',
      url: `http://localhost:${API_PORT}/health/live`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
      env: { E2E_BACKEND_PORT: API_PORT, E2E_FRONTEND_URL: `http://localhost:${UI_PORT}` },
    },
    {
      command: `npx vite --port ${UI_PORT} --strictPort`,
      url: `http://localhost:${UI_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      // No OpenStreetMap tile requests from automated runs (OSMF tile usage policy).
      env: { VITE_API_URL: E2E_API_URL, VITE_MAP_TILES: 'off' },
    },
  ],
});
