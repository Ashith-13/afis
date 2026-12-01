/**
 * End-to-end booking decision workflow across both portals (real backend, local stack).
 *
 *   industry books -> operator requests info -> industry answers
 *   -> operator sends a partial offer ("Modify") -> industry accepts -> booking approved
 *
 * Runs on the isolated e2e stack (playwright.e2e.config.ts: afis_e2e database, API 5002,
 * UI 8081), never against the screenshot database or a shared one: it creates real bookings.
 */
import { test, expect, Page } from '@playwright/test';

const INDUSTRY_EMAIL = process.env.E2E_INDUSTRY_EMAIL || 'industry@afis.com';
const INDUSTRY_PASS  = process.env.E2E_INDUSTRY_PASSWORD || 'industry123';
const OPERATOR_EMAIL = process.env.E2E_OPERATOR_EMAIL || 'operator@afis.com';
const OPERATOR_PASS  = process.env.E2E_OPERATOR_PASSWORD || 'operator123';
const API_BASE       = process.env.E2E_API_URL || 'http://localhost:5002/api';

async function login(page: Page, role: 'industry' | 'operator') {
  await page.goto('/');
  await page.locator('button', { hasText: role === 'operator' ? 'Railway Operator' : 'Industry User' }).click();
  await page.locator('input[type="email"]').fill(role === 'operator' ? OPERATOR_EMAIL : INDUSTRY_EMAIL);
  await page.locator('input[type="password"]').fill(role === 'operator' ? OPERATOR_PASS : INDUSTRY_PASS);
  await page.locator('button', { hasText: 'Sign In' }).click();
  // Operators land on the incoming-request inbox.
  await page.waitForURL(role === 'operator' ? '**/operations/approvals' : '**/industry');
}

function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Operator finds a booking the way a controller would: choose the queue tab, search by reference. */
async function findInQueue(page: Page, tab: string, ref: string) {
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
  await page.getByLabel('Search bookings').fill(ref);
  const card = page.locator('div.glass-card').filter({ hasText: ref });
  await expect(card).toHaveCount(1);
  return card;
}

async function expectNotInQueue(page: Page, tab: string, ref: string) {
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
  await page.getByLabel('Search bookings').fill(ref);
  await expect(page.locator('div.glass-card').filter({ hasText: ref })).toHaveCount(0);
}

/** Inbox row -> that booking's request workspace. */
async function openRequest(page: Page, card: ReturnType<Page['locator']>, ref: string) {
  await card.getByRole('button', { name: `Open company request ${ref}` }).click();
  await page.waitForURL(/\/operations\/approvals\/[a-f0-9]{24}$/);
  await expect(page.getByText(`Selected request ${ref}`)).toBeVisible();
}

test('operator and customer complete an info request and a partial offer', async ({ browser }) => {
  const industry = await browser.newPage();
  const operator = await browser.newPage();
  await login(industry, 'industry');
  await login(operator, 'operator');

  // 1. Customer books (through the API with the customer's own session token).
  const token = await industry.evaluate(() => localStorage.getItem('afis_token'));
  const created = await industry.request.post(`${API_BASE}/freight`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 1500, preferredDate: inDays(6), requiredDeliveryDate: inDays(14) },
  });
  expect(created.status()).toBe(201);
  const ref: string = (await created.json()).data.freight.bookingRef;
  expect(ref).toMatch(/^AFIS-\d{6}-/);

  // 2. Operator opens the request from the inbox and asks for information.
  await operator.goto('/operations/approvals');
  await openRequest(operator, await findInQueue(operator, 'Review', ref), ref);
  await operator.getByRole('button', { name: 'Request information' }).click();
  await operator.getByLabel(/Question for the customer/).fill('Please confirm the siding loading window');
  await operator.getByRole('button', { name: 'Send request' }).click();
  await expect(operator.getByText('Customer: answer the information request')).toBeVisible();
  await operator.getByRole('link', { name: 'Incoming requests' }).click();
  // The booking leaves Review and waits on the customer.
  await expectNotInQueue(operator, 'Review', ref);
  const waiting = await findInQueue(operator, 'Awaiting customer', ref);
  await expect(waiting.getByText('Awaiting customer: Please confirm the siding loading window')).toBeVisible();

  // 3. Customer answers on the tracking page.
  await industry.goto('/industry/tracking');
  await industry.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(industry.getByText('Operator asks: Please confirm the siding loading window')).toBeVisible();
  await industry.getByLabel('Your response to the operator').fill('Loading window is 06:00 to 14:00 daily');
  await industry.getByRole('button', { name: 'Send response' }).click();
  await expect(industry.getByText('Operator asks:')).toHaveCount(0);

  // 4. Operator sees the answer, reviews the analysis and sends a partial offer.
  await operator.reload();
  const card2 = await findInQueue(operator, 'Review', ref);
  await expect(card2.getByText('Customer response: Loading window is 06:00 to 14:00 daily')).toBeVisible();
  await expect(card2.getByText(/Operator: customer answered; decide/)).toBeVisible();
  await openRequest(operator, card2, ref);

  // Analysis: sourced checks and a rule-based recommendation, never a probability.
  await expect(operator.getByText('Wagons ready by the requested dispatch')).toBeVisible();
  await expect(operator.getByText(/not a probability and not an authorisation/)).toBeVisible();
  await expect(operator.getByText(/Nothing here comes from FOIS\/CRIS/)).toBeVisible();
  await expect(operator.getByText(/confidence/i)).toHaveCount(0);

  await operator.getByRole('button', { name: 'Revised or partial offer' }).click();
  await operator.getByLabel('Offered quantity (MT)').fill('1000');
  await operator.getByLabel(/^Reason/).fill('Only 1,000 MT of BOXN capacity on this date');
  await operator.getByRole('button', { name: 'Send offer' }).click();
  await expect(operator.getByText(/Customer: respond to the revised offer \(v1\)/)).toBeVisible();
  await operator.getByRole('link', { name: 'Incoming requests' }).click();
  const offered = await findInQueue(operator, 'Awaiting customer', ref);
  await expect(offered.getByText(/Offer sent: 1000 MT/)).toBeVisible();

  // 5. Customer accepts; booking becomes approved on the offered terms.
  await industry.reload();
  await industry.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(industry.getByText(/Revised offer: 1000 MT of 1500 MT requested/)).toBeVisible();
  await industry.getByRole('button', { name: 'Accept' }).click();
  await expect(industry.getByText('Customer accepted revised offer')).toBeVisible();

  const final = await industry.request.get(`${API_BASE}/freight/ref/${ref}`, { headers: { Authorization: `Bearer ${token}` } });
  const freight = (await final.json()).data.freight;
  expect(freight.status).toBe('approved');
  expect(freight.quantity).toBe(1000);
  expect(freight.requestedQuantity).toBe(1500);
  expect(freight.decisions.map((d: { action: string }) => d.action)).toEqual(['request-info', 'respond-info', 'offer', 'accept-offer']);

  await industry.close();
  await operator.close();
});

test('customer books through the form, then reports a delivery shortage that the operator resolves', async ({ browser }) => {
  const industry = await browser.newPage();
  const operator = await browser.newPage();
  await login(industry, 'industry');
  await login(operator, 'operator');
  const customerToken = await industry.evaluate(() => localStorage.getItem('afis_token'));
  const operatorToken = await operator.evaluate(() => localStorage.getItem('afis_token'));
  const asOperator = { Authorization: `Bearer ${operatorToken}` };

  // 0. Dashboard map: this company's bookings at their stations, from its own records.
  await industry.goto('/industry');
  const overview = industry.getByRole('region', { name: 'Map of your freight origins and destinations' });
  await expect(overview).toBeVisible();
  await expect(industry.locator('.afis-geo-map figcaption').first()).toContainText("booking record(s) of your company");

  // 1. Booking form: all required fields including the new required delivery date.
  await industry.goto('/industry/booking');
  const pick = async (placeholder: string, option: string) => {
    await industry.getByRole('combobox').filter({ hasText: placeholder }).click();
    await industry.getByRole('option', { name: option, exact: true }).click();
  };
  await pick('Select source station', 'Mumbai');
  await pick('Select destination', 'Delhi');
  // The map shows the chosen stations and the candidate path on the planning network.
  await expect(industry.getByRole('region', { name: 'Map for choosing origin and destination stations' })).toBeVisible();
  await expect(industry.locator('.afis-geo-map figcaption')).toContainText(/Candidate path Mumbai → .* → Delhi: [\d,.]+ km on /);
  expect(await industry.locator('.afis-geo-map .leaflet-overlay-pane path[stroke="#38bdf8"]').count()).toBeGreaterThan(0);
  await pick('Select commodity', 'Coal');
  await industry.getByPlaceholder('e.g., 2400').fill('116');
  await industry.locator('input[type="date"]').first().fill(inDays(5));
  await industry.getByLabel('Required Delivery Date').fill(inDays(12));
  await pick('Select priority', 'High');
  await industry.getByLabel('Bulk / loose').check();
  await industry.getByLabel('Special Instructions').fill('Siding 2, contact shift supervisor');
  // Wagons needed is computed by the backend from fleet records, not typed by the customer.
  await expect(industry.getByText(/× (BOXN|BOBR)/).first()).toBeVisible();
  await industry.getByRole('button', { name: /Submit Booking/ }).click();
  await expect(industry.getByText(/Booking AFIS-\d{6}-\w{7} created/)).toBeVisible();

  const mine = await industry.request.get(`${API_BASE}/freight/my-requests?limit=1`, { headers: { Authorization: `Bearer ${customerToken}` } });
  const booking = (await mine.json()).data.requests[0];
  expect(booking.handlingRequirements).toEqual(['bulk-loose']);
  expect(booking.specialInstructions).toBe('Siding 2, contact shift supervisor');
  expect(booking.wagonRequirement.recommended).toBeTruthy();
  const ref: string = booking.bookingRef;

  // 2. Operator approves, dispatches with two available BOXN wagons and records delivery (API).
  const wagons = (await (await operator.request.get(`${API_BASE}/wagons?status=available`, { headers: asOperator })).json()).data.wagons
    .filter((w: { wagonType: string }) => w.wagonType === 'BOXN').slice(0, 2).map((w: { _id: string }) => w._id);
  expect(wagons).toHaveLength(2);
  expect((await operator.request.put(`${API_BASE}/freight/approve/${booking._id}`, { headers: asOperator, data: { assignedWagons: wagons } })).status()).toBe(200);
  expect((await operator.request.put(`${API_BASE}/freight/dispatch/${booking._id}`, { headers: asOperator, data: {} })).status()).toBe(200);
  expect((await operator.request.put(`${API_BASE}/freight/deliver/${booking._id}`, { headers: asOperator, data: { deliveredQuantityTonnes: 100 } })).status()).toBe(200);

  // 3. Customer sees the delivery record and reports a shortage.
  await industry.goto('/industry/tracking');
  await industry.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(industry.getByText(/100 t of 116 t \(operator-entered\)/)).toBeVisible();
  // The shipment map shows recorded events and the planned path; nothing is animated as live.
  await expect(industry.getByRole('region', { name: 'Map of the selected shipment' })).toBeVisible();
  await expect(industry.locator('.afis-geo-map figcaption')).toContainText('nothing on this map moves');
  expect(await industry.locator('canvas').count()).toBe(0);
  await industry.getByRole('button', { name: 'Report discrepancy' }).click();
  await industry.getByLabel('Discrepancy type').click();
  await industry.getByRole('option', { name: 'Shortage' }).click();
  await industry.getByLabel('Short by (tonnes)').fill('16');
  await industry.getByLabel('Discrepancy description').fill('16 t short against loading weight');
  await industry.getByRole('button', { name: 'Submit report' }).click();
  await expect(industry.getByText('shortage · open')).toBeVisible();

  // 4. Operator's Approvals badge shows work waiting; they close the report.
  await operator.goto('/operations/approvals');
  await expect(operator.getByLabel(/booking(s)? need(s)? action/)).toBeVisible();
  const card = await findInQueue(operator, 'Exceptions', ref);
  await expect(card.getByText(/Exception: 1 open discrepancy report/)).toBeVisible();
  await openRequest(operator, card, ref);
  await expect(operator.getByText(/Open shortage report: 16 t short against loading weight \(claimed 16 t\)/)).toBeVisible();
  await operator.getByRole('button', { name: 'Resolve', exact: true }).click();
  await operator.getByLabel(/^Reason/).fill('Shortage confirmed at weighbridge; claim CL-204 opened');
  await operator.getByRole('button', { name: 'Close report' }).click();
  await expect(operator.getByText(/Open shortage report/)).toHaveCount(0);

  // 5. Customer sees the operator's resolution.
  await industry.reload();
  await industry.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(industry.getByText('shortage · resolved')).toBeVisible();
  await expect(industry.getByText('Operator: Shortage confirmed at weighbridge; claim CL-204 opened')).toBeVisible();

  await industry.close();
  await operator.close();
});
