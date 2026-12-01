/**
 * Wagon Allocation, end to end in the browser on the isolated afis_e2e stack (its rail network is
 * ingested on every run, so the OR-Tools engine is really called):
 *
 *   summary vs persisted records -> filters -> select a real demand -> Run AI Allocation ->
 *   save draft -> modify (coverage refused) -> modify back -> approve (wagons reserved in AFIS
 *   records, follow-up tasks) -> task status -> a second demand's proposal rejected with a reason.
 *
 * The test creates its own wagons at Bilaspur (a station the seed data does not use) so the
 * candidates are deterministic; every number on screen comes from the API.
 */
import { test, expect, Page, APIRequestContext } from '@playwright/test';

const API = process.env.E2E_API_URL || 'http://localhost:5002/api';
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Opt-in evidence screenshots (E2E_EVIDENCE=1) for docs/evidence/wagon-allocation/. */
async function evidence(page: Page, name: string) {
  if (!process.env.E2E_EVIDENCE) return;
  await page.waitForTimeout(800);
  await page.screenshot({ path: `../docs/evidence/wagon-allocation/${name}.png`, fullPage: true });
}

async function login(page: Page, role: 'industry' | 'operator') {
  await page.goto('/login');
  await page.locator('button', { hasText: role === 'operator' ? 'Railway Operator' : 'Industry User' }).click();
  await page.locator('input[type="email"]').fill(role === 'operator' ? 'operator@afis.com' : 'industry@afis.com');
  await page.locator('input[type="password"]').fill(role === 'operator' ? 'operator123' : 'industry123');
  await page.locator('button', { hasText: 'Sign In' }).click();
  await page.waitForURL(role === 'operator' ? '**/operations/approvals' : '**/industry');
  return page.evaluate(() => localStorage.getItem('afis_token'));
}

const auth = (token: string | null) => ({ Authorization: `Bearer ${token}` });

async function book(request: APIRequestContext, token: string | null, quantity: number) {
  const res = await request.post(`${API}/freight`, {
    headers: auth(token),
    data: { commodityType: 'Coal', sourceStation: 'Bilaspur', destinationStation: 'Raipur', quantity, preferredDate: day(3), requiredDeliveryDate: day(12), priority: 'High' },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).data.freight as { _id: string; bookingRef: string };
}

async function openDemand(page: Page, ref: string) {
  await page.getByLabel('Search demands').fill(ref);
  const table = page.getByRole('table', { name: 'Open freight demands' });
  await expect(table.getByText(ref)).toBeVisible();
  await page.getByRole('button', { name: `Analyse demand ${ref}` }).click();
  const panel = page.getByRole('region', { name: 'AI allocation recommendation' });
  await expect(panel.getByText(ref)).toBeVisible();
  return panel;
}

test('operator allocates recorded wagons to a real demand and the decision is persisted', async ({ browser, request }) => {
  test.setTimeout(240_000);
  const customer = await browser.newPage();
  const operator = await browser.newPage();
  const customerToken = await login(customer, 'industry');
  const operatorToken = await login(operator, 'operator');

  // Customers cannot use the allocation API.
  expect((await request.get(`${API}/operations/allocation/overview`, { headers: auth(customerToken) })).status()).toBe(403);

  // The wagon requirement comes from the fleet's recorded payloads; read it, then record one more
  // BOXN wagon than needed as available at Bilaspur (a station the seed does not use).
  const demand = await book(request, customerToken, 110);
  const before = (await (await request.get(`${API}/operations/allocation/demands/${demand._id}`, { headers: auth(operatorToken) })).json()).data;
  const n: number = before.alternatives.find((a: { wagonType: string }) => a.wagonType === 'BOXN').wagonsRequired;
  expect(n).toBeGreaterThanOrEqual(2);
  const stamp = String(Date.now()).slice(-6);
  for (let i = 0; i <= n; i++) {
    const res = await request.post(`${API}/wagons`, { headers: auth(operatorToken), data: { wagonNumber: `E2EAL${stamp}${i}`, wagonType: 'BOXN', capacity: 60, currentLocation: 'Bilaspur', status: 'available' } });
    expect(res.status()).toBe(201);
  }

  // 0. The operations dashboard map places recorded stock at located stations; customers cannot read it.
  expect((await request.get(`${API}/geo/activity/operations`, { headers: auth(customerToken) })).status()).toBe(403);
  await operator.goto('/operations');
  const opsMap = operator.getByRole('region', { name: 'Operations overview map' });
  await expect(opsMap).toBeVisible();
  await expect(opsMap.locator('.leaflet-marker-icon').first()).toBeVisible();
  await expect(operator.locator('.afis-geo-map figcaption')).toContainText('Recorded locations, not live tracking');

  // 1. The page and its summary match the persisted records.
  await operator.getByRole('button', { name: 'Wagon Allocation' }).click();
  await operator.waitForURL('**/operations/allocation');
  await expect(operator.getByRole('heading', { name: 'Wagon Allocation', exact: true })).toBeVisible();
  const overview = (await (await request.get(`${API}/operations/allocation/overview`, { headers: auth(operatorToken) })).json()).data.metrics;
  const fleet = (await (await request.get(`${API}/wagons`, { headers: auth(operatorToken) })).json()).data.summary;
  expect(overview.totalEmptyWagons.value).toBe(fleet.available);
  const summary = operator.getByRole('region', { name: 'Allocation summary' });
  await expect(summary).toContainText(`Total empty wagons${overview.totalEmptyWagons.value.toLocaleString('en-IN')}`);
  await expect(summary).toContainText(`Open freight demands${overview.openDemands.value.toLocaleString('en-IN')}`);
  await expect(operator.getByRole('region', { name: 'Wagon locations' })).toContainText('Recorded locations · not live tracking');
  // The geographic map places stations only at located OpenStreetMap stations, with mapped track.
  const geo = (await (await request.get(`${API}/operations/allocation/map-layers`, { headers: auth(operatorToken) })).json()).data;
  const map = operator.getByRole('region', { name: 'Geographic wagon map (recorded positions)' });
  await expect(map).toBeVisible();
  await expect(map.locator('.leaflet-marker-icon').first()).toBeVisible();
  expect(await map.locator('.leaflet-overlay-pane path').count()).toBeGreaterThanOrEqual(geo.corridors.length);
  expect(geo.stations.every((s: { coordinates: unknown; unmappedReason: unknown }) => s.coordinates || s.unmappedReason)).toBe(true);
  await expect(operator.locator('.afis-geo-map figcaption')).toContainText('not a verified operational route');

  // 2. Filters change the wagon data shown.
  const filters = operator.getByRole('form', { name: 'Wagon filters' });
  await filters.getByLabel('Wagon type').selectOption('BOXN');
  await filters.getByLabel('Location').selectOption('Bilaspur');
  await expect(operator.getByRole('region', { name: 'Wagon locations' })).toContainText(`${n + 1} wagon record(s) match`);
  await filters.getByLabel('Availability status').selectOption('maintenance');
  await expect(operator.getByRole('region', { name: 'Wagon locations' })).toContainText('0 wagon record(s) match');
  await filters.getByRole('button', { name: 'Reset filters' }).click();

  // 3. Selecting the demand loads exactly that demand's analysis.
  const panel = await openDemand(operator, demand.bookingRef);
  await expect(operator).toHaveURL(new RegExp(`demand=${demand._id}`));
  await expect(panel).toContainText('110 tonnes Coal');
  await expect(panel).toContainText(/Recommendation: (Approve|Await|Reject|Operator review)/);
  const options = operator.getByRole('table', { name: 'Alternative allocation options' });
  await expect(options.getByText('Recommended')).toBeVisible();
  await expect(options).toContainText(`${n} × BOXN`);
  await expect(operator.getByRole('region', { name: 'Delivery readiness' })).toContainText('Not yet estimable');
  await expect(operator.getByText(/% confidence|confidence \d|probability: \d/i)).toHaveCount(0);

  // 4. Run AI Allocation calls the real backend allocation service (OR-Tools engine).
  await panel.getByRole('button', { name: 'Run AI Allocation' }).click();
  await expect(panel.getByText(/^(OPTIMAL|FEASIBLE|INFEASIBLE|NOT_SOLVED|NO_WAGONS|NO_DEMAND|NO_NETWORK)$/)).toBeVisible({ timeout: 60_000 });
  await evidence(operator, '1-allocation-analysis');

  // 5. Save as draft, then modify it down to one wagon: approval is refused for lack of coverage.
  const decision = operator.getByRole('region', { name: 'Allocation decision' });
  await options.getByRole('button', { name: `Select option ${n} × BOXN` }).click();
  await decision.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(decision.getByLabel('Proposal under review')).toContainText(`Proposal draft · revision 1 · ${n} × BOXN`);
  await decision.getByRole('button', { name: 'Modify Allocation' }).click();
  const modify = operator.getByRole('dialog');
  const checked = modify.locator('input[type="checkbox"]:checked');
  await expect(checked).toHaveCount(n);
  await checked.first().uncheck();
  await modify.getByLabel('Reason for the change (optional)').fill('Hold one wagon for yard repairs');
  await modify.getByRole('button', { name: 'Save changes' }).click();
  await expect(decision.getByLabel('Proposal under review')).toContainText(`revision 2 · ${n - 1} × BOXN`);
  await expect(decision.getByLabel('Proposal under review')).toContainText(`no (${n - 1} of ${n})`);
  await decision.getByRole('button', { name: 'Approve Allocation' }).click();
  await operator.getByRole('dialog').getByRole('button', { name: 'Approve allocation' }).click();
  await expect(operator.getByText(new RegExp(`${n - 1} of the ${n} BOXN wagons needed`))).toBeVisible();
  let freight = (await (await request.get(`${API}/freight/ref/${demand.bookingRef}`, { headers: auth(customerToken) })).json()).data.freight;
  expect(freight.status).toBe('pending');

  // 6. Modify back to two wagons and approve: wagons reserved in AFIS records, tasks created.
  await decision.getByRole('button', { name: 'Modify Allocation' }).click();
  const unchecked = operator.getByRole('dialog').locator('label', { hasText: `E2EAL${stamp}` }).locator('input[type="checkbox"]:not(:checked)');
  await unchecked.first().check();
  await operator.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await expect(decision.getByLabel('Proposal under review')).toContainText(`revision 3 · ${n} × BOXN`);
  await decision.getByLabel('Remarks (optional)').fill('Both Bilaspur wagons confirmed with the yard');
  await decision.getByRole('button', { name: 'Approve Allocation' }).click();
  await operator.getByRole('dialog').getByRole('button', { name: 'Approve allocation' }).click();
  await expect(operator.getByText(/wagons reserved in AFIS records/)).toBeVisible();
  await expect(decision.getByRole('list', { name: 'Allocation workflow' })).toContainText('Approve & reserveCompleted');
  await expect(decision.getByRole('list', { name: 'Allocation workflow' })).toContainText('DispatchPending');
  const tasks = operator.getByRole('region', { name: 'Tasks and follow-ups' });
  await expect(tasks.getByText(new RegExp(`Prepare rake for ${demand.bookingRef}`))).toBeVisible();
  await expect(tasks.getByText(new RegExp(`Coordinate yard and loading slot at Bilaspur for ${demand.bookingRef}`))).toBeVisible();
  await evidence(operator, '2-allocation-approved');

  freight = (await (await request.get(`${API}/freight/ref/${demand.bookingRef}`, { headers: auth(customerToken) })).json()).data.freight;
  expect(freight.status).toBe('approved');
  expect(freight.assignedWagons).toHaveLength(n);
  expect(freight.decisions.at(-1)).toEqual(expect.objectContaining({ action: 'approve', reason: 'Both Bilaspur wagons confirmed with the yard' }));
  // Approval is not dispatch: no dispatch or loading event is recorded.
  expect(freight.trackingEvents.map((e: { event: string }) => e.event).join(' ')).not.toMatch(/dispatched|loaded/i);
  const reserved = (await (await request.get(`${API}/operations/allocation/wagons?type=BOXN&station=Bilaspur`, { headers: auth(operatorToken) })).json()).data.wagons;
  expect(reserved.filter((w: { status: string }) => w.status === 'assigned')).toHaveLength(n);

  // 7. Tasks keep their own audited status.
  const rakeTask = tasks.getByRole('listitem').filter({ hasText: `Prepare rake for ${demand.bookingRef}` });
  await rakeTask.getByRole('button', { name: 'Start' }).click();
  await expect(rakeTask).toContainText('in-progress');

  // 8. A second demand: its proposal is rejected with a reason and the request stays open.
  const second = await book(request, customerToken, 30); // 1 BOXN: the remaining Bilaspur wagon
  const panel2 = await openDemand(operator, second.bookingRef);
  await expect(panel2).toContainText('30 tonnes Coal');
  await decision.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(decision.getByLabel('Proposal under review')).toContainText('Proposal draft · revision 1');
  await decision.getByRole('button', { name: 'Reject', exact: true }).click();
  const reject = operator.getByRole('dialog');
  await expect(reject.getByRole('button', { name: 'Reject allocation' })).toBeDisabled();
  await reject.getByLabel('Reason').fill('Wagon reserved for a higher-priority rake');
  await reject.getByRole('button', { name: 'Reject allocation' }).click();
  await expect(operator.getByText('Allocation rejected; the freight request remains open')).toBeVisible();
  await expect(decision.getByLabel('Proposal under review')).toContainText('No saved proposal yet');
  await decision.getByText(/Decision history/).click();
  await expect(decision).toContainText('reason: Wagon reserved for a higher-priority rake');
  const secondFreight = (await (await request.get(`${API}/freight/ref/${second.bookingRef}`, { headers: auth(customerToken) })).json()).data.freight;
  expect(secondFreight.status).toBe('pending');

  // A reload keeps the selected demand.
  await operator.reload();
  await expect(operator.getByRole('region', { name: 'AI allocation recommendation' }).getByText(second.bookingRef)).toBeVisible();

  await customer.close();
  await operator.close();
});
