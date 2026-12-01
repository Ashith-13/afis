import { scoreUrgency, exceptionsFor, queueFilter } from './operatorQueueService';

const NOW = new Date('2026-11-01T06:00:00Z');
const daysFromNow = (d: number) => new Date(NOW.getTime() + d * 86_400_000);

function booking(overrides: Record<string, any> = {}): any {
  return {
    priority: 'Low',
    status: 'pending',
    createdAt: NOW,
    updatedAt: NOW,
    discrepancies: [],
    infoRequests: [],
    ...overrides,
  };
}

describe('scoreUrgency', () => {
  it('itemises every point and sums them', () => {
    const u = scoreUrgency(booking({
      priority: 'High',
      requiredDeliveryDate: daysFromNow(2),
      decisions: [{ at: daysFromNow(-5) }],
      discrepancies: [{ status: 'open' }, { status: 'resolved' }],
    }), NOW);
    expect(u.factors).toEqual([
      { points: 25, reason: 'Customer priority: High' },
      { points: 30, reason: 'Required delivery in 2 day(s)' },
      { points: 5, reason: 'Waiting on operator for 5 day(s)' },
      { points: 20, reason: '1 open discrepancy report(s)' },
    ]);
    expect(u.score).toBe(80);
  });

  it('ranks an overdue low-priority booking above a fresh critical one', () => {
    const overdue = scoreUrgency(booking({ requiredDeliveryDate: daysFromNow(-1), decisions: [{ at: daysFromNow(-10) }] }), NOW);
    const critical = scoreUrgency(booking({ priority: 'Critical', requiredDeliveryDate: daysFromNow(30) }), NOW);
    expect(overdue.score).toBeGreaterThan(critical.score);
  });

  it('ignores the delivery date once a booking is closed and caps waiting points at 20', () => {
    const closed = scoreUrgency(booking({ status: 'delivered', requiredDeliveryDate: daysFromNow(-3) }), NOW);
    expect(closed.score).toBe(0);
    const longWait = scoreUrgency(booking({ createdAt: daysFromNow(-90) }), NOW);
    expect(longWait.factors[0].points).toBe(20);
  });

  it('credits an answered information request and a due deferral', () => {
    expect(scoreUrgency(booking({ infoRequests: [{ question: 'q', respondedAt: NOW }] }), NOW).factors)
      .toContainEqual({ points: 10, reason: 'Customer answered an information request' });
    expect(scoreUrgency(booking({ status: 'deferred', deferredUntil: daysFromNow(-1) }), NOW).factors)
      .toContainEqual({ points: 10, reason: 'Deferred review date reached' });
  });
});

describe('exceptionsFor', () => {
  it('flags discrepancies, due deferrals, overdue delivery and silent customers', () => {
    expect(exceptionsFor(booking({ discrepancies: [{ status: 'open' }] }), NOW)).toEqual(['1 open discrepancy report(s)']);
    expect(exceptionsFor(booking({ status: 'deferred', deferredUntil: daysFromNow(-1) }), NOW)).toContain('Deferred review is due');
    expect(exceptionsFor(booking({ requiredDeliveryDate: daysFromNow(-1) }), NOW)).toContain('Past required delivery date');
    expect(exceptionsFor(booking({ status: 'offered', decisions: [{ at: daysFromNow(-4) }] }), NOW)).toContain('No customer response for over 3 days');
    expect(exceptionsFor(booking({ status: 'offered', decisions: [{ at: daysFromNow(-2) }] }), NOW)).toEqual([]);
    expect(exceptionsFor(booking({ status: 'delivered', requiredDeliveryDate: daysFromNow(-5) }), NOW)).toEqual([]);
  });
});

describe('queueFilter', () => {
  it('maps queues to statuses', () => {
    expect(queueFilter('review', NOW)).toEqual({ status: 'pending' });
    expect(queueFilter('awaiting-customer', NOW)).toEqual({ status: { $in: ['info-requested', 'offered'] } });
    expect(queueFilter('in-progress', NOW)).toEqual({ status: { $in: ['approved', 'in-transit'] } });
    expect(queueFilter('all', NOW)).toEqual({});
    const or = (queueFilter('exceptions', NOW) as any).$or;
    expect(or).toHaveLength(7);
    // Delayed-option exceptions: stale offer, offer past its response deadline, stale wait agreement
    expect(or).toContainEqual({ status: 'offered', 'currentOffer.response': { $exists: false }, 'currentOffer.staleAt': { $exists: true } });
    expect(or).toContainEqual({ status: 'offered', 'currentOffer.response': { $exists: false }, 'currentOffer.responseDeadline': { $lte: NOW } });
    expect(or).toContainEqual({ status: 'awaiting-resources', 'waitAgreement.staleAt': { $exists: true } });
  });
});
