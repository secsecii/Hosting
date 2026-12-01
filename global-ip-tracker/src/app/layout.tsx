import type { Metadata, Viewport } from "next";
import { SessionProvider } from "next-auth/react";
import "./globals.css";
import "maplibre-gl/dist/maplibre-gl.css";

export const metadata: Metadata = {
  title: {
    default: "GLOBAL IP TRACKER",
    template: "%s · GLOBAL IP TRACKER",
  },
  description:
    "글로벌 IP 인텔리전스 대시보드 — 접속 IP 조회·분석, 실시간 그룹 위치 공유, 보안 관제 지도.",
  applicationName: "GLOBAL IP TRACKER",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#06090f",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className="dark">
      <body className="min-h-screen antialiased">
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
