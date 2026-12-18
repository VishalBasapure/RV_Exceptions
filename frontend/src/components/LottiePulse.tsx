"use client";

import { Lottie } from "lottie-react";
import { SUPPLY_PULSE_LOTTIE } from "@/lib/lottieAnimations";

export function LottiePulse({ className = "" }: { className?: string }) {
  return <Lottie src={SUPPLY_PULSE_LOTTIE} loop className={className} />;
}
