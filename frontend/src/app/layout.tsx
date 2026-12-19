import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VERA — Environmental Intelligence",
  description:
    "Evidence-led vegetation and environmental reconnaissance for Du, Jos South, Plateau State.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
