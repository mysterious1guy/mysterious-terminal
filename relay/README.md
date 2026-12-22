# Mysterious Terminal — Micro-Relais Réseau (`/relay`)

Relais **stateless** WebSocket → TCP compatible avec le protocole **Wisp** de `v86`, permettant à la VM Debian 12 dans le navigateur d'accéder à Internet (`sudo apt update`, `sudo apt install`, `curl`, `git`).

## Sécurité intégrée
- Blocage SSRF natif : `allow_private_ips = false` et `allow_loopback_ips = false` (aucun accès aux réseaux internes ni aux métadonnées cloud).
- Limites de flux par hôte et globales configurables (`STREAM_LIMIT_PER_HOST`, `STREAM_LIMIT_TOTAL`).
- Restriction optionnelle d'origine WebSocket (`ALLOWED_ORIGINS=https://mysterious-terminal.vercel.app`) et de ports sortants (`PORT_WHITELIST=53,80,443,22,9418`).

## Lancement local (Docker)
```bash
docker build -t mysterious-terminal-relay ./relay
docker run --rm -p 8080:8080 mysterious-terminal-relay
```
Puis configurez dans `.env.local` (ou dans Paramètres de l'application) :
```env
NEXT_PUBLIC_NETWORK_RELAY_URL=ws://localhost:8080/
NEXT_PUBLIC_NETWORK_RELAY_TYPE=wisp
```

## Déploiement gratuit sur Render (Free Tier)
1. Créez un nouveau **Web Service** sur [render.com](https://render.com) connecté à votre dépôt Git.
2. Définissez **Root Directory** : `relay`.
3. Runtime : **Docker** (Render détecte automatiquement `relay/Dockerfile`).
4. Plan : **Free**.
5. Health Check Path : `/health`.
6. Variables d'environnement recommandées :
   - `ALLOWED_ORIGINS=https://mysterious-terminal.vercel.app`
   - `WISP_LOG_LEVEL=WARN`
7. Récupérez l'URL Render (ex. `https://mysterious-terminal-relay.onrender.com`) et configurez sur Vercel :
   ```env
   NEXT_PUBLIC_NETWORK_RELAY_URL=wss://mysterious-terminal-relay.onrender.com/
   NEXT_PUBLIC_NETWORK_RELAY_TYPE=wisp
   ```
   *(Mysterious Terminal convertit automatiquement `wss://` en `wisps://` pour le moteur `v86`.)*
