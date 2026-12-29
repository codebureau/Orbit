/**
 * The number under a product's barcode as it should be kept, or undefined if it isn't one. The last digit
 * is worked out from the rest, so one misread or mistyped is nearly always noticed.
 */
export function readBarcode(typed: unknown): string | undefined {
  if (typeof typed !== 'string' || typed.length > 40) return undefined;
  const digits = typed.replace(/[\s-]/g, '');
  if (!/^(\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) return undefined;
  const [last, ...rest] = [...digits].reverse().map(Number);
  const sum = rest.reduce((all, digit, at) => all + digit * (at % 2 === 0 ? 3 : 1), 0);
  if ((10 - (sum % 10)) % 10 !== last) return undefined;
  // The same barcode is read as 12 digits by some phones, and as 13 starting with 0 by others.
  return digits.length === 12 ? `0${digits}` : digits;
}
