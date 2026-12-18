/**
 * UUID conversion helpers maintaining 100% compatibility between standard
 * hyphenated API UUIDs and Django's MySQL CHAR(32) UUID storage format.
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
 * Normalize a hyphenated or 32-char UUID into Django's MySQL CHAR(32) lowercase hex.
 */
export function toDbUuid(value) {
  if (!isValidUuid(value)) {
    return null;
  }
  return value.trim().replace(/-/g, '').toLowerCase();
}

/**
 * Format a MySQL CHAR(32) (or already hyphenated) UUID into canonical RFC 4122 format.
 */
export function toApiUuid(value) {
  if (!value || typeof value !== 'string') {
    return null;
  }
  const compact = value.trim().replace(/-/g, '').toLowerCase();
  if (!COMPACT_UUID_RE.test(compact)) {
    return value;
  }
  return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(
    12,
    16
  )}-${compact.slice(16, 20)}-${compact.slice(20)}`;
}
