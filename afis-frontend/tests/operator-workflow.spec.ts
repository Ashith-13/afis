/**
 * Railway operator workflow, end to end in the browser (isolated afis_e2e stack):
 *
 *   operator login -> Dashboard -> Approvals -> request list -> open the exact booking's analysis
 *   -> (refresh keeps the booking) -> propose a delayed option -> customer sees it and explicitly
 *   agrees to wait -> operator sees the consent and approves -> customer portal, notifications and
 *   audit history all show the outcome.
 *
 * A second test covers decline -> back to operator review -> rejection with a reason.
 * The booking is a real persisted record created through the customer API on the test database.
 */
import { test, expect, Page, APIRequestContext } from '@playwright/test';

const API = process.env.E2E_API_URL || 'http://localhost:5002/api';
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Opt-in evidence screenshots (E2E_EVIDENCE=1) for docs/evidence/operator-workflow/. */
async function evidence(page: Page, name: string) {
  if (!process.env.E2E_EVIDENCE) return;
  await page.waitForTimeout(800); // let entry animations settle
  await page.screenshot({ path: `../docs/evidence/operator-workflow/${name}.png`, fullPage: true });
}

async function login(page: Page, role: 'industry' | 'operator') {
  await page.goto('/login');
  await page.locator('button', { hasText: role === 'operator' ? 'Railway Operator' : 'Industry User' }).click();
  await page.locator('input[type="email"]').fill(role === 'operator' ? 'operator@afis.com' : 'industry@afis.com');
  await page.locator('input[type="password"]').fill(role === 'operator' ? 'operator123' : 'industry123');
  await page.locator('button', { hasText: 'Sign In' }).click();
  // Operators land on the incoming-request inbox (first interface).
  await page.waitForURL(role === 'operator' ? '**/operations/approvals' : '**/industry');
}

async function book(request: APIRequestContext, token: string | null, fields: Record<string, unknown> = {}) {
  const res = await request.post(`${API}/freight`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 300, preferredDate: day(2), requiredDeliveryDate: day(12), priority: 'High', ...fields },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).data.freight as { _id: string; bookingRef: string };
}

/** Inbox -> search the reference -> open that exact booking's analysis. */
async function openAnalysis(operator: Page, ref: string, id: string) {
  await operator.getByRole('button', { name: /^Approvals/ }).click();
  await operator.waitForURL('**/operations/approvals');
  await expect(operator.getByRole('heading', { name: 'Incoming freight requests', exact: true })).toBeVisible();
  await operator.getByLabel('Search bookings').fill(ref);
  const card = operator.locator('div.glass-card').filter({ hasText: ref });
  await expect(card).toHaveCount(1);
  await expect(card.getByText(/^Next:/)).toBeVisible();
  await evidence(operator, '1-approvals-request-list');
  await card.getByRole('button', { name: `Open company request ${ref}` }).click();
  await operator.waitForURL(`**/operations/approvals/${id}`);
  await expect(operator.getByText(`Selected request ${ref}`)).toBeVisible();
}

test('operator analyses a real request, proposes a delay, the customer agrees, the operator approves', async ({ browser, request }) => {
  test.setTimeout(180_000);
  const customer = await browser.newPage();
  const operator = await browser.newPage();
  await login(customer, 'industry');
  await login(operator, 'operator');
  const customerToken = await customer.evaluate(() => localStorage.getItem('afis_token'));
  const operatorToken = await operator.evaluate(() => localStorage.getItem('afis_token'));
  const booking = await book(request, customerToken);

  // 1. The first screen after login is the inbox with live counts; the Dashboard is unchanged in the sidebar.
  await expect(operator.getByRole('heading', { name: 'Incoming freight requests', exact: true })).toBeVisible();
  await expect(operator.getByRole('region', { name: 'Request counts' })).toContainText('Awaiting review');
  await operator.getByRole('button', { name: 'Dashboard' }).click();
  await expect(operator.getByRole('heading', { name: 'Operations Command', exact: true })).toBeVisible();
  await openAnalysis(operator, booking.bookingRef, booking._id);

  // 2. The booking-specific analysis: overview, visual sections, checks, decision panel, actions.
  await expect(operator.getByRole('heading', { name: /— Freight Request Analysis$/ })).toBeVisible();
  const overview = operator.getByRole('region', { name: 'Decision overview' });
  await expect(overview).toContainText('Missing inputs');
  // This stack configures no formation or loading duration, so delivery can never be a precise promise.
  await expect(overview).toContainText(/Delivery estimate\s*(Not before \d{2} \w{3}|—)/);
  await expect(overview).not.toContainText('Estimate, not a promise');
  for (const section of ['Wagon availability visual', 'Wagon positioning', 'Rake formation', 'Route feasibility', 'Delivery timeline', 'Operational checks', 'Company and booking details']) {
    await expect(operator.getByRole('region', { name: section, exact: true })).toBeVisible();
  }
  // Recorded positions are not live tracking; a path on the graph is not a train path.
  await expect(operator.getByRole('region', { name: 'Wagon positioning', exact: true })).toContainText(/Recorded positions · not live tracking|Unavailable/);
  await expect(operator.getByRole('region', { name: 'Route feasibility', exact: true })).toContainText('does not establish train-path, locomotive or crew availability');
  // Geographic maps: the route on mapped track and the positioning to the origin.
  await expect(operator.getByRole('region', { name: /^Map of route 1: / })).toBeVisible();
  await expect(operator.getByRole('region', { name: 'Route feasibility', exact: true })).toContainText('Mapped track does not establish authorised train paths');
  const positioning = operator.getByRole('region', { name: 'Wagon positioning', exact: true });
  await expect(positioning.getByRole('region', { name: /^Map of wagon positioning to / }).or(positioning.getByText(/Unavailable/)).first()).toBeVisible();
  const explanation = operator.getByRole('region', { name: 'AI decision explanation' });
  await expect(explanation).toContainText(/Recommendation: (Approve|Await|Reject|Operator review)/);
  await expect(explanation).toContainText(/Checks: \d+ passed · \d+ failed · \d+ need review · \d+ not evaluated/);
  await expect(explanation).toContainText('It is not a probability and not an authorisation');
  const checks = operator.getByRole('region', { name: 'Operational checks', exact: true });
  for (const group of ['Commodity and wagon compatibility', 'Wagon availability', 'Origin and destination feasibility', 'Delivery feasibility', 'Company and documentation checks']) {
    await expect(checks.getByRole('heading', { name: group, exact: true })).toBeVisible();
  }
  for (const label of ['Company verification', 'Freight requirements on record', 'Locomotive, crew and train path', 'Delivery by the required date']) {
    await expect(checks.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(checks.getByRole('listitem', { name: 'Locomotive, crew and train path: Not evaluated' })).toBeVisible();
  await expect(operator.getByText(/probability: \d|% chance|confidence \d/i)).toHaveCount(0);

  // Refresh keeps the same booking.
  await operator.reload();
  await expect(operator.getByText(`Selected request ${booking.bookingRef}`)).toBeVisible();
  await expect(operator.getByText('Company verification', { exact: true })).toBeVisible();
  await evidence(operator, '2-request-workspace-analysis');

  // 3. Operator proposes a delayed option (Await).
  await operator.getByRole('button', { name: 'Await (propose a delayed option)' }).click();
  const dialog = operator.getByRole('dialog');
  await expect(dialog).toContainText('The customer will be asked to accept or decline waiting. Silence is not consent.');
  // A "not before" date is never pre-filled: entering it would turn a lower bound into a commitment.
  if (/Not before/.test((await dialog.locator('#pd-date + p').textContent()) || '')) {
    await expect(dialog.getByLabel('Proposed dispatch date')).toHaveValue('');
  }
  await dialog.getByLabel('Proposed dispatch date').fill(day(5));
  await dialog.getByLabel('Reason the original timeline cannot be met').fill('BOXN rake must be positioned from another division');
  await dialog.getByRole('button', { name: 'Send proposal' }).click();
  await expect(operator.getByText('Offer v1 (delayed option)')).toBeVisible();
  await expect(operator.getByText(/Customer: accept or decline waiting \(offer v1\)/)).toBeVisible();
  await expect(operator.getByText(/to company · Delayed option to review/)).toBeVisible();

  // 4. The customer sees the proposal with its evidence and explicitly agrees to wait.
  await customer.goto('/industry/tracking');
  await customer.getByRole('button', { name: new RegExp(booking.bookingRef) }).click();
  const proposal = customer.getByRole('region', { name: 'Delayed option' });
  await expect(proposal).toContainText('Delayed option (offer v1)');
  await expect(proposal).toContainText('Reason: BOXN rake must be positioned from another division');
  await expect(proposal).toContainText('Delay: 3 day(s)');
  await expect(proposal).toContainText('Agreeing to wait is not yet railway approval');
  await evidence(customer, '3-customer-delayed-option');
  await proposal.getByRole('button', { name: 'Accept waiting' }).click();
  await expect(customer.getByRole('region', { name: 'Waiting for wagons' })).toBeVisible();

  // 5. The operator sees the consent and makes the authorised decision.
  await operator.reload();
  await expect(operator.getByText('Awaiting wagon availability (customer agreed to wait)', { exact: false })).toBeVisible();
  await expect(operator.getByText(/Customer consent to wait:/)).toBeVisible();
  await operator.getByRole('region', { name: 'Authorized operator actions' }).getByRole('button', { name: 'Approve', exact: true }).click();
  await operator.getByRole('dialog').getByLabel('Operator notes (optional)').fill('Rake confirmed at Mumbai');
  await operator.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(operator.getByText('No decision is available in status “approved”.')).toBeVisible();
  const history = operator.locator('li').filter({ hasText: /^(propose-delay|accept-delay|approve) ·/ });
  await expect(history).toHaveCount(3);
  await evidence(operator, '4-workspace-after-approval');

  // 6. Customer portal and notifications reflect the outcome; the audit history is complete.
  await customer.reload();
  await customer.getByRole('button', { name: new RegExp(booking.bookingRef) }).click();
  await expect(customer.getByText('approved', { exact: true }).first()).toBeVisible();
  const final = (await (await request.get(`${API}/freight/ref/${booking.bookingRef}`, { headers: { Authorization: `Bearer ${customerToken}` } })).json()).data.freight;
  expect(final.status).toBe('approved');
  expect(final.decisions.map((d: { action: string }) => d.action)).toEqual(['propose-delay', 'accept-delay', 'approve']);
  expect(final.waitAgreement.offerVersion).toBe(1);
  // The original request is kept separately from the agreed, later dispatch.
  expect(Math.round((Date.parse(final.preferredDate) - Date.parse(final.requestedDispatchDate)) / 86_400_000)).toBe(3);
  const notes = (await (await request.get(`${API}/notifications`, { headers: { Authorization: `Bearer ${customerToken}` } })).json()).data.notifications
    .filter((n: { bookingRef: string }) => n.bookingRef === booking.bookingRef).map((n: { title: string }) => n.title);
  expect(notes).toEqual(expect.arrayContaining(['Delayed option to review', 'Waiting agreed', 'Booking approved']));
  const opNotes = (await (await request.get(`${API}/notifications`, { headers: { Authorization: `Bearer ${operatorToken}` } })).json()).data.notifications
    .filter((n: { bookingRef: string }) => n.bookingRef === booking.bookingRef).map((n: { title: string }) => n.title);
  expect(opNotes).toContain('Customer agreed to wait');

  await customer.close();
  await operator.close();
});

test('a declined wait returns to operator review and is then rejected with a reason', async ({ browser, request }) => {
  test.setTimeout(150_000);
  const customer = await browser.newPage();
  const operator = await browser.newPage();
  await login(customer, 'industry');
  await login(operator, 'operator');
  const customerToken = await customer.evaluate(() => localStorage.getItem('afis_token'));
  const booking = await book(request, customerToken);

  await openAnalysis(operator, booking.bookingRef, booking._id);
  await operator.getByRole('button', { name: 'Await (propose a delayed option)' }).click();
  await operator.getByRole('dialog').getByLabel('Proposed dispatch date').fill(day(6));
  await operator.getByRole('dialog').getByLabel('Reason the original timeline cannot be met').fill('No rake available until the weekend');
  await operator.getByRole('dialog').getByRole('button', { name: 'Send proposal' }).click();
  await expect(operator.getByText('Offer v1 (delayed option)')).toBeVisible();

  await customer.goto('/industry/tracking');
  await customer.getByRole('button', { name: new RegExp(booking.bookingRef) }).click();
  await customer.getByLabel('Reason or changes you need').fill('Our plant cannot wait four days');
  await customer.getByRole('region', { name: 'Delayed option' }).getByRole('button', { name: 'Decline waiting' }).click();
  await expect(customer.getByRole('region', { name: 'Delayed option' })).toHaveCount(0);

  // Not cancelled, not rejected: back with the operator, who decides.
  await operator.reload();
  await expect(operator.getByText(/customer declined waiting; offer an alternative or reject with a reason/)).toBeVisible();
  await operator.getByRole('region', { name: 'Authorized operator actions' }).getByRole('button', { name: 'Reject', exact: true }).click();
  await operator.getByRole('dialog').getByLabel('Reason', { exact: true }).fill('No alternative rake before the plant deadline');
  await operator.getByRole('dialog').getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(operator.getByText('No decision is available in status “rejected”.')).toBeVisible();

  await customer.reload();
  await customer.getByRole('button', { name: new RegExp(booking.bookingRef) }).click();
  await expect(customer.getByText('Rejection reason: No alternative rake before the plant deadline')).toBeVisible();
  const final = (await (await request.get(`${API}/freight/ref/${booking.bookingRef}`, { headers: { Authorization: `Bearer ${customerToken}` } })).json()).data.freight;
  expect(final.decisions.map((d: { action: string }) => d.action)).toEqual(['propose-delay', 'decline-delay', 'reject']);
  expect(final.currentOffer.response).toBe('declined');

  await customer.close();
  await operator.close();
});

test('opening another request replaces every visual with that request\'s data', async ({ browser, request }) => {
  test.setTimeout(150_000);
  const customer = await browser.newPage();
  const operator = await browser.newPage();
  await login(customer, 'industry');
  await login(operator, 'operator');
  const customerToken = await customer.evaluate(() => localStorage.getItem('afis_token'));
  const a = await book(request, customerToken);
  const b = await book(request, customerToken, { sourceStation: 'NDLS', destinationStation: 'BCT', quantity: 120 });

  const route = operator.getByRole('region', { name: 'Route feasibility', exact: true });
  const header = operator.getByRole('heading', { name: /— Freight Request Analysis$/ });
  await openAnalysis(operator, a.bookingRef, a._id);
  await expect(header).toBeVisible();
  const routeA = (await route.locator('span').first().textContent())?.trim();
  await expect(operator.getByText(/300 tonnes Coal · BCT → NDLS/)).toBeVisible();

  await operator.getByRole('link', { name: 'Incoming requests' }).click();
  await openAnalysis(operator, b.bookingRef, b._id);
  // Header, visuals and checks now describe B; nothing from A remains.
  await expect(operator.getByText(/120 tonnes Coal · NDLS → BCT/)).toBeVisible();
  await expect(operator.getByText(`Selected request ${a.bookingRef}`)).toHaveCount(0);
  await expect(route.locator('span').first()).not.toHaveText(routeA || '');
  await expect(operator.getByRole('region', { name: 'Operational checks', exact: true })).toContainText('120 tonnes of Coal, NDLS → BCT');
  const availability = operator.getByRole('region', { name: 'Wagon availability visual', exact: true });
  await expect(availability).toContainText(/Required wagons|Unavailable/);

  // Failure state: an unknown booking id shows an error with a retry, not stale data.
  await operator.goto('/operations/approvals/000000000000000000000000');
  await expect(operator.getByRole('alert')).toContainText('Could not load this request');
  await expect(operator.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(operator.getByText(`Selected request ${b.bookingRef}`)).toHaveCount(0);

  await customer.close();
  await operator.close();
});

test('published historical statistics and data-source status appear with their sources in both portals', async ({ browser }) => {
  // e2e-backend.js imports the files in data/ and publishes those that pass validation.
  const operator = await browser.newPage();
  await login(operator, 'operator');
  await operator.goto('/operations/analytics');
  const section = operator.getByTestId('historical-freight');
  await expect(section.getByRole('heading', { name: 'Freight loading, all India' })).toBeVisible();
  await expect(section.getByTestId('latest-figure').first()).toContainText('1,617 million tonnes in 2024-25');
  await expect(section.getByTestId('dataset-source').first()).toContainText('Rajya Sabha Session 270, Unstarred Question No. 3332');
  await expect(section.getByRole('heading', { name: 'Monthly freight loading by zone' })).toBeVisible();
  await expect(section.getByTestId('datasets-not-published')).toContainText('Awaiting review before publishing');
  const providers = operator.getByTestId('provider-list');
  await expect(providers.locator('li', { hasText: 'India Meteorological Department API' })).toContainText('Awaiting access');
  await expect(providers.locator('li', { hasText: 'FOIS / CRIS' })).toContainText('Not authorised');
  await expect(operator.getByTestId('national-coverage')).toContainText('AFIS plans on 23 hub stations');
  await expect(operator.getByText(/Network Velocity/)).toHaveCount(0);

  const customer = await browser.newPage();
  await login(customer, 'industry');
  const card = customer.locator('div.glass-card', { has: customer.getByRole('heading', { name: 'Indian Railways freight loading' }) });
  await expect(card).toContainText('1,617 million tonnes in 2024-25');
  await expect(card).toContainText('Not your shipments, and not live');
  await expect(card.getByTestId('dataset-source')).toContainText('Rajya Sabha Session 270');

  await customer.close();
  await operator.close();
});
