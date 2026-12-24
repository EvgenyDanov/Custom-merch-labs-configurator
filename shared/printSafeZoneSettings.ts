export const DEFAULT_SAFE_MARGIN_MM = 10;
export const MAX_SAFE_MARGIN_MM = 50;
export function validSafeMargin(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_SAFE_MARGIN_MM;
}
