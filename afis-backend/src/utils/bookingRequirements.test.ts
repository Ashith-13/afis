import { validateBookingRequirements, MAX_DELIVERY_WINDOW_DAYS } from './bookingRequirements';

const dispatch = new Date(Date.UTC(2026, 10, 10)); // 2026-11-10

describe('validateBookingRequirements', () => {
  it('accepts a delivery date on or after dispatch and normalises handling and instructions', () => {
    const result = validateBookingRequirements({
      preferredDate: dispatch,
      requiredDeliveryDate: '2026-11-15',
      handlingRequirements: ['covered-wagon', 'covered-wagon', 'moisture-protection'],
      specialInstructions: '  Siding 3 only  ',
    });
    expect(result.valid).toBe(true);
    expect(result.requiredDeliveryDate?.toISOString().slice(0, 10)).toBe('2026-11-15');
    expect(result.handlingRequirements).toEqual(['covered-wagon', 'moisture-protection']);
    expect(result.specialInstructions).toBe('Siding 3 only');
  });

  it('allows same-day delivery and the full window, but not beyond it', () => {
    expect(validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: '2026-11-10' }).valid).toBe(true);
    const last = new Date(dispatch.getTime() + MAX_DELIVERY_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    const beyond = new Date(dispatch.getTime() + (MAX_DELIVERY_WINDOW_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
    expect(validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: last }).valid).toBe(true);
    expect(validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: beyond }).message).toContain(`${MAX_DELIVERY_WINDOW_DAYS} days`);
  });

  it.each([
    [undefined, 'YYYY-MM-DD'],
    ['', 'YYYY-MM-DD'],
    ['15/11/2026', 'YYYY-MM-DD'],
    ['2026-02-30', 'YYYY-MM-DD'],
    ['2026-11-09', 'before the preferred dispatch date'],
  ])('rejects required delivery date %p', (value, message) => {
    const result = validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: value });
    expect(result.valid).toBe(false);
    expect(result.message).toContain(message);
  });

  it('rejects unknown or malformed handling requirements', () => {
    expect(validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: '2026-11-12', handlingRequirements: 'fragile' }).valid).toBe(false);
    const unknown = validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: '2026-11-12', handlingRequirements: ['fragile', 'gold-plated'] });
    expect(unknown.valid).toBe(false);
    expect(unknown.message).toContain('gold-plated');
  });

  it('rejects non-text or over-long special instructions and drops blank ones', () => {
    expect(validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: '2026-11-12', specialInstructions: 42 }).valid).toBe(false);
    expect(validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: '2026-11-12', specialInstructions: 'x'.repeat(501) }).valid).toBe(false);
    expect(validateBookingRequirements({ preferredDate: dispatch, requiredDeliveryDate: '2026-11-12', specialInstructions: '   ' }).specialInstructions).toBeUndefined();
  });
});
