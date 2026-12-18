import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VERA",
  description: "Vegetation & Environmental Reconnaissance Agent",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
