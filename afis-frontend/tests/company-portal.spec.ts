/**
 * Industrial portal end to end, on the isolated e2e stack (playwright.e2e.config.ts):
 *
 *   owner registers a company -> verifies email -> invites a colleague -> colleague joins
 *   -> booking -> partial offer -> customer requests changes -> revised offer -> accepted
 *   -> payment shown as unavailable (no provider credentials) -> documents downloaded
 *   -> dispatch and delivery -> shortage reported and resolved -> operator closes
 *   -> company notifications -> another company is denied everything.
 *
 * Emails are read from the development outbox (stub provider; nothing is delivered).
 */
import { test, expect, Page, APIRequestContext, Download } from '@playwright/test';

const API = process.env.E2E_API_URL || 'http://localhost:5002/api';
const OPERATOR_EMAIL = 'operator@afis.com';
const OPERATOR_PASS = 'operator123';
const OTHER_CUSTOMER_EMAIL = 'industry@afis.com';
const OTHER_CUSTOMER_PASS = 'industry123';

const stamp = Date.now().toString(36);
const COMPANY = `E2E Steel ${stamp}`;
const OWNER = { name: 'Asha Owner', email: `owner.${stamp}@e2e-steel.test`, password: 'Owner-pass-123' };
const MEMBER = { name: 'Vikram Member', email: `member.${stamp}@e2e-steel.test`, password: 'Member-pass-123' };

function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function outboxLink(request: APIRequestContext, to: string, kind: string): Promise<string> {
  const res = await request.get(`${API}/dev/outbox`, { params: { to } });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.data.delivered).toBe(false);
  const msg = [...body.data.messages].reverse().find((m: { kind: string }) => m.kind === kind);
  expect(msg, `no ${kind} message for ${to}`).toBeTruthy();
  return msg.link;
}

async function signIn(page: Page, role: 'industry' | 'operator', email: string, password: string) {
  await page.goto('/login');
  await page.locator('button', { hasText: role === 'operator' ? 'Railway Operator' : 'Industry User' }).click();
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button', { hasText: 'Sign In' }).click();
  // Operators land on the incoming-request inbox.
  await page.waitForURL(role === 'operator' ? '**/operations/approvals' : '**/industry');
}

async function apiToken(request: APIRequestContext, email: string, password: string): Promise<string> {
  const res = await request.post(`${API}/auth/login`, { data: { email, password } });
  expect(res.status()).toBe(200);
  return (await res.json()).data.accessToken;
}

async function findInQueue(page: Page, tab: string, ref: string) {
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
  await page.getByLabel('Search bookings').fill(ref);
  const card = page.locator('div.glass-card').filter({ hasText: ref });
  await expect(card).toHaveCount(1);
  return card;
}

/** Inbox row -> that booking's request workspace. */
async function openRequest(page: Page, card: ReturnType<Page['locator']>, ref: string) {
  await card.getByRole('button', { name: `Open company request ${ref}` }).click();
  await page.waitForURL(/\/operations\/approvals\/[a-f0-9]{24}$/);
  await expect(page.getByText(`Selected request ${ref}`)).toBeVisible();
}

async function downloadText(download: Download): Promise<string> {
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

test('a company with two users runs a booking from request to closure; other companies are denied', async ({ browser, request }) => {
  test.setTimeout(240_000);
  const owner = await browser.newPage();
  const member = await browser.newPage();
  const operator = await browser.newPage();

  // 1. Owner registers the company, then verifies the email through the outbox link.
  await owner.goto('/register');
  await owner.getByPlaceholder('e.g. Tata Steel Ltd / Adani Logistics').fill(COMPANY);
  await owner.getByPlaceholder('e.g. Rajesh Kumar').fill(OWNER.name);
  await owner.getByPlaceholder('name@company.com').fill(OWNER.email);
  await owner.getByPlaceholder('At least 6 characters').fill(OWNER.password);
  await owner.getByPlaceholder('Re-enter password').fill(OWNER.password);
  await owner.getByRole('button', { name: /Create Industry Account/ }).click();
  await owner.waitForURL('**/login');
  await owner.goto(await outboxLink(request, OWNER.email, 'email-verification'));
  await expect(owner.getByText('Email address verified. You can now sign in.')).toBeVisible();
  await signIn(owner, 'industry', OWNER.email, OWNER.password);

  // 2. Owner invites a colleague. The page says plainly that no email was delivered.
  await owner.goto('/industry/company');
  await expect(owner.getByText('Your role: owner')).toBeVisible();
  await owner.getByLabel('Invite email').fill(MEMBER.email);
  await owner.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.getByText(/was NOT delivered/)).toBeVisible();
  await expect(owner.getByText(`${MEMBER.email} · member`)).toBeVisible();

  // 3. Colleague follows the invitation link; company and email are fixed by the invitation.
  await member.goto(await outboxLink(request, MEMBER.email, 'company-invitation'));
  await expect(member.getByText(`Joining ${COMPANY} as member`, { exact: false })).toBeVisible();
  await expect(member.getByPlaceholder('name@company.com')).toBeDisabled();
  await member.getByPlaceholder('e.g. Rajesh Kumar').fill(MEMBER.name);
  await member.getByPlaceholder('At least 6 characters').fill(MEMBER.password);
  await member.getByPlaceholder('Re-enter password').fill(MEMBER.password);
  await member.getByRole('button', { name: /Create Industry Account/ }).click();
  await member.waitForURL('**/login');
  // Joining by invitation still requires the colleague to verify the mailbox.
  await member.goto(await outboxLink(request, MEMBER.email, 'email-verification'));
  await expect(member.getByText('Email address verified. You can now sign in.')).toBeVisible();
  await signIn(member, 'industry', MEMBER.email, MEMBER.password);
  await member.goto('/industry/company');
  await expect(member.getByText('Your role: member')).toBeVisible();
  await expect(member.getByRole('button', { name: 'Send invitation' })).toHaveCount(0);

  const ownerToken = await owner.evaluate(() => localStorage.getItem('afis_token'));
  const memberToken = await member.evaluate(() => localStorage.getItem('afis_token'));
  const asOwner = { Authorization: `Bearer ${ownerToken}` };
  const asMember = { Authorization: `Bearer ${memberToken}` };

  // Members cannot invite (server-side check, not just a hidden button).
  const memberInvite = await request.post(`${API}/company/invitations`, { headers: asMember, data: { email: `x.${stamp}@e2e-steel.test`, role: 'member' } });
  expect(memberInvite.status()).toBe(403);

  // 4. Owner books.
  const created = await request.post(`${API}/freight`, {
    headers: asOwner,
    data: { commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 120, preferredDate: inDays(6), requiredDeliveryDate: inDays(14) },
  });
  expect(created.status()).toBe(201);
  const booking = (await created.json()).data.freight;
  const ref: string = booking.bookingRef;

  // 5. Operator sends a partial offer.
  await signIn(operator, 'operator', OPERATOR_EMAIL, OPERATOR_PASS);
  const card = await findInQueue(operator, 'Review', ref);
  await expect(card.getByText(COMPANY)).toBeVisible(); // the inbox row names the company
  await openRequest(operator, card, ref);
  await expect(operator.getByRole('heading', { name: `${COMPANY} — Freight Request Analysis` })).toBeVisible();
  await operator.getByRole('button', { name: 'Revised or partial offer' }).click();
  await operator.getByLabel('Offered quantity (MT)').fill('80');
  await operator.getByLabel(/^Reason/).fill('Only 80 MT of BOXN capacity on this date');
  await operator.getByRole('button', { name: 'Send offer' }).click();
  await expect(operator.getByText(/Customer: respond to the revised offer \(v1\)/)).toBeVisible();
  await operator.getByRole('link', { name: 'Incoming requests' }).click();
  await findInQueue(operator, 'Awaiting customer', ref);

  // The colleague sees the company's booking but, as a member, cannot commit the company to it.
  await member.goto('/industry/tracking');
  await member.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(member.getByText(/Revised offer: 80 MT of 120 MT requested/)).toBeVisible();
  const memberAccept = await request.put(`${API}/freight/${booking._id}/offer/accept`, { headers: asMember, data: {} });
  expect(memberAccept.status()).toBe(403);
  const memberNotes = (await (await request.get(`${API}/notifications`, { headers: asMember })).json()).data.notifications;
  expect(memberNotes.some((n: { bookingRef: string; title: string }) => n.bookingRef === ref && n.title === 'Revised offer to review')).toBe(true);

  // 6. Owner asks for changes instead of accepting.
  await owner.goto('/industry/tracking');
  await owner.getByRole('button', { name: new RegExp(ref) }).click();
  await owner.getByLabel('Changes you need').fill('Need at least 100 MT; dispatch can move by two days');
  await owner.getByRole('button', { name: 'Request changes' }).click();
  await expect(owner.getByText(/Revised offer: 80 MT/)).toHaveCount(0);

  // 7. Operator sees the request in Review and sends a revised offer, which the owner accepts.
  await operator.reload();
  const card2 = await findInQueue(operator, 'Review', ref);
  await expect(card2.getByText('Customer requested changes to the offer: Need at least 100 MT; dispatch can move by two days')).toBeVisible();
  await openRequest(operator, card2, ref);
  await operator.getByRole('button', { name: 'Revised or partial offer' }).click();
  await operator.getByLabel('Offered quantity (MT)').fill('100');
  await operator.getByLabel(/^Reason/).fill('Additional BOXN capacity released');
  await operator.getByRole('button', { name: 'Send offer' }).click();
  await expect(operator.getByText(/Customer: respond to the revised offer \(v2\)/)).toBeVisible();
  await operator.getByRole('link', { name: 'Incoming requests' }).click();
  await findInQueue(operator, 'Awaiting customer', ref);

  await owner.reload();
  await owner.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(owner.getByText(/Revised offer: 100 MT of 120 MT requested/)).toBeVisible();
  await owner.getByRole('button', { name: 'Accept' }).click();
  await expect(owner.getByText('Customer accepted revised offer')).toBeVisible();

  // 8. Payment: no provider credentials here, so the page says so and offers no Pay button.
  await expect(owner.getByText('No payment provider credentials are configured; payments are unavailable.')).toBeVisible();
  await expect(owner.getByRole('button', { name: /^Pay/ })).toHaveCount(0);
  const summaryDownload = owner.waitForEvent('download');
  await owner.getByRole('button', { name: 'Booking summary' }).click();
  const summary = await summaryDownload;
  expect(summary.suggestedFilename()).toContain(ref);
  const summaryHtml = await downloadText(summary);
  expect(summaryHtml).toContain(ref);
  expect(summaryHtml).toContain('NOT a Railway Receipt');

  // 9. Operator dispatches with two available BOXN wagons and records a 90 t delivery.
  const operatorToken = await operator.evaluate(() => localStorage.getItem('afis_token'));
  const asOperator = { Authorization: `Bearer ${operatorToken}` };
  const wagons = (await (await request.get(`${API}/wagons?status=available`, { headers: asOperator })).json()).data.wagons
    .filter((w: { wagonType: string }) => w.wagonType === 'BOXN').slice(0, 2).map((w: { _id: string }) => w._id);
  expect(wagons).toHaveLength(2);
  expect((await request.put(`${API}/freight/dispatch/${booking._id}`, { headers: asOperator, data: { assignedWagons: wagons } })).status()).toBe(200);
  expect((await request.put(`${API}/freight/deliver/${booking._id}`, { headers: asOperator, data: { deliveredQuantityTonnes: 90 } })).status()).toBe(200);

  // 10. The colleague (any member may report) reports the shortage.
  await member.reload();
  await member.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(member.getByText(/90 t of 100 t \(operator-entered\)/)).toBeVisible();
  await member.getByRole('button', { name: 'Report discrepancy' }).click();
  await member.getByLabel('Discrepancy type').click();
  await member.getByRole('option', { name: 'Shortage' }).click();
  await member.getByLabel('Short by (tonnes)').fill('10');
  await member.getByLabel('Discrepancy description').fill('10 t short against loading weight');
  await member.getByRole('button', { name: 'Submit report' }).click();
  await expect(member.getByText('shortage · open')).toBeVisible();

  // 11. Operator cannot close while the report is open; resolves it, then closes.
  await operator.reload();
  const toClose = await findInQueue(operator, 'To close', ref);
  await expect(toClose.getByText(/Ready to reconcile and close/)).toBeVisible();
  await openRequest(operator, toClose, ref);
  await expect(operator.getByRole('button', { name: 'Close booking' })).toBeDisabled();
  const earlyClose = await request.put(`${API}/freight/${booking._id}/close`, { headers: asOperator, data: {} });
  expect(earlyClose.status()).toBe(409);
  await operator.getByRole('button', { name: 'Resolve', exact: true }).click();
  await operator.getByLabel(/^Reason/).fill('Shortage confirmed at weighbridge; claim CL-311 opened');
  await operator.getByRole('button', { name: 'Close report' }).click();
  await expect(operator.getByText(/Open shortage report/)).toHaveCount(0);
  await operator.getByRole('button', { name: 'Close booking' }).click();
  await operator.getByLabel(/Closing note/).fill('Reconciled against weighbridge slip');
  await operator.getByRole('dialog').getByRole('button', { name: 'Close booking' }).click();
  await expect(operator.getByText('No decision is available in status “closed”.')).toBeVisible();
  await operator.getByRole('link', { name: 'Incoming requests' }).click();
  await operator.getByRole('tab', { name: /^To close/ }).click();
  await operator.getByLabel('Search bookings').fill(ref);
  await expect(operator.locator('div.glass-card').filter({ hasText: ref })).toHaveCount(0);

  // A closed booking is terminal: the state machine refuses any further transition.
  const reClose = await request.put(`${API}/freight/${booking._id}/close`, { headers: asOperator, data: {} });
  expect(reClose.status()).toBe(400);
  expect((await reClose.json()).message).toBe('Cannot close status: closed');

  // 12. The owner sees the closure and downloads the delivery record.
  await owner.reload();
  await owner.getByRole('button', { name: new RegExp(ref) }).click();
  await expect(owner.getByText('shortage · resolved')).toBeVisible();
  await expect(owner.getByText(/Reconciled .*shortfall 10 t\. Reconciled against weighbridge slip/)).toBeVisible();
  const deliveryDownload = owner.waitForEvent('download');
  await owner.getByRole('button', { name: 'Delivery record' }).click();
  const deliveryHtml = await downloadText(await deliveryDownload);
  expect(deliveryHtml).toContain('not a signed proof of delivery');

  // Both users see the company's closure notification.
  for (const headers of [asOwner, asMember]) {
    const notes = (await (await request.get(`${API}/notifications`, { headers })).json()).data.notifications;
    expect(notes.some((n: { bookingRef: string; title: string }) => n.bookingRef === ref && n.title === 'Booking closed')).toBe(true);
  }

  // 13. Another company's user is denied the booking, its documents, payments and notifications.
  const otherToken = await apiToken(request, OTHER_CUSTOMER_EMAIL, OTHER_CUSTOMER_PASS);
  const asOther = { Authorization: `Bearer ${otherToken}` };
  for (const path of [
    `/freight/ref/${ref}`,
    `/freight/track/${booking._id}`,
    `/documents/bookings/${booking._id}/booking-summary`,
    `/documents/bookings/${booking._id}/delivery-record`,
    `/payments/bookings/${booking._id}`,
  ]) {
    const res = await request.get(`${API}${path}`, { headers: asOther });
    expect([403, 404], `${path} returned ${res.status()}`).toContain(res.status());
  }
  expect((await request.post(`${API}/payments/bookings/${booking._id}/orders`, { headers: asOther })).status()).not.toBe(201);
  const otherNotes = (await (await request.get(`${API}/notifications`, { headers: asOther })).json()).data.notifications;
  expect(otherNotes.some((n: { bookingRef?: string }) => n.bookingRef === ref)).toBe(false);
  const otherMine = (await (await request.get(`${API}/freight/my-requests?limit=100`, { headers: asOther })).json()).data.requests;
  expect(otherMine.some((r: { bookingRef: string }) => r.bookingRef === ref)).toBe(false);

  await owner.close();
  await member.close();
  await operator.close();
});
