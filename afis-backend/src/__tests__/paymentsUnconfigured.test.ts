/**
 * With no provider credentials, payments are unavailable and nothing is simulated.
 */
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;
delete process.env.RAZORPAY_WEBHOOK_SECRET;
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import axios from 'axios';
import User from '../models/User';
import Company from '../models/Company';
import FreightRequest from '../models/FreightRequest';
import Payment from '../models/Payment';
import paymentRoutes from '../routes/paymentRoutes';
import { testUtils } from './setup';

const app = express();
app.use(express.json({ verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.use('/api/payments', paymentRoutes);

describe('payments without provider credentials', () => {
  it('says payments are unavailable, refuses orders and webhooks, and records nothing', async () => {
    const company = await Company.create({ name: 'Solo', normalizedName: 'solo', customerId: 'AFIS-CUST-0000000S01' });
    const user = await User.create({
      name: 'Owner', email: 'o@solo.test', password: 'Password123!', role: 'industry', isActive: true, isEmailVerified: true,
      companyId: company._id, companyRole: 'owner', membershipStatus: 'active',
    });
    const auth = `Bearer ${testUtils.generateAccessToken({ id: String(user._id), email: user.email, role: 'industry' })}`;
    const booking = await FreightRequest.create({
      userId: user._id, companyId: company._id, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS',
      quantity: 10, preferredDate: new Date(), status: 'approved', estimatedCost: 5000,
    });

    const cfg = await request(app).get('/api/payments/config').set('Authorization', auth);
    expect(cfg.body.data).toEqual(expect.objectContaining({ available: false, mode: null }));
    expect(cfg.body.data.note).toMatch(/unavailable/);

    const order = await request(app).post(`/api/payments/bookings/${booking._id}/orders`).set('Authorization', auth);
    expect(order.status).toBe(503);
    expect(order.body.errors).toEqual({ code: 'PAYMENT_PROVIDER_NOT_CONFIGURED' });
    expect(axios.post).not.toHaveBeenCalled();

    const hook = await request(app).post('/api/payments/webhooks/razorpay').set('Content-Type', 'application/json').send('{"event":"payment.captured"}');
    expect(hook.status).toBe(503);
    expect(await Payment.countDocuments()).toBe(0);
  });
});
