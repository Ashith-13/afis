import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import Notification from '../models/Notification';
import { sendSuccess, sendError } from '../utils/apiResponse';

/**
 * Customers see their company's notifications (plus legacy ones addressed to them);
 * operators and admins see the shared operator queue. Audiences never cross.
 * Read state is per person.
 */
function audienceFilter(req: Request): Record<string, unknown> | null {
  const role = req.user?.role;
  if (role === 'operator' || role === 'admin') return { audience: 'operators' };
  if (role !== 'industry' || !req.user?.id || !mongoose.Types.ObjectId.isValid(req.user.id)) return null;
  const mine: Record<string, unknown>[] = [{ audience: 'user', userId: new mongoose.Types.ObjectId(req.user.id) }];
  if (req.user.companyId && mongoose.Types.ObjectId.isValid(req.user.companyId)) {
    mine.push({ audience: 'company', companyId: new mongoose.Types.ObjectId(req.user.companyId) });
  }
  return { $or: mine };
}

function me(req: Request): mongoose.Types.ObjectId {
  return new mongoose.Types.ObjectId(req.user!.id);
}

/** GET /api/notifications?unreadOnly=true&limit=20 */
export const listNotifications = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const filter = audienceFilter(req);
    if (!filter) { sendError(res, 'Access denied', 403); return; }
    const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 20, 1), 100);
    const unread = { ...filter, readBy: { $ne: me(req) } };
    const query = req.query.unreadOnly === 'true' ? unread : filter;

    const [rows, unreadCount, actionRequiredCount] = await Promise.all([
      Notification.find(query).sort({ createdAt: -1 }).limit(limit).lean(),
      Notification.countDocuments(unread),
      Notification.countDocuments({ ...filter, actionRequired: true, resolvedAt: { $exists: false } }),
    ]);
    const myId = String(req.user!.id);
    const notifications = rows.map(({ readBy, ...n }) => ({
      ...n,
      read: (readBy || []).some((id: unknown) => String(id) === myId),
    }));
    sendSuccess(res, { notifications, unreadCount, actionRequiredCount });
  } catch (e) { next(e); }
};

/** PUT /api/notifications/:id/read — idempotent, per person. */
export const markNotificationRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const filter = audienceFilter(req);
    if (!filter) { sendError(res, 'Access denied', 403); return; }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) { sendError(res, 'Invalid notification id', 400); return; }
    const updated = await Notification.findOneAndUpdate(
      { $and: [{ _id: new mongoose.Types.ObjectId(req.params.id) }, filter] },
      { $addToSet: { readBy: me(req) }, $min: { readAt: new Date() } },
      { new: true }
    ).lean();
    if (!updated) { sendError(res, 'Notification not found', 404); return; }
    const { readBy, ...notification } = updated;
    sendSuccess(res, { notification: { ...notification, read: (readBy || []).some((id) => String(id) === String(req.user!.id)) } });
  } catch (e) { next(e); }
};

/** PUT /api/notifications/read-all */
export const markAllNotificationsRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const filter = audienceFilter(req);
    if (!filter) { sendError(res, 'Access denied', 403); return; }
    const result = await Notification.updateMany(
      { ...filter, readBy: { $ne: me(req) } },
      { $addToSet: { readBy: me(req) }, $min: { readAt: new Date() } }
    );
    sendSuccess(res, { updated: result.modifiedCount });
  } catch (e) { next(e); }
};
