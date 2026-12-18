"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

interface InfoEyeProps {
  title?: string;
  description: string;
  tone?: "light" | "dark";
}

export function InfoEye({ title, description, tone = "light" }: InfoEyeProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const tooltipId = useId();

  const updateCoords = () => {
    const el = btnRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const above = rect.top > 150;
    const width = 250;
    const rawLeft = rect.left + rect.width / 2 - width / 2;
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, rawLeft));
    const top = above ? rect.top - 8 : rect.bottom + 8;
    setCoords({ top, left, above });
  };

  useEffect(() => {
    if (!open) return;
    updateCoords();
    const handleScrollOrResize = () => updateCoords();
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [open]);

  const iconStyles =
    tone === "dark"
      ? "text-[#C1CDBC] hover:text-white hover:bg-[#1D4A35]"
      : "text-[#5C7065] hover:text-[#1D4A35] hover:bg-[#EEE5D4]";

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={title ? `Information: ${title}` : "Information"}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => {
          updateCoords();
          setOpen(true);
        }}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => {
          updateCoords();
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          updateCoords();
          setOpen((v) => !v);
        }}
        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-none focus:ring-1 focus:ring-[#1D4A35] ${iconStyles}`}
      >
        <Info className="h-3.5 w-3.5" />
      </button>

      {open && coords && typeof document !== "undefined"
        ? createPortal(
            <div
              id={tooltipId}
              role="tooltip"
              style={{
                top: coords.top,
                left: coords.left,
                transform: coords.above ? "translateY(-100%)" : "none",
              }}
              className="pointer-events-none fixed z-[2000] w-[250px] rounded-xl border border-[#2C644B] bg-[#15392D] px-3 py-2 text-[11px] leading-relaxed text-[#FAF7F0] shadow-xl"
            >
              {title ? (
                <div className="mb-0.5 text-[10px] font-bold tracking-wide text-[#DFE8D3] uppercase">
                  {title}
                </div>
              ) : null}
              <p className="font-normal text-[#EEE5D4]">{description}</p>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
