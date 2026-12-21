/**
 * Normalises an Indian mobile number to E.164 (+91XXXXXXXXXX), or returns null.
 * Accepts "98123 45678", "+91-9812345678", "09812345678", "919812345678".
 * Other countries plug in here via country_config.phone_rules when Padosi expands.
 */
export function normalizeIndianPhone(input: string): string | null {
  let digits = input.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}
