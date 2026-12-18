"use client";

import { ChevronDown } from "lucide-react";
import {
  combinePhoneNumber,
  COUNTRY_DIAL_OPTIONS,
  splitPhoneNumber,
} from "@/lib/validation";
import { InfoEye } from "@/components/InfoEye";

interface PhoneInputFieldProps {
  label: string;
  value: string;
  onChange: (combined: string) => void;
  required?: boolean;
  error?: string | null;
  helpText?: string;
  placeholder?: string;
  inputClassName?: string;
}

export function PhoneInputField({
  label,
  value,
  onChange,
  required = false,
  error,
  helpText,
  placeholder = "9876543210",
  inputClassName = "bg-[#EEE5D4]",
}: PhoneInputFieldProps) {
  const { dial, national } = splitPhoneNumber(value);
  const spec = COUNTRY_DIAL_OPTIONS.find((c) => c.dial === dial);

  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center gap-1.5">
        <span className={required ? "font-semibold text-[#15392D]" : "font-medium text-[#5C7065]"}>
          {label}
          {required ? " *" : ""}
        </span>
        {helpText ? <InfoEye title={label} description={helpText} /> : null}
      </div>

      <div
        className={`flex items-center overflow-hidden rounded-lg border transition-colors focus-within:border-[#1D4A35] ${
          error ? "border-[#F2462E] bg-[#FBEAE6]/35" : "border-[#DCD0BA]"
        } ${inputClassName}`}
      >
        {/* Snug dial trigger with native accessible select overlaid */}
        <div className="relative inline-flex shrink-0 items-center border-r border-[#DCD0BA] bg-[#E8DFCC]/45">
          <span className="font-mono-num inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-[#15392D]">
            <span>{dial}</span>
            <ChevronDown className="h-3 w-3 text-[#5C7065]" />
          </span>
          <select
            data-raw-select="true"
            aria-label={`${label} country dial code`}
            value={dial}
            onChange={(e) => onChange(combinePhoneNumber(e.target.value, national))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          >
            {COUNTRY_DIAL_OPTIONS.map((c) => (
              <option key={c.code} value={c.dial}>
                {c.dial} · {c.name} ({c.digitsHint})
              </option>
            ))}
          </select>
        </div>

        <input
          type="tel"
          inputMode="numeric"
          aria-label={label}
          value={national}
          onChange={(e) => {
            const digitsOnly = e.target.value.replace(/[^\d]/g, "").slice(0, 15);
            onChange(combinePhoneNumber(dial, digitsOnly));
          }}
          placeholder={spec ? `${placeholder} (${spec.digitsHint})` : placeholder}
          className="font-mono-num min-w-0 flex-1 bg-transparent px-3 py-2 text-[#15392D] placeholder:text-[#7E8D83] focus:outline-none"
        />
      </div>

      {error ? (
        <p className="text-[11px] font-medium text-[#C9331E]">{error}</p>
      ) : null}
    </div>
  );
}
