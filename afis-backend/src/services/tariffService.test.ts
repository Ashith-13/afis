import {
  calculateFreightTariff,
  calculateTelescopicBaseRate,
  resolveCommodityClass,
  convertQuantityToTonnes,
  resolveRouteDistance,
  normalizeStation,
  DEFAULT_DISTANCE_SLABS,
  MIN_CHARGEABLE_DISTANCE_KM,
  MAX_PERMISSIBLE_DISTANCE_KM,
  DEVELOPMENT_SURCHARGE_RATE,
  TERMINAL_HANDLING_RATE_PER_TONNE,
  TARIFF_ENGINE_METADATA,
} from './tariffService';

describe('Tariff Service - IP-17 Freight Tariff & Cost Estimation Engine', () => {
  describe('Telescopic Slab Base Rate Calculations', () => {
    it('applies minimum chargeable distance of 100 km for shorter distances', () => {
      const { baseRatePerTonne, slabBreakdown } = calculateTelescopicBaseRate(MIN_CHARGEABLE_DISTANCE_KM);
      // 100 km @ 1.80 = 180
      expect(baseRatePerTonne).toBe(180);
      expect(slabBreakdown).toHaveLength(1);
      expect(slabBreakdown[0].distanceInSlabKm).toBe(100);
      expect(slabBreakdown[0].ratePerTonneKm).toBe(1.80);
      expect(slabBreakdown[0].slabCostPerTonne).toBe(180);
    });

    it('calculates rate at Slab 1 upper boundary (250 km)', () => {
      const { baseRatePerTonne, slabBreakdown } = calculateTelescopicBaseRate(250);
      // 250 km @ 1.80 = 450
      expect(baseRatePerTonne).toBe(450);
      expect(slabBreakdown).toHaveLength(1);
      expect(slabBreakdown[0].distanceInSlabKm).toBe(250);
      expect(slabBreakdown[0].slabCostPerTonne).toBe(450);
    });

    it('tapers rate across Slab 1 and Slab 2 (500 km)', () => {
      const { baseRatePerTonne, slabBreakdown } = calculateTelescopicBaseRate(500);
      // Slab 1 (250 km @ 1.80 = 450) + Slab 2 (250 km @ 1.45 = 362.50) = 812.50
      expect(baseRatePerTonne).toBe(812.50);
      expect(slabBreakdown).toHaveLength(2);
      expect(slabBreakdown[0].distanceInSlabKm).toBe(250);
      expect(slabBreakdown[0].slabCostPerTonne).toBe(450);
      expect(slabBreakdown[1].distanceInSlabKm).toBe(250);
      expect(slabBreakdown[1].slabCostPerTonne).toBe(362.50);
    });

    it('calculates rate at Slab 2 upper boundary (750 km)', () => {
      const { baseRatePerTonne, slabBreakdown } = calculateTelescopicBaseRate(750);
      // Slab 1 (250 * 1.80 = 450) + Slab 2 (500 * 1.45 = 725) = 1175
      expect(baseRatePerTonne).toBe(1175);
      expect(slabBreakdown).toHaveLength(2);
      expect(slabBreakdown[1].distanceInSlabKm).toBe(500);
      expect(slabBreakdown[1].slabCostPerTonne).toBe(725);
    });

    it('tapers rate across Slab 1, Slab 2, and Slab 3 (1000 km)', () => {
      const { baseRatePerTonne, slabBreakdown } = calculateTelescopicBaseRate(1000);
      // Slab 1 (450) + Slab 2 (725) + Slab 3 (250 * 1.20 = 300) = 1475
      expect(baseRatePerTonne).toBe(1475);
      expect(slabBreakdown).toHaveLength(3);
      expect(slabBreakdown[2].distanceInSlabKm).toBe(250);
      expect(slabBreakdown[2].slabCostPerTonne).toBe(300);
    });

    it('calculates rate at Slab 3 upper boundary (1500 km)', () => {
      const { baseRatePerTonne, slabBreakdown } = calculateTelescopicBaseRate(1500);
      // Slab 1 (450) + Slab 2 (725) + Slab 3 (750 * 1.20 = 900) = 2075
      expect(baseRatePerTonne).toBe(2075);
      expect(slabBreakdown).toHaveLength(3);
      expect(slabBreakdown[2].distanceInSlabKm).toBe(750);
      expect(slabBreakdown[2].slabCostPerTonne).toBe(900);
    });

    it('tapers rate across all four slabs into Slab 4 (2000 km)', () => {
      const { baseRatePerTonne, slabBreakdown } = calculateTelescopicBaseRate(2000);
      // Slab 1 (450) + Slab 2 (725) + Slab 3 (900) + Slab 4 (500 * 1.00 = 500) = 2575
      expect(baseRatePerTonne).toBe(2575);
      expect(slabBreakdown).toHaveLength(4);
      expect(slabBreakdown[3].distanceInSlabKm).toBe(500);
      expect(slabBreakdown[3].ratePerTonneKm).toBe(1.00);
      expect(slabBreakdown[3].slabCostPerTonne).toBe(500);
    });
  });

  describe('Commodity Classification Multipliers & Precision Matching', () => {
    it('correctly maps Coal to Class 140 (1.40x)', () => {
      const res = resolveCommodityClass('Coal');
      expect(res.classCode).toBe('Class 140');
      expect(res.multiplier).toBe(1.40);
    });

    it('correctly maps Iron Ore to Class 165 (1.65x)', () => {
      const res = resolveCommodityClass('iron ore');
      expect(res.classCode).toBe('Class 165');
      expect(res.multiplier).toBe(1.65);
    });

    it('correctly maps Steel Coils to Class 150 (1.50x)', () => {
      const res = resolveCommodityClass('Steel Coils');
      expect(res.classCode).toBe('Class 150');
      expect(res.multiplier).toBe(1.50);
    });

    it('correctly maps Cement to Class 130 (1.30x)', () => {
      const res = resolveCommodityClass('Cement');
      expect(res.classCode).toBe('Class 130');
      expect(res.multiplier).toBe(1.30);
    });

    it('correctly maps Foodgrains and Wheat to Class 115 (1.15x)', () => {
      expect(resolveCommodityClass('foodgrains').multiplier).toBe(1.15);
      expect(resolveCommodityClass('Wheat').multiplier).toBe(1.15);
      expect(resolveCommodityClass('Rice').multiplier).toBe(1.15);
    });

    it('correctly maps Fertilizer to Class 120 (1.20x)', () => {
      expect(resolveCommodityClass('Fertilizer').multiplier).toBe(1.20);
    });

    it('correctly maps Petroleum / POL to Class 180 (1.80x)', () => {
      expect(resolveCommodityClass('POL').multiplier).toBe(1.80);
      expect(resolveCommodityClass('Petroleum').multiplier).toBe(1.80);
      expect(resolveCommodityClass('Diesel').multiplier).toBe(1.80);
    });

    it('correctly maps Container Cargo to Class 110 (1.10x)', () => {
      expect(resolveCommodityClass('Containers').multiplier).toBe(1.10);
    });

    it('correctly maps Automobiles to Class 125 (1.25x)', () => {
      expect(resolveCommodityClass('Automobiles').multiplier).toBe(1.25);
    });

    it('falls back to Class 100 (1.00x) for unknown commodities', () => {
      const res1 = resolveCommodityClass('Miscellaneous Goods');
      expect(res1.classCode).toBe('Class 100');
      expect(res1.multiplier).toBe(1.00);

      const res2 = resolveCommodityClass(undefined);
      expect(res2.classCode).toBe('Class 100');
      expect(res2.multiplier).toBe(1.00);
    });

    it('does not falsely match partial single-letter inputs like "c" to "coal"', () => {
      const res = resolveCommodityClass('c');
      expect(res.classCode).toBe('Class 100');
      expect(res.multiplier).toBe(1.00);
    });

    it('correctly matches compound phrases like "Coking Coal" to Coal (Class 140)', () => {
      const res = resolveCommodityClass('Coking Coal');
      expect(res.classCode).toBe('Class 140');
      expect(res.multiplier).toBe(1.40);
    });
  });

  describe('Unit Conversions & Strict Validation', () => {
    it('handles metric tonnes directly', () => {
      expect(convertQuantityToTonnes(100, 'tonnes')).toBe(100);
      expect(convertQuantityToTonnes(250, 'mt')).toBe(250);
      expect(convertQuantityToTonnes(50)).toBe(50);
    });

    it('converts kilograms to tonnes', () => {
      expect(convertQuantityToTonnes(50000, 'kg')).toBe(50);
      expect(convertQuantityToTonnes(1250, 'kilograms')).toBe(1.25);
    });

    it('converts containers (TEU) to tonnes using 20 MT payload standard', () => {
      expect(convertQuantityToTonnes(10, 'containers')).toBe(200);
      expect(convertQuantityToTonnes(5, 'teu')).toBe(100);
    });

    it('rejects unsupported cargo units with HTTP 400', () => {
      expect(() => convertQuantityToTonnes(100, 'gallons')).toThrow('Invalid unit "gallons"');
      expect(() => convertQuantityToTonnes(100, 'litres')).toThrow('Invalid unit "litres"');
    });

    it('throws error for invalid or non-positive quantities', () => {
      expect(() => convertQuantityToTonnes(0)).toThrow('Quantity must be a positive number.');
      expect(() => convertQuantityToTonnes(-10)).toThrow('Quantity must be a positive number.');
      expect(() => convertQuantityToTonnes(NaN)).toThrow('Quantity must be a positive number.');
    });
  });

  describe('Station Normalization & Distance Resolution', () => {
    it('normalizes station codes and aliases to canonical station names', () => {
      expect(normalizeStation('NDLS')).toBe('Delhi');
      expect(normalizeStation('HWH')).toBe('Howrah');
      expect(normalizeStation('BCT')).toBe('Mumbai');
      expect(normalizeStation('CSTM')).toBe('Mumbai');
      expect(normalizeStation('BBS')).toBe('Bhubaneswar');
      expect(normalizeStation('SBC')).toBe('Bengaluru');
      expect(normalizeStation('mumbai')).toBe('Mumbai');
    });

    it('resolves distance between station codes via normalized rail graph', async () => {
      const res = await resolveRouteDistance('NDLS', 'HWH');
      expect(res.distanceKm).toBeGreaterThan(0);
      expect(res.source).toBe('network-graph');
      expect(res.isFallback).toBe(false);
    });

    it('uses explicit distance if passed and valid', async () => {
      const res = await resolveRouteDistance(undefined, undefined, 450);
      expect(res.distanceKm).toBe(450);
      expect(res.source).toBe('direct-input');
      expect(res.isFallback).toBe(false);
    });

    it('rejects client-supplied distances that exceed max permissible boundary (10,000 km)', async () => {
      await expect(resolveRouteDistance(undefined, undefined, 15000)).rejects.toThrow(
        'Distance must be a positive number up to 10000 km.'
      );
    });

    it('rejects client-supplied non-positive distance', async () => {
      await expect(resolveRouteDistance(undefined, undefined, -50)).rejects.toThrow(
        'Distance must be a positive number up to 10000 km.'
      );
      await expect(resolveRouteDistance(undefined, undefined, 0)).rejects.toThrow(
        'Distance must be a positive number up to 10000 km.'
      );
    });

    it('throws error if source and destination are identical', async () => {
      await expect(resolveRouteDistance('Mumbai', 'Mumbai')).rejects.toThrow(
        'Source and destination stations cannot be the same.'
      );
    });

    it('throws explicit 422 error when distance is unavailable and allowDemoFallback is false (anti-silent fallback)', async () => {
      await expect(resolveRouteDistance('NONEXISTENT_HUB_X', 'NONEXISTENT_HUB_Y', undefined, false)).rejects.toThrow(
        'Verifiable railway distance could not be determined'
      );
    });

    it('returns disclosed fallback when allowDemoFallback is explicitly enabled', async () => {
      const res = await resolveRouteDistance('NONEXISTENT_HUB_X', 'NONEXISTENT_HUB_Y', undefined, true);
      expect(res.distanceKm).toBe(350);
      expect(res.source).toBe('default-fallback');
      expect(res.isFallback).toBe(true);
    });
  });

  describe('calculateFreightTariff Full Pipeline & Disclosures', () => {
    it('accurately calculates end-to-end freight estimate with all surcharges', async () => {
      // 100 tonnes, 500 km, Steel (1.5x)
      // Base rate per tonne for 500 km: 250*1.80 + 250*1.45 = 450 + 362.50 = 812.50
      // Base freight = 812.50 * 100 = 81250
      // Class adjusted = 81250 * 1.50 = 121875
      // Dev surcharge (5%) = 121875 * 0.05 = 6093.75
      // Terminal handling = 100 * 25 = 2500
      // Total = 121875 + 6093.75 + 2500 = 130468.75 -> rounded to 130469
      const result = await calculateFreightTariff({
        commodityType: 'Steel',
        distanceKm: 500,
        quantity: 100,
        unit: 'tonnes',
      });

      expect(result.chargeableDistanceKm).toBe(500);
      expect(result.isMinDistanceApplied).toBe(false);
      expect(result.commodityClass).toBe('Class 150');
      expect(result.commodityMultiplier).toBe(1.50);
      expect(result.baseRatePerTonne).toBe(812.50);
      expect(result.baseFreight).toBe(81250);
      expect(result.classAdjustedFreight).toBe(121875);
      expect(result.developmentSurcharge).toBe(6093.75);
      expect(result.terminalHandlingCharges).toBe(2500);
      expect(result.totalEstimatedCost).toBe(130469);
      expect(result.currency).toBe('INR');
      expect(result.isEstimate).toBe(true);
      expect(result.officialRailwayTariff).toBe(false);
      expect(result.isEstimatedFallback).toBe(false);
      expect(result.fallbackDisclosure).toBeUndefined();
      expect(result.rateSource).toBe(TARIFF_ENGINE_METADATA.rateSource);
      expect(result.rateVersion).toBe(TARIFF_ENGINE_METADATA.rateVersion);
      expect(result.disclaimer).toContain('Not an official Indian Railways CRIS/FOIS Railway Receipt');
    });

    it('enforces minimum chargeable distance when actual distance is under 100 km', async () => {
      const result = await calculateFreightTariff({
        commodityType: 'General Merchandise',
        distanceKm: 40,
        quantity: 10,
        unit: 'tonnes',
      });

      expect(result.distanceKm).toBe(40);
      expect(result.chargeableDistanceKm).toBe(100);
      expect(result.isMinDistanceApplied).toBe(true);
      expect(result.totalEstimatedCost).toBe(2140);
    });

    it('prominently marks and discloses demo fallback when allowDemoFallback is true', async () => {
      const result = await calculateFreightTariff({
        commodityType: 'Coal',
        sourceStation: 'NONEXISTENT_A',
        destinationStation: 'NONEXISTENT_B',
        quantity: 50,
        allowDemoFallback: true,
      });

      expect(result.isEstimatedFallback).toBe(true);
      expect(result.distanceSource).toBe('default-fallback');
      expect(result.distanceKm).toBe(350);
      expect(result.fallbackDisclosure).toContain('DEMO FALLBACK');
      expect(result.fallbackDisclosure).toContain('350 km');
    });

    it('rejects estimation when reliable distance is unavailable and allowDemoFallback is false', async () => {
      await expect(
        calculateFreightTariff({
          commodityType: 'Coal',
          sourceStation: 'NONEXISTENT_A',
          destinationStation: 'NONEXISTENT_B',
          quantity: 50,
          allowDemoFallback: false,
        })
      ).rejects.toThrow('Verifiable railway distance could not be determined');
    });

    it('handles container unit conversion and pricing', async () => {
      // 5 containers = 100 tonnes
      const result = await calculateFreightTariff({
        commodityType: 'Container',
        distanceKm: 250,
        quantity: 5,
        unit: 'containers',
      });

      expect(result.chargeableQuantityTonnes).toBe(100);
      expect(result.commodityClass).toBe('Class 110');
      expect(result.totalEstimatedCost).toBe(54475);
    });
  });
});
