/**
 * eventProducers.ts
 * Registry of authorized external event producers and shared secrets for HMAC authentication
 */

export interface EventProducer {
  id: string;
  name: string;
  secret: string;
  allowedEventTypes: string[];
  enabled: boolean;
}

const DEFAULT_PARTNER_SECRET = 'afis_partner_telematics_hmac_secret_key_32chars_min';
const DEFAULT_DEPOT_SECRET = 'afis_depot_gateway_hmac_secret_key_32chars_min';

const PRODUCERS: Record<string, EventProducer> = {
  'partner-telematics-01': {
    id: 'partner-telematics-01',
    name: 'Authorized Freight Telematics Partner 01',
    secret: process.env.INBOUND_EVENT_SECRET_PARTNER || DEFAULT_PARTNER_SECRET,
    allowedEventTypes: ['WAGON_LOCATION_UPDATE', 'FREIGHT_MILESTONE_UPDATE'],
    enabled: true,
  },
  'station-depot-gateway': {
    id: 'station-depot-gateway',
    name: 'Zonal Railway Depot Gateway',
    secret: process.env.INBOUND_EVENT_SECRET_DEPOT || DEFAULT_DEPOT_SECRET,
    allowedEventTypes: ['WAGON_LOCATION_UPDATE', 'WAGON_STATUS_UPDATE', 'FREIGHT_MILESTONE_UPDATE'],
    enabled: true,
  },
  'restricted-test-producer': {
    id: 'restricted-test-producer',
    name: 'Restricted Producer For Testing',
    secret: 'test_restricted_producer_secret_key_32chars_min',
    allowedEventTypes: ['FREIGHT_MILESTONE_UPDATE'], // Not allowed for WAGON_LOCATION_UPDATE
    enabled: true,
  },
  'disabled-producer': {
    id: 'disabled-producer',
    name: 'Deactivated Producer',
    secret: 'deactivated_producer_secret_key_32chars_min',
    allowedEventTypes: ['WAGON_LOCATION_UPDATE'],
    enabled: false,
  },
};

export const getProducer = (producerId: string): EventProducer | null => {
  return PRODUCERS[producerId] || null;
};

export const getProducerSecret = (producerId: string): string | null => {
  const producer = PRODUCERS[producerId];
  return producer ? producer.secret : null;
};

export const isProducerAuthorizedForEventType = (producerId: string, eventType: string): boolean => {
  const producer = PRODUCERS[producerId];
  if (!producer || !producer.enabled) return false;
  return producer.allowedEventTypes.includes(eventType);
};
