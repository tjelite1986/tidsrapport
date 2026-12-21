// Strict decimal parsing for user-supplied numbers. parseFloat accepts
// '8abc' as 8 and truncates the Swedish decimal comma in '7,5' to 7, both
// of which silently store a different value than the user typed.

const DECIMAL_RE = /^-?\d+(?:[.,]\d+)?$/;

/** The number, or null when the value is not a plain decimal. */
export function parseDecimalInput(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!DECIMAL_RE.test(trimmed)) return null;
  const parsed = Number(trimmed.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}
