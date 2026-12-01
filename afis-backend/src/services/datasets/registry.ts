/**
 * Central dataset and data-source registry. Each entry records where the data comes from, its
 * licence, units, coverage, whether it is historical, current, forecast, simulated, predicted or
 * operational, how it is refreshed and which AFIS modules use it.
 *
 * Metadata for data.gov.in resources was read from each resource page and its OpenAPI
 * specification (https://www.data.gov.in/backend/dataapi/v1/swagger/<resource id>) on 26 Oct 2026.
 * A source is never marked verified because a file downloaded: the file's content is validated on
 * import (see importer.ts) and the result is stored per database in `dataset_registry`.
 */
import path from 'path';
import type { CsvTable } from './csv';
import { ParseOutcome, parseNationalYearTable, parseSpeedTable, parseZonePeriodTable } from './parsers';

export const CLASSIFICATIONS = ['historical', 'current', 'forecast', 'reanalysis', 'simulated', 'predicted', 'operational', 'reference'] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export type AccessStatus = 'available' | 'key-required' | 'awaiting-access' | 'not-authorised' | 'awaiting-file';

export interface DatasetMeta {
  id: string;
  kind: 'file' | 'api' | 'snapshot' | 'internal';
  title: string;
  description: string;
  classification: Classification;
  source: {
    organization: string;
    url?: string;
    apiResourceId?: string;
    apiEndpoint?: string;
    reference?: string;
    answeredOn?: string;
    publishedOn?: string;
    updatedOn?: string;
    /** data.gov.in "Sourced Webservices/APIs" field. */
    upstreamWebService?: string;
    metadataCheckedOn: string;
  };
  licence: { name: string; url?: string; attribution: string; terms?: string };
  format?: string;
  file?: { name: string; portalFileSize?: string };
  fields?: Array<{ name: string; meaning: string }>;
  coverage: { geography: string; temporal: string; granularity: string; declaredGranularity?: string };
  measures?: Array<{ metric: string; unit: string; unitSource: string }>;
  refresh: { method: string; frequency: string };
  intendedModules: string[];
  consumers: string[];
  caveats: string[];
  access: { status: AccessStatus; requirement: string; verifiedOn?: string; evidence?: string };
  /** File datasets with a parser can be imported; others are registered for provenance only. */
  parse?: (table: CsvTable) => ParseOutcome;
  /** Publishing needs an explicit review (--reviewed), for this reason. */
  publishNeedsReview?: string;
}

/** Folder with the downloaded files (repository `data/`), overridable for tests and other copies. */
export const datasetsDir = () => process.env.DATASETS_DIR || path.resolve(__dirname, '..', '..', '..', '..', 'data');

const OGD = 'Open Government Data (OGD) Platform India (data.gov.in)';
const GODL = {
  name: 'Government Open Data License - India',
  url: 'https://www.data.gov.in/Godl',
  attribution: 'Source: Rajya Sabha answers data, Open Government Data (OGD) Platform India (data.gov.in), Government Open Data License - India.',
};
const RS = (session: number, question: number) => `Rajya Sabha Session ${session}, Unstarred Question No. ${question}`;
const CHECKED = '2026-10-26';
const ogdEndpoint = (id: string) => `https://api.data.gov.in/resource/${id}`;
const FILE_REFRESH = {
  method: 'Download the CSV from the resource page into data/, then `node afis-backend/scripts/dev-local.js --datasets import`',
  frequency: 'One-off: a Rajya Sabha answer is not revised; a later answer is published as a new resource',
};
const NOT_FOR_DECISIONS = 'Historical aggregate statistics: not station-level, not daily, not live; never used for allocation, booking or dispatch decisions.';
const OGD_ACCESS = {
  status: 'available' as AccessStatus,
  requirement: 'File: public download. API: data.gov.in API key (the documented sample key returns at most 10 records).',
  verifiedOn: CHECKED,
};

export const DATASETS: DatasetMeta[] = [
  {
    id: 'rs263-q937-national-freight-key-stats',
    kind: 'file',
    title: 'Year-wise Details of Key Statistics Related to Freight Loading and Revenue from 2020-21 to 2022-23',
    description: 'Indian Railways freight loading and revenue from goods for three financial years, national totals.',
    classification: 'historical',
    source: {
      organization: `Rajya Sabha (Ministry of Railways answer), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/year-wise-details-key-statistics-related-freight-loading-and-revenue-2020-21-2022-23',
      apiResourceId: 'f98534c5-8dcf-42c9-ae7a-d66386100b90',
      apiEndpoint: ogdEndpoint('f98534c5-8dcf-42c9-ae7a-d66386100b90'),
      reference: RS(263, 937),
      answeredOn: '2024-02-09',
      publishedOn: '2024-05-07',
      updatedOn: '2024-05-07',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: GODL,
    format: 'CSV',
    file: { name: 'RS_Session_263_AU_937_D.csv', portalFileSize: '170 bytes' },
    fields: [
      { name: 'Year', meaning: 'Financial year (April to March)' },
      { name: 'Freight Loading (In Million Tonnes)', meaning: 'Freight loaded in the year' },
      { name: 'Revenue Earning From Goods ( Rs. in Crore)', meaning: 'Revenue from goods traffic' },
    ],
    coverage: { geography: 'India (all zonal railways)', temporal: 'FY 2020-21 to FY 2022-23', granularity: 'Financial year', declaredGranularity: 'Quarterly' },
    measures: [
      { metric: 'freight_loading', unit: 'million_tonnes', unitSource: 'Column header' },
      { metric: 'freight_revenue', unit: 'inr_crore', unitSource: 'Column header' },
    ],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: historical freight statistics', 'Industry dashboard: national freight trend'],
    consumers: ['GET /api/datasets/history/freight'],
    caveats: [
      'The portal lists the granularity as "Quarterly"; the rows are financial years.',
      'Loading is 2.06 to 2.90 million tonnes lower than in the Session 267 and 270 answers for the same years; the sources do not explain the difference, so the series are shown separately.',
      NOT_FOR_DECISIONS,
    ],
    access: OGD_ACCESS,
    parse: (t) => parseNationalYearTable(t, {
      yearColumn: /^year$/i,
      measures: [
        { column: /^freight loading \(in million tonnes\)$/i, metric: 'freight_loading', unit: 'million_tonnes' },
        { column: /^revenue earning from goods \(\s*rs\. in crore\)$/i, metric: 'freight_revenue', unit: 'inr_crore' },
      ],
      coverage: { first: 'FY2020-21', last: 'FY2022-23' },
    }),
  },
  {
    id: 'rs253-q1417-zone-monthly-freight-loading',
    kind: 'file',
    title: 'Month-wise and Zone-wise Freight Loading from March 2020 to January 2021 (From: Ministry of Railways)',
    description: 'Freight loading by zonal railway for each month from March 2020 to January 2021, with the published all-India total.',
    classification: 'historical',
    source: {
      organization: `Rajya Sabha (Ministry of Railways answer), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/month-wise-and-zone-wise-freight-loading-march-2020-january-2021-ministry-railways',
      apiResourceId: 'f9ad2360-3f13-42aa-aba7-323a5d95397f',
      apiEndpoint: ogdEndpoint('f9ad2360-3f13-42aa-aba7-323a5d95397f'),
      reference: RS(253, 1417),
      publishedOn: '2021-12-14',
      updatedOn: '2022-01-28',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: GODL,
    format: 'CSV',
    file: { name: 'RS_Session_253_AU1417.A.csv', portalFileSize: '1.3 KB' },
    fields: [
      { name: 'Zonal Railways', meaning: 'Zonal railway (16 zones) or Total' },
      { name: 'Mar-20 … Jan.-21', meaning: 'Freight loading in the month' },
    ],
    coverage: { geography: '16 zonal railways and all-India total', temporal: 'March 2020 to January 2021', granularity: 'Month', declaredGranularity: 'Others' },
    measures: [{ metric: 'freight_loading', unit: 'million_tonnes', unitSource: 'data.gov.in note: "Data Figures are in million tonnes."' }],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: zone loading during the Covid period'],
    consumers: ['GET /api/datasets/history/freight'],
    caveats: [
      'Every month is inside the Covid-19 disruption (lockdown from late March 2020); not representative of normal seasonality.',
      'The unit is not in the file; it is from the data.gov.in note.',
      NOT_FOR_DECISIONS,
    ],
    access: OGD_ACCESS,
    parse: (t) => parseZonePeriodTable(t, {
      zoneColumn: /^zonal railways$/i, periodKind: 'month', metric: 'freight_loading', unit: 'million_tonnes',
      coverage: { first: '2020-03', last: '2021-01' }, decimals: 2,
    }),
  },
  {
    id: 'rs253-q1417-zone-monthly-freight-revenue',
    kind: 'file',
    title: 'Month-wise and Zone-wise Freight Revenue Generated from March 2020 to January 2021 (From: Ministry of Railways)',
    description: 'Freight revenue by zonal railway for each month from March 2020 to January 2021.',
    classification: 'historical',
    source: {
      organization: `Rajya Sabha (Ministry of Railways answer), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/month-wise-and-zone-wise-freight-revenue-generated-march-2020-january-2021-ministry',
      apiResourceId: '2a4ea206-102e-4d48-954b-dd7aec3141c6',
      apiEndpoint: ogdEndpoint('2a4ea206-102e-4d48-954b-dd7aec3141c6'),
      reference: RS(253, 1417),
      publishedOn: '2021-12-14',
      updatedOn: '2022-01-28',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: GODL,
    format: 'CSV',
    file: { name: 'RS_Session_253_AU1417_revenue.csv', portalFileSize: '1.6 KB' },
    coverage: { geography: '16 zonal railways and all-India total', temporal: 'March 2020 to January 2021', granularity: 'Month', declaredGranularity: 'Others' },
    measures: [{ metric: 'freight_revenue', unit: 'inr_crore', unitSource: 'data.gov.in note: "Data Figures are in Crore."' }],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: zone revenue during the Covid period'],
    consumers: ['GET /api/datasets/history/freight'],
    caveats: [
      'Not supplied yet. The parser expects the layout the portal lists (Zonal Railways, Mar-20, Apr.-20, …); a file with another layout is rejected, not guessed.',
      NOT_FOR_DECISIONS,
    ],
    access: { status: 'awaiting-file', requirement: 'Download the CSV from the resource page and save it as data/RS_Session_253_AU1417_revenue.csv.', verifiedOn: CHECKED },
    parse: (t) => parseZonePeriodTable(t, {
      zoneColumn: /^zonal railways$/i, periodKind: 'month', metric: 'freight_revenue', unit: 'inr_crore',
      coverage: { first: '2020-03', last: '2021-01' }, decimals: 2,
    }),
  },
  {
    id: 'rs260-q1879-zone-freight-revenue',
    kind: 'file',
    title: 'Zone-wise Details of Position of Freight Revenue earned by the Indian Railways from 2020-21 to 2022-23',
    description: 'Freight revenue by zonal railway for three financial years, with the published all-India total.',
    classification: 'historical',
    source: {
      organization: `Rajya Sabha (Ministry of Railways answer), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/zone-wise-details-position-freight-revenue-earned-indian-railways-2020-21-2022-23',
      apiResourceId: '444d2a3a-e941-4c43-97f3-bada1685a0d5',
      apiEndpoint: ogdEndpoint('444d2a3a-e941-4c43-97f3-bada1685a0d5'),
      reference: RS(260, 1879),
      answeredOn: '2023-08-04',
      publishedOn: '2024-02-23',
      updatedOn: '2024-02-23',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: GODL,
    format: 'CSV',
    file: { name: 'RS_Session_260_AU_1879_A.csv' },
    fields: [
      { name: 'Sl. No.', meaning: 'Serial number' },
      { name: 'Zone', meaning: 'Zonal railway (16 zones) or Total' },
      { name: '2020-21, 2021-22, 2022-23 (Provisional)', meaning: 'Freight revenue in the financial year' },
    ],
    coverage: { geography: '16 zonal railways and all-India total', temporal: 'FY 2020-21 to FY 2022-23', granularity: 'Financial year', declaredGranularity: 'Quarterly' },
    measures: [{ metric: 'freight_revenue', unit: 'inr_crore', unitSource: 'data.gov.in note: "Data Figures are in Rs. Crore."' }],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: zone revenue', 'Industry dashboard: zone revenue context'],
    consumers: ['GET /api/datasets/history/freight'],
    caveats: [
      '2022-23 is provisional.',
      'The portal lists the granularity as "Quarterly"; the columns are financial years. The unit is not in the file; it is from the data.gov.in note.',
      NOT_FOR_DECISIONS,
    ],
    access: OGD_ACCESS,
    parse: (t) => parseZonePeriodTable(t, {
      serialColumn: /^sl\.? ?no\.?$/i, zoneColumn: /^zone$/i, periodKind: 'financial-year', metric: 'freight_revenue', unit: 'inr_crore',
      coverage: { first: 'FY2020-21', last: 'FY2022-23' }, decimals: 2,
    }),
  },
  {
    id: 'rs267-q3956-national-freight-carried',
    kind: 'file',
    title: 'Year-wise Details of Freight Carried by Indian Railways (IR) from 2020-21 to 2024-25',
    description: 'Indian Railways freight loading and freight revenue for five financial years, national totals (rounded).',
    classification: 'historical',
    source: {
      organization: `Rajya Sabha (Ministry of Railways answer), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/year-wise-details-freight-carried-indian-railways-ir-2020-21-2024-25',
      apiResourceId: '46aa8c1c-2698-417f-b50f-b7de3d752bcf',
      apiEndpoint: ogdEndpoint('46aa8c1c-2698-417f-b50f-b7de3d752bcf'),
      reference: RS(267, 3956),
      answeredOn: '2025-04-04',
      publishedOn: '2025-05-19',
      updatedOn: '2025-05-19',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: GODL,
    format: 'CSV',
    file: { name: 'RS_Session_267_AU_3956_A_to_D.csv', portalFileSize: '202 bytes' },
    fields: [
      { name: 'Financial Year', meaning: 'Financial year (April to March)' },
      { name: 'Freight Loading (in Million Tonnes)', meaning: 'Freight loaded in the year' },
      { name: 'Freight Revenue (in Rs. Crore)', meaning: 'Freight revenue in the year' },
    ],
    coverage: { geography: 'India (all zonal railways)', temporal: 'FY 2020-21 to FY 2024-25', granularity: 'Financial year', declaredGranularity: 'Quarterly' },
    measures: [
      { metric: 'freight_loading', unit: 'million_tonnes', unitSource: 'Column header' },
      { metric: 'freight_revenue', unit: 'inr_crore', unitSource: 'Column header' },
    ],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: historical freight statistics', 'Industry dashboard: national freight trend'],
    consumers: ['GET /api/datasets/history/freight'],
    caveats: ['Values are rounded to whole numbers; 2024-25 is provisional.', NOT_FOR_DECISIONS],
    access: OGD_ACCESS,
    parse: (t) => parseNationalYearTable(t, {
      yearColumn: /^financial year$/i,
      measures: [
        { column: /^freight loading \(in million tonnes\)$/i, metric: 'freight_loading', unit: 'million_tonnes' },
        { column: /^freight revenue \(in rs\. crore\)$/i, metric: 'freight_revenue', unit: 'inr_crore' },
      ],
      coverage: { first: 'FY2020-21', last: 'FY2024-25' },
    }),
  },
  {
    id: 'rs270-q3332-national-freight-loading',
    kind: 'file',
    title: 'Year-wise Details of Freight Loading and Revenue by Indian Railway Several Measures from 2014-15 to 2024-25',
    description: 'Indian Railways freight loading for eleven financial years, national totals (rounded). The file has loading only.',
    classification: 'historical',
    source: {
      organization: `Rajya Sabha (Ministry of Railways answer), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/year-wise-details-freight-loading-and-revenue-indian-railway-several-measures-2014-15-2024',
      apiResourceId: '5fb06c06-5c1e-4a55-86a8-507b089fc748',
      apiEndpoint: ogdEndpoint('5fb06c06-5c1e-4a55-86a8-507b089fc748'),
      reference: RS(270, 3332),
      answeredOn: '2026-03-20',
      publishedOn: '2026-09-23',
      updatedOn: '2026-09-23',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: GODL,
    format: 'CSV',
    file: { name: 'RS_Session_270_AU_3332_A_to_D.i.csv', portalFileSize: '196 bytes' },
    fields: [
      { name: 'Year', meaning: 'Financial year (April to March)' },
      { name: 'Freight Loading (in Million Tonnes)', meaning: 'Freight loaded in the year' },
    ],
    coverage: { geography: 'India (all zonal railways)', temporal: 'FY 2014-15 to FY 2024-25', granularity: 'Financial year', declaredGranularity: 'Quarterly' },
    measures: [{ metric: 'freight_loading', unit: 'million_tonnes', unitSource: 'Column header' }],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: national loading trend', 'Industry dashboard: national freight trend'],
    consumers: ['GET /api/datasets/history/freight'],
    caveats: [
      'Despite "Revenue" in the title, the file and the portal list only the loading column.',
      'Values are rounded to whole numbers. Eleven annual values support a descriptive trend, not a forecasting model.',
      NOT_FOR_DECISIONS,
    ],
    access: OGD_ACCESS,
    parse: (t) => parseNationalYearTable(t, {
      yearColumn: /^year$/i,
      measures: [{ column: /^freight loading \(in million tonnes\)$/i, metric: 'freight_loading', unit: 'million_tonnes' }],
      coverage: { first: 'FY2014-15', last: 'FY2024-25' },
    }),
  },
  {
    id: 'rs262-q784-average-train-speed',
    kind: 'file',
    title: 'Year-wise Details of Average Speed Achieved by Different Types of Passenger and Freight Trains from 2017-18 to 2023-24',
    description: 'Average speed of Mail/Express, Ordinary passenger and Goods trains by financial year.',
    classification: 'historical',
    source: {
      organization: `Rajya Sabha (Ministry of Railways answer), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/year-wise-details-average-speed-achieved-different-types-passenger-and-freight-trains-2017',
      apiResourceId: '2a23be34-2ec3-4251-8910-4e57bfb2c788',
      apiEndpoint: ogdEndpoint('2a23be34-2ec3-4251-8910-4e57bfb2c788'),
      reference: RS(262, 784),
      answeredOn: '2023-12-08',
      publishedOn: '2024-08-09',
      updatedOn: '2024-08-09',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: GODL,
    format: 'CSV',
    file: { name: 'RS_Session_262_AU_784_A_to_C.csv', portalFileSize: '186 bytes' },
    fields: [
      { name: 'Type of Train', meaning: 'Holds the financial year' },
      { name: 'Mail Express, Ordinary, Goods', meaning: 'Average speed of that train type' },
    ],
    coverage: { geography: 'India (all zonal railways)', temporal: 'FY 2017-18 to FY 2023-24 (to November 2023)', granularity: 'Financial year', declaredGranularity: 'Quarterly' },
    measures: [{ metric: 'average_speed', unit: 'km_per_hour', unitSource: 'Rajya Sabha statement (Session 262, Q 784) as indexed by rsdebate.nic.in; the file and the portal give no unit' }],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: historical context for transit times'],
    consumers: ['GET /api/datasets/history/freight'],
    caveats: [
      'The file uses CR-only (classic Mac) line endings, so some tools show it as one line; the rows are intact.',
      '2020-21 to 2022-23 are "NA": the source says they are not representative, being affected by Covid.',
      '2023-24 covers April to November 2023 only.',
      'Network-wide averages; not a transit-time estimate for any corridor.',
    ],
    access: OGD_ACCESS,
    publishNeedsReview: 'The unit (km/h) is not stated in the file or on the data.gov.in page; it comes from the indexed Rajya Sabha statement.',
    parse: (t) => parseSpeedTable(t, {
      coverage: { first: 'FY2017-18', last: 'FY2023-24' },
      notAvailableNote: 'Not representative, being affected by Covid pandemic (data.gov.in note)',
      partialPeriods: { 'FY2023-24': 'Up to November 2023 (data.gov.in note)' },
    }),
  },
  {
    id: 'ogd-freight-ntkm-commodity-upto-2013-14',
    kind: 'file',
    title: 'Freight Traffic - Net tonne kms. (Millions) - Commodity-wise_upto_2013-14',
    description: 'Net tonne-kilometres by commodity group, annual, up to 2013-14 (Railway Board Statistical Data Bank).',
    classification: 'historical',
    source: {
      organization: `Ministry of Railways (Railway Board), via ${OGD}`,
      url: 'https://www.data.gov.in/resource/freight-traffic-net-tonne-kms-millions-commodity-wiseupto2013-14',
      reference: 'Indian Railways Statistical Data Bank (http://www.indianrailways.gov.in/railwayboard/uploads/directorate/stat_econ/downloads/Data_Bank.pdf)',
      publishedOn: '2015-08-31',
      updatedOn: '2021-12-10',
      upstreamWebService: 'NA',
      metadataCheckedOn: CHECKED,
    },
    licence: { ...GODL, attribution: 'Source: Ministry of Railways, Open Government Data (OGD) Platform India (data.gov.in), Government Open Data License - India.' },
    format: 'CSV',
    file: { name: 'Freight_Traffic_NTKM_Commodity_upto_2013-14.csv', portalFileSize: '8.6 KB' },
    coverage: { geography: 'India', temporal: 'Up to FY 2013-14', granularity: 'Financial year', declaredGranularity: 'Annual' },
    measures: [{ metric: 'net_tonne_km', unit: 'million_ntkm', unitSource: 'Resource title' }],
    refresh: FILE_REFRESH,
    intendedModules: ['Operator Analytics: long-run commodity mix (after the file is supplied and its layout reviewed)'],
    consumers: [],
    caveats: [
      'Not supplied yet. No parser: the table has many commodity columns (e.g. "COAL for- Steel Plants") and its layout must be reviewed from the file.',
      'Commodity groups were revised from October 2007 (portal note); figures before and after are not comparable as one series.',
    ],
    access: { status: 'awaiting-file', requirement: 'Download the CSV from the resource page into data/ and ask for a parser to be added after reviewing its layout.', verifiedOn: CHECKED },
  },
  {
    id: 'osm-india-rail-network-snapshot',
    kind: 'snapshot',
    title: 'AFIS OpenStreetMap extract: hub stations and mapped track between them',
    description: 'Located OpenStreetMap stations for the AFIS hubs and the mapped broad-gauge track of the hub corridors, extracted by afis-ml/tools/osm_rail_network.py.',
    classification: 'reference',
    source: {
      organization: 'OpenStreetMap contributors (Geofabrik India extract)',
      url: 'https://download.geofabrik.de/asia/india.html',
      reference: 'afis-backend/data/network/osm-india-rail-network.json',
      metadataCheckedOn: CHECKED,
    },
    licence: { name: 'Open Database License (ODbL) 1.0', url: 'https://www.openstreetmap.org/copyright', attribution: '© OpenStreetMap contributors' },
    format: 'JSON',
    coverage: { geography: 'The AFIS hub stations and the corridors between them, not the whole national network', temporal: 'OpenStreetMap data as of the extract date in the file', granularity: 'Snapshot' },
    refresh: { method: 'Re-run afis-ml/tools/osm_rail_network.py on a new extract, then --ingest-network', frequency: 'On demand' },
    intendedModules: ['Maps in both portals', 'Planning network distances'],
    consumers: ['GET /api/geo/*', 'planning network', 'OR-Tools allocation'],
    caveats: ['Mapped infrastructure, not verified operational routes: no line capacity, possessions, train paths or permissions.'],
    access: { status: 'available', requirement: 'Shipped with AFIS; no account needed.' },
  },
  {
    id: 'osm-india-coverage-report',
    kind: 'snapshot',
    title: 'National coverage of the OpenStreetMap railway extract (measured)',
    description: 'Mapped track length, connectivity and stations in the whole India extract, compared with the AFIS planning network (afis-ml/tools/osm_rail_coverage.py).',
    classification: 'reference',
    source: {
      organization: 'OpenStreetMap contributors (Geofabrik India extract)',
      url: 'https://download.geofabrik.de/asia/india.html',
      reference: 'afis-backend/data/network/osm-india-coverage.json',
      metadataCheckedOn: CHECKED,
    },
    licence: { name: 'Open Database License (ODbL) 1.0', url: 'https://www.openstreetmap.org/copyright', attribution: '© OpenStreetMap contributors' },
    format: 'JSON',
    coverage: { geography: 'India (the whole extract)', temporal: 'OpenStreetMap data as of the extract date in the report', granularity: 'Snapshot' },
    refresh: { method: 'From afis-ml: python -m tools.osm_rail_coverage --pbf <extract>', frequency: 'With each new extract' },
    intendedModules: ['Data-source status in both portals'],
    consumers: ['GET /api/datasets/providers'],
    caveats: [
      'Track length counts every mapped parallel track: it is not route length and not comparable with official route-km figures.',
      'Nothing in it is imported into AFIS stations, rail edges or operational records.',
    ],
    access: { status: 'available', requirement: 'Shipped with AFIS; no account needed.' },
  },
  {
    id: 'open-meteo-forecast',
    kind: 'api',
    title: 'Open-Meteo Forecast API (current conditions and hourly forecast)',
    description: 'Model-based current conditions and forecasts (precipitation, wind, gusts, temperature, weather code) at the station coordinates AFIS uses.',
    classification: 'forecast',
    source: { organization: 'Open-Meteo', url: 'https://open-meteo.com/en/docs', apiEndpoint: 'https://api.open-meteo.com/v1/forecast', metadataCheckedOn: CHECKED },
    licence: {
      name: 'CC BY 4.0', url: 'https://open-meteo.com/en/licence', attribution: 'Weather data by Open-Meteo.com',
      terms: 'Free API for non-commercial use only: under 10,000 calls a day, 5,000 an hour and 600 a minute. Commercial use needs a paid plan and an API key (customer-api.open-meteo.com).',
    },
    format: 'JSON',
    coverage: { geography: 'Any coordinate; AFIS queries its hub stations', temporal: 'Current hour and up to 16 days ahead', granularity: 'Hourly / 15-minute current' },
    refresh: { method: 'On demand with a 15-minute cache; optional 30-minute polling job', frequency: 'Every 15 to 30 minutes' },
    intendedModules: ['Route weather risk (operators)', 'Weather alerts', 'Weather context in both portals'],
    consumers: ['GET /api/weather/station/:station', 'GET /api/weather/corridor', 'route optimisation'],
    caveats: ['Model output, not an observation; says nothing about track condition or train running.'],
    access: { status: 'available', requirement: 'No key for non-commercial use; OPEN_METEO_API_KEY for a commercial plan.' },
  },
  {
    id: 'open-meteo-archive',
    kind: 'api',
    title: 'Open-Meteo Historical Weather API (reanalysis)',
    description: 'Daily historical weather (precipitation, temperature, wind, gusts, weather code) for a station and date range.',
    classification: 'reanalysis',
    source: { organization: 'Open-Meteo (ECMWF ERA5 / ERA5-Land, IFS)', url: 'https://open-meteo.com/en/docs/historical-weather-api', apiEndpoint: 'https://archive-api.open-meteo.com/v1/archive', metadataCheckedOn: CHECKED },
    licence: {
      name: 'CC BY 4.0', url: 'https://open-meteo.com/en/licence', attribution: 'Weather data by Open-Meteo.com; contains modified Copernicus Climate Change Service information',
      terms: 'Same limits and commercial-use rule as the Forecast API.',
    },
    format: 'JSON',
    coverage: { geography: 'Any coordinate; AFIS queries its hub stations', temporal: '1940 to about 5 days ago (ERA5); recent days from IFS', granularity: 'Daily' },
    refresh: { method: 'On demand, cached for 24 hours', frequency: 'Per request' },
    intendedModules: ['Historical weather context for a station'],
    consumers: ['GET /api/weather/history/:station'],
    caveats: ['Reanalysis (a model reconstruction about 9 to 25 km wide), not station observations.'],
    access: { status: 'available', requirement: 'No key for non-commercial use.' },
  },
  {
    id: 'imd-api',
    kind: 'api',
    title: 'India Meteorological Department API (api.imd.gov.in)',
    description: 'Official IMD current weather, nowcasts, district warnings and forecasts.',
    classification: 'current',
    source: { organization: 'India Meteorological Department', url: 'https://api.imd.gov.in/public/api_reference.html', apiEndpoint: 'https://api.imd.gov.in/api/v1/', metadataCheckedOn: CHECKED },
    licence: { name: 'IMD terms (not published on the API site)', attribution: 'India Meteorological Department' },
    format: 'JSON',
    coverage: { geography: 'India', temporal: 'Current and forecast', granularity: 'Per endpoint' },
    refresh: { method: 'Disabled until access is granted', frequency: '—' },
    intendedModules: ['Official warnings next to Open-Meteo model data (when enabled)'],
    consumers: [],
    caveats: ['The authentication scheme is not documented publicly; nothing is called until an account and its instructions exist.'],
    access: {
      status: 'awaiting-access',
      requirement: 'A registered and verified account at https://api.imd.gov.in/public/register.php (government users with an official email domain), and IMD’s instructions for authenticating requests.',
      verifiedOn: CHECKED,
      evidence: 'GET https://api.imd.gov.in/api/v1/current_wx?id=42182 without credentials answered 401 Unauthorized.',
    },
  },
  {
    id: 'data-gov-in-api',
    kind: 'api',
    title: 'data.gov.in OGD API (resource records)',
    description: 'GET https://api.data.gov.in/resource/<resource id> for the registered resources, used to verify the imported files.',
    classification: 'historical',
    source: { organization: OGD, url: 'https://www.data.gov.in/help', apiEndpoint: 'https://api.data.gov.in/resource/', metadataCheckedOn: CHECKED },
    licence: GODL,
    format: 'JSON / XML / CSV',
    coverage: { geography: 'Per resource', temporal: 'Per resource', granularity: 'Per resource' },
    refresh: { method: '`--datasets verify-api <id>` with DATA_GOV_IN_API_KEY set in the shell', frequency: 'On demand' },
    intendedModules: ['Verification of the imported files'],
    consumers: ['scripts/datasets-cli.ts verify-api'],
    caveats: ['The registered resources say "Sourced Webservices/APIs: NA": the API serves the same uploaded table, not a live feed.'],
    access: { status: 'key-required', requirement: 'A data.gov.in account API key in DATA_GOV_IN_API_KEY (backend only, never in the frontend).', verifiedOn: CHECKED },
  },
  {
    id: 'fois-cris-operational-feed',
    kind: 'api',
    title: 'FOIS / CRIS operational data (wagons, rakes, loading, movements, restrictions)',
    description: 'Authorised operational railway data from the Freight Operations Information System, operated by CRIS.',
    classification: 'operational',
    source: { organization: 'Centre for Railway Information Systems (CRIS), Ministry of Railways', url: 'https://www.fois.indianrail.gov.in/FOISWebPortal/', metadataCheckedOn: CHECKED },
    licence: { name: 'Data-sharing agreement required', attribution: 'FOIS / CRIS' },
    coverage: { geography: 'Indian Railways', temporal: 'Live', granularity: 'Event' },
    refresh: { method: 'Disabled: no authorised access', frequency: '—' },
    intendedModules: ['Wagon positions, rake supply and loading status (only after authorisation)'],
    consumers: [],
    caveats: [
      'No public API. AFIS does not scrape or call the FOIS portal.',
      'Until an authorised feed is validated, AFIS wagon and rake data stays operator-entered or imported, and is labelled so.',
    ],
    access: {
      status: 'not-authorised',
      requirement: 'Written authorisation and a data-sharing agreement with CRIS / Railway Board, interface documentation, test (sandbox) access and sample responses.',
      verifiedOn: CHECKED,
    },
  },
  {
    id: 'afis-seed-demo-demand',
    kind: 'internal',
    title: 'AFIS demo demand history (seeded)',
    description: 'The `demands` records created by `dev-local.js --seed`: random values for demonstration.',
    classification: 'simulated',
    source: { organization: 'AFIS (afis-backend/src/utils/seedData.ts)', metadataCheckedOn: CHECKED },
    licence: { name: 'Project data', attribution: 'AFIS demo data' },
    coverage: { geography: 'AFIS hub stations', temporal: '15 months before the seed date', granularity: 'Month' },
    refresh: { method: 'Created by --seed on an empty database', frequency: 'Once' },
    intendedModules: ['Demand page and demand forecasts (demo)'],
    consumers: ['GET /api/demand/*'],
    caveats: ['Simulated demo values, not railway data. The records carry no source field.'],
    access: { status: 'available', requirement: 'Local database.' },
  },
  {
    id: 'afis-operational-records',
    kind: 'internal',
    title: 'AFIS records: bookings, wagons, rakes, events',
    description: 'Records entered by AFIS users and operators, or imported by them.',
    classification: 'operational',
    source: { organization: 'AFIS users and operators', metadataCheckedOn: CHECKED },
    licence: { name: 'Project data', attribution: 'AFIS' },
    coverage: { geography: 'AFIS stations', temporal: 'As recorded', granularity: 'Record' },
    refresh: { method: 'Live in AFIS', frequency: 'Continuous' },
    intendedModules: ['Both portals'],
    consumers: ['All booking, wagon, rake and allocation features'],
    caveats: ['Operator-entered or imported; not FOIS/RMS-verified.'],
    access: { status: 'available', requirement: 'Local database.' },
  },
];

export const findDataset = (id: string) => DATASETS.find((d) => d.id === id);
