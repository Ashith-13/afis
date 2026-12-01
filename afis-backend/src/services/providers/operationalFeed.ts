/**
 * Adapter boundary for authorised operational railway data (FOIS / CRIS): wagon positions, rake
 * supply, loading status and operational restrictions.
 *
 * AFIS has no authorised access. FOIS has no public API, and AFIS does not scrape the FOIS portal
 * or guess endpoints. The types below are AFIS's own normalised records (what AFIS needs), not a
 * FOIS response format: a live implementation must map FOIS's documented responses into them,
 * after the schema, authentication, permissions, timestamps, update frequency and failure
 * behaviour have been validated with CRIS. Until then the only provider is the disabled one.
 *
 * FixtureOperationalFeed exists for tests: every record it returns is marked as a mock fixture and
 * not verified, and getOperationalFeedProvider() never returns it.
 */
import { z } from 'zod';
import { ProviderStatus, ProviderUnavailableError } from './providerStatus';

export const MOCK_LABEL = 'MOCK FIXTURE — not railway data';

export interface FeedProvenance {
  provider: string;
  mode: 'live' | 'mock-fixture';
  /** When the railway system recorded the fact. */
  observedAt: string;
  /** When AFIS received it. */
  retrievedAt: string;
  /** True only for a validated, authorised live feed. */
  verified: boolean;
  label: string;
}

const iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'must be an ISO date-time');

export const WagonPositionSchema = z.object({
  wagonNumber: z.string().min(1),
  stationCode: z.string().min(1),
  status: z.enum(['loaded', 'empty', 'under-repair', 'unknown']),
  observedAt: iso,
});
export const RakeSupplySchema = z.object({
  stationCode: z.string().min(1),
  wagonType: z.string().min(1),
  rakesExpected: z.number().int().min(0),
  expectedBy: iso,
  observedAt: iso,
});
export const LoadingStatusSchema = z.object({
  indentId: z.string().min(1),
  stationCode: z.string().min(1),
  status: z.enum(['indented', 'placed', 'loading', 'loaded', 'released']),
  observedAt: iso,
});
export const RestrictionSchema = z.object({
  sectionFrom: z.string().min(1),
  sectionTo: z.string().min(1),
  kind: z.string().min(1),
  validFrom: iso,
  validTo: iso.optional(),
  observedAt: iso,
});

export type WagonPosition = z.infer<typeof WagonPositionSchema>;
export type RakeSupply = z.infer<typeof RakeSupplySchema>;
export type LoadingStatus = z.infer<typeof LoadingStatusSchema>;
export type Restriction = z.infer<typeof RestrictionSchema>;
export interface FeedRecord<T> { data: T; provenance: FeedProvenance }

export interface OperationalFeedProvider {
  readonly id: string;
  readonly mode: 'disabled' | 'mock-fixture' | 'live';
  status(): ProviderStatus;
  wagonPositions(stationCodes?: string[]): Promise<FeedRecord<WagonPosition>[]>;
  rakeSupply(stationCodes?: string[]): Promise<FeedRecord<RakeSupply>[]>;
  loadingStatus(stationCodes?: string[]): Promise<FeedRecord<LoadingStatus>[]>;
  restrictions(): Promise<FeedRecord<Restriction>[]>;
}

export const FOIS_ACCESS_REQUIREMENTS = [
  'Written authorisation and a data-sharing agreement with CRIS / Railway Board.',
  'Interface documentation: endpoints, authentication, response schemas, update frequency, error behaviour.',
  'Test (sandbox) access and sample responses to validate the mapping before any live use.',
  'Agreed permissions for which wagon, rake, loading and restriction data AFIS may store and show.',
];

/** The provider AFIS uses: always unavailable until an authorised implementation is added. */
export class DisabledOperationalFeed implements OperationalFeedProvider {
  readonly id = 'fois-cris-operational-feed';
  readonly mode = 'disabled' as const;
  status(): ProviderStatus {
    return {
      id: this.id,
      name: 'FOIS / CRIS operational data',
      state: 'not-authorised',
      supplies: 'Wagon positions, rake supply, loading status and restrictions (only after authorisation).',
      requirement: FOIS_ACCESS_REQUIREMENTS.join(' '),
      lastSuccessAt: null,
      notes: ['AFIS wagon and rake data is operator-entered or imported, and labelled as such.', 'No FOIS endpoint is called or scraped.'],
    };
  }
  private unavailable(): never {
    throw new ProviderUnavailableError(this.id, 'No authorised FOIS/CRIS access: operational feed is disabled.');
  }
  async wagonPositions(): Promise<FeedRecord<WagonPosition>[]> { return this.unavailable(); }
  async rakeSupply(): Promise<FeedRecord<RakeSupply>[]> { return this.unavailable(); }
  async loadingStatus(): Promise<FeedRecord<LoadingStatus>[]> { return this.unavailable(); }
  async restrictions(): Promise<FeedRecord<Restriction>[]> { return this.unavailable(); }
}

export interface FeedFixture {
  label: string;
  wagonPositions?: unknown[];
  rakeSupply?: unknown[];
  loadingStatus?: unknown[];
  restrictions?: unknown[];
}

/**
 * Test double fed with fixture files in AFIS's normalised shape. The fixture must say it is a
 * mock; each record is validated, and every record returned is marked mock and unverified.
 */
export class FixtureOperationalFeed implements OperationalFeedProvider {
  readonly id = 'fois-cris-operational-feed';
  readonly mode = 'mock-fixture' as const;
  constructor(private readonly fixture: FeedFixture, private readonly now: () => Date = () => new Date()) {
    if (!/mock/i.test(fixture.label || '')) throw new Error('A feed fixture must be labelled as a mock.');
  }
  status(): ProviderStatus {
    return { ...new DisabledOperationalFeed().status(), state: 'disabled', notes: [`Test fixture in use: ${MOCK_LABEL}.`] };
  }
  private records<T extends { observedAt: string; stationCode?: string }>(schema: z.ZodType<T>, items: unknown[] | undefined, stations?: string[]): FeedRecord<T>[] {
    const retrievedAt = this.now().toISOString();
    return (items || []).map((item, i) => {
      const parsed = schema.safeParse(item);
      if (!parsed.success) throw new Error(`Fixture record ${i + 1} is invalid: ${parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
      return parsed.data;
    })
      .filter((d) => !stations?.length || (d.stationCode !== undefined && stations.includes(d.stationCode)))
      .map((data) => ({ data, provenance: { provider: this.id, mode: 'mock-fixture', observedAt: data.observedAt, retrievedAt, verified: false, label: MOCK_LABEL } }));
  }
  async wagonPositions(stations?: string[]) { return this.records(WagonPositionSchema, this.fixture.wagonPositions, stations); }
  async rakeSupply(stations?: string[]) { return this.records(RakeSupplySchema, this.fixture.rakeSupply, stations); }
  async loadingStatus(stations?: string[]) { return this.records(LoadingStatusSchema, this.fixture.loadingStatus, stations); }
  async restrictions() { return this.records(RestrictionSchema, this.fixture.restrictions); }
}

const provider: OperationalFeedProvider = new DisabledOperationalFeed();
/** The operational feed in use. There is no live implementation, so this is the disabled provider. */
export const getOperationalFeedProvider = (): OperationalFeedProvider => provider;
