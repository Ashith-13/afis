import { z } from 'zod';
import crypto from 'crypto';

export function canonicalStringify(obj: any): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return `[${obj.map(canonicalStringify).join(',')}]`;
  }
  const keys = Object.keys(obj).sort();
  const keyVals = keys.map((key) => `${JSON.stringify(key)}:${canonicalStringify(obj[key])}`);
  return `{${keyVals.join(',')}}`;
}

export function hashPayload(payload: any): string {
  const canonical = canonicalStringify(payload);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export const wagonLocationPayloadSchema = z.object({
  stationCode: z.string().min(2, 'stationCode must be at least 2 characters').max(10).trim().toUpperCase(),
  status: z.enum(['available', 'in-transit', 'maintenance', 'assigned']).optional(),
  coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).optional(),
  remarks: z.string().max(500).optional(),
});

export const wagonStatusPayloadSchema = z.object({
  status: z.enum(['available', 'maintenance', 'in-transit', 'assigned']),
  reason: z.string().max(500).optional(),
  maintenanceType: z.string().max(100).optional(),
});

export const freightMilestonePayloadSchema = z.object({
  milestone: z.string().min(2).max(100).trim(),
  stationCode: z.string().min(2).max(10).trim().toUpperCase(),
  estimatedArrival: z.string().datetime().optional(),
  remarks: z.string().max(500).optional(),
});

export const inboundEventSchema = z
  .object({
    eventId: z.string().min(1, 'eventId is required').max(128, 'eventId exceeds 128 characters').trim(),
    eventType: z.enum(['WAGON_LOCATION_UPDATE', 'WAGON_STATUS_UPDATE', 'FREIGHT_MILESTONE_UPDATE']),
    occurredAt: z.string().datetime({ message: 'occurredAt must be a valid ISO 8601 timestamp' }),
    source: z.string().min(1, 'source is required').max(128).trim(),
    entityType: z.enum(['Wagon', 'FreightRequest']),
    entityId: z.string().min(1, 'entityId is required').max(128).trim(),
    payload: z.record(z.string(), z.any()),
  })
  .superRefine((data, ctx) => {
    // 0. Enforce occurredAt is not in the future beyond 5 minutes clock drift
    const eventTime = new Date(data.occurredAt).getTime();
    const now = Date.now();
    if (eventTime > now + 5 * 60 * 1000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['occurredAt'],
        message: 'occurredAt timestamp cannot be in the future beyond allowed clock drift (5 minutes)',
      });
    }

    // 1. Enforce entityType aligns strictly with eventType
    if (data.eventType === 'WAGON_LOCATION_UPDATE' || data.eventType === 'WAGON_STATUS_UPDATE') {
      if (data.entityType !== 'Wagon') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['entityType'],
          message: `entityType must be 'Wagon' for eventType ${data.eventType}`,
        });
      }
    } else if (data.eventType === 'FREIGHT_MILESTONE_UPDATE') {
      if (data.entityType !== 'FreightRequest') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['entityType'],
          message: `entityType must be 'FreightRequest' for eventType ${data.eventType}`,
        });
      }
    }

    // 2. Validate specific payload per eventType
    if (data.eventType === 'WAGON_LOCATION_UPDATE') {
      const res = wagonLocationPayloadSchema.safeParse(data.payload);
      if (!res.success) {
        for (const issue of res.error.issues) {
          ctx.addIssue({ ...issue, path: ['payload', ...issue.path] });
        }
      }
    } else if (data.eventType === 'WAGON_STATUS_UPDATE') {
      const res = wagonStatusPayloadSchema.safeParse(data.payload);
      if (!res.success) {
        for (const issue of res.error.issues) {
          ctx.addIssue({ ...issue, path: ['payload', ...issue.path] });
        }
      }
    } else if (data.eventType === 'FREIGHT_MILESTONE_UPDATE') {
      const res = freightMilestonePayloadSchema.safeParse(data.payload);
      if (!res.success) {
        for (const issue of res.error.issues) {
          ctx.addIssue({ ...issue, path: ['payload', ...issue.path] });
        }
      }
    }
  });

export type InboundEventInput = z.infer<typeof inboundEventSchema>;
