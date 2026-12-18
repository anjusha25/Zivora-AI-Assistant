/**
 * UUID generation and normalization helpers ensuring canonical RFC 4122
 * hyphenated UUIDs in API responses and MongoDB documents while also accepting
 * legacy 32-character hex UUID strings.
 */

import crypto from 'node:crypto';

const HYPHENATED_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_UUID_RE = /^[0-9a-f]{32}$/i;

export function generateUuid() {
  return crypto.randomUUID();
}

export function isValidUuid(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  return HYPHENATED_UUID_RE.test(trimmed) || COMPACT_UUID_RE.test(trimmed);
}

/**
 * Normalize a hyphenated or 32-char hex UUID into canonical RFC 4122 lowercase format.
 * Returns null if the input is not a valid UUID.
 */
export function normalizeUuid(value) {
  if (!isValidUuid(value)) {
    return null;
  }
  const compact = value.trim().replace(/-/g, '').toLowerCase();
  return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(
    12,
    16
  )}-${compact.slice(16, 20)}-${compact.slice(20)}`;
}

/**
 * Alias for canonical RFC 4122 formatting of stored or migrated UUID strings.
 */
export function toApiUuid(value) {
  if (!value || typeof value !== 'string') {
    return null;
  }
  return normalizeUuid(value) || value;
}
