/** "0,5" / "0.33" / "1,5" (litres) to integer millilitres; null when it is not a plain decimal with at most 3 digits. */
export function parseLitres(input: string): number | null {
  const text = input.trim();
  if (!/^\d+([.,]\d{1,3})?$/.test(text)) return null;
  return Math.round(Number(text.replace(',', '.')) * 1000);
}
