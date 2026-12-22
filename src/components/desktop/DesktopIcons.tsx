"use client";

import React from "react";

/**
 * Icône Dock "Fichiers" (dossier bleu ciel style WhiteSur / macOS sur Debian)
 */
export function DockFilesIcon({ className = "w-11 h-11" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="dockFolderBack" x1="8" y1="10" x2="56" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3ba8f5" />
          <stop offset="100%" stopColor="#1b74d1" />
        </linearGradient>
        <linearGradient id="dockFolderFront" x1="8" y1="18" x2="56" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6ed0ff" />
          <stop offset="100%" stopColor="#2ea1f2" />
        </linearGradient>
      </defs>
      <path
        d="M8 16C8 12.6863 10.6863 10 14 10H24.6C26.4 10 28.1 10.8 29.2 12.2L31.6 15.2C32.3 16.1 33.4 16.6 34.6 16.6H50C53.3137 16.6 56 19.2863 56 22.6V48C56 51.3137 53.3137 54 50 54H14C10.6863 54 8 51.3137 8 48V16Z"
        fill="url(#dockFolderBack)"
      />
      <rect
        x="6"
        y="19"
        width="52"
        height="36"
        rx="7"
        fill="url(#dockFolderFront)"
      />
      <rect
        x="6.5"
        y="19.5"
        width="51"
        height="35"
        rx="6.5"
        stroke="white"
        strokeOpacity="0.28"
      />
    </svg>
  );
}

/**
 * Icône Dock "Terminal" (carré sombre arrondi avec prompt `>_` blanc, style GNOME personnalisé)
 */
export function DockTerminalIcon({ className = "w-11 h-11" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="dockTermBg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3c424c" />
          <stop offset="100%" stopColor="#1b1f26" />
        </linearGradient>
      </defs>
      <rect
        x="6"
        y="6"
        width="52"
        height="52"
        rx="13"
        fill="url(#dockTermBg)"
        stroke="white"
        strokeOpacity="0.18"
        strokeWidth="1.5"
      />
      <rect
        x="10"
        y="10"
        width="44"
        height="44"
        rx="9"
        fill="#13171e"
        fillOpacity="0.82"
      />
      <path
        d="M19 23L28 30.5L19 38"
        stroke="#f8fafc"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M31 38H44"
        stroke="#60d5ff"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Icône Dock "Paramètres" (engrenage métallique sombre arrondi, style GNOME/WhiteSur)
 */
export function DockSettingsIcon({ className = "w-11 h-11" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="dockSetBg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#64748b" />
          <stop offset="50%" stopColor="#334155" />
          <stop offset="100%" stopColor="#1e293b" />
        </linearGradient>
        <linearGradient id="dockSetGear" x1="18" y1="16" x2="46" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8fafc" />
          <stop offset="100%" stopColor="#cbd5e1" />
        </linearGradient>
      </defs>
      <rect
        x="6"
        y="6"
        width="52"
        height="52"
        rx="13"
        fill="url(#dockSetBg)"
        stroke="white"
        strokeOpacity="0.22"
        strokeWidth="1.5"
      />
      <circle cx="32" cy="32" r="20" fill="#0f172a" fillOpacity="0.45" />
      <path
        d="M35.2 15.6L36.5 19.7C37.8 20.2 39 20.9 40.1 21.8L44.2 20.5L47.4 26L44.1 28.8C44.3 29.9 44.4 30.9 44.4 32C44.4 33.1 44.3 34.1 44.1 35.2L47.4 38L44.2 43.5L40.1 42.2C39 43.1 37.8 43.8 36.5 44.3L35.2 48.4H28.8L27.5 44.3C26.2 43.8 25 43.1 23.9 42.2L19.8 43.5L16.6 38L19.9 35.2C19.7 34.1 19.6 33.1 19.6 32C19.6 30.9 19.7 29.9 19.9 28.8L16.6 26L19.8 20.5L23.9 21.8C25 20.9 26.2 20.2 27.5 19.7L28.8 15.6H35.2Z"
        fill="url(#dockSetGear)"
      />
      <circle cx="32" cy="32" r="6.2" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.4" />
    </svg>
  );
}

/**
 * Icône de dossier bleu ciel dans le gestionnaire de fichiers,
 * avec glyphe intégré pour les dossiers XDG français (Bureau, Documents, Images, etc.)
 */
export function DebianFolderIcon({
  name,
  className = "w-16 h-14",
}: {
  name: string;
  className?: string;
}) {
  const normalized = name.toLowerCase();

  let glyph: React.ReactNode = null;
  if (normalized === "bureau" || normalized === "desktop") {
    glyph = (
      <g stroke="#1b74b8" strokeOpacity="0.55" strokeWidth="2.2" fill="none">
        <rect x="21" y="27" width="22" height="15" rx="2.5" />
        <path d="M25 38H39" strokeLinecap="round" />
      </g>
    );
  } else if (normalized === "documents") {
    glyph = (
      <g stroke="#1b74b8" strokeOpacity="0.55" strokeWidth="2.1" fill="none">
        <path d="M25 25H35L40 30V43H25V25Z" strokeLinejoin="round" />
        <path d="M35 25V30H40" strokeLinejoin="round" />
      </g>
    );
  } else if (normalized === "images" || normalized === "pictures") {
    glyph = (
      <g stroke="#1b74b8" strokeOpacity="0.55" strokeWidth="2.1" fill="none">
        <rect x="21" y="26" width="22" height="16" rx="2.5" />
        <circle cx="27" cy="31.5" r="1.6" fill="#1b74b8" fillOpacity="0.55" stroke="none" />
        <path d="M22 39L28 34L32.5 38L36 35L42 40" strokeLinejoin="round" />
      </g>
    );
  } else if (normalized === "modèles" || normalized === "modeles" || normalized === "templates") {
    glyph = (
      <g stroke="#1b74b8" strokeOpacity="0.55" strokeWidth="2.2" strokeLinecap="round" fill="none">
        <path d="M32 25L25 42" />
        <path d="M32 25L39 42" />
        <path d="M24 37H40" />
      </g>
    );
  } else if (normalized === "musique" || normalized === "music") {
    glyph = (
      <g stroke="#1b74b8" strokeOpacity="0.55" strokeWidth="2.1" fill="none">
        <path d="M28 40V28L39 26V38" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="25.5" cy="40" r="2.5" fill="#1b74b8" fillOpacity="0.55" stroke="none" />
        <circle cx="36.5" cy="38" r="2.5" fill="#1b74b8" fillOpacity="0.55" stroke="none" />
      </g>
    );
  } else if (normalized === "public") {
    glyph = (
      <g fill="#1b74b8" fillOpacity="0.5">
        <circle cx="32" cy="29.5" r="2.6" />
        <path d="M27.5 41V36.5C27.5 34.5 29.2 33.5 32 33.5C34.8 33.5 36.5 34.5 36.5 36.5V41H27.5Z" />
        <circle cx="24" cy="31" r="2" />
        <path d="M20.8 41V37.2C20.8 35.8 22 35 24 35C25.2 35 26.2 35.4 26.7 36.2V41H20.8Z" />
        <circle cx="40" cy="31" r="2" />
        <path d="M37.3 41V36.2C37.8 35.4 38.8 35 40 35C42 35 43.2 35.8 43.2 37.2V41H37.3Z" />
      </g>
    );
  } else if (normalized === "téléchargements" || normalized === "telechargements" || normalized === "downloads") {
    glyph = (
      <g stroke="#1b74b8" strokeOpacity="0.55" strokeWidth="2.1" fill="none">
        <circle cx="32" cy="34" r="8.5" />
        <path d="M32 29.5V38.5M28.5 35L32 38.5L35.5 35" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  } else if (normalized === "vidéos" || normalized === "videos") {
    glyph = (
      <g stroke="#1b74b8" strokeOpacity="0.55" strokeWidth="2.1" fill="none">
        <rect x="21" y="26" width="22" height="16" rx="2.5" />
        <path d="M26 26V42M38 26V42M21 31H26M21 37H26M38 31H43M38 37H43" />
      </g>
    );
  }

  return (
    <svg
      viewBox="0 0 64 56"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="fBack" x1="8" y1="6" x2="56" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3daaf8" />
          <stop offset="100%" stopColor="#1e80da" />
        </linearGradient>
        <linearGradient id="fFront" x1="8" y1="14" x2="56" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6bcfff" />
          <stop offset="100%" stopColor="#42b3f8" />
        </linearGradient>
      </defs>
      <path
        d="M7 12C7 8.68629 9.68629 6 13 6H23.2C25 6 26.6 6.8 27.7 8.2L30 11C30.7 11.9 31.8 12.4 33 12.4H51C54.3137 12.4 57 15.0863 57 18.4V44C57 47.3137 54.3137 50 51 50H13C9.68629 50 7 47.3137 7 44V12Z"
        fill="url(#fBack)"
      />
      <rect x="5" y="15" width="54" height="36" rx="6.5" fill="url(#fFront)" />
      <rect
        x="5.5"
        y="15.5"
        width="53"
        height="35"
        rx="6"
        stroke="white"
        strokeOpacity="0.22"
      />
      {glyph}
    </svg>
  );
}

/**
 * Icône de fichier typée par extension pour le gestionnaire de fichiers
 */
export function DebianFileIcon({
  name,
  className = "w-14 h-14",
}: {
  name: string;
  className?: string;
}) {
  const ext = name.includes(".") ? name.split(".").pop()?.toLowerCase() ?? "" : "";

  let badge = ext ? ext.slice(0, 4).toUpperCase() : "TXT";
  let accent = "#64748b";
  if (["c", "h", "cpp", "hpp", "rs", "go"].includes(ext)) accent = "#38bdf8";
  else if (["py", "sh", "bash"].includes(ext)) accent = "#34d399";
  else if (["js", "ts", "jsx", "tsx", "json"].includes(ext)) accent = "#fbbf24";
  else if (["md", "txt", "log", "conf"].includes(ext)) accent = "#94a3b8";
  else if (["zip", "tar", "gz", "xz", "deb"].includes(ext)) accent = "#f472b6";
  else if (["png", "jpg", "jpeg", "svg", "webp"].includes(ext)) accent = "#a78bfa";
  else if (!ext) badge = "FILE";

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M15 8C15 5.79086 16.7909 4 19 4H39L51 16V56C51 58.2091 49.2091 60 47 60H19C16.7909 60 15 58.2091 15 56V8Z"
        fill="#242936"
        stroke="#475569"
        strokeWidth="1.5"
      />
      <path d="M39 4V14C39 15.1046 39.8954 16 41 16H51" fill="#334155" />
      <rect x="21" y="25" width="22" height="2.6" rx="1.3" fill="#475569" />
      <rect x="21" y="31" width="17" height="2.6" rx="1.3" fill="#475569" />
      <rect x="19" y="40" width="28" height="12" rx="3.5" fill={accent} />
      <text
        x="33"
        y="48.5"
        textAnchor="middle"
        fill="#0b1120"
        fontSize="8.5"
        fontWeight="700"
        fontFamily="monospace"
      >
        {badge}
      </text>
    </svg>
  );
}
