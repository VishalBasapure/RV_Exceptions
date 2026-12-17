import type { Metadata } from "next";
import { IBM_Plex_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-sans",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
});

export const metadata: Metadata = {
  title: "Paper Trail · Dunder Mifflin Control Tower",
  description: "EXCEPTIONS 2026 · Path 4 · Real-time shipment tracker with two-stream audit & telemetry",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${ibmPlexSans.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-[#0F172A] text-[#F1F5F9] antialiased selection:bg-[#E6DCC6] selection:text-[#0F172A]">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
