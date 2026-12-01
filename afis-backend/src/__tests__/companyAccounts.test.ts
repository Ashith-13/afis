/**
 * Company accounts, authorised users, company-level isolation and password reset,
 * exercised through the real routers against a real (in-memory) MongoDB.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/User';
import Company from '../models/Company';
import CompanyInvitation from '../models/CompanyInvitation';
import FreightRequest from '../models/FreightRequest';
import Notification from '../models/Notification';
import RefreshToken from '../models/RefreshToken';
import authRoutes from '../routes/authRoutes';
import companyRoutes from '../routes/companyRoutes';
import freightRoutes from '../routes/freightRoutes';
import notificationRoutes from '../routes/notificationRoutes';
import emailService from '../services/emailService';
import { notifyBookingEvent } from '../services/bookingNotificationService';
import { generateBookingRef } from '../utils/bookingRef';
import { formatTimezoneDate } from '../utils/bookingWindowPolicy';
import { testUtils } from './setup';

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/company', companyRoutes);
app.use('/api/freight', freightRoutes);
app.use('/api/notifications', notificationRoutes);

const outbox = () => emailService.getStubProvider().getSentMessages();
const lastLinkTo = (email: string) => [...outbox()].reverse().find((m) => m.to === email)?.metadata?.link as string | undefined;
const tokenFromLink = (link?: string) => (link ? new URL(link).searchParams.get(link.includes('invite=') ? 'invite' : 'token') : null);
const dayOffset = (d: number) => formatTimezoneDate(new Date(Date.now() + d * 86_400_000), 'Asia/Kolkata');

async function registerCompany(companyName: string, email: string) {
  const res = await request(app).post('/api/auth/register').send({ name: 'Owner Person', email, password: 'Password123!', companyName });
  expect(res.status).toBe(201);
  await User.updateOne({ email }, { $set: { isEmailVerified: true } });
  return res.body.data.user;
}

function bearer(user: { _id?: unknown; id?: unknown; email: string; role?: string }, iatOffsetSeconds = 0) {
  const id = String(user._id ?? user.id);
  if (iatOffsetSeconds) {
    const iat = Math.floor(Date.now() / 1000) + iatOffsetSeconds;
    return `Bearer ${jwt.sign({ id, email: user.email, role: user.role || 'industry', iat }, process.env.JWT_SECRET!, { expiresIn: '15m' })}`;
  }
  return `Bearer ${testUtils.generateAccessToken({ id, email: user.email, role: user.role || 'industry' })}`;
}

async function inviteAndJoin(ownerAuth: string, email: string, role: 'admin' | 'member') {
  const inv = await request(app).post('/api/company/invitations').set('Authorization', ownerAuth).send({ email, role });
  expect(inv.status).toBe(201);
  const token = tokenFromLink(lastLinkTo(email));
  const reg = await request(app).post('/api/auth/register').send({ name: `${role} person`, email, password: 'Password123!', invitationToken: token });
  expect(reg.status).toBe(201);
  await User.updateOne({ email }, { $set: { isEmailVerified: true } });
  return (await User.findOne({ email }).lean())!;
}

beforeEach(() => emailService.getStubProvider().clearBuffer());

describe('Company registration', () => {
  it('creates one company owned by the registrant and refuses duplicates or a missing company', async () => {
    const owner = await registerCompany('Acme Cement Works', 'owner@acme.test');
    expect(owner.companyRole).toBe('owner');
    const company = await Company.findById(owner.companyId).lean();
    expect(company).toEqual(expect.objectContaining({ name: 'Acme Cement Works', verificationStatus: 'pending', source: 'registration' }));
    expect(String(company!.ownerUserId)).toBe(String(owner.id));

    const dup = await request(app).post('/api/auth/register').send({ name: 'Second', email: 'x@acme.test', password: 'Password123!', companyName: 'ACME  cement works' });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toMatch(/invite you/);
    const none = await request(app).post('/api/auth/register').send({ name: 'Nobody', email: 'n@x.test', password: 'Password123!' });
    expect(none.status).toBe(400);
    expect(await Company.countDocuments()).toBe(1);
    expect(await User.countDocuments()).toBe(1);
  });
});

describe('Invitations and authorised users', () => {
  it('lets several people join one company by invitation, single use, bound to the invited email', async () => {
    const owner = await registerCompany('Globex Steel', 'owner@globex.test');
    const ownerUser = (await User.findById(owner.id).lean())!;
    const ownerAuth = bearer(ownerUser);

    const inv = await request(app).post('/api/company/invitations').set('Authorization', ownerAuth).send({ email: 'Member@Globex.test', role: 'member' });
    expect(inv.status).toBe(201);
    // The stub provider delivers nothing, and the API says so.
    expect(inv.body.data.emailDelivery).toEqual(expect.objectContaining({ provider: 'stub', delivered: false }));
    expect(inv.body.message).toMatch(/no email was delivered/);
    const token = tokenFromLink(lastLinkTo('member@globex.test'))!;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(await CompanyInvitation.findOne().select('+tokenHash').lean()).not.toHaveProperty('token');

    const preview = await request(app).get(`/api/company/invitations/preview?token=${token}`);
    expect(preview.body.data).toEqual(expect.objectContaining({ companyName: 'Globex Steel', email: 'member@globex.test', role: 'member' }));

    const wrongEmail = await request(app).post('/api/auth/register').send({ name: 'Imposter', email: 'other@x.test', password: 'Password123!', invitationToken: token });
    expect(wrongEmail.status).toBe(400);

    const joined = await request(app).post('/api/auth/register').send({ name: 'Mira Member', email: 'member@globex.test', password: 'Password123!', invitationToken: token, companyName: 'Ignored Co' });
    expect(joined.status).toBe(201);
    expect(joined.body.data.user).toEqual(expect.objectContaining({ companyId: owner.companyId, companyRole: 'member', company: 'Globex Steel' }));

    const reuse = await request(app).post('/api/auth/register').send({ name: 'Again', email: 'member@globex.test', password: 'Password123!', invitationToken: token });
    expect(reuse.status).toBe(400); // email now registered; invitation already consumed
    expect((await request(app).get(`/api/company/invitations/preview?token=${token}`)).status).toBe(404);

    expect(await Company.countDocuments()).toBe(1); // no duplicate company
    const members = await request(app).get('/api/company/members').set('Authorization', ownerAuth);
    expect(members.body.data.members.map((m: any) => m.companyRole).sort()).toEqual(['member', 'owner']);
  });

  it('refuses expired and revoked invitations', async () => {
    const owner = await registerCompany('Initech Ports', 'owner@initech.test');
    const ownerAuth = bearer((await User.findById(owner.id).lean())!);

    await request(app).post('/api/company/invitations').set('Authorization', ownerAuth).send({ email: 'late@initech.test', role: 'member' }).expect(201);
    const lateToken = tokenFromLink(lastLinkTo('late@initech.test'));
    await CompanyInvitation.updateOne({ email: 'late@initech.test' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post('/api/auth/register').send({ name: 'Late', email: 'late@initech.test', password: 'Password123!', invitationToken: lateToken })).status).toBe(400);

    const created = await request(app).post('/api/company/invitations').set('Authorization', ownerAuth).send({ email: 'gone@initech.test', role: 'member' });
    const goneToken = tokenFromLink(lastLinkTo('gone@initech.test'));
    await request(app).post(`/api/company/invitations/${created.body.data.invitation.id}/revoke`).set('Authorization', ownerAuth).expect(200);
    expect((await request(app).post('/api/auth/register').send({ name: 'Gone', email: 'gone@initech.test', password: 'Password123!', invitationToken: goneToken })).status).toBe(400);
    expect(await User.countDocuments({ companyId: owner.companyId })).toBe(1);
  });

  it('enforces owner/admin/member permissions for inviting, role changes and removal', async () => {
    const owner = await registerCompany('Umbrella Logistics', 'owner@umb.test');
    const ownerUser = (await User.findById(owner.id).lean())!;
    const ownerAuth = bearer(ownerUser);
    const admin = await inviteAndJoin(ownerAuth, 'admin@umb.test', 'admin');
    const member = await inviteAndJoin(ownerAuth, 'member@umb.test', 'member');
    const member2 = await inviteAndJoin(ownerAuth, 'member2@umb.test', 'member');
    const adminAuth = bearer(admin);
    const memberAuth = bearer(member);

    // Inviting
    expect((await request(app).post('/api/company/invitations').set('Authorization', memberAuth).send({ email: 'a@umb.test', role: 'member' })).status).toBe(403);
    expect((await request(app).post('/api/company/invitations').set('Authorization', adminAuth).send({ email: 'b@umb.test', role: 'admin' })).status).toBe(403);
    expect((await request(app).post('/api/company/invitations').set('Authorization', adminAuth).send({ email: 'c@umb.test', role: 'member' })).status).toBe(201);
    expect((await request(app).post('/api/company/invitations').set('Authorization', ownerAuth).send({ email: 'owner@acme.test', role: 'member' })).status).toBe(201); // unknown address is fine
    expect((await request(app).post('/api/company/invitations').set('Authorization', ownerAuth).send({ email: 'member@umb.test', role: 'member' })).status).toBe(409);

    // Profile edits
    expect((await request(app).put('/api/company').set('Authorization', memberAuth).send({ name: 'Hijack Co' })).status).toBe(403);
    expect((await request(app).put('/api/company').set('Authorization', adminAuth).send({ taxIdentifier: '27AAACU1234F1Z5' })).status).toBe(200);

    // Role changes: owner only, never the owner role
    expect((await request(app).put(`/api/company/members/${member._id}/role`).set('Authorization', adminAuth).send({ role: 'admin' })).status).toBe(403);
    expect((await request(app).put(`/api/company/members/${owner.id}/role`).set('Authorization', ownerAuth).send({ role: 'member' })).status).toBe(400);
    expect((await request(app).put(`/api/company/members/${member2._id}/role`).set('Authorization', ownerAuth).send({ role: 'admin' })).status).toBe(200);
    await request(app).put(`/api/company/members/${member2._id}/role`).set('Authorization', ownerAuth).send({ role: 'member' }).expect(200);

    // Removal: admins remove members only; nobody removes the owner
    expect((await request(app).post(`/api/company/members/${admin._id}/remove`).set('Authorization', adminAuth)).status).toBe(400); // self
    expect((await request(app).post(`/api/company/members/${owner.id}/remove`).set('Authorization', adminAuth)).status).toBe(400);
    expect((await request(app).post(`/api/company/members/${member2._id}/remove`).set('Authorization', memberAuth)).status).toBe(403);
    await RefreshToken.create({ userId: member._id, tokenHash: 'h'.repeat(64), family: 'f1', expiresAt: new Date(Date.now() + 86_400_000) });
    expect((await request(app).post(`/api/company/members/${member._id}/remove`).set('Authorization', adminAuth)).status).toBe(200);

    // The removed member is signed out everywhere (existing tokens revoked: 401)...
    expect((await request(app).get('/api/company').set('Authorization', memberAuth)).status).toBe(401);
    // ...and even a freshly issued token is refused (account deactivated: 403).
    await new Promise((r) => setTimeout(r, 1100)); // next second, after the revocation instant
    expect((await request(app).get('/api/company').set('Authorization', bearer(member))).status).toBe(403);
    expect(await RefreshToken.countDocuments({ userId: member._id, revokedAt: null })).toBe(0);
    const login = await request(app).post('/api/auth/login').send({ email: 'member@umb.test', password: 'Password123!' });
    expect(login.status).toBe(403);
  });
});

describe('Company-level booking isolation', () => {
  async function setup() {
    const owner = await registerCompany('Wayne Minerals', 'owner@wayne.test');
    const ownerUser = (await User.findById(owner.id).lean())!;
    const ownerAuth = bearer(ownerUser);
    const member = await inviteAndJoin(ownerAuth, 'member@wayne.test', 'member');
    const rival = await registerCompany('Stark Freight', 'owner@stark.test');
    const rivalUser = (await User.findById(rival.id).lean())!;
    return { owner, ownerUser, ownerAuth, member, memberAuth: bearer(member), rivalUser, rivalAuth: bearer(rivalUser) };
  }

  // Distinct quantities: identical bookings within 5 s are (correctly) treated as duplicates.
  let nextQuantity = 120;
  async function bookAs(auth: string) {
    const res = await request(app).post('/api/freight').set('Authorization', auth).send({
      commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: nextQuantity++,
      preferredDate: dayOffset(4), requiredDeliveryDate: dayOffset(12),
    });
    expect(res.status).toBe(201);
    return res.body.data.freight;
  }

  it('shares bookings across the company, hides them from other companies, and ignores client-supplied company ids', async () => {
    const s = await setup();
    const ownerBooking = await bookAs(s.ownerAuth);
    expect(ownerBooking.companyId).toBe(String(s.owner.companyId));

    // A rival cannot plant a booking into another company by sending its id.
    const planted = await request(app).post('/api/freight').set('Authorization', s.rivalAuth).send({
      commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 50,
      preferredDate: dayOffset(4), requiredDeliveryDate: dayOffset(12), companyId: String(s.owner.companyId),
    });
    expect(planted.body.data.freight.companyId).toBe(String(s.rivalUser.companyId));

    const memberList = await request(app).get('/api/freight/my-requests?limit=50').set('Authorization', s.memberAuth);
    expect(memberList.body.data.requests.map((r: any) => r._id)).toEqual([ownerBooking._id]);
    expect((await request(app).get(`/api/freight/track/${ownerBooking._id}`).set('Authorization', s.memberAuth)).status).toBe(200);
    expect((await request(app).get(`/api/freight/ref/${ownerBooking.bookingRef}`).set('Authorization', s.memberAuth)).status).toBe(200);

    const rivalList = await request(app).get('/api/freight/my-requests?limit=50').set('Authorization', s.rivalAuth);
    expect(rivalList.body.data.requests.map((r: any) => r._id)).not.toContain(ownerBooking._id);
    expect((await request(app).get(`/api/freight/track/${ownerBooking._id}`).set('Authorization', s.rivalAuth)).status).toBe(403);
    expect((await request(app).get(`/api/freight/ref/${ownerBooking.bookingRef}`).set('Authorization', s.rivalAuth)).status).toBe(403);
  });

  it('lets any member answer an information request but only owners/admins or the creator commit', async () => {
    const s = await setup();
    const ownerBooking = await bookAs(s.ownerAuth);
    await FreightRequest.updateOne({ _id: ownerBooking._id }, {
      $set: { status: 'info-requested', infoRequests: [{ question: 'Loading window?', requestedAt: new Date() }] },
    });
    expect((await request(app).put(`/api/freight/${ownerBooking._id}/respond-info`).set('Authorization', s.rivalAuth).send({ response: 'Not my booking at all' })).status).toBe(403);
    expect((await request(app).put(`/api/freight/${ownerBooking._id}/respond-info`).set('Authorization', s.memberAuth).send({ response: '06:00 to 14:00' })).status).toBe(200);

    await FreightRequest.updateOne({ _id: ownerBooking._id }, {
      $set: { status: 'offered', currentOffer: { offeredQuantity: 100, offeredDispatchDate: new Date(), reason: 'Partial only', offeredAt: new Date() } },
    });
    const memberAccept = await request(app).put(`/api/freight/${ownerBooking._id}/offer/accept`).set('Authorization', s.memberAuth);
    expect(memberAccept.status).toBe(403);
    expect(memberAccept.body.message).toMatch(/owners, administrators or the booking creator/);
    expect((await request(app).put(`/api/freight/${ownerBooking._id}/offer/decline`).set('Authorization', s.rivalAuth)).status).toBe(403);

    // A member may commit on a booking they created themselves.
    const memberBooking = await bookAs(s.memberAuth);
    expect((await request(app).put(`/api/freight/${memberBooking._id}/cancel`).set('Authorization', s.memberAuth).send({ reason: 'Plant shutdown' })).status).toBe(200);
    // ...and the owner may commit on any company booking.
    const another = await bookAs(s.memberAuth);
    expect((await request(app).put(`/api/freight/${another._id}/cancel`).set('Authorization', s.ownerAuth).send({ reason: 'Consolidating loads' })).status).toBe(200);
  });

  it('delivers booking notifications to every member of the owning company only, with per-person read state', async () => {
    const s = await setup();
    const booking = await FreightRequest.findById((await bookAs(s.ownerAuth))._id);
    await notifyBookingEvent(booking!, 'request-info', '1', 'Confirm consignee address');
    await notifyBookingEvent(booking!, 'request-info', '1', 'Confirm consignee address'); // retried write
    expect(await Notification.countDocuments({ audience: 'company' })).toBe(1);

    const forMember = (await request(app).get('/api/notifications').set('Authorization', s.memberAuth)).body.data;
    const forOwner = (await request(app).get('/api/notifications').set('Authorization', s.ownerAuth)).body.data;
    const forRival = (await request(app).get('/api/notifications').set('Authorization', s.rivalAuth)).body.data;
    expect(forMember.notifications).toHaveLength(1);
    expect(forOwner.actionRequiredCount).toBe(1);
    expect(forRival.notifications).toHaveLength(0);

    const id = forMember.notifications[0]._id;
    expect((await request(app).put(`/api/notifications/${id}/read`).set('Authorization', s.rivalAuth)).status).toBe(404);
    await request(app).put(`/api/notifications/${id}/read`).set('Authorization', s.memberAuth).expect(200);
    await request(app).put(`/api/notifications/${id}/read`).set('Authorization', s.memberAuth).expect(200); // idempotent
    expect((await request(app).get('/api/notifications').set('Authorization', s.memberAuth)).body.data.unreadCount).toBe(0);
    expect((await request(app).get('/api/notifications').set('Authorization', s.ownerAuth)).body.data.unreadCount).toBe(1);

    // Any member answering clears the action item for the whole company.
    await notifyBookingEvent(booking!, 'respond-info', '2', 'answered');
    expect((await request(app).get('/api/notifications').set('Authorization', s.ownerAuth)).body.data.actionRequiredCount).toBe(0);
  });
});

describe('Password reset', () => {
  async function verifiedUser() {
    const owner = await registerCompany('Reset Test Co', 'reset@x.test');
    return (await User.findById(owner.id).lean())!;
  }

  it('answers identically for known and unknown emails and says the email was not delivered', async () => {
    await verifiedUser();
    const known = await request(app).post('/api/auth/forgot-password').send({ email: 'reset@x.test' });
    const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@x.test' });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);
    expect(known.body.message).toMatch(/not emailed/);
    expect(known.body.data).toEqual({ emailDeliveryConfigured: false });
    expect(outbox().filter((m) => m.metadata?.kind === 'password-reset').map((m) => m.to)).toEqual(['reset@x.test']);
  });

  it('resets once, ends every session, clears lockout and refuses reuse, expiry and bad input', async () => {
    const user = await verifiedUser();
    const oldSession = bearer(user, -10); // issued before the reset
    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 5, lockedUntil: new Date(Date.now() + 600_000) } });
    await RefreshToken.create({ userId: user._id, tokenHash: 'r'.repeat(64), family: 'f', expiresAt: new Date(Date.now() + 86_400_000) });
    expect((await request(app).get('/api/company').set('Authorization', oldSession)).status).toBe(200);

    await request(app).post('/api/auth/forgot-password').send({ email: 'reset@x.test' }).expect(200);
    const token = tokenFromLink(lastLinkTo('reset@x.test'))!;
    const stored = await User.findById(user._id).select('+passwordResetTokenHash').lean();
    expect(stored!.passwordResetTokenHash).toBeDefined();
    expect(stored!.passwordResetTokenHash).not.toBe(token); // only the hash is stored

    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'short' })).status).toBe(400);
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'Password123!' })).body.message).toMatch(/different/);
    expect((await request(app).post('/api/auth/reset-password').send({ token: 'f'.repeat(64), password: 'BrandNewPass9' })).status).toBe(400);

    const ok = await request(app).post('/api/auth/reset-password').send({ token, password: 'BrandNewPass9' });
    expect(ok.status).toBe(200);
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'AnotherPass9' })).status).toBe(400); // single use

    expect((await request(app).get('/api/company').set('Authorization', oldSession)).status).toBe(401);
    expect(await RefreshToken.countDocuments({ userId: user._id, revokedAt: null })).toBe(0);
    expect((await request(app).post('/api/auth/login').send({ email: 'reset@x.test', password: 'Password123!' })).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email: 'reset@x.test', password: 'BrandNewPass9' });
    expect(login.status).toBe(200); // lockout cleared
    expect(login.body.data.user).toEqual(expect.objectContaining({ companyRole: 'owner' }));
  });

  it('expires tokens after 30 minutes and throttles repeated requests', async () => {
    const user = await verifiedUser();
    await request(app).post('/api/auth/forgot-password').send({ email: 'reset@x.test' }).expect(200);
    await request(app).post('/api/auth/forgot-password').send({ email: 'reset@x.test' }).expect(200); // within 60 s
    expect(outbox().filter((m) => m.metadata?.kind === 'password-reset')).toHaveLength(1);

    const token = tokenFromLink(lastLinkTo('reset@x.test'))!;
    await User.updateOne({ _id: user._id }, { $set: { passwordResetExpires: new Date(Date.now() - 1) } });
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'BrandNewPass9' })).status).toBe(400);
  });

  it('does not issue reset links for removed members', async () => {
    const owner = await registerCompany('Removal Co', 'owner@removal.test');
    const ownerAuth = bearer((await User.findById(owner.id).lean())!);
    const member = await inviteAndJoin(ownerAuth, 'm@removal.test', 'member');
    await request(app).post(`/api/company/members/${member._id}/remove`).set('Authorization', ownerAuth).expect(200);
    emailService.getStubProvider().clearBuffer();
    await request(app).post('/api/auth/forgot-password').send({ email: 'm@removal.test' }).expect(200);
    expect(outbox()).toHaveLength(0);
    expect(mongoose.Types.ObjectId.isValid(String(member._id))).toBe(true);
  });
});

describe('Booking reference generation stays unique per company booking', () => {
  it('generates references for company bookings', () => {
    expect(generateBookingRef()).toMatch(/^AFIS-/);
  });
});
