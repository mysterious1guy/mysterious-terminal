"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DesktopWindowProps {
  id: string;
  title: string;
  open: boolean;
  minimized: boolean;
  maximized: boolean;
  hideChrome?: boolean;
  keepMountedWhenClosed?: boolean;
  zIndex: number;
  isFocused: boolean;
  initialBounds: WindowBounds;
  minWidth?: number;
  minHeight?: number;
  titlebarCenter?: React.ReactNode;
  titlebarRight?: React.ReactNode;
  bodyClassName?: string;
  appearance?: "dark" | "light";
  mobileDockClearance?: boolean;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onBoundsChange?: () => void;
  children: React.ReactNode;
}

export function DesktopWindow({
  title,
  open,
  minimized,
  maximized,
  hideChrome = false,
  keepMountedWhenClosed = false,
  zIndex,
  isFocused,
  initialBounds,
  minWidth = 380,
  minHeight = 280,
  titlebarCenter,
  titlebarRight,
  bodyClassName = "",
  appearance = "dark",
  mobileDockClearance = false,
  onFocus,
  onClose,
  onMinimize,
  onToggleMaximize,
  onBoundsChange,
  children,
}: DesktopWindowProps) {
  const [bounds, setBounds] = useState<WindowBounds>(initialBounds);
  const [isMobileScreen, setIsMobileScreen] = useState(false);
  const windowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const checkMobileAndClamp = () => {
      const mobile = window.innerWidth < 768;
      setIsMobileScreen(mobile);
      if (!mobile) {
        const parent = windowRef.current?.parentElement;
        const maxW = Math.max(minWidth, (parent?.clientWidth ?? window.innerWidth) - 24);
        const maxH = Math.max(minHeight, (parent?.clientHeight ?? window.innerHeight) - 88);
        setBounds((prev) => {
          const width = Math.min(prev.width, maxW);
          const height = Math.min(prev.height, maxH);
          const x = Math.max(8, Math.min(prev.x, Math.max(8, (parent?.clientWidth ?? window.innerWidth) - width - 8)));
          const y = Math.max(8, Math.min(prev.y, Math.max(8, (parent?.clientHeight ?? window.innerHeight) - height - 76)));
          if (x === prev.x && y === prev.y && width === prev.width && height === prev.height) {
            return prev;
          }
          return { x, y, width, height };
        });
      }
    };
    checkMobileAndClamp();
    window.addEventListener("resize", checkMobileAndClamp);
    return () => window.removeEventListener("resize", checkMobileAndClamp);
  }, [minHeight, minWidth]);
  const dragStateRef = useRef<{
    mode: "drag" | "resize";
    startX: number;
    startY: number;
    origin: WindowBounds;
  } | null>(null);

  // Recalcule la géométrie enfant (xterm.fit) APRÈS la fin de l'animation scale-95 -> scale-100 (150ms)
  useEffect(() => {
    if (!open || minimized) return;
    const t1 = window.setTimeout(() => {
      onBoundsChange?.();
    }, 60);
    const t2 = window.setTimeout(() => {
      onBoundsChange?.();
    }, 220);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isMobileScreen, maximized, minimized, mobileDockClearance, open, onBoundsChange]);

  const handlePointerDownDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (maximized) return;
      if ((e.target as HTMLElement).closest("button, input, a, select")) {
        return;
      }
      e.preventDefault();
      onFocus();
      dragStateRef.current = {
        mode: "drag",
        startX: e.clientX,
        startY: e.clientY,
        origin: { ...bounds },
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [bounds, maximized, onFocus]
  );

  const handlePointerDownResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (maximized) return;
      e.preventDefault();
      e.stopPropagation();
      onFocus();
      dragStateRef.current = {
        mode: "resize",
        startX: e.clientX,
        startY: e.clientY,
        origin: { ...bounds },
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [bounds, maximized, onFocus]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const state = dragStateRef.current;
      if (!state) return;

      const parent = windowRef.current?.parentElement;
      const parentWidth = parent ? parent.clientWidth : window.innerWidth;
      const parentHeight = parent ? parent.clientHeight : window.innerHeight;

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;

      if (state.mode === "drag") {
        const nextX = Math.max(
          -state.origin.width + 120,
          Math.min(parentWidth - 120, state.origin.x + dx)
        );
        const nextY = Math.max(
          0,
          Math.min(parentHeight - 56, state.origin.y + dy)
        );
        setBounds((prev) => ({ ...prev, x: nextX, y: nextY }));
      } else {
        const nextWidth = Math.max(
          minWidth,
          Math.min(parentWidth - state.origin.x, state.origin.width + dx)
        );
        const nextHeight = Math.max(
          minHeight,
          Math.min(parentHeight - state.origin.y, state.origin.height + dy)
        );
        setBounds((prev) => ({
          ...prev,
          width: nextWidth,
          height: nextHeight,
        }));
        onBoundsChange?.();
      }
    },
    [minHeight, minWidth, onBoundsChange]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragStateRef.current) return;
      const wasResize = dragStateRef.current.mode === "resize";
      dragStateRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer already released
      }
      if (wasResize) {
        onBoundsChange?.();
      }
    },
    [onBoundsChange]
  );

  if (!open && !keepMountedWhenClosed) return null;

  const isHidden = !open || minimized;
  const effectiveMaximized = hideChrome || maximized || isMobileScreen;

  const containerStyle: React.CSSProperties = effectiveMaximized
    ? {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: isMobileScreen && mobileDockClearance && !hideChrome ? 76 : 0,
        zIndex,
      }
    : {
        position: "absolute",
        left: `${bounds.x}px`,
        top: `${bounds.y}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        maxWidth: "calc(100% - 12px)",
        maxHeight: "calc(100% - 12px)",
        zIndex,
      };

  const isLight = appearance === "light";

  return (
    <div
      ref={windowRef}
      style={containerStyle}
      onMouseDown={onFocus}
      className={`flex flex-col overflow-hidden transition-[opacity,transform,box-shadow,background-color] duration-150 ${
        effectiveMaximized
          ? "rounded-none border-0"
          : isLight
            ? "rounded-xl border border-slate-300/90 shadow-[0_24px_65px_rgba(15,23,42,0.32)]"
            : "rounded-xl border border-white/15 shadow-[0_24px_65px_rgba(0,0,0,0.62)]"
      } ${
        isHidden
          ? "opacity-0 scale-95 pointer-events-none select-none"
          : "opacity-100 scale-100"
      } ${
        isFocused && !effectiveMaximized ? "ring-1 ring-sky-400/45" : ""
      } ${isLight ? "bg-[#f8fafc]" : "bg-[#181b22]"}`}
    >
      {/* Barre de titre style Debian personnalisé / macOS (Sombre ou Clair) */}
      {!hideChrome && (
      <div
        onPointerDown={handlePointerDownDrag}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={onToggleMaximize}
        className={`h-10 shrink-0 px-3 flex items-center justify-between gap-2 select-none border-b ${
          isLight
            ? isFocused
              ? "bg-[#e8eef7] border-slate-300/90 text-slate-800"
              : "bg-[#f1f5f9] border-slate-200 text-slate-600"
            : isFocused
              ? "bg-[#252932] border-white/10"
              : "bg-[#1e2129] border-white/10"
        } ${effectiveMaximized ? "cursor-default" : "cursor-grab active:cursor-grabbing"}`}
      >
        {/* Feux tricolores (fermer / minimiser / plein écran) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            className="w-3.5 h-3.5 rounded-full bg-[#ff5f56] hover:brightness-110 transition-all border border-black/25 cursor-pointer"
            title="Fermer la fenêtre (réouvrable dans le Dock)"
            aria-label="Fermer la fenêtre"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMinimize();
            }}
            className="w-3.5 h-3.5 rounded-full bg-[#ffbd2e] hover:brightness-110 transition-all border border-black/25 cursor-pointer"
            title="Réduire dans le Dock"
            aria-label="Réduire la fenêtre"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMaximize();
            }}
            className="w-3.5 h-3.5 rounded-full bg-[#27c93f] hover:brightness-110 transition-all border border-black/25 cursor-pointer"
            title={maximized ? "Passer en fenêtre flottante" : "Mettre en plein écran"}
            aria-label={maximized ? "Fenêtre flottante" : "Plein écran"}
          />
        </div>

        {/* Centre barre de titre */}
        <div className="flex-1 min-w-0 flex items-center justify-center px-2">
          {titlebarCenter ?? (
            <span className="text-xs font-medium text-neutral-200 truncate">
              {title}
            </span>
          )}
        </div>

        {/* Actions droites barre de titre */}
        <div className="flex items-center gap-1 shrink-0">{titlebarRight}</div>
      </div>
      )}

      {/* Corps de fenêtre */}
      <div className={`relative flex-1 min-h-0 flex flex-col overflow-hidden ${bodyClassName}`}>
        {children}
      </div>

      {/* Poignée de redimensionnement bas-droite (mode flottant) */}
      {!effectiveMaximized && (
        <div
          onPointerDown={handlePointerDownResize}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-30 group"
          title="Redimensionner la fenêtre"
        >
          <svg
            viewBox="0 0 12 12"
            className={`w-3 h-3 absolute bottom-1 right-1 group-hover:text-sky-500 transition-colors ${
              isLight ? "text-slate-400" : "text-white/30"
            }`}
            fill="none"
          >
            <path d="M10 2L2 10M10 6L6 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </div>
      )}
    </div>
  );
}
