import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Règles de confidentialité — SIMPLE VM",
  description:
    "Politique de confidentialité de SIMPLE VM : exécution Linux 100 % locale dans le navigateur et accès strictement limité à votre dossier Google Drive SIMPLE VM.",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] px-4 py-10 sm:py-16">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)]">
              SIMPLE VM · simple-vm.vercel.app
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-1">
              Règles de confidentialité (Privacy Policy)
            </h1>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Dernière mise à jour : 2026 · Conçu par Mouhamed FALL (ESP Dakar)
            </p>
          </div>
          <Link
            href="/"
            className="shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold transition-colors"
          >
            ← Retour à l&apos;accueil
          </Link>
        </div>

        <section className="space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            1. Exécution 100 % locale dans votre navigateur
          </h2>
          <p>
            SIMPLE VM exécute un véritable système Linux Debian directement dans
            votre navigateur grâce à WebAssembly (v86). Vos identifiants Linux,
            vos mots de passe système, vos commandes et vos fichiers restent sur
            votre appareil (dans le stockage local du navigateur OPFS ou dans le
            dossier local que vous avez explicitement autorisé).
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            2. Utilisation optionnelle de Google Drive
          </h2>
          <p>
            Si vous choisissez volontairement d&apos;activer la synchronisation
            Google Drive, SIMPLE VM demande uniquement les permissions minimales
            suivantes :
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <code>https://www.googleapis.com/auth/drive.file</code> : accès
              strictement limité au dossier <strong>SIMPLE VM</strong> et aux
              archives de sauvegarde créées par l&apos;application elle-même.
              SIMPLE VM ne peut ni voir, ni lire, ni modifier vos autres fichiers
              Google Drive.
            </li>
            <li>
              <code>https://www.googleapis.com/auth/userinfo.email</code> :
              utilisé uniquement pour afficher votre adresse e-mail connectée
              dans les paramètres.
            </li>
          </ul>
          <p>
            Vos jetons d&apos;accès sont stockés localement sur votre navigateur
            et transmis de manière chiffrée (HTTPS) uniquement pour sauvegarder
            et restaurer votre propre dossier personnel Debian. Aucune donnée
            Google Drive n&apos;est stockée sur nos serveurs, partagée, vendue
            ou utilisée à des fins publicitaires ou d&apos;entraînement IA.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            3. Contrôle et suppression de vos données
          </h2>
          <p>
            Vous gardez un contrôle total à tout moment :
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              Vous pouvez déconnecter Google Drive ou supprimer définitivement
              votre session et votre archive depuis l&apos;accueil ou les
              Paramètres de SIMPLE VM.
            </li>
            <li>
              Vous pouvez également révoquer l&apos;accès de SIMPLE VM à tout
              moment depuis les paramètres de sécurité de votre compte Google (
              <a
                href="https://myaccount.google.com/permissions"
                target="_blank"
                rel="noreferrer"
                className="text-[var(--accent-primary)] hover:underline"
              >
                myaccount.google.com/permissions
              </a>
              ).
            </li>
          </ul>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            4. Contact
          </h2>
          <p>
            Pour toute question concernant la confidentialité ou la suppression
            de données, contactez le créateur de SIMPLE VM :{" "}
            <a
              href="mailto:mouhamedfall@esp.sn"
              className="text-[var(--accent-primary)] hover:underline font-medium"
            >
              mouhamedfall@esp.sn
            </a>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
