"use client";

import { useEffect, useState } from "react";
import {
  Bug,
  CheckCircle2,
  Lightbulb,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import {
  submitUserFeedback,
  type FeedbackCategory,
} from "@/lib/telemetry/client-telemetry";

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  defaultAuthor?: string;
  pagePath: string;
}

const CATEGORIES: Array<{
  id: FeedbackCategory;
  label: string;
  icon: typeof Sparkles;
}> = [
  { id: "improvement", label: "Amélioration", icon: Sparkles },
  { id: "bug", label: "Bug / Erreur", icon: Bug },
  { id: "feature", label: "Idée", icon: Lightbulb },
  { id: "other", label: "Autre", icon: MessageSquarePlus },
];

export function FeedbackModal({
  open,
  onClose,
  defaultAuthor = "",
  pagePath,
}: FeedbackModalProps) {
  const [category, setCategory] = useState<FeedbackCategory>("improvement");
  const [rating, setRating] = useState<number | null>(5);
  const [author, setAuthor] = useState(defaultAuthor);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      setSent(false);
      if (defaultAuthor && !author) {
        setAuthor(defaultAuthor);
      }
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") onClose();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }
  }, [author, defaultAuthor, onClose, open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (message.trim().length < 3) {
      setError("Écrivez au moins quelques mots pour nous aider.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await submitUserFeedback({
        author,
        category,
        rating,
        message,
        page: pagePath,
      });
      if (!res.ok) {
        setError(res.error || "Erreur lors de l'envoi.");
        return;
      }
      setSent(true);
      setMessage("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Envoyer un avis ou signaler un bug"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="w-4 h-4 text-[var(--accent-primary)]" />
            <h2 className="text-sm font-extrabold tracking-tight">
              Votre avis &amp; suggestions
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {sent ? (
          <div className="p-6 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold">Merci pour votre retour !</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Votre commentaire a bien été transmis à Mouhamed FALL pour
                améliorer SIMPLE VM.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-5 py-2.5 text-xs font-bold cursor-pointer"
            >
              Fermer
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
            {/* Catégories */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Type de retour
              </span>
              <div className="grid grid-cols-2 gap-2">
                {CATEGORIES.map((item) => {
                  const Icon = item.icon;
                  const active = category === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCategory(item.id)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-contrast)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Note rapide */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Expérience globale
              </span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setRating(n)}
                    className="p-0.5 cursor-pointer"
                    aria-label={`${n} étoile${n > 1 ? "s" : ""}`}
                  >
                    <Star
                      className={`w-4 h-4 transition-colors ${
                        rating && n <= rating
                          ? "fill-amber-400 text-amber-400"
                          : "text-[var(--text-muted)]"
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Nom / Pseudo optionnel */}
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Nom ou pseudo (optionnel)
              </span>
              <input
                type="text"
                maxLength={60}
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Ex. Fatou (L1 Info), Anonyme..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 text-xs focus:outline-none focus:border-[var(--border-strong)]"
              />
            </label>

            {/* Commentaire */}
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Votre commentaire, bug ou suggestion
              </span>
              <textarea
                required
                rows={4}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Décrivez un bug rencontré, une commande souhaitée ou une idée pour améliorer SIMPLE VM..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 text-xs leading-relaxed focus:outline-none focus:border-[var(--border-strong)] resize-none"
              />
            </label>

            {error && (
              <p className="text-xs text-red-500 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">
              Le type d&apos;appareil et le navigateur sont joints pour aider à
              diagnostiquer plus vite les bugs signalés.
            </p>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-contrast)] px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Envoyer mon commentaire
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
