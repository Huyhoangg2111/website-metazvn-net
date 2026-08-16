import crypto from 'crypto';

/**
 * Generate a unique license key with the given product prefix.
 * Format: PREFIX-XXXX-XXXX-XXXX (uppercase alphanumeric)
 *
 * @param {string} prefix - Product code prefix (e.g. "EAIF")
 * @returns {string} Generated key
 */
export function generateLicenseKey(prefix) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const parts = [];
  for (let i = 0; i < 3; i++) {
    let part = '';
    for (let j = 0; j < 4; j++) {
      part += chars[crypto.randomInt(chars.length)];
    }
    parts.push(part);
  }
  return `${prefix.toUpperCase()}-${parts.join('-')}`;
}

/**
 * Generate a license key that is guaranteed unique (not already in DB).
 * Retries up to maxAttempts times before throwing.
 *
 * @param {string} prefix
 * @param {Function} checkExistsFn - Async fn(key) => boolean (true if key exists)
 * @param {number} maxAttempts
 * @returns {Promise<string>}
 */
export async function generateUniqueLicenseKey(prefix, checkExistsFn, maxAttempts = 10) {
  for (let i = 0; i < maxAttempts; i++) {
    const key = generateLicenseKey(prefix);
    const exists = await checkExistsFn(key);
    if (!exists) return key;
  }
  throw new Error(`Failed to generate unique license key after ${maxAttempts} attempts. Check key prefix or DB state.`);
}
