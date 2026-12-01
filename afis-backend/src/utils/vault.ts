/**
 * vault.ts
 * HashiCorp Vault / AWS Secrets Manager Integration
 * Centralized secrets management for production deployments
 */

import axios, { AxiosInstance } from 'axios';
import logger from './logger';

// Vault configuration
interface VaultConfig {
  address: string;
  token?: string;
  roleId?: string;
  secretId?: string;
  authMethod: 'token' | 'approle' | 'kubernetes' | 'aws' | 'none';
  namespace?: string;
  kvVersion: 1 | 2; // KV secrets engine version
  mountPath: string; // e.g., 'secret', 'kv'
}

// AWS Secrets Manager configuration
interface AWSSecretsConfig {
  region: string;
  endpoint?: string; // For localstack
  secretPrefix: string; // e.g., 'afis/'
}

// Cache for secrets
const secretsCache = new Map<string, { value: string | Record<string, any>; expiresAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

let vaultClient: AxiosInstance | null = null;
let vaultConfig: VaultConfig | null = null;
let awsConfig: AWSSecretsConfig | null = null;
let initialized = false;

/**
 * Initialize Vault client
 */
export async function initVault(config: Partial<VaultConfig> = {}): Promise<void> {
  if (initialized) return;

  const kvVersion = parseInt(process.env.VAULT_KV_VERSION || '2');
  vaultConfig = {
    address: process.env.VAULT_ADDR || 'http://localhost:8200',
    token: process.env.VAULT_TOKEN,
    roleId: process.env.VAULT_ROLE_ID,
    secretId: process.env.VAULT_SECRET_ID,
    authMethod: (process.env.VAULT_AUTH_METHOD as any) || 'token',
    namespace: process.env.VAULT_NAMESPACE,
    kvVersion: (kvVersion === 1 ? 1 : 2) as 1 | 2,
    mountPath: process.env.VAULT_MOUNT_PATH || 'secret',
    ...config,
  };

  if (!vaultConfig) throw new Error('Vault config not initialized');

  vaultClient = axios.create({
    baseURL: vaultConfig.address,
    timeout: 10000,
    headers: {
      'Content-Type': 'application/json',
    },
  });

  // Add namespace header if configured
  if (vaultConfig.namespace) {
    vaultClient.defaults.headers.common['X-Vault-Namespace'] = vaultConfig.namespace;
  }

  // Authenticate
  await authenticateVault();

  // Set up token renewal
  setupTokenRenewal();

  initialized = true;
  logger.info('Vault client initialized');
}

/**
 * Authenticate with Vault
 */
async function authenticateVault(): Promise<void> {
  if (!vaultClient || !vaultConfig) throw new Error('Vault not configured');

  try {
    let token: string | undefined;

    switch (vaultConfig.authMethod) {
      case 'token':
        if (!vaultConfig.token) throw new Error('VAULT_TOKEN not set');
        token = vaultConfig.token;
        break;

      case 'approle':
        if (!vaultConfig.roleId || !vaultConfig.secretId) {
          throw new Error('VAULT_ROLE_ID and VAULT_SECRET_ID required for AppRole');
        }
        const approleResp = await vaultClient.post('/v1/auth/approle/login', {
          role_id: vaultConfig.roleId,
          secret_id: vaultConfig.secretId,
        });
        token = approleResp.data.auth.client_token;
        break;

      case 'kubernetes':
        // Kubernetes auth - read JWT from service account
        const fs = await import('fs');
        const jwt = fs.readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/token', 'utf8');
        const k8sResp = await vaultClient.post('/v1/auth/kubernetes/login', {
          jwt,
          role: process.env.VAULT_K8S_ROLE || 'afis',
        });
        token = k8sResp.data.auth.client_token;
        break;

      case 'aws':
        // AWS IAM auth - requires EC2 instance metadata or ECS task metadata
        // Simplified - in production use aws-sdk to get signed request
        throw new Error('AWS auth not fully implemented - use token or approle');

      case 'none':
      default:
        logger.warn('Vault auth method "none" - secrets must be in environment variables');
        return;
    }

    if (token) {
      vaultClient.defaults.headers.common['X-Vault-Token'] = token;
      logger.info('Vault authentication successful');
    }
  } catch (error) {
    logger.error('Vault authentication failed:', error);
    throw error;
  }
}

/**
 * Set up periodic token renewal
 */
function setupTokenRenewal(): void {
  if (!vaultClient) return;

  // Renew token every 4 hours (adjust based on TTL)
  setInterval(async () => {
    try {
      await vaultClient!.post('/v1/auth/token/renew-self');
      logger.debug('Vault token renewed');
    } catch (error) {
      logger.warn('Vault token renewal failed, re-authenticating:', error);
      await authenticateVault();
    }
  }, 4 * 60 * 60 * 1000);
}

/**
 * Initialize AWS Secrets Manager
 */
export function initAWSSecrets(config: Partial<AWSSecretsConfig> = {}): void {
  awsConfig = {
    region: process.env.AWS_REGION || 'us-east-1',
    endpoint: process.env.AWS_SECRETS_ENDPOINT,
    secretPrefix: process.env.AWS_SECRETS_PREFIX || 'afis/',
    ...config,
  };
  logger.info('AWS Secrets Manager configured');
}

/**
 * Get secret from Vault
 */
export async function getVaultSecret(path: string, key?: string): Promise<string | Record<string, any> | null> {
  if (!vaultClient || !vaultConfig) {
    // Fallback to environment variable
    const envKey = path.replace(/\//g, '_').toUpperCase();
    return process.env[envKey] || null;
  }

  const cacheKey = `vault:${path}:${key || 'all'}`;
  const cached = secretsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const mountPath = vaultConfig.mountPath;
    const version = vaultConfig.kvVersion;
    let secretPath = '';

    if (version === 2) {
      secretPath = `/v1/${mountPath}/data/${path}`;
    } else {
      secretPath = `/v1/${mountPath}/${path}`;
    }

    const response = await vaultClient.get(secretPath);

    let data: Record<string, any>;
    if (version === 2) {
      data = response.data.data?.data || {};
    } else {
      data = response.data.data || {};
    }

    const value = key ? data[key] : data;

    // Cache the result
    secretsCache.set(cacheKey, { value, expiresAt: Date.now() + CACHE_TTL_MS });

    return value;
  } catch (error: any) {
    if (error.response?.status === 404) {
      logger.debug(`Vault secret not found: ${path}`);
      // Fallback to environment
      const envKey = path.replace(/\//g, '_').toUpperCase();
      return process.env[envKey] || null;
    }
    logger.error(`Failed to get Vault secret ${path}:`, error);
    throw error;
  }
}

/**
 * Get secret from AWS Secrets Manager
 */
export async function getAWSSecret(secretName: string): Promise<string | Record<string, any> | null> {
  if (!awsConfig) {
    // Fallback to environment
    const envKey = secretName.replace(/\//g, '_').replace(/-/g, '_').toUpperCase();
    return process.env[envKey] || null;
  }

  const cacheKey = `aws:${secretName}`;
  const cached = secretsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    // Dynamic import to avoid hard dependency
    const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');

    const client = new SecretsManagerClient({
      region: awsConfig.region,
      endpoint: awsConfig.endpoint,
    });

    const fullName = `${awsConfig.secretPrefix}${secretName}`;
    const command = new GetSecretValueCommand({ SecretId: fullName });
    const response = await client.send(command);

    let value: string | Record<string, any> = response.SecretString || '';
    if (value && typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        // Keep as string
      }
    }

    secretsCache.set(cacheKey, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
  } catch (error: any) {
    if (error.name === 'ResourceNotFoundException') {
      logger.debug(`AWS secret not found: ${secretName}`);
      const envKey = secretName.replace(/\//g, '_').replace(/-/g, '_').toUpperCase();
      return process.env[envKey] || null;
    }
    logger.error(`Failed to get AWS secret ${secretName}:`, error);
    throw error;
  }
}

/**
 * Unified secret retrieval - tries Vault first, then AWS, then environment
 */
export async function getSecret(name: string, key?: string): Promise<string | Record<string, any> | null> {
  // Try Vault first
  if (vaultConfig && vaultConfig.authMethod !== 'none') {
    try {
      const value = await getVaultSecret(name, key);
      if (value !== null) return value;
    } catch {
      // Continue to next provider
    }
  }

  // Try AWS Secrets Manager
  if (awsConfig) {
    try {
      const value = await getAWSSecret(name);
      if (value !== null) return value;
    } catch {
      // Continue to environment
    }
  }

  // Fallback to environment variable
  const envKey = name.replace(/\//g, '_').replace(/-/g, '_').toUpperCase();
  return process.env[envKey] || null;
}

/**
 * Get multiple secrets at once
 */
export async function getSecrets(names: string[]): Promise<Record<string, string | Record<string, any> | null>> {
  const results: Record<string, string | Record<string, any> | null> = {};

  await Promise.all(
    names.map(async (name) => {
      results[name] = await getSecret(name);
    })
  );

  return results;
}

/**
 * Required secrets for AFIS - will throw if not found
 */
export async function getRequiredSecrets(): Promise<Record<string, string>> {
  const required = [
    'JWT_SECRET',
    'JWT_REFRESH_SECRET',
    'MONGODB_URI',
    'REDIS_URL',
    'RAPIDAPI_KEY',
    'ORS_API_KEY',
    'DATA_GOV_IN_API_KEY',
    'ENCRYPTION_MASTER_KEY',
  ];

  const results: Record<string, string> = {};
  const missing: string[] = [];

  for (const secret of required) {
    const value = await getSecret(secret);
    if (value) {
      results[secret] = typeof value === 'string' ? value : JSON.stringify(value);
    } else {
      missing.push(secret);
    }
  }

  if (missing.length > 0) {
    const error = `Missing required secrets: ${missing.join(', ')}`;
    logger.error(error);
    throw new Error(error);
  }

  return results;
}

/**
 * Write secret to Vault (admin operation)
 */
export async function writeVaultSecret(path: string, data: Record<string, any>): Promise<void> {
  if (!vaultClient || !vaultConfig) {
    throw new Error('Vault not configured');
  }

  const mountPath = vaultConfig.mountPath;
  const version = vaultConfig.kvVersion;
  let secretPath = '';

  if (version === 2) {
    secretPath = `/v1/${mountPath}/data/${path}`;
    await vaultClient.post(secretPath, { data });
  } else {
    secretPath = `/v1/${mountPath}/${path}`;
    await vaultClient.post(secretPath, data);
  }

  // Invalidate cache
  const cacheKey = `vault:${path}:all`;
  secretsCache.delete(cacheKey);

  logger.info(`Vault secret written: ${path}`);
}

/**
 * Delete secret from Vault (admin operation)
 */
export async function deleteVaultSecret(path: string): Promise<void> {
  if (!vaultClient || !vaultConfig) {
    throw new Error('Vault not configured');
  }

  const mountPath = vaultConfig.mountPath;
  const version = vaultConfig.kvVersion;
  let secretPath = '';

  if (version === 2) {
    secretPath = `/v1/${mountPath}/metadata/${path}`;
  } else {
    secretPath = `/v1/${mountPath}/${path}`;
  }

  await vaultClient.delete(secretPath);

  // Invalidate cache
  const cacheKey = `vault:${path}:all`;
  secretsCache.delete(cacheKey);

  logger.info(`Vault secret deleted: ${path}`);
}

/**
 * List secrets at path
 */
export async function listVaultSecrets(path: string): Promise<string[]> {
  if (!vaultClient || !vaultConfig) return [];

  const mountPath = vaultConfig.mountPath;
  const version = vaultConfig.kvVersion;
  let secretPath = '';

  if (version === 2) {
    secretPath = `/v1/${mountPath}/metadata/${path}?list=true`;
  } else {
    secretPath = `/v1/${mountPath}/${path}?list=true`;
  }

  try {
    const response = await vaultClient.request({ method: 'LIST', url: secretPath });
    return response.data.data?.keys || [];
  } catch {
    return [];
  }
}

/**
 * Health check for Vault
 */
export async function checkVaultHealth(): Promise<{ healthy: boolean; sealed?: boolean; version?: string }> {
  if (!vaultClient) return { healthy: false };

  try {
    const response = await vaultClient.get('/v1/sys/health');
    return {
      healthy: response.data.initialized && !response.data.sealed,
      sealed: response.data.sealed,
      version: response.data.version,
    };
  } catch {
    return { healthy: false };
  }
}

/**
 * Clear secrets cache
 */
export function clearSecretsCache(): void {
  secretsCache.clear();
}

/**
 * Get cached secret (without fetching)
 */
export function getCachedSecret(name: string): string | Record<string, any> | null {
  const cacheKey = `vault:${name}:all`;
  const cached = secretsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  return null;
}

export default {
  initVault,
  initAWSSecrets,
  getVaultSecret,
  getAWSSecret,
  getSecret,
  getSecrets,
  getRequiredSecrets,
  writeVaultSecret,
  deleteVaultSecret,
  listVaultSecrets,
  checkVaultHealth,
  clearSecretsCache,
  getCachedSecret,
};