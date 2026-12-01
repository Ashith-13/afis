import { generateBookingRef, isValidBookingRef, normalizeBookingRef, computeCheckChar } from './bookingRef';

describe('bookingRef', () => {
  it('generates references in the AFIS-YYMMDD-XXXXXXC format using the booking timezone date', () => {
    // 2026-10-23T20:00Z is already 24 Oct in Asia/Kolkata (UTC+05:30)
    const ref = generateBookingRef(new Date('2026-10-23T20:00:00Z'));
    expect(ref).toMatch(/^AFIS-261024-[0-9A-HJKMNP-TV-Z]{7}$/);
    expect(isValidBookingRef(ref)).toBe(true);
  });

  it('generates distinct references', () => {
    const refs = new Set(Array.from({ length: 500 }, () => generateBookingRef()));
    expect(refs.size).toBe(500);
  });

  it('rejects every single-character substitution', () => {
    const ref = generateBookingRef(new Date('2026-10-24T06:00:00Z'));
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const editable = [...Array(ref.length).keys()].filter((i) => i > 4 && ref[i] !== '-');
    for (const i of editable) {
      for (const ch of alphabet) {
        if (ch === ref[i]) continue;
        if (i >= 5 && i <= 10 && !/\d/.test(ch)) continue; // date part only holds digits
        const typo = ref.slice(0, i) + ch + ref.slice(i + 1);
        expect(isValidBookingRef(typo)).toBe(false);
      }
    }
  });

  it('rejects adjacent transpositions of distinct characters in the random part', () => {
    const ref = 'AFIS-261024-7K3QX9' + computeCheckChar('2610247K3QX9');
    expect(isValidBookingRef(ref)).toBe(true);
    const body = ref.slice(12, 18);
    for (let i = 0; i < body.length - 1; i++) {
      if (body[i] === body[i + 1]) continue;
      const swapped = body.slice(0, i) + body[i + 1] + body[i] + body.slice(i + 2);
      expect(isValidBookingRef(ref.slice(0, 12) + swapped + ref.slice(18))).toBe(false);
    }
  });

  it('accepts lowercase input, stray whitespace and Crockford look-alikes', () => {
    const ref = 'AFIS-261024-7K3Q1' + '0';
    const valid = ref.slice(0, 18) + computeCheckChar('261024' + ref.slice(12, 18));
    const sloppy = `  ${valid.toLowerCase().replace(/1/g, 'l').replace(/0/g, 'o')}  `;
    expect(normalizeBookingRef(sloppy)).toBe(valid);
    expect(isValidBookingRef(sloppy)).toBe(true);
  });

  it('rejects malformed input', () => {
    for (const bad of ['', 'AFIS-', 'AFIS-261024-ABC', 'XYZ-261024-7K3QX9A', 12345, null, undefined, {}]) {
      expect(isValidBookingRef(bad)).toBe(false);
    }
  });
});
