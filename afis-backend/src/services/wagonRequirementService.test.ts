import Wagon from '../models/Wagon';
import { estimateWagonRequirement, REFERENCE_PAYLOAD_TONNES, toTonnes } from './wagonRequirementService';

async function addWagons(type: string, capacities: number[], status: string = 'available') {
  await Wagon.insertMany(
    capacities.map((capacity, i) => ({
      wagonNumber: `${type}-${status}-${capacity}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      wagonType: type,
      capacity,
      currentLocation: 'BCT',
      status,
    }))
  );
}

describe('wagonRequirementService', () => {
  it('sizes from the median recorded capacity in the fleet and counts available wagons', async () => {
    await addWagons('BOXN', [60, 58, 62]); // median 60
    await addWagons('BOXN', [59], 'maintenance');
    const estimate = await estimateWagonRequirement('Coal', 1200);
    const boxn = estimate.options.find((o) => o.wagonType === 'BOXN')!;
    expect(boxn.payloadSource).toBe('fleet-records');
    expect(boxn.payloadTonnes).toBe(59.5); // median of 58, 59, 60, 62
    expect(boxn.wagonsRequired).toBe(Math.ceil(1200 / 59.5));
    expect(boxn.fleetWagonsOfType).toBe(4);
    expect(boxn.availableNow).toBe(3);
    expect(boxn.shortfallNow).toBe(boxn.wagonsRequired - 3);
  });

  it('falls back to the labelled reference table only for types absent from the fleet', async () => {
    const estimate = await estimateWagonRequirement('Coal', 500);
    const bobr = estimate.options.find((o) => o.wagonType === 'BOBR')!;
    expect(bobr.payloadSource).toBe('reference-table');
    expect(bobr.payloadTonnes).toBe(REFERENCE_PAYLOAD_TONNES.BOBR);
    expect(bobr.availableNow).toBe(0);
    expect(estimate.notes.join(' ')).toMatch(/Reference payloads/);
    // Types with neither fleet data nor a reference payload are omitted, never invented.
    expect(estimate.options.find((o) => o.wagonType === 'gondola')).toBeUndefined();
  });

  it('recommends the option the current fleet covers best', async () => {
    await addWagons('BOBR', Array(25).fill(61));
    await addWagons('BOXN', [58, 58]);
    const estimate = await estimateWagonRequirement('Coal', 1200);
    expect(estimate.recommended?.wagonType).toBe('BOBR');
    expect(estimate.recommended?.shortfallNow).toBe(0);
  });

  it('maps booking-form labels to the compatibility matrix', async () => {
    const grains = await estimateWagonRequirement('Grains', 300);
    expect(grains.normalizedCommodity).toBe('Foodgrains');
    expect(grains.options.map((o) => o.wagonType)).toEqual(['BCNA']); // only BCNA has a reference payload
  });

  it('refuses to guess for non-tonnage units', async () => {
    const estimate = await estimateWagonRequirement('Containers', 20, 'containers');
    expect(estimate.quantityTonnes).toBeNull();
    expect(estimate.options).toEqual([]);
    expect(estimate.recommended).toBeNull();
    expect(toTonnes(2500, 'kg')).toBe(2.5);
  });
});
