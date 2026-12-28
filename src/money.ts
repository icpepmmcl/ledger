/** Whole pesos stay short; anything with centavos always shows both digits, on every device: 1,234 or 1,234.50. */
export function formatAmount(value: number): string {
  const cents = Math.round(value * 100);
  const digits = cents % 100 === 0 ? 0 : 2;
  return (cents / 100).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
