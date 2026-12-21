import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { JetBrains_Mono, Manrope } from "next/font/google";
import { QueryProvider } from "@/components/query-provider";
import "./globals.css";

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "YouTube Lite — Your link. On screen. Nothing else.",
  description:
    "An independent video platform for authorized uploads and direct MP4, WebM, HLS, and DASH streams. YouTube links return public metadata only.",
  applicationName: "YouTube Lite",
  openGraph: {
    title: "YouTube Lite — Your link. On screen. Nothing else.",
    description: "An independent video platform for authorized uploads and direct MP4, WebM, HLS, and DASH streams.",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#09090c",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${manrope.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen font-sans">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
