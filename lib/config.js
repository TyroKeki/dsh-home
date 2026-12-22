/**
 * Plugin configuration for @local/dsh-home.
 *
 * The schema is a plain Standard Schema v1 object so the plugin has no npm
 * runtime dependencies. Cordis validates a row's config through
 * `Config['~standard'].validate`; unknown keys and wrong types are reported as
 * issues with a field path.
 */

export const DEFAULT_CONFIG = Object.freeze({
  openToOtherAgents: true,
  announceInPrompt: true,
  includeOfficialCatalog: true,
  homeDir: '',
})

const FIELD_TYPES = {
  openToOtherAgents: 'boolean',
  announceInPrompt: 'boolean',
  includeOfficialCatalog: 'boolean',
  homeDir: 'string',
}

/**
 * Validate a raw row config and apply defaults.
 * @param {unknown} raw
 * @returns {{ value: typeof DEFAULT_CONFIG } | { issues: Array<{ message: string, path?: Array<{ key: string }> }> }}
 */
export function validateConfig(raw) {
  if (raw === undefined || raw === null) return { value: { ...DEFAULT_CONFIG } }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { issues: [{ message: 'DSH home config must be an object' }] }
  }
  const issues = []
  for (const [key, value] of Object.entries(raw)) {
    const expected = FIELD_TYPES[key]
    if (expected === undefined) {
      issues.push({ message: `Unknown DSH home config field "${key}"`, path: [{ key }] })
      continue
    }
    if (typeof value !== expected) {
      issues.push({ message: `${key} must be a ${expected}`, path: [{ key }] })
    }
  }
  if (issues.length > 0) return { issues }
  const value = { ...DEFAULT_CONFIG }
  for (const key of Object.keys(FIELD_TYPES)) {
    if (raw[key] !== undefined) value[key] = raw[key]
  }
  return { value }
}

/**
 * Normalize a config value already passed to `apply`, tolerating a profile
 * that skipped schema validation. Wrong-typed fields fall back to defaults.
 * @param {unknown} raw
 * @returns {typeof DEFAULT_CONFIG}
 */
export function normalizeConfig(raw) {
  const result = validateConfig(raw)
  if ('value' in result) return result.value
  // The row is still usable when it contains unknown keys; drop those and
  // fall back for fields that failed validation.
  const value = { ...DEFAULT_CONFIG }
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const key of Object.keys(FIELD_TYPES)) {
      if (typeof raw[key] === FIELD_TYPES[key]) value[key] = raw[key]
    }
  }
  return value
}

/** Standard Schema v1 config schema consumed by Cordis. */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-home',
    validate: validateConfig,
  },
}
