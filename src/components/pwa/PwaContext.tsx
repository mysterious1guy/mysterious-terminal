"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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

    // Enregistrement du Service Worker Offline-First
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .then((registration) => {
          setSwRegistered(true);
          if (registration.waiting) {
            registration.waiting.postMessage({ type: "SKIP_WAITING" });
          }
        })
        .catch(() => {
          setSwRegistered(false);
        });
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, [refreshOfflineReadiness]);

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
