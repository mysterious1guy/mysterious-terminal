"use client";

import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";

const TerminalWorkspaceClient = dynamic(
  () => import("./TerminalWorkspaceClient"),
  {
    ssr: false,
    loading: () => (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-[#0c0c0c] text-neutral-200 gap-3 font-terminal">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
        <p className="text-sm">Chargement du moteur WebAssembly v86 &amp; xterm.js...</p>
      </div>
    ),
  }
);

export function TerminalDynamicLoader() {
  return <TerminalWorkspaceClient />;
}
