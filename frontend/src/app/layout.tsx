import type { Metadata } from "next";
import localFont from "next/font/local";
import { APP_VERSION } from "@/lib/version";
import "./globals.css";

const uiSans = localFont({
  src: [
    { path: "./fonts/NotoSansThai-400.ttf", weight: "400", style: "normal" },
    { path: "./fonts/NotoSansThai-500.ttf", weight: "500", style: "normal" },
    { path: "./fonts/NotoSansThai-600.ttf", weight: "600", style: "normal" },
    { path: "./fonts/NotoSansThai-700.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-ui-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: `Affiliate Video Studio ${APP_VERSION}`,
  description: "AI Product Research & Video Production Studio for Affiliate Marketing",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th" className={`dark ${uiSans.variable}`} suppressHydrationWarning>
      <body
        className="min-h-screen bg-[#070b14] text-slate-100 antialiased"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
