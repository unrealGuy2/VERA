import type { Metadata } from "next";
import "./globals.css";

const siteTitle = "KARA — AI-Powered Geospatial Environmental Reconnaissance";
const siteDescription =
  "Evidence-led vegetation and environmental reconnaissance for Du, Jos South, Plateau State.";

export const metadata: Metadata = {
  title: siteTitle,
  description: siteDescription,
  applicationName: "KARA",
  openGraph: {
    type: "website",
    siteName: "KARA",
    title: siteTitle,
    description: siteDescription,
  },
  twitter: {
    card: "summary",
    title: siteTitle,
    description: siteDescription,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
