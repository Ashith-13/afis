/**
 * Customer dashboard figures are aggregated over ALL of a company's bookings, and
 * customers never receive other companies' data or operator-only alerts.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Company from '../models/Company';
import FreightRequest from '../models/FreightRequest';
import Alert from '../models/Alert';
import freightRoutes from '../routes/freightRoutes';
import alertRoutes from '../routes/alertRoutes';
import { testUtils } from './setup';

const app = express();
app.use(express.json());
app.use('/api/freight', freightRoutes);
app.use('/api/alerts', alertRoutes);

const DAY = 86_400_000;

async function companyWithUser(name: string, email: string) {
  const company = await Company.create({ name, normalizedName: name.toLowerCase(), customerId: `AFIS-CUST-${Math.random().toString(16).slice(2, 12).toUpperCase().padEnd(10, '0')}` });
  const user = await User.create({
    name: 'Planner', email, password: 'Password123!', role: 'industry', isActive: true, isEmailVerified: true,
    companyId: company._id, companyRole: 'member', membershipStatus: 'active',
  });
  const auth = `Bearer ${testUtils.generateAccessToken({ id: String(user._id), email, role: 'industry' })}`;
  return { company, user, auth };
}

function booking(companyId: mongoose.Types.ObjectId, userId: mongoose.Types.ObjectId, fields: Record<string, unknown>) {
  return {
    userId, companyId, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS',
    quantity: 100, preferredDate: new Date(Date.now() - 20 * DAY), priority: 'Medium', status: 'pending', ...fields,
  };
}

describe('GET /api/freight/summary', () => {
  it('counts every booking of the company (well beyond 100) and none of another company', async () => {
    const a = await companyWithUser('Alpha Mills', 'p@alpha.test');
    const b = await companyWithUser('Beta Mines', 'p@beta.test');
    const now = Date.now();
    const docs = [
      ...Array.from({ length: 120 }, () => booking(a.company._id, a.user._id, { status: 'pending' })),
      ...Array.from({ length: 15 }, () => booking(a.company._id, a.user._id, { status: 'in-transit', estimatedDelivery: new Date(now - 2 * DAY) })), // delayed
      ...Array.from({ length: 5 }, () => booking(a.company._id, a.user._id, { status: 'approved', estimatedDelivery: new Date(now + 5 * DAY), requiredDeliveryDate: new Date(now + 6 * DAY) })),
      ...Array.from({ length: 8 }, () => booking(a.company._id, a.user._id, { status: 'offered' })),
      // 6 delivered on time, 2 late, 4 without a required date (not measurable)
      ...Array.from({ length: 6 }, () => booking(a.company._id, a.user._id, { status: 'delivered', requiredDeliveryDate: new Date(now - 10 * DAY), deliveryRecord: { deliveredAt: new Date(now - 11 * DAY), source: 'operator-entered' } })),
      ...Array.from({ length: 2 }, () => booking(a.company._id, a.user._id, { status: 'delivered', requiredDeliveryDate: new Date(now - 10 * DAY), deliveryRecord: { deliveredAt: new Date(now - 7 * DAY), source: 'operator-entered' } })),
      ...Array.from({ length: 4 }, () => booking(a.company._id, a.user._id, { status: 'delivered' })),
      booking(a.company._id, a.user._id, { status: 'delivered', discrepancies: [{ type: 'shortage', description: 'short', status: 'open' }, { type: 'damage', description: 'wet', status: 'resolved' }] }),
      ...Array.from({ length: 30 }, () => booking(b.company._id, b.user._id, { status: 'pending' })),
    ];
    await FreightRequest.collection.insertMany(docs.map((d) => ({ ...d, createdAt: new Date(now - 3 * DAY), updatedAt: new Date() })));

    const res = await request(app).get('/api/freight/summary').set('Authorization', a.auth);
    expect(res.status).toBe(200);
    const s = res.body.data;
    expect(s.total).toBe(161);
    expect(s.byStatus).toEqual({ pending: 120, 'in-transit': 15, approved: 5, offered: 8, delivered: 13 });
    expect(s.active).toBe(20);
    expect(s.awaitingOperator).toBe(120);
    expect(s.awaitingCustomer).toBe(8);
    expect(s.delayed).toBe(15);
    expect(s.onTimeDelivery).toEqual({ onTime: 6, measured: 8, rate: 75, unmeasuredDeliveries: 5 });
    expect(s.openDiscrepancies).toBe(1);
    expect(s.bookingsLast30Days).toBe(161);
    expect(s.scope).toBe('company');
    expect(s.definitions.onTimeDelivery).toMatch(/others are not counted/);

    const other = (await request(app).get('/api/freight/summary').set('Authorization', b.auth)).body.data;
    expect(other.total).toBe(30);
    expect(other.onTimeDelivery.rate).toBeNull(); // no measured deliveries: no invented rate
  });

  it("reports the company's own monthly tonnage by commodity, never other companies'", async () => {
    const a = await companyWithUser('Epsilon Steel', 'p@eps.test');
    const b = await companyWithUser('Zeta Coal', 'p@zeta.test');
    await FreightRequest.collection.insertMany([
      { ...booking(a.company._id, a.user._id, { commodityType: 'Steel', quantity: 300 }), createdAt: new Date(), updatedAt: new Date() },
      { ...booking(a.company._id, a.user._id, { commodityType: 'Steel', quantity: 200 }), createdAt: new Date(), updatedAt: new Date() },
      { ...booking(a.company._id, a.user._id, { commodityType: 'Coal', quantity: 50 }), createdAt: new Date(), updatedAt: new Date() },
      { ...booking(b.company._id, b.user._id, { commodityType: 'Coal', quantity: 9999 }), createdAt: new Date(), updatedAt: new Date() },
      { ...booking(a.company._id, a.user._id, { commodityType: 'Coal', quantity: 777 }), createdAt: new Date(Date.now() - 400 * DAY), updatedAt: new Date() },
    ]);
    const monthly = (await request(app).get('/api/freight/summary').set('Authorization', a.auth)).body.data.monthlyTonnage;
    expect(monthly).toHaveLength(4);
    expect(monthly[3].byCommodity).toEqual({ Steel: 500, Coal: 50 });
    expect(monthly.slice(0, 3).every((m: any) => Object.keys(m.byCommodity).length === 0)).toBe(true);
  });

  it('is customer-only', async () => {
    const op = await User.create({ name: 'Op', email: 'op@rail.test', password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
    await request(app).get('/api/freight/summary')
      .set('Authorization', `Bearer ${testUtils.generateAccessToken({ id: String(op._id), email: 'op@rail.test', role: 'operator' })}`)
      .expect(403);
  });
});

describe('network-wide demand data', () => {
  it('is operator-only (it aggregates every customer\'s bookings)', async () => {
    const demandRoutes = (await import('../routes/demandRoutes')).default;
    const routed = express();
    routed.use(express.json());
    routed.use('/api/demand', demandRoutes);
    const a = await companyWithUser('Eta Cement', 'p@eta.test');
    await request(routed).get('/api/demand/predict?station=Mumbai&commodity=Coal').set('Authorization', a.auth).expect(403);
  });
});

describe('GET /api/alerts for customers', () => {
  it('returns only route disruptions and alerts about their own bookings', async () => {
    const a = await companyWithUser('Gamma Agro', 'p@gamma.test');
    const b = await companyWithUser('Delta Oil', 'p@delta.test');
    const [mine] = await FreightRequest.insertMany([booking(a.company._id, a.user._id, {})]);
    const [theirs] = await FreightRequest.insertMany([booking(b.company._id, b.user._id, {})]);
    await Alert.insertMany([
      { message: '19 freight requests pending for over 1 hour', category: 'system', severity: 'warning' },
      { message: 'Low wagon availability at Mumbai: 12 BOXN', category: 'wagon', severity: 'warning' },
      { message: 'Maintenance due for BOXN-1', category: 'maintenance' },
      { message: 'Demand surge at Varanasi', category: 'demand' },
      { message: 'Track block Itarsi–Nagpur', category: 'route', severity: 'critical' },
      { message: 'Your consignment is held at yard', category: 'system', relatedEntity: 'freight', relatedEntityId: mine._id },
      { message: 'Other company consignment held', category: 'system', relatedEntity: 'freight', relatedEntityId: theirs._id },
    ]);

    const res = await request(app).get('/api/alerts?resolved=false').set('Authorization', a.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.alerts.map((x: any) => x.message).sort()).toEqual(['Track block Itarsi–Nagpur', 'Your consignment is held at yard']);
    // Asking for a category does not widen what a customer can see.
    const sys = await request(app).get('/api/alerts?category=system').set('Authorization', a.auth);
    expect(sys.body.data.alerts.map((x: any) => x.message)).toEqual(['Your consignment is held at yard']);
  });
});
