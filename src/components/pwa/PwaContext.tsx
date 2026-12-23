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

    // Enregistrement du Service Worker Offline-First avec détection proactive des mises à jour
    let cleanupSw: (() => void) | undefined;
    if ("serviceWorker" in navigator) {
      const hadControllerAtStart = Boolean(navigator.serviceWorker.controller);
      let activeRegistration: ServiceWorkerRegistration | null = null;

      const triggerUpdateCheck = () => {
        if (activeRegistration && navigator.onLine) {
          void activeRegistration.update().catch(() => undefined);
        }
      };

      const handleControllerChange = () => {
        // Ne prévient que si une version tournait déjà (pas lors de la 1re installation)
        if (hadControllerAtStart) {
          setUpdateAvailable(true);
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
      const intervalId = window.setInterval(triggerUpdateCheck, 15 * 60 * 1000);

      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((registration) => {
          activeRegistration = registration;
          setSwRegistered(true);

          if (registration.waiting) {
            waitingWorkerRef.current = registration.waiting;
            if (hadControllerAtStart) {
              setUpdateAvailable(true);
            } else {
              registration.waiting.postMessage({ type: "SKIP_WAITING" });
            }
          }

          registration.addEventListener("updatefound", () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (
                installing.state === "installed" &&
                navigator.serviceWorker.controller
              ) {
                waitingWorkerRef.current = installing;
                setUpdateAvailable(true);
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
