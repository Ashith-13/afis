import { parseEnv, DEV_ML_FALLBACK_TOKEN, envSchema } from '../config/env';

describe('Production & Development ML_SERVICE_TOKEN Configuration', () => {
  const baseValidConfig = {
    PORT: 5001,
    MONGODB_URI: 'mongodb://localhost:27017/afis_db',
    REDIS_URL: 'redis://127.0.0.1:6389',
    JWT_SECRET: 'a_very_secure_jwt_secret_with_more_than_32_characters_for_tests',
    JWT_REFRESH_SECRET: 'a_very_secure_jwt_refresh_secret_with_more_than_32_characters',
    FRONTEND_URL: 'http://localhost:8080',
    ML_SERVICE_URL: 'http://localhost:8000',
  };

  describe('Production Environment (NODE_ENV=production)', () => {
    it('fails startup when ML_SERVICE_TOKEN is completely missing in production', () => {
      const prodEnvWithoutToken = {
        ...baseValidConfig,
        NODE_ENV: 'production',
      };

      expect(() => parseEnv(prodEnvWithoutToken)).toThrow(
        /Production configuration error: ML_SERVICE_TOKEN must be explicitly set and cannot be empty/
      );
    });

    it('fails startup when ML_SERVICE_TOKEN is empty or whitespace in production', () => {
      const prodEnvWithEmptyToken = {
        ...baseValidConfig,
        NODE_ENV: 'production',
        ML_SERVICE_TOKEN: '   ',
      };

      expect(() => parseEnv(prodEnvWithEmptyToken)).toThrow(
        /Production configuration error: ML_SERVICE_TOKEN must be explicitly set and cannot be empty/
      );
    });

    it('fails startup when ML_SERVICE_TOKEN attempts to use the development fallback in production', () => {
      const prodEnvWithDevFallback = {
        ...baseValidConfig,
        NODE_ENV: 'production',
        ML_SERVICE_TOKEN: DEV_ML_FALLBACK_TOKEN,
      };

      expect(() => parseEnv(prodEnvWithDevFallback)).toThrow(
        /Production configuration error: ML_SERVICE_TOKEN cannot use the development fallback token/
      );
    });

    it('fails startup when ML_SERVICE_TOKEN is weak (< 32 characters) in production', () => {
      const prodEnvWithShortToken = {
        ...baseValidConfig,
        NODE_ENV: 'production',
        ML_SERVICE_TOKEN: 'short_prod_token_only_24_chars', // 28 chars
      };

      expect(() => parseEnv(prodEnvWithShortToken)).toThrow(
        /Production configuration error: ML_SERVICE_TOKEN must be at least 32 characters long/
      );
    });

    it('successfully validates production when a valid, strong (>= 32 chars) token is provided', () => {
      const validProdToken = 'my_super_secure_production_secret_token_1234567890_min_32';
      const prodEnvValid = {
        ...baseValidConfig,
        NODE_ENV: 'production',
        ML_SERVICE_TOKEN: validProdToken,
      };

      const result = parseEnv(prodEnvValid);
      expect(result.NODE_ENV).toBe('production');
      expect(result.ML_SERVICE_TOKEN).toBe(validProdToken);
    });
  });

  describe('Development & Test Environments', () => {
    it('defaults to DEV_ML_FALLBACK_TOKEN in development when omitted', () => {
      const devEnv = {
        ...baseValidConfig,
        NODE_ENV: 'development',
      };

      const result = parseEnv(devEnv);
      expect(result.NODE_ENV).toBe('development');
      expect(result.ML_SERVICE_TOKEN).toBe(DEV_ML_FALLBACK_TOKEN);
    });

    it('defaults to DEV_ML_FALLBACK_TOKEN in test when omitted', () => {
      const testEnv = {
        ...baseValidConfig,
        NODE_ENV: 'test',
      };

      const result = parseEnv(testEnv);
      expect(result.NODE_ENV).toBe('test');
      expect(result.ML_SERVICE_TOKEN).toBe(DEV_ML_FALLBACK_TOKEN);
    });

    it('allows a custom token in development if it satisfies the minimum length (>= 16 chars)', () => {
      const customDevToken = 'custom_dev_token_16c';
      const devEnv = {
        ...baseValidConfig,
        NODE_ENV: 'development',
        ML_SERVICE_TOKEN: customDevToken,
      };

      const result = parseEnv(devEnv);
      expect(result.ML_SERVICE_TOKEN).toBe(customDevToken);
    });

    it('rejects a custom token in development if it is shorter than 16 characters', () => {
      const shortDevToken = 'short_token';
      const devEnv = {
        ...baseValidConfig,
        NODE_ENV: 'development',
        ML_SERVICE_TOKEN: shortDevToken,
      };

      expect(() => parseEnv(devEnv)).toThrow(
        /ML_SERVICE_TOKEN must be at least 16 characters long/
      );
    });
  });

  describe('Production & Development REDIS_URL Configuration', () => {
    const validProdEnv = {
      ...baseValidConfig,
      NODE_ENV: 'production',
      ML_SERVICE_TOKEN: 'valid_prod_token_with_more_than_32_characters_1234',
      REDIS_URL: 'redis://127.0.0.1:6389',
    };

    it('fails startup when REDIS_URL is completely missing in production', () => {
      const prodEnvWithoutRedis = { ...validProdEnv };
      delete (prodEnvWithoutRedis as any).REDIS_URL;

      expect(() => parseEnv(prodEnvWithoutRedis)).toThrow(
        /Production configuration error: REDIS_URL must be explicitly configured in production mode/
      );
    });

    it('fails startup when REDIS_URL is empty or whitespace in production', () => {
      const prodEnvWithBlankRedis = {
        ...validProdEnv,
        REDIS_URL: '   ',
      };

      expect(() => parseEnv(prodEnvWithBlankRedis)).toThrow(
        /Production configuration error: REDIS_URL must be explicitly configured in production mode/
      );
    });

    it('fails startup when REDIS_URL is not a valid URL in production', () => {
      const prodEnvWithMalformedRedis = {
        ...validProdEnv,
        REDIS_URL: 'not-a-valid-redis-url',
      };

      expect(() => parseEnv(prodEnvWithMalformedRedis)).toThrow(
        /Production configuration error: REDIS_URL must be a valid URL/
      );
    });

    it('fails startup when REDIS_URL uses an invalid protocol in production', () => {
      const prodEnvWithBadProtocol = {
        ...validProdEnv,
        REDIS_URL: 'http://127.0.0.1:6389',
      };

      expect(() => parseEnv(prodEnvWithBadProtocol)).toThrow(
        /Production configuration error: REDIS_URL must use redis:\/\/ or rediss:\/\/ protocol/
      );
    });

    it('successfully validates production when a valid redis:// URL is provided', () => {
      const result = parseEnv(validProdEnv);
      expect(result.REDIS_URL).toBe('redis://127.0.0.1:6389');
    });

    it('successfully validates production when a valid rediss:// (TLS) URL is provided', () => {
      const prodEnvTls = {
        ...validProdEnv,
        REDIS_URL: 'rediss://127.0.0.1:6389',
      };
      const result = parseEnv(prodEnvTls);
      expect(result.REDIS_URL).toBe('rediss://127.0.0.1:6389');
    });

    it('allows omitting REDIS_URL in development (single-instance fallback)', () => {
      const devEnv = {
        ...baseValidConfig,
        NODE_ENV: 'development',
      };
      delete (devEnv as any).REDIS_URL;

      const result = parseEnv(devEnv);
      expect(result.REDIS_URL).toBeUndefined();
    });

    it('allows omitting REDIS_URL in test (single-instance fallback)', () => {
      const testEnv = {
        ...baseValidConfig,
        NODE_ENV: 'test',
      };
      delete (testEnv as any).REDIS_URL;

      const result = parseEnv(testEnv);
      expect(result.REDIS_URL).toBeUndefined();
    });

    it('rejects malformed REDIS_URL in development when provided', () => {
      const devEnv = {
        ...baseValidConfig,
        NODE_ENV: 'development',
        REDIS_URL: 'not-a-valid-redis-url',
      };

      expect(() => parseEnv(devEnv)).toThrow(
        /REDIS_URL must be a valid URL/
      );
    });
  });
});
