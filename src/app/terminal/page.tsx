import type { Metadata } from "next";
import { TerminalDynamicLoader } from "@/components/terminal/TerminalDynamicLoader";

export const metadata: Metadata = {
  title: "Terminal Debian",
  description:
    "Console interactive Linux Debian exécutée à 100% dans votre navigateur via v86 WebAssembly et xterm.js.",
};

export default function TerminalPage() {
  return <TerminalDynamicLoader />;
}
