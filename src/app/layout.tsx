import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { PwaProvider } from "@/components/pwa/PwaContext";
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
  process.env.NEXT_PUBLIC_APP_URL || "https://mysterious-terminal.vercel.app"
).replace(/\/$/, "");

const ANTI_FOUC_SCRIPT = `(function(){try{var t=localStorage.getItem("mt_theme_mode");if(t!=="light"&&t!=="dark"){t=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme="dark";}})();`;

const JSON_LD_SOFTWARE = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Mysterious Terminal",
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Debian 12 (Bookworm) i386 via WebAssembly",
  url: APP_URL,
  inLanguage: ["fr", "en"],
  isAccessibleForFree: true,
  description:
    "Open-source browser-based real Debian 12 (Bookworm) i386 Linux OS powered by v86 WebAssembly, xterm.js, OPFS offline persistence, and a stateless Wisp network relay.",
};

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: {
    default: "Mysterious Terminal — Vrai Debian 12 Linux dans le navigateur",
    template: "%s | Mysterious Terminal",
  },
  description:
    "Exécutez un véritable système d'exploitation Debian 12 (Bookworm) i386 dans votre navigateur grâce à v86 WebAssembly. 100% hors-ligne (OPFS/PWA), open source et prêt pour les TP Linux. Run a real Debian 12 Linux OS in your browser.",
  applicationName: "Mysterious Terminal",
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
    siteName: "Mysterious Terminal",
    locale: "fr_FR",
    alternateLocale: ["en_US"],
    title: "Mysterious Terminal — Vrai Debian 12 Linux dans le navigateur",
    description:
      "Un vrai système Linux Debian 12 (Bookworm) i386 exécuté à 100% dans votre navigateur via v86 WebAssembly. Hors-ligne (OPFS/PWA), open source, avec accès apt/curl/git.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Mysterious Terminal — Real Debian 12 Linux in your Browser",
    description:
      "True Debian 12 (Bookworm) i386 OS powered by v86 WebAssembly, xterm.js, OPFS offline cache & Wisp relay. Open source.",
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
    title: "Mysterious Terminal",
    statusBarStyle: "black-translucent",
  },
  keywords: [
    "Debian 12",
    "Debian Bookworm",
    "Linux in browser",
    "Linux navigateur",
    "v86",
    "WebAssembly",
    "xterm.js",
    "OPFS",
    "PWA offline Linux",
    "TP Linux",
    "terminal open source",
  ],
};

export const viewport: Viewport = {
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
          <PwaProvider>{children}</PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
