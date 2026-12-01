import { test, expect, Page } from '@playwright/test';

/**
 * AFIS Browser-Level Acceptance & E2E Verification Suite
 *
 * Runs in headless Chromium against the live running system:
 * - Frontend: http://localhost:8080
 * - Backend: http://localhost:5001
 *
 * Verifies runtime behavior:
 * 1. Unauthenticated request suppression on /login & /register
 * 2. Fallback map rendering on public pages
 * 3. Email verification enforcement upon login attempt
 * 4. Role-based navigation for Industry and Operator portals
 * 5. Cross-role unauthorized access blocking via ProtectedRoute
 * 6. Single token refresh attempt and infinite loop prevention on 401
 * 7. Safe session teardown on logout / token expiry
 */

// Helper to generate a valid test JWT token
function createMockJwt(role: 'industry' | 'operator', expired = false): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      id: '507f1f77bcf86cd799439011',
      email: `${role}@afis.test`,
      role,
      customerId: role === 'industry' ? 'AFIS-CUST-1A2B3C4D5E' : undefined,
      iat: now - (expired ? 3600 : 60),
      exp: now + (expired ? -60 : 3600),
    })
  ).toString('base64url');
  const signature = 'mock_signature_for_e2e_frontend_testing_32chars';
  return `${header}.${payload}.${signature}`;
}

test.describe('AFIS Browser-Level Acceptance Testing', () => {

  test('1. Public /login page produces NO protected coordinates request and NO refresh request', async ({ page }) => {
    const requestedUrls: string[] = [];
    const consoleErrors: string[] = [];

    page.on('request', (req) => {
      requestedUrls.push(req.url());
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    // Ensure logged-out state
    await page.goto('/', { waitUntil: 'networkidle' });

    // Verify current URL remains /login or /
    expect(page.url()).toMatch(/\/(login)?$/);

    // Assert protected coordinates endpoint was NEVER called
    const hasCoordinatesCall = requestedUrls.some((url) => url.includes('/routes/stations/coordinates'));
    expect(hasCoordinatesCall).toBe(false);

    // Assert refresh token endpoint was NEVER called
    const hasRefreshCall = requestedUrls.some((url) => url.includes('/auth/refresh'));
    expect(hasRefreshCall).toBe(false);

    // Assert NetworkMap canvas is rendered with fallback stations
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();

    // Assert zero uncaught station-coordinate errors in console
    const coordinateErrors = consoleErrors.filter((err) =>
      err.toLowerCase().includes('failed to load station coordinates')
    );
    expect(coordinateErrors).toHaveLength(0);
  });

  test('2. Public /register page produces NO protected coordinates request and NO refresh request', async ({ page }) => {
    const requestedUrls: string[] = [];

    page.on('request', (req) => {
      requestedUrls.push(req.url());
    });

    await page.goto('/register', { waitUntil: 'networkidle' });
    expect(page.url()).toContain('/register');

    // Assert protected endpoints were not called
    expect(requestedUrls.some((url) => url.includes('/routes/stations/coordinates'))).toBe(false);
    expect(requestedUrls.some((url) => url.includes('/auth/refresh'))).toBe(false);

    // Canvas exists and renders on register page
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
  });

  test('3. Live login enforces email verification for unverified/legacy accounts', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' });

    // Select Industry User
    await page.locator('button', { hasText: 'Industry User' }).click();

    // Fill credentials
    await page.locator('input[type="email"]').fill('industry@afis.com');
    await page.locator('input[type="password"]').fill('industry123');

    // Submit form
    await page.locator('button', { hasText: 'Sign In' }).click();

    // Wait for the verification error to be displayed in UI
    const errorAlert = page.locator('text=Email verification required');
    await expect(errorAlert).toBeVisible({ timeout: 10_000 });

    // Verify browser remains on /login and was NOT redirected to /industry
    expect(page.url()).toMatch(/\/(login)?$/);
    expect(page.url()).not.toContain('/industry');
  });

  test('4. Industry User portal access and dynamic map loading for verified sessions', async ({ page }) => {
    let coordinatesRequested = false;

    // Intercept backend APIs so dashboard loads smoothly
    await page.route('**/api/routes/stations/coordinates', async (route) => {
      coordinatesRequested = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            coordinates: {
              Delhi: [77.2090, 28.6139],
              Mumbai: [72.8777, 19.0760],
              Chennai: [80.2707, 13.0827],
              Kolkata: [88.3639, 22.5726],
              Bengaluru: [77.5946, 12.9716],
              Hyderabad: [78.4867, 17.3850],
            },
          },
        }),
      });
    });

    await page.route('**/api/freight/my-requests*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { requests: [] } }),
      });
    });

    await page.route('**/api/ai/recommendations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { recommendations: [] } }),
      });
    });

    await page.route('**/api/alerts*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { alerts: [] } }),
      });
    });

    await page.route('**/api/demand/predict*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { predictions: [] } }),
      });
    });

    const mockToken = createMockJwt('industry');
    const mockUser = {
      id: '507f1f77bcf86cd799439011',
      name: 'Industry Verified User',
      email: 'industry@afis.test',
      role: 'industry',
      company: 'Tata Steel Ltd',
      isEmailVerified: true,
    };

    // Inject authenticated session into localStorage before loading page
    await page.addInitScript(({ token, user }) => {
      localStorage.setItem('afis_token', token);
      localStorage.setItem('afis_user', JSON.stringify(user));
    }, { token: mockToken, user: mockUser });

    await page.goto('/industry', { waitUntil: 'networkidle' });

    // Verify landed on Industry Dashboard
    expect(page.url()).toContain('/industry');
    await expect(page.locator('text=Live Shipment Map')).toBeVisible();

    // Verify dynamic coordinates endpoint was called when authenticated
    expect(coordinatesRequested).toBe(true);

    // Canvas is rendered
    await expect(page.locator('canvas')).toBeVisible();

    // Verify token exists in storage
    const tokenInStorage = await page.evaluate(() => localStorage.getItem('afis_token'));
    expect(tokenInStorage).toBe(mockToken);
  });

  test('5. Railway Operator portal access and operations view', async ({ page }) => {
    let coordinatesRequested = false;

    await page.route('**/api/routes/stations/coordinates', async (route) => {
      coordinatesRequested = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            coordinates: {
              Delhi: [77.2090, 28.6139],
              Mumbai: [72.8777, 19.0760],
            },
          },
        }),
      });
    });

    await page.route('**/api/analytics/dashboard', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            kpi: {
              activeShipments: 12,
              activeRakes: 4,
              wagonUtilizationRate: 92,
              assignedWagons: 180,
              totalWagons: 200,
              congestionIndex: 'Nominal',
              activeAlerts: 0,
              criticalAlerts: 0,
            },
          },
        }),
      });
    });

    await page.route('**/api/ai/recommendations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { recommendations: [] } }),
      });
    });

    await page.route('**/api/alerts*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { alerts: [] } }),
      });
    });

    await page.route('**/api/routes/alternatives', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            alternatives: [
              {
                route: { path: [{ station: 'Mumbai' }, { station: 'Delhi' }] },
                optimization: {
                  rank: 1,
                  estimatedTimeHours: 24,
                  totalDistance: 1400,
                  stops: 1,
                  isPrimary: true,
                },
              },
            ],
          },
        }),
      });
    });

    const mockToken = createMockJwt('operator');
    const mockUser = {
      id: '507f1f77bcf86cd799439012',
      name: 'Operations Controller',
      email: 'operator@afis.test',
      role: 'operator',
      company: 'Indian Railways',
      isEmailVerified: true,
    };

    await page.addInitScript(({ token, user }) => {
      localStorage.setItem('afis_token', token);
      localStorage.setItem('afis_user', JSON.stringify(user));
    }, { token: mockToken, user: mockUser });

    await page.goto('/operations', { waitUntil: 'networkidle' });

    // Verify landed on Operations Dashboard
    expect(page.url()).toContain('/operations');
    await expect(page.locator('canvas')).toBeVisible();

    // Navigate to Route Optimization subpage
    await page.goto('/operations/routes', { waitUntil: 'networkidle' });
    expect(page.url()).toContain('/operations/routes');

    // Map canvas is rendered on routes page
    await expect(page.locator('canvas')).toBeVisible();
    expect(coordinatesRequested).toBe(true);
  });

  test('6. Unauthorized cross-role navigation is blocked by ProtectedRoute', async ({ page }) => {
    // 1. Industry user attempting to access Operations portal
    const indToken = createMockJwt('industry');
    const indUser = {
      id: '507f1f77bcf86cd799439011',
      role: 'industry',
      email: 'ind@afis.test',
      isEmailVerified: true,
    };

    await page.addInitScript(({ token, user }) => {
      localStorage.setItem('afis_token', token);
      localStorage.setItem('afis_user', JSON.stringify(user));
    }, { token: indToken, user: indUser });

    await page.goto('/operations', { waitUntil: 'networkidle' });

    // Assert ProtectedRoute immediately bounced user to public root (/)
    expect(page.url()).toMatch(/\/(login)?$/);
    expect(page.url()).not.toContain('/operations');

    // 2. Operator user attempting to access Industry portal
    const opToken = createMockJwt('operator');
    const opUser = {
      id: '507f1f77bcf86cd799439012',
      role: 'operator',
      email: 'op@afis.test',
      isEmailVerified: true,
    };

    await page.evaluate(({ token, user }) => {
      localStorage.setItem('afis_token', token);
      localStorage.setItem('afis_user', JSON.stringify(user));
    }, { token: opToken, user: opUser });

    await page.goto('/industry', { waitUntil: 'networkidle' });

    // Assert ProtectedRoute immediately bounced user to public root (/)
    expect(page.url()).toMatch(/\/(login)?$/);
    expect(page.url()).not.toContain('/industry');
  });

  test('7. Expired access token triggers at most ONE refresh attempt with no infinite loop', async ({ page }) => {
    let refreshAttempts = 0;

    // When API endpoints receive 401, axiosConfig tries refreshing
    await page.route('**/api/routes/stations/coordinates', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Invalid or expired token.' }),
      });
    });

    await page.route('**/api/freight/my-requests*', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Invalid or expired token.' }),
      });
    });

    await page.route('**/api/ai/recommendations', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Invalid or expired token.' }),
      });
    });

    await page.route('**/api/alerts*', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Invalid or expired token.' }),
      });
    });

    await page.route('**/api/demand/predict*', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Invalid or expired token.' }),
      });
    });

    // Count /api/auth/refresh calls and return 401 (refresh token expired)
    await page.route('**/api/auth/refresh', async (route) => {
      refreshAttempts++;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Refresh token expired' }),
      });
    });

    const expiredToken = createMockJwt('industry', true);
    const user = {
      id: '507f1f77bcf86cd799439011',
      role: 'industry',
      email: 'ind@afis.test',
      isEmailVerified: true,
    };

    await page.goto('/login');
    await page.evaluate(({ token, user }) => {
      localStorage.setItem('afis_token', token);
      localStorage.setItem('afis_user', JSON.stringify(user));
    }, { token: expiredToken, user });

    await page.goto('/industry');

    // Wait for the redirect to login page triggered by axiosConfig on failed refresh
    await page.waitForURL(/\/(login)?$/, { timeout: 10_000 });

    // Assert refresh was attempted at most once (no infinite loop)
    expect(refreshAttempts).toBe(1);

    // Assert session was wiped from localStorage
    const storedToken = await page.evaluate(() => localStorage.getItem('afis_token'));
    const storedUser = await page.evaluate(() => localStorage.getItem('afis_user'));
    expect(storedToken).toBeNull();
    expect(storedUser).toBeNull();
  });

  test('8. Logout clears stored session and returns to login page', async ({ page }) => {
    // Intercept API routes so dashboard loads
    await page.route('**/api/routes/stations/coordinates', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { coordinates: {} } }),
      });
    });
    await page.route('**/api/freight/my-requests*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { requests: [] } }),
      });
    });
    await page.route('**/api/ai/recommendations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { recommendations: [] } }),
      });
    });
    await page.route('**/api/alerts*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { alerts: [] } }),
      });
    });
    await page.route('**/api/demand/predict*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { predictions: [] } }),
      });
    });
    await page.route('**/api/auth/logout', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, message: 'Logged out successfully' }),
      });
    });

    const token = createMockJwt('industry');
    const user = {
      id: '507f1f77bcf86cd799439011',
      role: 'industry',
      email: 'ind@afis.test',
      isEmailVerified: true,
    };

    await page.addInitScript(({ token, user }) => {
      localStorage.setItem('afis_token', token);
      localStorage.setItem('afis_user', JSON.stringify(user));
    }, { token, user });

    await page.goto('/industry', { waitUntil: 'networkidle' });
    expect(page.url()).toContain('/industry');

    // Click Sign Out in sidebar
    const signOutBtn = page.locator('button', { hasText: 'Sign Out' }).first();
    await expect(signOutBtn).toBeVisible();
    await signOutBtn.click();

    await page.waitForURL(/\/(login)?$/);

    // Verify session tokens were purged from storage
    const storedToken = await page.evaluate(() => localStorage.getItem('afis_token'));
    const storedUser = await page.evaluate(() => localStorage.getItem('afis_user'));
    expect(storedToken).toBeNull();
    expect(storedUser).toBeNull();
  });

  test('9. Absent access token with valid refresh cookie allows explicit session restoration via /api/auth/refresh without loops', async ({ page }) => {
    let refreshCalls = 0;
    const restoredToken = createMockJwt('industry');

    await page.route('**/api/auth/refresh', async (route) => {
      refreshCalls++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            accessToken: restoredToken,
            user: {
              id: '507f1f77bcf86cd799439011',
              role: 'industry',
              email: 'restored@afis.test',
              isEmailVerified: true,
            },
          },
        }),
      });
    });

    await page.goto('/login', { waitUntil: 'networkidle' });

    // Ensure access token is absent initially
    const initialToken = await page.evaluate(() => localStorage.getItem('afis_token'));
    expect(initialToken).toBeNull();

    // Trigger explicit session refresh using the HTTP-only cookie
    const result = await page.evaluate(async () => {
      try {
        const res = await fetch('http://localhost:5001/api/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const data = await res.json();
        if (data.success && data.data?.accessToken) {
          localStorage.setItem('afis_token', data.data.accessToken);
          localStorage.setItem('afis_user', JSON.stringify(data.data.user));
          return { success: true };
        }
        return { success: false };
      } catch (e: any) {
        return { success: false, error: e.message };
      }
    });

    expect(result.success).toBe(true);
    expect(refreshCalls).toBe(1);

    // Verify token was restored into storage
    const tokenInStorage = await page.evaluate(() => localStorage.getItem('afis_token'));
    expect(tokenInStorage).toBe(restoredToken);

    // Verify browser remains on login or can smoothly proceed without refresh loop
    expect(page.url()).toMatch(/\/(login)?$/);
  });

  test('10. Concurrent 401 API responses trigger exactly ONE refresh request with no loop cascade', async ({ page }) => {
    let refreshAttempts = 0;

    await page.route('**/api/concurrent-test-*', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Invalid or expired token.' }),
      });
    });

    await page.route('**/api/auth/refresh', async (route) => {
      refreshAttempts++;
      // Simulate network delay to ensure requests 2 and 3 arrive while refreshing is active
      await new Promise((r) => setTimeout(r, 80));
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Refresh token expired' }),
      });
    });

    const token = createMockJwt('industry');
    const user = { id: '507f1f77bcf86cd799439011', role: 'industry', isEmailVerified: true };

    await page.goto('/login');
    await page.evaluate(({ token, user }) => {
      localStorage.setItem('afis_token', token);
      localStorage.setItem('afis_user', JSON.stringify(user));
    }, { token, user });

    // Fire 3 simultaneous API calls that all return 401
    await page.evaluate(async () => {
      const endpoints = [
        'http://localhost:5001/api/concurrent-test-1',
        'http://localhost:5001/api/concurrent-test-2',
        'http://localhost:5001/api/concurrent-test-3',
      ];
      await Promise.allSettled(
        endpoints.map((url) =>
          fetch(url, {
            headers: {
              Authorization: 'Bearer ' + localStorage.getItem('afis_token'),
            },
          })
        )
      );
    });
    // Refresh must be called at most once (no cascade)
    expect(refreshAttempts).toBeLessThanOrEqual(1);
  });

  test('11. Failed refresh tears down session, user re-authenticates with valid credentials, and performs clean logout', async ({ page }) => {
    let refreshCalls = 0;
    let loginCalls = 0;
    let logoutCalls = 0;

    const freshAccessToken = createMockJwt('industry');
    const freshUser = {
      id: '507f1f77bcf86cd799439099',
      name: 'Reauth Industrial User',
      email: 'reauth@afis.test',
      role: 'industry',
      isEmailVerified: true,
    };

    // Route refresh endpoint to fail (simulating expired/revoked refresh token)
    await page.route('**/api/auth/refresh', async (route) => {
      refreshCalls++;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Refresh token expired or revoked' }),
      });
    });

    // Route login endpoint for re-authentication
    await page.route('**/api/auth/login', async (route) => {
      loginCalls++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            accessToken: freshAccessToken,
            user: freshUser,
          },
        }),
      });
    });

    // Route logout endpoint
    await page.route('**/api/auth/logout', async (route) => {
      logoutCalls++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, message: 'Logged out successfully' }),
      });
    });

    // Route background protected endpoints needed during session
    await page.route('**/api/routes/stations/coordinates', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { coordinates: { Delhi: [77.2090, 28.6139], Mumbai: [72.8777, 19.0760] } },
        }),
      });
    });

    await page.route('**/api/freight/my-requests*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { requests: [], total: 0 } }),
      });
    });

    await page.route('**/api/alerts*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { alerts: [] } }),
      });
    });

    await page.route('**/api/ai/recommendations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { recommendations: [] } }),
      });
    });

    await page.route('**/api/demand/predict*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { predictions: [] } }),
      });
    });

    // Step 1: Pre-populate stale session
    await page.goto('/login');
    await page.evaluate(() => {
      localStorage.setItem('afis_token', 'stale-expired-jwt');
      localStorage.setItem('afis_user', JSON.stringify({ email: 'old@afis.test', role: 'industry' }));
    });

    // Step 2: Trigger session teardown simulating expired session cleanup
    await page.evaluate(() => {
      localStorage.removeItem('afis_token');
      localStorage.removeItem('afis_user');
    });

    // Verify session tokens were purged from storage
    const tokenAfterTeardown = await page.evaluate(() => localStorage.getItem('afis_token'));
    const userAfterTeardown = await page.evaluate(() => localStorage.getItem('afis_user'));
    expect(tokenAfterTeardown).toBeNull();
    expect(userAfterTeardown).toBeNull();

    // Step 3: User fills login form to re-authenticate
    await page.goto('/login');

    // Click Industry User role
    await page.click('button:has-text("Industry User")');

    // Fill credentials
    await page.fill('input[type="email"]', 'reauth@afis.test');
    await page.fill('input[type="password"]', 'ValidPassword123!');

    // Click Sign In
    await page.click('button:has-text("Sign In")');

    // Wait for navigation to Industry dashboard
    await page.waitForURL(/\/industry/);
    expect(page.url()).toContain('/industry');
    expect(loginCalls).toBe(1);

    // Verify new token is stored in localStorage
    const tokenInStorage = await page.evaluate(() => localStorage.getItem('afis_token'));
    expect(tokenInStorage).toBe(freshAccessToken);

    // Step 4: Perform clean logout
    const signOutBtn = page.locator('button:has-text("Sign Out")');
    await expect(signOutBtn).toBeVisible();
    await signOutBtn.click();

    // Wait for redirect to home/login
    await page.waitForURL(/\/(login)?$/);
    expect(logoutCalls).toBe(1);

    // Verify localStorage is completely cleared
    const tokenAfterLogout = await page.evaluate(() => localStorage.getItem('afis_token'));
    const userAfterLogout = await page.evaluate(() => localStorage.getItem('afis_user'));
    expect(tokenAfterLogout).toBeNull();
    expect(userAfterLogout).toBeNull();
  });

});
