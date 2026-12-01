/**
 * Sandbox-style payment configuration for tests. Must be imported before any module that
 * reads config/env. These are throwaway values generated for the test run, not real
 * Razorpay credentials; HTTP calls to the provider are mocked in the tests.
 */
export const TEST_KEY_ID = 'rzp_test_AFISUNITTEST01';
export const TEST_KEY_SECRET = 'unit-test-key-secret-not-a-real-credential';
export const TEST_WEBHOOK_SECRET = 'unit-test-webhook-secret-not-a-real-credential';

process.env.RAZORPAY_KEY_ID = TEST_KEY_ID;
process.env.RAZORPAY_KEY_SECRET = TEST_KEY_SECRET;
process.env.RAZORPAY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
