import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { SITE_URL, STAGE } from "@/lib/base.ts";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Observatório AguasPuras · Florianópolis", template: "%s · Observatório AguasPuras" },
  description: "O registro público de balneabilidade de Florianópolis, coleta por coleta, desde 2003. Dados do IMA-SC.",
  metadataBase: SITE_URL ? new URL(SITE_URL) : undefined,
  // Nothing is indexed until the site has been seen by the agency and released.
  robots: STAGE === "public" ? undefined : { index: false, follow: false }
};

export const viewport: Viewport = { themeColor: "#04070d", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
