import { ImageResponse } from "next/og";

export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";
export const alt =
  "Mysterious Terminal — True Debian 12 (Bookworm) Linux in your browser via v86 WebAssembly";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(135deg, #070709 0%, #14090c 55%, #0a1d42 100%)",
          color: "#f8f5f5",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              width: "56px",
              height: "56px",
              borderRadius: "14px",
              background: "#dc2626",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "28px",
              fontWeight: 800,
              color: "#ffffff",
            }}
          >
            &gt;_
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: "28px", fontWeight: 800 }}>
              Mysterious Terminal
            </span>
            <span style={{ fontSize: "16px", color: "#cbd5e1" }}>
              mysterious-terminal.vercel.app · Open Source
            </span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div
            style={{
              fontSize: "52px",
              fontWeight: 800,
              lineHeight: 1.1,
              letterSpacing: "-0.02em",
            }}
          >
            True Debian 12 (Bookworm) Linux in your browser.
          </div>
          <div style={{ fontSize: "24px", color: "#e2b8be" }}>
            v86 WebAssembly · 100% Offline-first (OPFS / PWA) · Real apt, sudo &amp;
            shell
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "20px 26px",
            borderRadius: "14px",
            background: "#0c0c0c",
            border: "1px solid #3d1419",
            fontFamily: "monospace",
            fontSize: "22px",
          }}
        >
          <div style={{ display: "flex", gap: "6px" }}>
            <span style={{ color: "#8ae234", fontWeight: 700 }}>
              etudiant@debian-lab
            </span>
            <span style={{ color: "#e5e5e5" }}>:</span>
            <span style={{ color: "#729fcf", fontWeight: 700 }}>~</span>
            <span style={{ color: "#e5e5e5" }}>
              $ sudo apt update &amp;&amp; sudo apt install gcc python3 git
            </span>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    }
  );
}
