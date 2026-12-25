import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { PwaProvider } from "@/components/pwa/PwaContext";
import { LivePresenceTracker } from "@/components/telemetry/LivePresenceTracker";
import { ThemeProvider } from "@/components/theme/ThemeContext";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const APP_URL = (
  process.env.NEXT_PUBLIC_APP_URL || "https://simple-vm.vercel.app"
).replace(/\/$/, "");

const ANTI_FOUC_SCRIPT = `(function(){try{var t=localStorage.getItem("mt_theme_mode");if(t!=="light"&&t!=="dark"){t="light";}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme="light";}})();`;

const JSON_LD_SOFTWARE = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "SIMPLE VM",
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Debian Linux via WebAssembly",
  url: APP_URL,
  inLanguage: ["fr", "en"],
  isAccessibleForFree: true,
  description:
    "Open-source browser-based real Debian Linux OS powered by v86 WebAssembly, xterm.js, OPFS offline persistence, and a stateless Wisp network relay.",
};

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: {
    default: "SIMPLE VM — Vrai Debian Linux dans le navigateur",
    template: "%s | SIMPLE VM",
  },
  description:
    "Exécutez un véritable système d'exploitation Debian dans votre navigateur grâce à v86 WebAssembly. 100% hors-ligne (OPFS/PWA), open source et prêt pour les TP Linux. Run a real Debian Linux OS in your browser.",
  applicationName: "SIMPLE VM",
  manifest: "/manifest.json",
  alternates: {
    canonical: "/",
    languages: {
      fr: "/",
      en: "/",
      "x-default": "/",
    },
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "website",
    url: APP_URL,
    siteName: "SIMPLE VM",
    locale: "fr_FR",
    alternateLocale: ["en_US"],
    title: "SIMPLE VM — Vrai Debian Linux dans le navigateur",
    description:
      "Un vrai système Linux Debian exécuté à 100% dans votre navigateur via v86 WebAssembly. Hors-ligne (OPFS/PWA), open source et prêt pour les TP Linux.",
  },
  twitter: {
    card: "summary_large_image",
    title: "SIMPLE VM — Real Debian Linux in your Browser",
    description:
      "True Debian Linux OS powered by v86 WebAssembly, xterm.js & OPFS offline cache. Open source.",
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  appleWebApp: {
    capable: true,
    title: "SIMPLE VM",
    statusBarStyle: "black-translucent",
  },
  keywords: [
    "SIMPLE VM",
    "Debian 12",
    "Debian Bookworm",
    "Debian 12 en ligne",
    "machine virtuelle Linux navigateur",
    "Linux in browser",
    "Linux navigateur",
    "v86",
    "WebAssembly",
    "xterm.js",
    "OPFS",
    "PWA offline Linux",
    "TP Linux",
    "terminal open source",
    "ESP Dakar",
  ],
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? {
        verification: {
          google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
        },
      }
    : {}),
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0d2b6b" },
    { media: "(prefers-color-scheme: dark)", color: "#070709" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="fr"
      className={`${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: ANTI_FOUC_SCRIPT }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(JSON_LD_SOFTWARE),
          }}
        />
      </head>
      <body className="antialiased selection:bg-[var(--accent-primary)] selection:text-[var(--accent-contrast)]">
        <ThemeProvider>
          <PwaProvider>
            <LivePresenceTracker />
            {children}
          </PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
