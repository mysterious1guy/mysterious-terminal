# Mysterious Terminal

> **FR :** Un **vrai système d'exploitation Debian 12 (Bookworm) `i386`** exécuté intégralement dans le navigateur via `v86` WebAssembly — **zéro simulation**, **100 % hors-ligne (OPFS + PWA)** après le premier chargement, et doté d'un véritable accès Internet (`sudo apt update`, `sudo apt install`, `curl`, `git`) grâce à un micro-relais réseau Docker stateless.
>
> **EN:** A **real Debian 12 (Bookworm) `i386` Linux operating system** running 100% client-side in your browser via `v86` WebAssembly — **zero simulation**, **100% offline-first (OPFS + PWA)** after initial load, with real Internet connectivity (`sudo apt update`, `sudo apt install`, `curl`, `git`) powered by a stateless Docker Wisp relay.

Déploiement cible / Target deployment : **`https://mysterious-terminal.vercel.app`**

---

## Architecture globale (3 briques découplées & hébergeables gratuitement)

```mermaid
flowchart LR
  subgraph Client["Brique 1 : Frontend Client Lourd (Vercel)"]
    UI["Next.js App Router + Tailwind CSS"]
    XTERM["xterm.js + Fit + WebLinks"]
    V86["Moteur x86 WebAssembly (v86)"]
    OPFS["Cache local OPFS / IndexedDB + PWA SW"]
    UI --> XTERM
    XTERM <-->|"ttyS0 / ttyS1"| V86
    OPFS <-->|"Image disque & save_state()"| V86
  end

  subgraph CDN["Brique 2 : Assets lourds (Cloudflare R2 / Hugging Face)"]
    IMG["debian12-bookworm-i386.img"]
    SNAP["debian12-state.bin.zst (optionnel)"]
  end

  subgraph Relay["Brique 3 : Micro-Relais Stateless (Render Free Tier)"]
    WISP["/relay/Dockerfile (@mercuryworkshop/wisp-js)"]
  end

  CDN -.->|"1er chargement uniquement (CORS + CORP)"| OPFS
  V86 <-->|"Wisp WebSocket (wss:// -> wisps://)"| WISP
  WISP <-->|"TCP/UDP (apt, curl, git)"| NET[("Internet")]
```

---

## Fonctionnalités clés / Key Features

- **Vrai noyau Linux Debian 12 `i386` (`v86`)** : aucune fausse commande simulée. `chmod`, `chown`, `sudo`, `su`, `/etc/passwd`, `nano`, `apt`, erreurs `command not found` et compilation se comportent exactement comme sur une machine Debian physique.
- **Démarrage rapide & fallback propre** : prise en charge d'un snapshot mémoire (`NEXT_PUBLIC_DEBIAN_STATE_URL`) avec bascule transparente vers un boot complet Debian si aucun snapshot n'est fourni.
- **Injection transparente des identifiants** : écran de chargement propre pendant que `useradd`, `chpasswd`, `/etc/hostname`, `/etc/hosts` et `exec su - <user>` sont injectés via `/dev/ttyS0`, suivi d'un `Ctrl+L` affichant un prompt vierge `utilisateur@machine:~$`.
- **Modifications à chaud sans fermer le terminal** : panneau latéral Paramètres permettant de changer le **nom d'utilisateur**, le **hostname** et les **mots de passe** à chaud via le canal hors-bande `/dev/ttyS1`, plus configuration du relais réseau.
- **Raccourcis intelligents `xterm.js`** : `Ctrl+C` copie **uniquement** si du texte est sélectionné (sinon transmet `SIGINT` à Debian) ; `Ctrl+V` colle nativement.
- **100 % Hors-ligne (OPFS + PWA)** : mise en cache locale haute performance dans **OPFS** (avec repli `IndexedDB`), `navigator.storage.persist()`, Service Worker (`public/sw.js`), manifeste PWA installable, sauvegarde manuelle & auto-save (`save_state()`), **Export / Import `.mt-session`** compressé gzip, et **reprise en un clic** sur `/`.
- **Double Thème Strict** :
  - **Clair** : Bleu foncé & Blanc.
  - **Sombre** : Rouge & Noir.
  - Interrupteur dédié pour **conserver le fond classique Debian (`#0C0C0C`)** dans le terminal indépendamment du thème global.

---

## 1. Développement local / Local Development

### Prérequis / Prerequisites
- Node.js `>= 20.9.0` et `npm`
- Docker (optionnel, pour construire l'image Debian 12 et lancer le relais réseau localement)

### Installation & lancement
```bash
# 1. Installer les dépendances
npm ci

# 2. Synchroniser les binaires v86 (libv86.js, v86.wasm) et les BIOS (seabios.bin, vgabios.bin)
node scripts/sync-v86-assets.mjs --download-bios

# 3. Configurer vos variables d'environnement
cp .env.example .env.local

# 4. Lancer le serveur de développement (COOP/COEP activés via next.config.ts)
npm run dev
```

Ouvrez `http://localhost:3000`.

> **Astuce test rapide sans CDN :** Même si `NEXT_PUBLIC_DEBIAN_IMAGE_URL` est vide, la page `/terminal` vous permet de charger directement un fichier `.img` Debian 12 local depuis votre disque (qui sera automatiquement mis en cache dans OPFS pour le mode hors-ligne).

---

## 2. Construire et héberger l'image Debian 12 `i386` (Brique 2)

> **Règle d'or :** Ne commitez **jamais** les fichiers `.img` ou `.state` dans Git (ils sont ignorés par `.gitignore`).

### Construire l'image Debian 12 reproductible

**Via Docker (recommandé sur Linux, macOS ou Windows WSL2) :**
```bash
docker build -f scripts/build-debian-image.Dockerfile -t mt-debian-builder .
docker run --rm --privileged \
  -v "$(pwd)/debian-build:/work/debian-build" \
  mt-debian-builder
```

**Ou nativement sur Debian/Ubuntu Linux :**
```bash
sudo ./scripts/build-debian-image.sh
```

Le script génère `./debian-build/debian12-bookworm-i386.img` ainsi que sa taille exacte en octets et son empreinte **SHA-256**.

### Héberger gratuitement l'image (avec en-têtes COOP/COEP)

Parce que Mysterious Terminal active `Cross-Origin-Opener-Policy: same-origin` et `Cross-Origin-Embedder-Policy: require-corp` (pour `SharedArrayBuffer`), votre CDN **doit** renvoyer :
```http
Access-Control-Allow-Origin: *
Cross-Origin-Resource-Policy: cross-origin
```

#### Option A — Cloudflare R2 (Recommandé, 10 Go gratuits, zéro frais de bande passante)
```bash
wrangler r2 bucket create mysterious-terminal-assets
wrangler r2 object put mysterious-terminal-assets/debian12-bookworm-i386.img \
  --file="./debian-build/debian12-bookworm-i386.img" \
  --content-type="application/octet-stream"
```
1. Activez un domaine public / Custom Domain sur votre bucket R2.
2. Ajoutez une règle CORS autorisant `GET` / `HEAD` depuis `https://mysterious-terminal.vercel.app` (ou `*`).
3. Ajoutez une **Transform Rule (HTTP Response Header Modification)** sur le domaine R2 ajoutant `Cross-Origin-Resource-Policy: cross-origin`.

#### Option B — Hugging Face Datasets (Gratuit)
```bash
huggingface-cli upload <votre-compte>/mysterious-terminal-assets \
  ./debian-build/debian12-bookworm-i386.img \
  debian12-bookworm-i386.img \
  --repo-type dataset
```

#### Option C — GitHub Releases
```bash
gh release create v1.0-debian12 ./debian-build/debian12-bookworm-i386.img
```
*(Si `objects.githubusercontent.com` ne renvoie pas `Cross-Origin-Resource-Policy: cross-origin`, placez un Cloudflare Worker proxy minimal devant l'URL de release.)*

---

## 3. Déployer le Micro-Relais Réseau (Brique 3 — Render Free Tier)

Le dossier [`/relay`](./relay) contient un relais **Wisp** stateless basé sur `@mercuryworkshop/wisp-js` avec protection anti-SSRF (`allow_private_ips: false`, `allow_loopback_ips: false`).

### Déploiement gratuit sur Render
1. Sur [render.com](https://render.com), créez un **Web Service** relié à ce dépôt.
2. **Root Directory** : `relay`
3. **Environment** : `Docker` (`relay/Dockerfile`)
4. **Instance Type** : `Free`
5. **Health Check Path** : `/health`
6. Variables d'environnement recommandées sur Render :
   - `ALLOWED_ORIGINS=https://mysterious-terminal.vercel.app,http://localhost:3000`
   - `WISP_LOG_LEVEL=WARN`

### Test local du relais Docker
```bash
docker build -t mysterious-terminal-relay ./relay
docker run --rm -p 8080:8080 mysterious-terminal-relay
```
Puis dans `.env.local` :
```env
NEXT_PUBLIC_NETWORK_RELAY_URL=ws://localhost:8080/
NEXT_PUBLIC_NETWORK_RELAY_TYPE=wisp
```

---

## 4. Déployer le Frontend sur Vercel (Brique 1)

1. Importez le dépôt Git dans [Vercel](https://vercel.com) (framework détecté : **Next.js**).
2. Configurez les variables d'environnement dans **Settings → Environment Variables** (voir [`.env.example`](./.env.example)) :
   - `NEXT_PUBLIC_APP_URL=https://mysterious-terminal.vercel.app`
   - `NEXT_PUBLIC_DEBIAN_IMAGE_URL=https://<votre-cdn>/debian12-bookworm-i386.img`
   - `NEXT_PUBLIC_DEBIAN_IMAGE_SIZE_BYTES=<taille-en-octets>`
   - `NEXT_PUBLIC_DEBIAN_IMAGE_SHA256=<sha256>`
   - `NEXT_PUBLIC_DEBIAN_STATE_URL=https://<votre-cdn>/debian12-state.bin.zst` *(optionnel)*
   - `NEXT_PUBLIC_NETWORK_RELAY_URL=wss://<votre-relais>.onrender.com/`
   - `NEXT_PUBLIC_NETWORK_RELAY_TYPE=wisp`
   - `NEXT_PUBLIC_VM_MEMORY_MB=512`
3. Déployez : [`vercel.json`](./vercel.json) et [`next.config.ts`](./next.config.ts) appliquent automatiquement les en-têtes `COOP/COEP` nécessaires à `SharedArrayBuffer`.

---

## Structure du projet / Project Structure

```text
mysterious-terminal/
├── public/
│   ├── icons/                      # Icônes PWA (192, 512, maskable)
│   ├── v86/                        # libv86.js, v86.wasm, seabios.bin, vgabios.bin
│   ├── manifest.json               # Manifeste PWA installable
│   └── sw.js                       # Service Worker Offline-First
├── relay/                          # Brique 3 : Micro-relais Wisp Docker (Render)
│   ├── Dockerfile
│   ├── package.json
│   ├── server.mjs
│   └── README.md
├── scripts/
│   ├── build-debian-image.sh       # Générateur reproductible Debian 12 i386
│   ├── build-debian-image.Dockerfile
│   ├── generate-pwa-icons.mjs      # Générateur d'icônes PNG PWA
│   └── sync-v86-assets.mjs         # Synchronisation v86.wasm / libv86.js / BIOS
├── src/
│   ├── app/                        # Routes Next.js (/, /terminal, robots, sitemap, opengraph-image)
│   ├── components/                 # landing, terminal (v86 + xterm.js), settings, pwa, theme
│   ├── lib/                        # config, storage (OPFS/IDB + .mt-session), vm (v86 + serial)
│   └── types/                      # Contrats TypeScript stricts
├── .env.example
├── next.config.ts                  # En-têtes COOP/COEP + CORP
└── vercel.json                     # Configuration déploiement Vercel
```

---

## Licence / License

Open Source — MIT License (le moteur `v86` est sous licence BSD-2-Clause, `xterm.js` sous MIT, Debian 12 sous licences libres DFSG, `@mercuryworkshop/wisp-js` sous LGPL-3.0).
