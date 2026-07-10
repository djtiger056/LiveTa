/**
 * Config utilities.
 *
 * Provides a deep merge that preserves nested objects and overwrites leaf
 * values, while treating arrays as atomic values (replaced, not merged).
 * Designed for merging partial form values into a complete backend config
 * without dropping fields that are not rendered in the form.
 */

export const deepMerge = <T extends Record<string, unknown>>(
  target: T | null | undefined,
  source: Partial<T> | null | undefined
): T => {
  const safeTarget = (target ?? {}) as T
  const safeSource = (source ?? {}) as Partial<T>
  const result = { ...safeTarget }

  for (const key of Object.keys(safeSource)) {
    const k = key as keyof T
    const sourceValue = safeSource[k]
    const targetValue = result[k]

    const isObject =
      sourceValue !== null &&
      typeof sourceValue === 'object' &&
      !Array.isArray(sourceValue)

    const targetIsObject =
      targetValue !== null &&
      targetValue !== undefined &&
      typeof targetValue === 'object' &&
      !Array.isArray(targetValue)

    if (isObject && targetIsObject) {
      result[k] = deepMerge(targetValue as Record<string, unknown>, sourceValue as Record<string, unknown>) as T[keyof T]
    } else if (sourceValue !== undefined) {
      result[k] = sourceValue as T[keyof T]
    }
  }

  return result
}
