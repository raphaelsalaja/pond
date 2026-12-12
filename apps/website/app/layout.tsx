import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { SITE_DESCRIPTION, SITE_URL } from "@/lib/site";
import "./globals.css";

const SITE_NAME = "Pond";
/** Says what Pond does in the words people search with; "Pond" alone is too common a word to rank. */
const TITLE = "Pond · Save from X, Instagram, and Pinterest to Your Computer";
/** Link cards on X and elsewhere already show the site, so the card names Pond alone. */
const CARD_TITLE = SITE_NAME;

/** Whether this build is development or a preview deploy rather than the live site. */
const ENV = process.env.VERCEL_ENV ?? process.env.NODE_ENV;
const MARKED = ENV === "development" || ENV === "preview";

/** The live site's icon is the app's own, cut from `apps/desktop/build/icon.png`. */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: CARD_TITLE,
    description: SITE_DESCRIPTION,
    url: SITE_URL,
  },
  twitter: {
    card: "summary_large_image",
    title: CARD_TITLE,
    description: SITE_DESCRIPTION,
  },
  icons: {
    /* Development and preview keep their tinted marks (rewritten in `next.config.ts`), so their
       tabs never pass for the live site. */
    icon: MARKED
      ? [{ url: "/favicon.svg", type: "image/svg+xml" }]
      : [{ url: "/favicon.png", type: "image/png", sizes: "64x64" }],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light",
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#content">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
