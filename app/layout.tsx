import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Iron Holidays CRM",
  description: "Lead, package, booking and tour operations workspace for Iron Holidays.",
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
