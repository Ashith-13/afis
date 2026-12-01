/** Shared types for external data providers and their availability. */

export type ProviderState = 'available' | 'degraded' | 'key-required' | 'awaiting-access' | 'not-authorised' | 'disabled';

export interface ProviderStatus {
  id: string;
  name: string;
  state: ProviderState;
  /** What the provider supplies to AFIS. */
  supplies: string;
  /** What is needed before it can be used (empty when available). */
  requirement: string;
  /** When and how access was last checked. */
  evidence?: string;
  lastSuccessAt?: string | null;
  notes: string[];
}

/** Thrown when a provider is asked for data it cannot supply (disabled, no access, no key). */
export class ProviderUnavailableError extends Error {
  constructor(public readonly provider: string, message: string) {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}
