"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { opfsStorage } from "@/lib/storage/opfs-storage";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface PwaContextValue {
  isOnline: boolean;
  swRegistered: boolean;
  storagePersisted: boolean;
  hasCachedImage: boolean;
  isOfflineReady: boolean;
  canInstallPwa: boolean;
  isStandalonePwa: boolean;
  updateAvailable: boolean;
  applyUpdate: () => void;
  dismissUpdate: () => void;
  promptInstallPwa: () => Promise<boolean>;
  refreshOfflineReadiness: () => Promise<void>;
  registerBeforeReloadHook: (hook: () => Promise<void>) => () => void;
}

const PwaContext = createContext<PwaContextValue | null>(null);

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState(true);
  const [swRegistered, setSwRegistered] = useState(false);
  const [storagePersisted, setStoragePersisted] = useState(false);
  const [hasCachedImage, setHasCachedImage] = useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const beforeReloadHooksRef = useRef<Set<() => Promise<void>>>(new Set());

  const registerBeforeReloadHook = useCallback((hook: () => Promise<void>) => {
    beforeReloadHooksRef.current.add(hook);
    return () => {
      beforeReloadHooksRef.current.delete(hook);
    };
  }, []);

  const refreshOfflineReadiness = useCallback(async () => {
    const [cached, persisted] = await Promise.all([
      opfsStorage.hasCachedDiskImage(),
      navigator.storage?.persisted
        ? navigator.storage.persisted().catch(() => false)
        : Promise.resolve(false),
    ]);
    setHasCachedImage(cached);
    setStoragePersisted(persisted);
  }, []);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    setIsStandalonePwa(
      window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as Navigator & { standalone?: boolean })
          .standalone === true
    );

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalonePwa(true);
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    // Demande de persistance OPFS contre la purge automatique du navigateur
    void opfsStorage.requestPersistence().then((granted) => {
      setStoragePersisted(granted);
    });
    void refreshOfflineReadiness();

    // Enregistrement du Service Worker Offline-First avec MISE À JOUR FORCÉE automatique
    let cleanupSw: (() => void) | undefined;
    if ("serviceWorker" in navigator) {
      const hadControllerAtStart = Boolean(navigator.serviceWorker.controller);
      let activeRegistration: ServiceWorkerRegistration | null = null;
      let reloading = false;

      const forceReloadOnce = () => {
        if (reloading) return;
        const guardKey = "mt_forced_sw_reload_at";
        try {
          const last = Number(window.sessionStorage.getItem(guardKey) || "0");
          if (Date.now() - last < 15_000) return;
          window.sessionStorage.setItem(guardKey, String(Date.now()));
        } catch {
          // Ignore sessionStorage errors
        }
        reloading = true;
        // Sauvegarde d'urgence de la session et de /home avant le rechargement forcé (max 6s)
        const hooks = Array.from(beforeReloadHooksRef.current);
        if (hooks.length > 0) {
          const saveAll = Promise.allSettled(hooks.map((fn) => fn()));
          const timeout = new Promise<void>((resolve) =>
            window.setTimeout(resolve, 6_000)
          );
          void Promise.race([saveAll, timeout]).finally(() => {
            window.location.reload();
          });
        } else {
          window.location.reload();
        }
      };

      const activateWaitingWorker = (worker: ServiceWorker | null) => {
        if (!worker) return;
        waitingWorkerRef.current = worker;
        worker.postMessage({ type: "SKIP_WAITING" });
      };

      const triggerUpdateCheck = () => {
        if (activeRegistration && navigator.onLine) {
          void activeRegistration.update().catch(() => undefined);
        }
      };

      const handleControllerChange = () => {
        if (hadControllerAtStart) {
          setUpdateAvailable(true);
          forceReloadOnce();
        }
      };

      const handleVisibilityChange = () => {
        if (document.visibilityState === "visible") {
          triggerUpdateCheck();
        }
      };

      navigator.serviceWorker.addEventListener(
        "controllerchange",
        handleControllerChange
      );
      window.addEventListener("online", triggerUpdateCheck);
      document.addEventListener("visibilitychange", handleVisibilityChange);
      const intervalId = window.setInterval(triggerUpdateCheck, 2 * 60 * 1000);

      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((registration) => {
          activeRegistration = registration;
          setSwRegistered(true);

          if (registration.waiting) {
            activateWaitingWorker(registration.waiting);
          }

          registration.addEventListener("updatefound", () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (
                installing.state === "installed" &&
                navigator.serviceWorker.controller
              ) {
                activateWaitingWorker(installing);
              }
            });
          });

          triggerUpdateCheck();
        })
        .catch(() => {
          setSwRegistered(false);
        });

      cleanupSw = () => {
        window.clearInterval(intervalId);
        navigator.serviceWorker.removeEventListener(
          "controllerchange",
          handleControllerChange
        );
        window.removeEventListener("online", triggerUpdateCheck);
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      };
    }

    return () => {
      cleanupSw?.();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, [refreshOfflineReadiness]);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      waiting.postMessage({ type: "SKIP_WAITING" });
    }
    window.location.reload();
  }, []);

  const dismissUpdate = useCallback(() => {
    setUpdateAvailable(false);
  }, []);

  const promptInstallPwa = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const value = useMemo<PwaContextValue>(
    () => ({
      isOnline,
      swRegistered,
      storagePersisted,
      hasCachedImage,
      isOfflineReady: swRegistered && hasCachedImage,
      canInstallPwa: deferredPrompt !== null && !isStandalonePwa,
      isStandalonePwa,
      updateAvailable,
      applyUpdate,
      dismissUpdate,
      promptInstallPwa,
      refreshOfflineReadiness,
      registerBeforeReloadHook,
    }),
    [
      isOnline,
      swRegistered,
      storagePersisted,
      hasCachedImage,
      deferredPrompt,
      isStandalonePwa,
      updateAvailable,
      applyUpdate,
      dismissUpdate,
      promptInstallPwa,
      refreshOfflineReadiness,
      registerBeforeReloadHook,
    ]
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}

export function usePwa(): PwaContextValue {
  const ctx = useContext(PwaContext);
  if (!ctx) {
    throw new Error("usePwa doit être utilisé dans <PwaProvider>.");
  }
  return ctx;
}
