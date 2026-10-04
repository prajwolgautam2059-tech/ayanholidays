import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ayan Holidays Pvt. Ltd. CRM",
  description: "Lead, package, booking and tour operations workspace for Ayan Holidays Pvt. Ltd.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
