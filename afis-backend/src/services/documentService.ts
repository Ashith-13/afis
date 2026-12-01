import { IFreightRequest } from '../models/FreightRequest';
import { IPayment } from '../models/Payment';

/**
 * Printable documents generated on demand from stored records (no copies are kept).
 * Output is self-contained HTML: every value is escaped and the response is served with a
 * script-blocking CSP. Each document states plainly what it is and is not.
 */
export type BookingDocumentType = 'booking-summary' | 'delivery-record';

const esc = (v: unknown): string =>
  String(v ?? '—').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const day = (d?: Date | string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—';
const stamp = (d?: Date | string | null) =>
  d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : '—';

function page(title: string, notice: string, body: string, generatedFor: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
body{font-family:Inter,Arial,sans-serif;color:#0f172a;max-width:780px;margin:32px auto;padding:0 16px;font-size:13px}
h1{font-size:20px;margin:0 0 4px} h2{font-size:14px;margin:24px 0 8px;border-bottom:1px solid #e2e8f0;padding-bottom:4px}
.notice{border:1px solid #f59e0b;background:#fffbeb;padding:8px 12px;border-radius:6px;margin:12px 0}
table{width:100%;border-collapse:collapse} td,th{text-align:left;padding:4px 8px;border-bottom:1px solid #f1f5f9;vertical-align:top}
th{width:38%;color:#475569;font-weight:600} .muted{color:#64748b;font-size:11px}
@media print{.notice{break-inside:avoid}}
</style></head><body>
<h1>${esc(title)}</h1>
<div class="notice">${esc(notice)}</div>
${body}
<p class="muted">Generated ${esc(stamp(new Date()))} for ${esc(generatedFor)} from AFIS records.</p>
</body></html>`;
}

const rows = (pairs: [string, unknown][]) =>
  `<table>${pairs.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;

export function bookingSummaryDocument(b: IFreightRequest, companyName: string, viewer: string): string {
  const tariff: any = b.tariffBreakdown || {};
  const decisions = (b.decisions || []).map((d) => [`${stamp(d.at)} · ${d.action}`, `${d.fromStatus} → ${d.toStatus}${d.reason ? ` — ${d.reason}` : ''}`] as [string, unknown]);
  const events = (b.trackingEvents || []).map((e) => [`${stamp(e.timestamp)} · ${e.kind || 'unlabelled'}`, `${e.event}${e.location ? ` (${e.location})` : ''}`] as [string, unknown]);
  const body = `
<h2>Booking</h2>
${rows([
    ['Booking reference', b.bookingRef || String(b._id)],
    ['Customer', companyName],
    ['Status', b.status],
    ['Commodity', b.commodityType],
    ['Route', `${b.sourceStation} → ${b.destinationStation}`],
    ['Quantity', `${b.quantity} ${b.unit || 'tonnes'}${b.requestedQuantity && b.requestedQuantity !== b.quantity ? ` (requested ${b.requestedQuantity})` : ''}`],
    ['Preferred dispatch date', day(b.preferredDate)],
    ['Required delivery date', day(b.requiredDeliveryDate)],
    ['Handling requirements', (b.handlingRequirements || []).join(', ') || '—'],
    ['Special instructions', b.specialInstructions || '—'],
    ['Created', stamp(b.createdAt)],
  ])}
<h2>Indicative cost</h2>
${rows([
    ['Estimated cost (INR)', typeof b.estimatedCost === 'number' ? b.estimatedCost.toLocaleString('en-IN') : '—'],
    ['Rate source', `${tariff.rateSource || '—'} ${tariff.rateVersion || ''}`.trim()],
    ['Official railway tariff', tariff.officialRailwayTariff === true ? 'yes' : 'no — indicative estimate only'],
  ])}
<h2>Decisions</h2>
${decisions.length ? rows(decisions) : '<p class="muted">No decisions recorded.</p>'}
<h2>Events</h2>
${events.length ? rows(events) : '<p class="muted">No events recorded.</p>'}`;
  return page(
    `Booking summary ${b.bookingRef || ''}`,
    'Booking summary from AFIS records. This is NOT a Railway Receipt (RR) or any official Indian Railways document. Costs are indicative estimates.',
    body,
    viewer
  );
}

export function deliveryRecordDocument(b: IFreightRequest, companyName: string, viewer: string): string {
  const r = b.deliveryRecord!;
  const discrepancies = (b.discrepancies || []).map((d) => [
    `${d.type} · ${d.status}`,
    `${d.description}${d.claimedQuantityTonnes != null ? ` (claimed ${d.claimedQuantityTonnes} t)` : ''}${d.resolution ? ` — Operator: ${d.resolution}` : ''}`,
  ] as [string, unknown]);
  const rec: any = b.closure?.reconciliation;
  const body = `
${rows([
    ['Booking reference', b.bookingRef || String(b._id)],
    ['Customer', companyName],
    ['Route', `${b.sourceStation} → ${b.destinationStation}`],
    ['Booked quantity', `${b.quantity} ${b.unit || 'tonnes'}`],
    ['Delivered at', stamp(r.deliveredAt)],
    ['Delivery location', r.location],
    ['Delivered quantity (t)', r.deliveredQuantityTonnes ?? 'not recorded'],
    ['Operator notes', r.notes || '—'],
    ['Record source', r.source],
  ])}
<h2>Discrepancies</h2>
${discrepancies.length ? rows(discrepancies) : '<p class="muted">No discrepancies reported.</p>'}
<h2>Closure</h2>
${b.closure ? rows([
    ['Closed at', stamp(b.closure.closedAt)],
    ['Closure note', b.closure.note || '—'],
    ['Shortfall (t)', rec?.shortfallTonnes ?? 'not computable'],
  ]) : '<p class="muted">Not yet closed.</p>'}`;
  return page(
    `Delivery record ${b.bookingRef || ''}`,
    'Delivery details as entered by the railway operator in AFIS. This is not a signed proof of delivery and is not FOIS-verified.',
    body,
    viewer
  );
}

export function paymentReceiptDocument(p: IPayment, b: IFreightRequest | null, companyName: string, viewer: string): string {
  const sandbox = p.mode === 'test';
  const body = rows([
    ['Receipt number', p.receiptNumber],
    ['Booking reference', b?.bookingRef || String(p.bookingId)],
    ['Customer', companyName],
    ['Amount (INR)', (p.amountPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })],
    ['Amount basis', p.amountBasis],
    ['Provider', `${p.provider}${sandbox ? ' (test mode)' : ''}`],
    ['Provider payment id', p.providerPaymentId],
    ['Provider order id', p.providerOrderId],
    ['Confirmed by', p.confirmedBy === 'webhook' ? 'signed provider webhook' : 'provider API lookup'],
    ['Captured at', stamp(p.capturedAt)],
  ]);
  return page(
    sandbox ? `SANDBOX payment receipt ${p.receiptNumber}` : `Payment receipt ${p.receiptNumber}`,
    sandbox
      ? 'SANDBOX / TEST PAYMENT — no real money was transferred. This document is NOT a valid receipt.'
      : 'Payment confirmed by the payment provider. This is not a Railway Receipt (RR) or tax invoice.',
    body,
    viewer
  );
}
