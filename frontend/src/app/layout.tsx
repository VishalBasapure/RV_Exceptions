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
      <body className="bg-[#0B1220] text-[#E8ECF4] antialiased selection:bg-[#F3EAD7] selection:text-[#0B1220]">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
