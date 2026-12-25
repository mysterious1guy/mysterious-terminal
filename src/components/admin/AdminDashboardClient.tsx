"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  Bug,
  Check,
  CheckCheck,
  Download,
  Globe,
  Laptop,
  Lightbulb,
  Loader2,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Shield,
  Smartphone,
  Sparkles,
  Star,
  Tablet,
  Trash2,
  Users,
} from "lucide-react";
import { ADMIN_API_URL } from "@/lib/config";
import { ThemeToggleButton } from "@/components/theme/ThemeToggleButton";

interface PresenceSessionRow {
  session_id: string;
  first_seen_at: number;
  last_seen_at: number;
  page: string;
  device_type: string;
  os: string;
  browser: string;
  screen: string;
  is_pwa: number;
  country: string;
  city: string;
  vm_username: string;
  vm_hostname: string;
  vm_status: string;
}

interface FeedbackRow {
  id: number;
  created_at: number;
  author: string;
  category: "improvement" | "bug" | "feature" | "other";
  rating: number | null;
  message: string;
  page: string;
  device_type: string;
  os: string;
  browser: string;
  screen: string;
  country: string;
  city: string;
  status: "new" | "read" | "resolved";
}

interface CountBucket {
  label: string;
  count: number;
}

interface AdminDashboardData {
  serverTime: number;
  onlineNow: PresenceSessionRow[];
  recentSessions: PresenceSessionRow[];
  feedback: FeedbackRow[];
  stats: {
    onlineCount: number;
    todayUniqueSessions: number;
    totalSessions: number;
    totalFeedback: number;
    unreadFeedback: number;
    byDevice: CountBucket[];
    byOs: CountBucket[];
    byBrowser: CountBucket[];
    byCountry: CountBucket[];
  };
}

const TOKEN_STORAGE_KEY = "mt_admin_bearer_token";
const POLL_INTERVAL_MS = 5_000;

function formatRelativeAgo(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (diffSec < 5) return "à l'instant";
  if (diffSec < 60) return `il y a ${diffSec} s`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `il y a ${diffMin} min`;
  const diffH = Math.round(diffMin / 60);
  return `il y a ${diffH} h`;
}

function formatDuration(startMs: number, endMs: number): string {
  const sec = Math.max(0, Math.round((endMs - startMs) / 1000));
  if (sec < 60) return `${sec} s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min} min ${rem > 0 ? `${rem} s` : ""}`.trim();
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString("fr-FR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function DeviceIcon({ type }: { type: string }) {
  if (type === "mobile") return <Smartphone className="w-4 h-4 text-sky-500" />;
  if (type === "tablet") return <Tablet className="w-4 h-4 text-purple-500" />;
  return <Laptop className="w-4 h-4 text-emerald-500" />;
}

function DeviceLabel(type: string): string {
  if (type === "mobile") return "Téléphone";
  if (type === "tablet") return "Tablette";
  return "Ordinateur";
}

function CategoryBadge({ category }: { category: FeedbackRow["category"] }) {
  if (category === "bug") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-500/15 text-red-500">
        <Bug className="w-3 h-3" />
        Bug / Erreur
      </span>
    );
  }
  if (category === "feature") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-500">
        <Lightbulb className="w-3 h-3" />
        Idée
      </span>
    );
  }
  if (category === "improvement") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/15 text-sky-500">
        <Sparkles className="w-3 h-3" />
        Amélioration
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-neutral-500/15 text-[var(--text-secondary)]">
      <MessageSquare className="w-3 h-3" />
      Autre
    </span>
  );
}

function BucketCard({
  title,
  buckets,
}: {
  title: string;
  buckets: CountBucket[];
}) {
  const total = buckets.reduce((acc, b) => acc + b.count, 0) || 1;
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-2.5">
      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
        {title}
      </h3>
      {buckets.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)]">Aucune donnée</p>
      ) : (
        <div className="space-y-2">
          {buckets.slice(0, 6).map((item) => {
            const pct = Math.round((item.count / total) * 100);
            const label =
              item.label === "mobile"
                ? "Téléphone"
                : item.label === "tablet"
                  ? "Tablette"
                  : item.label === "desktop"
                    ? "Ordinateur"
                    : item.label;
            return (
              <div key={item.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium truncate">{label}</span>
                  <span className="font-terminal text-[var(--text-muted)]">
                    {item.count} ({pct}%)
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-primary)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent-primary)] rounded-full transition-all"
                    style={{ width: `${Math.max(4, pct)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AdminDashboardClient() {
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [activeTab, setActiveTab] = useState<"live" | "feedback">("live");
  const [showRecent24h, setShowRecent24h] = useState(false);

  // Filtres commentaires
  const [catFilter, setCatFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [busyCommentId, setBusyCommentId] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
      if (saved) setToken(saved);
    } catch {
      // Ignore
    }
  }, []);

  const handleLogout = useCallback(() => {
    setToken(null);
    setData(null);
    try {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }, []);

  const fetchDashboard = useCallback(
    async (silent = false) => {
      if (!token) return;
      if (!silent) setLoading(true);
      try {
        const res = await fetch(`${ADMIN_API_URL}/api/admin/dashboard`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (res.status === 401) {
          handleLogout();
          setLoginError("Session expirée. Reconnectez-vous.");
          return;
        }
        const json = (await res.json()) as AdminDashboardData & {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          setFetchError(json.error || "Erreur de chargement du tableau de bord.");
          return;
        }
        setFetchError(null);
        setData(json);
      } catch {
        setFetchError("Impossible de joindre l'API Admin Cloudflare.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [handleLogout, token]
  );

  useEffect(() => {
    if (!token) return;
    void fetchDashboard(false);
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchDashboard(true);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchDashboard, token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginBusy(true);
    try {
      const res = await fetch(`${ADMIN_API_URL}/api/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.token) {
        setLoginError(json.error || "Mot de passe incorrect.");
        return;
      }
      setToken(json.token);
      setPassword("");
      try {
        window.sessionStorage.setItem(TOKEN_STORAGE_KEY, json.token);
      } catch {
        // Ignore
      }
    } catch {
      setLoginError("Erreur réseau lors de la connexion.");
    } finally {
      setLoginBusy(false);
    }
  };

  const handleUpdateCommentStatus = async (
    id: number,
    nextStatus: FeedbackRow["status"]
  ) => {
    if (!token) return;
    setBusyCommentId(id);
    try {
      const res = await fetch(`${ADMIN_API_URL}/api/admin/feedback/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        await fetchDashboard(true);
      }
    } finally {
      setBusyCommentId(null);
    }
  };

  const handleDeleteComment = async (id: number) => {
    if (!token) return;
    setBusyCommentId(id);
    try {
      const res = await fetch(`${ADMIN_API_URL}/api/admin/feedback/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        await fetchDashboard(true);
      }
    } finally {
      setBusyCommentId(null);
    }
  };

  const handleExportFeedbackJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data.feedback, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `simple-vm-feedback-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const filteredFeedback = useMemo(() => {
    if (!data) return [];
    return data.feedback.filter((item) => {
      if (catFilter !== "all" && item.category !== catFilter) return false;
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      return true;
    });
  }, [catFilter, data, statusFilter]);

  // =========================================================================
  // ÉCRAN DE CONNEXION ADMIN
  // =========================================================================
  if (!token) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
        <header className="h-14 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="w-4 h-4" />
            Retour à SIMPLE VM
          </Link>
          <ThemeToggleButton compact />
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleLogin(e)}
            className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 shadow-xl space-y-5"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-contrast)] flex items-center justify-center">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-extrabold tracking-tight">
                  Espace Admin
                </h1>
                <p className="text-xs text-[var(--text-muted)]">
                  SIMPLE VM · Suivi temps réel &amp; retours
                </p>
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                <Lock className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                Mot de passe administrateur
              </span>
              <input
                type="password"
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3.5 py-2.5 text-sm font-terminal focus:outline-none focus:border-[var(--border-strong)]"
              />
            </label>

            {loginError && (
              <p className="text-xs text-red-500 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-contrast)] px-4 py-3 text-sm font-bold cursor-pointer"
            >
              {loginBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Shield className="w-4 h-4" />
              )}
              Accéder au tableau de bord
            </button>
          </form>
        </main>
      </div>
    );
  }

  // =========================================================================
  // TABLEAU DE BORD ADMIN TEMPS RÉEL
  // =========================================================================
  const sessionsToDisplay = showRecent24h
    ? data?.recentSessions ?? []
    : data?.onlineNow ?? [];
  const onlineIds = new Set((data?.onlineNow ?? []).map((s) => s.session_id));

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      {/* Barre supérieure */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Site</span>
            </Link>
            <span className="h-4 w-px bg-[var(--border-subtle)]" />
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[var(--accent-primary)]" />
              <span className="text-sm font-extrabold tracking-tight">
                SIMPLE VM Admin
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                {data?.stats.onlineCount ?? 0} en direct
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                autoRefresh
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
              }`}
              title="Rafraîchissement automatique toutes les 5 secondes"
            >
              {autoRefresh ? (
                <Pause className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {autoRefresh ? "Live (5 s)" : "En pause"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void fetchDashboard(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Actualiser</span>
            </button>

            <ThemeToggleButton compact />

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 text-red-500 hover:bg-red-500 hover:text-white px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
              title="Se déconnecter"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {fetchError && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-500">
            {fetchError}
          </div>
        )}

        {/* 4 cartes KPI */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>En direct maintenant</span>
              <Activity className="w-4 h-4 text-emerald-500" />
            </div>
            <p className="text-3xl font-extrabold font-terminal text-emerald-500">
              {data?.stats.onlineCount ?? 0}
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Actifs dans les 65 dernières secondes
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>Sessions (24h)</span>
              <Users className="w-4 h-4 text-[var(--accent-primary)]" />
            </div>
            <p className="text-3xl font-extrabold font-terminal">
              {data?.stats.todayUniqueSessions ?? 0}
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Total cumulé : {data?.stats.totalSessions ?? 0}
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>Commentaires</span>
              <MessageSquare className="w-4 h-4 text-sky-500" />
            </div>
            <div className="flex items-baseline gap-2">
              <p className="text-3xl font-extrabold font-terminal">
                {data?.stats.totalFeedback ?? 0}
              </p>
              {(data?.stats.unreadFeedback ?? 0) > 0 && (
                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-red-500/15 text-red-500">
                  {data?.stats.unreadFeedback} non lu(s)
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Bugs, idées &amp; améliorations
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>Pays détectés</span>
              <Globe className="w-4 h-4 text-amber-500" />
            </div>
            <p className="text-3xl font-extrabold font-terminal">
              {data?.stats.byCountry.length ?? 0}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {data?.stats.byCountry
                .slice(0, 4)
                .map((c) => `${c.label} (${c.count})`)
                .join(" · ") || "En attente"}
            </p>
          </div>
        </div>

        {/* Sélecteur d'onglets */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("live")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
                activeTab === "live"
                  ? "bg-[var(--accent-primary)] text-[var(--accent-contrast)]"
                  : "bg-[var(--bg-secondary)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              }`}
            >
              <Monitor className="w-4 h-4" />
              Utilisateurs &amp; Appareils ({data?.stats.onlineCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("feedback")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
                activeTab === "feedback"
                  ? "bg-[var(--accent-primary)] text-[var(--accent-contrast)]"
                  : "bg-[var(--bg-secondary)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              Commentaires ({data?.stats.totalFeedback ?? 0})
              {(data?.stats.unreadFeedback ?? 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-red-500 text-white">
                  {data?.stats.unreadFeedback}
                </span>
              )}
            </button>
          </div>

          {activeTab === "live" ? (
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setShowRecent24h(false)}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  !showRecent24h
                    ? "bg-emerald-500/15 text-emerald-500 border border-emerald-500/40"
                    : "bg-[var(--bg-secondary)] text-[var(--text-muted)] border border-[var(--border-subtle)]"
                }`}
              >
                En direct ({data?.onlineNow.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setShowRecent24h(true)}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  showRecent24h
                    ? "bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border border-[var(--accent-primary)]/40"
                    : "bg-[var(--bg-secondary)] text-[var(--text-muted)] border border-[var(--border-subtle)]"
                }`}
              >
                Historique 24h ({data?.recentSessions.length ?? 0})
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleExportFeedbackJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-3 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter JSON
            </button>
          )}
        </div>

        {/* ONGLET 1 : UTILISATEURS EN DIRECT & RÉPARTITIONS */}
        {activeTab === "live" && (
          <div className="space-y-6">
            {/* Tableau des sessions */}
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-3">Statut</th>
                      <th className="px-4 py-3">Appareil</th>
                      <th className="px-4 py-3">OS &amp; Navigateur</th>
                      <th className="px-4 py-3">Localisation</th>
                      <th className="px-4 py-3">Page / Machine VM</th>
                      <th className="px-4 py-3">Mode</th>
                      <th className="px-4 py-3">Activité</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {sessionsToDisplay.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-4 py-10 text-center text-[var(--text-muted)]"
                        >
                          {showRecent24h
                            ? "Aucune session enregistrée sur les dernières 24 heures."
                            : "Aucun visiteur connecté en ce moment (hors page Admin)."}
                        </td>
                      </tr>
                    ) : (
                      sessionsToDisplay.map((s) => {
                        const isLive = onlineIds.has(s.session_id);
                        return (
                          <tr
                            key={s.session_id}
                            className="hover:bg-[var(--bg-elevated)]/60 transition-colors"
                          >
                            <td className="px-4 py-3 whitespace-nowrap">
                              {isLive ? (
                                <span className="inline-flex items-center gap-1.5 text-emerald-500 font-bold">
                                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                                  En direct
                                </span>
                              ) : (
                                <span className="text-[var(--text-muted)]">
                                  Terminé
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <DeviceIcon type={s.device_type} />
                                <div>
                                  <span className="font-semibold block">
                                    {DeviceLabel(s.device_type)}
                                  </span>
                                  {s.screen && (
                                    <span className="text-[10px] font-terminal text-[var(--text-muted)]">
                                      {s.screen}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className="font-medium">{s.os}</span>
                              <span className="text-[var(--text-muted)]">
                                {" "}
                                · {s.browser}
                              </span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className="font-medium">
                                {s.city ? `${s.city}, ` : ""}
                                {s.country}
                              </span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap font-terminal">
                              <span className="px-2 py-0.5 rounded bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[11px]">
                                {s.page === "/terminal" ? "Terminal" : s.page}
                              </span>
                              {s.vm_username && (
                                <span className="ml-2 text-[11px] text-[var(--text-secondary)]">
                                  {s.vm_username}@{s.vm_hostname || "debian"}
                                  {s.vm_status ? ` (${s.vm_status})` : ""}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  s.is_pwa
                                    ? "bg-sky-500/15 text-sky-500"
                                    : "bg-neutral-500/15 text-[var(--text-muted)]"
                                }`}
                              >
                                {s.is_pwa ? "PWA installée" : "Navigateur"}
                              </span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-[var(--text-muted)]">
                              <div>
                                {formatRelativeAgo(
                                  s.last_seen_at,
                                  data?.serverTime || Date.now()
                                )}
                              </div>
                              <div className="text-[10px]">
                                Durée :{" "}
                                {formatDuration(s.first_seen_at, s.last_seen_at)}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Répartitions visuelles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <BucketCard
                title="Types d'appareils"
                buckets={data?.stats.byDevice ?? []}
              />
              <BucketCard
                title="Systèmes (OS)"
                buckets={data?.stats.byOs ?? []}
              />
              <BucketCard
                title="Navigateurs"
                buckets={data?.stats.byBrowser ?? []}
              />
              <BucketCard
                title="Pays"
                buckets={data?.stats.byCountry ?? []}
              />
            </div>
          </div>
        )}

        {/* ONGLET 2 : COMMENTAIRES & RETOURS UTILISATEURS */}
        {activeTab === "feedback" && (
          <div className="space-y-4">
            {/* Barre de filtres */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 font-medium"
              >
                <option value="all">Toutes les catégories</option>
                <option value="bug">Bug / Erreur</option>
                <option value="improvement">Amélioration</option>
                <option value="feature">Idée</option>
                <option value="other">Autre</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 font-medium"
              >
                <option value="all">Tous les statuts</option>
                <option value="new">Non lus</option>
                <option value="read">Lus</option>
                <option value="resolved">Résolus</option>
              </select>

              <span className="text-[var(--text-muted)] ml-auto">
                {filteredFeedback.length} commentaire(s) affiché(s)
              </span>
            </div>

            {filteredFeedback.length === 0 ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-10 text-center text-xs text-[var(--text-muted)]">
                Aucun commentaire ne correspond à ce filtre pour le moment.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredFeedback.map((fb) => (
                  <article
                    key={fb.id}
                    className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                      fb.status === "new"
                        ? "border-[var(--accent-primary)]/50 bg-[var(--bg-elevated)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-secondary)]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <CategoryBadge category={fb.category} />
                        {fb.status === "new" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-500/15 text-red-500">
                            Nouveau
                          </span>
                        )}
                        {fb.status === "resolved" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                            Résolu
                          </span>
                        )}
                      </div>

                      {fb.rating && (
                        <div className="flex items-center gap-0.5 shrink-0">
                          {[1, 2, 3, 4, 5].map((n) => (
                            <Star
                              key={n}
                              className={`w-3.5 h-3.5 ${
                                n <= fb.rating!
                                  ? "fill-amber-400 text-amber-400"
                                  : "text-[var(--text-muted)]/40"
                              }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                      {fb.message}
                    </p>

                    <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-[var(--text-secondary)]">
                          {fb.author} · {formatDateTime(fb.created_at)}
                        </div>
                        <div className="font-terminal text-[10px]">
                          {DeviceLabel(fb.device_type)} ({fb.os} · {fb.browser}
                          {fb.screen ? ` · ${fb.screen}` : ""}) ·{" "}
                          {fb.city ? `${fb.city}, ` : ""}
                          {fb.country} · {fb.page}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {fb.status === "new" && (
                          <button
                            type="button"
                            disabled={busyCommentId === fb.id}
                            onClick={() =>
                              void handleUpdateCommentStatus(fb.id, "read")
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] text-[11px] font-semibold cursor-pointer"
                            title="Marquer comme lu"
                          >
                            <Check className="w-3 h-3" />
                            Lu
                          </button>
                        )}
                        {fb.status !== "resolved" && (
                          <button
                            type="button"
                            disabled={busyCommentId === fb.id}
                            onClick={() =>
                              void handleUpdateCommentStatus(fb.id, "resolved")
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500 hover:text-white text-[11px] font-semibold transition-colors cursor-pointer"
                            title="Marquer comme résolu"
                          >
                            <CheckCheck className="w-3 h-3" />
                            Résolu
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyCommentId === fb.id}
                          onClick={() => void handleDeleteComment(fb.id)}
                          className="p-1.5 rounded-lg border border-red-500/30 text-red-500 hover:bg-red-500 hover:text-white transition-colors cursor-pointer"
                          title="Supprimer ce commentaire"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
