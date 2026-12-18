export interface CountryDialOption {
  code: string;
  dial: string;
  name: string;
  digitsHint: string;
  minDigits: number;
  maxDigits: number;
}

export const COUNTRY_DIAL_OPTIONS: CountryDialOption[] = [
  { code: "IN", dial: "+91", name: "India", digitsHint: "10 digits", minDigits: 10, maxDigits: 10 },
  { code: "US", dial: "+1", name: "United States / Canada", digitsHint: "10 digits", minDigits: 10, maxDigits: 10 },
  { code: "GB", dial: "+44", name: "United Kingdom", digitsHint: "10-11 digits", minDigits: 10, maxDigits: 11 },
  { code: "SG", dial: "+65", name: "Singapore", digitsHint: "8 digits", minDigits: 8, maxDigits: 8 },
  { code: "AE", dial: "+971", name: "UAE", digitsHint: "9 digits", minDigits: 9, maxDigits: 9 },
  { code: "AU", dial: "+61", name: "Australia", digitsHint: "9 digits", minDigits: 9, maxDigits: 9 },
  { code: "DE", dial: "+49", name: "Germany", digitsHint: "10-11 digits", minDigits: 9, maxDigits: 12 },
  { code: "FR", dial: "+33", name: "France", digitsHint: "9 digits", minDigits: 9, maxDigits: 9 },
  { code: "JP", dial: "+81", name: "Japan", digitsHint: "10 digits", minDigits: 9, maxDigits: 11 },
];

export function splitPhoneNumber(
  fullValue: string | null | undefined,
  defaultDial = "+91"
): { dial: string; national: string } {
  const raw = (fullValue ?? "").trim();
  if (!raw) return { dial: defaultDial, national: "" };

  const sorted = [...COUNTRY_DIAL_OPTIONS].sort((a, b) => b.dial.length - a.dial.length);
  for (const opt of sorted) {
    if (raw.startsWith(opt.dial)) {
      const rest = raw.slice(opt.dial.length).replace(/[^\d]/g, "");
      return { dial: opt.dial, national: rest };
    }
  }

  if (raw.startsWith("+")) {
    const match = raw.match(/^(\+\d{1,4})\s*(.*)$/);
    if (match) {
      return { dial: match[1], national: match[2].replace(/[^\d]/g, "") };
    }
  }

  return { dial: defaultDial, national: raw.replace(/[^\d]/g, "") };
}

export function combinePhoneNumber(dial: string, national: string): string {
  const digits = national.replace(/[^\d]/g, "");
  if (!digits) return "";
  return `${dial} ${digits}`;
}

export function validateEmail(
  value: string,
  options: { required?: boolean; label?: string } = {}
): string | null {
  const v = value.trim();
  const label = options.label ?? "Email";
  if (!v) {
    return options.required ? `${label} is required.` : null;
  }
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!re.test(v)) {
    return `Enter a valid ${label.toLowerCase()} (e.g. name@company.com).`;
  }
  return null;
}

export function validateHttpUrl(
  value: string,
  options: { required?: boolean; label?: string } = {}
): string | null {
  const v = value.trim();
  const label = options.label ?? "URL";
  if (!v) {
    return options.required ? `${label} is required.` : null;
  }
  try {
    const parsed = new URL(v);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return `${label} must start with http:// or https://.`;
    }
    return null;
  } catch {
    return `${label} must be a valid web URL (e.g. https://company.com).`;
  }
}

export function validateCodeIdentifier(
  value: string,
  options: { required?: boolean; label?: string; min?: number; max?: number } = {}
): string | null {
  const v = value.trim().toUpperCase();
  const label = options.label ?? "Code";
  const min = options.min ?? 2;
  const max = options.max ?? 16;
  if (!v) {
    return options.required ? `${label} is required.` : null;
  }
  if (v.length < min || v.length > max) {
    return `${label} must be ${min}-${max} characters.`;
  }
  if (!/^[A-Z0-9_-]+$/.test(v)) {
    return `${label} may only contain letters, numbers, '-' and '_'.`;
  }
  return null;
}

export function validatePhoneWithCountry(
  fullValue: string,
  options: { required?: boolean; label?: string } = {}
): string | null {
  const label = options.label ?? "Phone number";
  const { dial, national } = splitPhoneNumber(fullValue);
  if (!national) {
    return options.required ? `${label} is required.` : null;
  }
  if (!/^\+\d{1,4}$/.test(dial)) {
    return "Select a valid country dial code.";
  }
  const spec = COUNTRY_DIAL_OPTIONS.find((c) => c.dial === dial);
  const min = spec?.minDigits ?? 7;
  const max = spec?.maxDigits ?? 15;
  if (national.length < min || national.length > max) {
    return spec
      ? `Enter ${spec.digitsHint} for ${spec.name} (${dial}).`
      : "Enter a valid phone number between 7 and 15 digits.";
  }
  return null;
}

export function validateNumberBounds(
  value: number,
  min: number,
  max: number,
  label: string
): string | null {
  if (!Number.isFinite(value)) {
    return `${label} must be a valid number.`;
  }
  if (value < min || value > max) {
    return `${label} must be between ${min} and ${max}.`;
  }
  return null;
}
