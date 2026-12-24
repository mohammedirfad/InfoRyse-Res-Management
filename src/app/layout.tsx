import "./globals.css";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/manrope";
import type { Metadata, Viewport } from "next";
import QueryProvider from "@/components/QueryProvider";

// vie wport settings are required for proper scaling on mobile devices, especially for the QR ordering interface.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export const metadata: Metadata = {
  title:       "InfoRyse — QR Ordering & Restaurant OS",
  description: "Connect QR ordering, kitchen operations, tables, billing, and delivery in one workspace built for restaurants.",
  icons: {
    icon: "/icon.svg",
    shortcut: "/icon.svg",
    apple: "/icon.svg",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white font-sans text-gray-900 antialiased">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
