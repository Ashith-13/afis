/**
 * AFIS Visual Baseline Spec — Phase 0B
 *
 * Captures a full-page screenshot of every page in both portals (industry + operations)
 * at 1440×900 with animations disabled and network idle.
 *
 * Login is performed once per portal in beforeAll and reused across tests.
 * Dynamic regions (timestamps, clocks, canvas animations, random-fed charts) are masked.
 * Snapshots are saved directly to tests/visual-baseline/ with maxDiffPixelRatio: 0.02 tolerance.
 */

import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';

// Map tiles are answered with a blank tile: screenshots do not depend on live tile content, and
// automated runs send no requests to the OpenStreetMap / OpenRailwayMap tile servers (usage policies).
const BLANK_TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const TILE_HOSTS = /^https:\/\/(tile\.openstreetmap\.org|tiles\.openrailwaymap\.org)\//;
// Operator recommendations count bookings in the last 30 days and wagons due within 7 days of the
// real date, so the dashboard drifts with the calendar; this recorded response keeps it deterministic.
const AI_RECOMMENDATIONS = fs.readFileSync(new URL('./fixtures/ai-recommendations-operations.json', import.meta.url), 'utf8');
// The Analytics page shows bookings of the last 30 days and booked tonnage of the last 6 months
// relative to today; these responses were recorded from afis_local (26 Oct 2026) for the same reason.
const ANALYTICS_DASHBOARD = fs.readFileSync(new URL('./fixtures/analytics-dashboard-operations.json', import.meta.url), 'utf8');
const DEMAND_PREDICT = JSON.parse(fs.readFileSync(new URL('./fixtures/demand-predict-mumbai.json', import.meta.url), 'utf8')) as Record<string, unknown>;

// ─── Single source of truth for credentials with local defaults ──────────────
const INDUSTRY_EMAIL = process.env.E2E_INDUSTRY_EMAIL || 'industry@afis.com';
const INDUSTRY_PASS  = process.env.E2E_INDUSTRY_PASSWORD || 'industry123';
const OPERATOR_EMAIL = process.env.E2E_OPERATOR_EMAIL || 'operator@afis.com';
const OPERATOR_PASS  = process.env.E2E_OPERATOR_PASSWORD || 'operator123';

// ─── Common dynamic selectors to mask across all pages ───────────────────────
const GLOBAL_DYNAMIC_SELECTORS = [
  'canvas',                                            // Animated NetworkMap dots
  '[data-testid="timestamp"]',                         // Explicit timestamps
  '.timestamp',                                        // Timestamp class
  'time',                                              // HTML time elements
  '[data-sonner-toaster]',                             // Ephemeral toast notifications
  '[role="status"]',                                   // Status announcements
  '.recharts-tooltip-wrapper',                         // Recharts hover overlays
  '[data-testid="alert-count"]',                        // Badges updating via websocket
  '[aria-live]',                                       // Live screenreader regions
  'span.text-xs.text-muted-foreground.whitespace-nowrap', // Alert times in headers/lists
];

// ─── Disable all CSS animations and transitions ──────────────────────────────
async function disableAnimations(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        animation-duration: 0s !important;
        animation-delay: 0s !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
      }
    `,
  });
}

// ─── Wait for page stability ─────────────────────────────────────────────────
async function waitForStable(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(600);
}

// ─── UI Login helper (executed once per portal) ───────────────────────────────
async function loginAs(
  page: Page,
  role: 'industry' | 'operator',
  email: string,
  pass: string
): Promise<void> {
  await page.route(TILE_HOSTS, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: BLANK_TILE }));

  // Install global style injector before navigation
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.innerHTML = `
      *, *::before, *::after {
        animation-duration: 0s !important;
        animation-delay: 0s !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
      }
    `;
    if (document.head) {
      document.head.appendChild(style);
    } else {
      document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
    }
  });

  await page.goto('/', { waitUntil: 'networkidle' });
  await disableAnimations(page);

  // Select appropriate role card
  const roleLabel = role === 'operator' ? 'Railway Operator' : 'Industry User';
  await page.locator('button', { hasText: roleLabel }).click();

  // Fill credentials
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(pass);

  // Submit login form
  await page.locator('button', { hasText: 'Sign In' }).click();

  // Wait for redirect to portal landing page (operators land on the incoming-request inbox)
  const expectedUrl = role === 'operator' ? '**/operations/approvals' : '**/industry';
  await page.waitForURL(expectedUrl, { timeout: 25_000 });
  await waitForStable(page);
}

// ─── Capture and compare full-page screenshot ─────────────────────────────────
async function capture(page: Page, snapshotName: string, extraSelectors: string[] = []): Promise<void> {
  await disableAnimations(page);
  await waitForStable(page);

  const locatorsToMask: Locator[] = [];
  const allSelectors = [...GLOBAL_DYNAMIC_SELECTORS, ...extraSelectors];

  for (const selector of allSelectors) {
    const loc = page.locator(selector);
    const count = await loc.count();
    if (count > 0) {
      locatorsToMask.push(loc);
    }
  }

  await expect(page).toHaveScreenshot(`${snapshotName}.png`, {
    fullPage: true,
    mask: locatorsToMask,
    maxDiffPixelRatio: 0.02,
    animations: 'disabled',
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// INDUSTRY PORTAL (3 pages, login once)
// ══════════════════════════════════════════════════════════════════════════════

test.describe.serial('Industry portal', () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await loginAs(page, 'industry', INDUSTRY_EMAIL, INDUSTRY_PASS);
  });

  test.afterAll(async () => {
    await page.close();
  });

  test('industry-dashboard', async () => {
    // Intercept /api/alerts to restore deterministic 3-alert state matching baseline screenshot
    await page.route('**/api/alerts*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          message: 'Success',
          data: {
            alerts: [
              {
                _id: '673f11111111111111111111',
                message: '19 freight requests pending for over 1 hour without operator review',
                severity: 'warning',
                category: 'operational',
                timestamp: '2026-10-14T03:59:49.000Z',
              },
              {
                _id: '673f22222222222222222222',
                message: 'Train #12952 Mumbai Rajdhani delayed by 3h at Vadodara Junction due to signal failure',
                severity: 'critical',
                category: 'delay',
                timestamp: '2026-10-14T03:49:11.000Z',
              },
              {
                _id: '673f33333333333333333333',
                message: 'High congestion detected at Nagpur Junction — 14 freight trains queued',
                severity: 'critical',
                category: 'congestion',
                timestamp: '2026-10-14T03:21:11.000Z',
              },
            ],
            summary: { total: 3, critical: 2, warning: 1, info: 0 },
          },
          timestamp: '2026-10-14T04:00:00.000Z',
        }),
      });
    });

    await page.goto('/industry', { waitUntil: 'networkidle' });
    await capture(page, 'industry-dashboard');
    await page.unroute('**/api/alerts*');
  });

  test('industry-booking', async () => {
    await page.goto('/industry/booking', { waitUntil: 'networkidle' });
    await capture(page, 'industry-booking');
  });

  test('industry-tracking', async () => {
    await page.goto('/industry/tracking', { waitUntil: 'networkidle' });
    // Mask shipment event timeline dates
    await capture(page, 'industry-tracking', [
      '.relative.pl-6 p.text-muted-foreground',
      'div.flex.items-center.justify-between.text-xs p.text-muted-foreground',
    ]);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// OPERATIONS PORTAL (10 pages, login once)
// ══════════════════════════════════════════════════════════════════════════════

test.describe.serial('Operations portal', () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await loginAs(page, 'operator', OPERATOR_EMAIL, OPERATOR_PASS);
  });

  test.afterAll(async () => {
    await page.close();
  });

  test('operations-dashboard', async () => {
    await page.route('**/api/ai/recommendations', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: AI_RECOMMENDATIONS }));
    await page.goto('/operations', { waitUntil: 'networkidle' });
    await capture(page, 'operations-dashboard');
    await page.unroute('**/api/ai/recommendations');
  });

  test('operations-demand', async () => {
    await page.goto('/operations/demand', { waitUntil: 'networkidle' });
    // Mask random-fallback Regional Demand Heatmap chart
    await capture(page, 'operations-demand', [
      'div:has(> h3:has-text("Regional Demand Heatmap")) .recharts-responsive-container',
    ]);
  });

  test('operations-wagons', async () => {
    await page.goto('/operations/wagons', { waitUntil: 'networkidle' });
    await capture(page, 'operations-wagons');
  });

  test('operations-rakes', async () => {
    await page.goto('/operations/rakes', { waitUntil: 'networkidle' });
    await capture(page, 'operations-rakes');
  });

  test('operations-routes', async () => {
    await page.goto('/operations/routes', { waitUntil: 'networkidle' });
    await capture(page, 'operations-routes');
  });

  test('operations-simulation', async () => {
    await page.goto('/operations/simulation', { waitUntil: 'networkidle' });
    await capture(page, 'operations-simulation');
  });

  test('operations-ai', async () => {
    await page.goto('/operations/ai', { waitUntil: 'networkidle' });
    await capture(page, 'operations-ai');
  });

  test('operations-analytics', async () => {
    await page.route('**/api/analytics/dashboard', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: ANALYTICS_DASHBOARD }));
    await page.route('**/api/demand/predict*', (route) => {
      const commodity = new URL(route.request().url()).searchParams.get('commodity') || '';
      const body = DEMAND_PREDICT[commodity];
      return body ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }) : route.continue();
    });
    await page.goto('/operations/analytics', { waitUntil: 'networkidle' });
    await capture(page, 'operations-analytics');
    await page.unroute('**/api/analytics/dashboard');
    await page.unroute('**/api/demand/predict*');
  });

  test('operations-alerts', async () => {
    await page.goto('/operations/alerts', { waitUntil: 'networkidle' });
    await capture(page, 'operations-alerts', [
      'span:has-text("AM")',
      'span:has-text("PM")',
    ]);
  });

  test('operations-approvals', async () => {
    await page.goto('/operations/approvals', { waitUntil: 'networkidle' });
    await capture(page, 'operations-approvals');
  });
});
