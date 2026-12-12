import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SolTrack — Solana Token Due-Diligence Agent",
  description:
    "Paste a Solana token address. SolTrack pulls CoinGecko market data and onchain holder data, then writes a short memo where every number links to its source.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.ico",
    apple: "/icons/apple-touch-icon.png",
  },
  // iOS "Add to Home Screen": standalone app with the SolTrack name.
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "SolTrack",
  },
};

export const viewport: Viewport = {
  themeColor: "#171717",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
