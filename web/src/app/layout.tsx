import type { Metadata, Viewport } from "next";
import "./globals.css";
import "@near-wallet-selector/modal-ui/styles.css";

const SITE_URL = "https://gainz-near-agent-guard.vercel.app";
const TITLE = "GAINZ — Guard AI NEAR ZK";
const DESCRIPTION =
  "Your agent's spending policy is not a loss bound. On-chain GuardVault + Noir ZK + red-team range on NEAR.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  applicationName: "GAINZ",
  keywords: [
    "NEAR",
    "AI agents",
    "spending policy",
    "GuardVault",
    "Noir",
    "ZK proof",
    "red team",
    "loss bound",
  ],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "GAINZ",
    title: TITLE,
    description: DESCRIPTION,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    site: "@MEMGOchain",
    creator: "@MEMGOchain",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export const viewport: Viewport = {
  themeColor: "#05070a",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
