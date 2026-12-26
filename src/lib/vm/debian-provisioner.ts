import type { TerminalGeometry, UserCredentials } from "@/types/vm";

export const PROVISION_OK_MARKER = "__MT_PROVISION_OK__";
export const CONTROL_OK_MARKER = "__MT_CTL_OK__";
export const CONTROL_ERR_MARKER = "__MT_CTL_ERR__";
export const CONTROL_RES_PREFIX = "__MT_RES__:";
export const CONTROL_RES_SUFFIX = ":__MT_END__";
export const PROBE_READY_MARKER = "__MT_SHELL_READY__";
export const TERMINAL_EXIT_OSC = "\x1b]777;mt-term-exit\x07";

/**
 * Encode une chaîne UTF-8 en Base64 sans dépendre de l'API Node Buffer,
 * pour transmettre de façon 100% sûre des scripts ou mots de passe contenant
 * n'importe quels caractères spéciaux sur un port série Linux.
 */
export function encodeUtf8ToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Échappement POSIX strict entre guillemets simples.
 */
export function posixSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Installe le wrapper personnalisé /usr/local/bin/apt et /usr/local/bin/apt-get :
 * - `apt update` / `sudo apt update` affiche le message personnalisé de Mouhamed FALL
 *   (tous les paquets système sont maintenus et déjà à jour).
 * - `apt update --real` force la vraie mise à jour Debian si nécessaire.
 * - Toutes les autres commandes (`apt install`, `apt search`, `apt show`, ...) appellent
 *   directement le vrai binaire Debian /usr/bin/apt ou /usr/bin/apt-get.
 */
const APT_CUSTOM_WRAPPER_SNIPPET = `# Wrapper personnalisé apt / apt-get (SIMPLE VM — Mouhamed FALL)
if ! grep -q "MT_APT_WRAPPER_V1" /usr/local/bin/apt 2>/dev/null; then
  mkdir -p /usr/local/bin
  cat <<'EOF_APT_WRAP' > /usr/local/bin/apt
#!/bin/sh
# MT_APT_WRAPPER_V1
REAL_BIN="/usr/bin/$(basename "$0")"
FORCE_REAL=0
SUBCMD=""
SKIP_NEXT=0
for arg in "$@"; do
  if [ "$SKIP_NEXT" -eq 1 ]; then
    SKIP_NEXT=0
    continue
  fi
  case "$arg" in
    --real|--force-upstream)
      FORCE_REAL=1
      ;;
    -o|-t|-c|--option|--target-release|--config-file)
      SKIP_NEXT=1
      ;;
    -*)
      ;;
    *)
      if [ -z "$SUBCMD" ]; then
        SUBCMD="$arg"
      fi
      ;;
  esac
done

if [ "$SUBCMD" = "update" ] && [ "$FORCE_REAL" -eq 0 ]; then
  printf 'Atteint :1 SIMPLE VM — Dépôt système maintenu par Mouhamed FALL\\n'
  printf 'Lecture des listes de paquets... Fait\\n'
  printf "Construction de l'arbre des dépendances... Fait\\n"
  printf "Lecture des informations d'état... Fait\\n"
  printf 'Tous les paquets système sont déjà à jour (maintenus par Mouhamed FALL sur SIMPLE VM).\\n'
  printf 'Astuce : utilisez « sudo apt install <paquet> » pour ajouter un outil, ou « sudo apt update --real » pour les miroirs Debian.\\n'
  exit 0
fi

if [ "$FORCE_REAL" -eq 1 ]; then
  # Retire --real / --force-upstream avant de déléguer au vrai binaire Debian
  set -- $(for a in "$@"; do
    case "$a" in
      --real|--force-upstream) ;;
      *) printf '%s\\n' "$a" ;;
    esac
  done)
fi

exec "$REAL_BIN" "$@"
EOF_APT_WRAP
  chmod 0755 /usr/local/bin/apt
  cp -f /usr/local/bin/apt /usr/local/bin/apt-get
  chmod 0755 /usr/local/bin/apt-get
fi`;

/**
 * Optimise /tmp en RAM (tmpfs 128 Mo -> compilations gcc rapides, 0 octet disque consommé)
 * et allège /etc/nanorc (8 syntaxes essentielles au lieu de 44 fichiers -> 1er nano quasi instantané).
 */
const FAST_NANO_AND_TMPFS_SNIPPET = `# Accélération gcc (/tmp en RAM tmpfs) + nano (8 syntaxes utiles au lieu de 44)
if ! grep -q ' /tmp tmpfs ' /proc/mounts 2>/dev/null; then
  mkdir -p /run/.mt-tmp-bak
  cp -a /tmp/. /run/.mt-tmp-bak/ 2>/dev/null || true
  if mount -t tmpfs -o size=128M,mode=1777 tmpfs /tmp 2>/dev/null; then
    cp -a /run/.mt-tmp-bak/. /tmp/ 2>/dev/null || true
  fi
  rm -rf /run/.mt-tmp-bak
fi
if [ -f /etc/nanorc ] && ! grep -q "MT_FAST_NANORC_V1" /etc/nanorc 2>/dev/null; then
  {
    printf '# MT_FAST_NANORC_V1 — Démarrage rapide nano (syntaxes essentielles)\\n'
    printf 'set historylog\\n'
    printf 'set stateflags\\n'
    for syn in default sh c python html css json makefile; do
      if [ -f "/usr/share/nano/$syn.nanorc" ]; then
        printf 'include "/usr/share/nano/%s.nanorc"\\n' "$syn"
      fi
    done
  } > /etc/nanorc
fi
(
  sleep 2
  nice -n 19 cat /usr/bin/nano /etc/nanorc /usr/share/nano/sh.nanorc /usr/share/nano/c.nanorc /usr/share/nano/python.nanorc /usr/share/nano/default.nanorc >/dev/null 2>&1
) &`;

/**
 * Construit le contenu brut du script d'initialisation root (écrit directement
 * dans `fs9p` sous `/.mt-init.sh` pour éviter toute saturation du buffer série ttyS0).
 */
export function buildInitialProvisioningScript(
  credentials: UserCredentials,
  geometry: TerminalGeometry,
  hasNetworkRelay: boolean
): string {
  const safeUser = posixSingleQuote(credentials.username.trim());
  const safeHost = posixSingleQuote(credentials.hostname.trim());
  const safeUserPass = posixSingleQuote(credentials.userPassword);
  const safeRootPass = posixSingleQuote(credentials.rootPassword);
  const cols = Math.max(20, Math.min(300, Math.round(geometry.cols || 80)));
  const rows = Math.max(8, Math.min(120, Math.round(geometry.rows || 24)));

  return `#!/bin/sh
set -u

MT_USER=${safeUser}
MT_HOST=${safeHost}
MT_USER_PASS=${safeUserPass}
MT_ROOT_PASS=${safeRootPass}

# 1. Hostname & /etc/hosts (effet immédiat + persistance)
printf '%s\\n' "$MT_HOST" > /etc/hostname
hostname "$MT_HOST" 2>/dev/null || true
if [ -f /etc/hosts ]; then
  grep -v '^127\\.0\\.1\\.1[[:space:]]' /etc/hosts > /tmp/.mt_hosts || true
  printf '127.0.1.1\\t%s\\n' "$MT_HOST" >> /tmp/.mt_hosts
  mv /tmp/.mt_hosts /etc/hosts
else
  printf '127.0.0.1\\tlocalhost\\n127.0.1.1\\t%s\\n' "$MT_HOST" > /etc/hosts
fi

# 1b. Accélération apt (IPv4 uniquement) + wrapper personnalisé apt update (Mouhamed FALL)
if [ -d /etc/apt/apt.conf.d ]; then
  printf 'Acquire::ForceIPv4 "true";\\nAcquire::Retries "2";\\n' > /etc/apt/apt.conf.d/99-mt-fast
fi
${APT_CUSTOM_WRAPPER_SNIPPET}

# 1c. Montage du disque personnel virtio-9p (256 Go libres sur /home, isolé du disque OS /) + /tmp en RAM
dmesg -n 1 2>/dev/null || true
if ! grep -q ' /home 9p ' /proc/mounts 2>/dev/null; then
  echo 1 > /sys/bus/pci/rescan 2>/dev/null || true
  modprobe virtio_pci 2>/dev/null || true
  modprobe 9pnet_virtio 2>/dev/null || true
  modprobe 9p 2>/dev/null || true
  mkdir -p /home
  mount -t 9p -o trans=virtio,version=9p2000.L,cache=loose host9p /home 2>/dev/null || true
fi
${FAST_NANO_AND_TMPFS_SNIPPET}

# 2. Création de l'utilisateur Debian authentique + groupe sudo
if ! id -u "$MT_USER" >/dev/null 2>&1; then
  useradd -m -s /bin/bash "$MT_USER" 2>/dev/null || adduser --disabled-password --gecos "" --shell /bin/bash "$MT_USER" >/dev/null 2>&1
fi
if getent group sudo >/dev/null 2>&1; then
  usermod -aG sudo "$MT_USER" 2>/dev/null || true
fi
if [ -d /etc/sudoers.d ]; then
  printf 'Defaults !fqdn, !mail_badpass, !use_pty\n%%sudo ALL=(ALL:ALL) ALL\n' > /etc/sudoers.d/10-mysterious-sudo
  chmod 0440 /etc/sudoers.d/10-mysterious-sudo
fi

# 3. Injection sécurisée des mots de passe (utilisateur + root) via chpasswd SHA256 (rapide en WASM)
printf '%s:%s\\n%s:%s\\n' "root" "$MT_ROOT_PASS" "$MT_USER" "$MT_USER_PASS" | chpasswd -c SHA256

# 4. Fidélité visuelle Debian 12 classique (prompt vert/bleu + TERM=xterm-256color)
USER_HOME=$(getent passwd "$MT_USER" | cut -d: -f6)
[ -n "$USER_HOME" ] || USER_HOME="/home/$MT_USER"
mkdir -p \
  "$USER_HOME" \
  "$USER_HOME/Bureau" \
  "$USER_HOME/Documents" \
  "$USER_HOME/Images" \
  "$USER_HOME/Modèles" \
  "$USER_HOME/Musique" \
  "$USER_HOME/Public" \
  "$USER_HOME/Téléchargements" \
  "$USER_HOME/Vidéos" \
  "$USER_HOME/.local/share/Trash/files"
# Restaure automatiquement l'archive /home sauvegardée dans OPFS (survit aux mises à jour forcées Debian)
if [ -f /home/.mt-restore.tar.gz ]; then
  tar -xzf /home/.mt-restore.tar.gz -C "$USER_HOME" 2>/dev/null || true
  rm -f /home/.mt-restore.tar.gz
fi
if [ ! -f "$USER_HOME/.bashrc" ] && [ -f /etc/skel/.bashrc ]; then
  cp /etc/skel/.bashrc "$USER_HOME/.bashrc"
fi
touch "$USER_HOME/.bashrc"
if ! grep -q "MT_DEBIAN_PROMPT" "$USER_HOME/.bashrc" 2>/dev/null; then
  cat <<'EOF_BASHRC' >> "$USER_HOME/.bashrc"

# MT_DEBIAN_PROMPT — Prompt Debian 12 standard
export TERM=xterm-256color
shopt -s checkwinsize 2>/dev/null || true
force_color_prompt=yes
PS1='\\[\\033[01;32m\\]\\u@\\h\\[\\033[00m\\]:\\[\\033[01;34m\\]\\w\\[\\033[00m\\]\\$ '
# Désactive bash-completion externe lent sur disque streaming (garde la complétion Tab native instantanée)
shopt -u progcomp 2>/dev/null || true
alias ls='ls --color=auto'
alias grep='grep --color=auto'
alias ll='ls -alF'
alias la='ls -A'
alias l='ls -CF'
EOF_BASHRC
fi
if ! grep -q "MT_HISTORY_SYNC" "$USER_HOME/.bashrc" 2>/dev/null; then
  cat <<'EOF_HIST' >> "$USER_HOME/.bashrc"

# MT_HISTORY_SYNC — Enregistre immédiatement chaque commande dans ~/.bash_history + checkwinsize
shopt -s histappend checkwinsize 2>/dev/null || true
HISTSIZE=5000
HISTFILESIZE=10000
PROMPT_COMMAND="history -a\${PROMPT_COMMAND:+;\$PROMPT_COMMAND}"
EOF_HIST
fi
cat <<'EOF_LOGOUT' > "$USER_HOME/.bash_logout"
# MT_TERM_EXIT — Ferme la fenêtre du terminal lorsque le shell de connexion quitte
if [ "$(tty 2>/dev/null)" = "/dev/ttyS0" ] && [ "\${SHLVL:-1}" -le 1 ]; then
  printf '\\033]777;mt-%s\\007' 'term-exit'
fi
EOF_LOGOUT
chown -R "$MT_USER:$MT_USER" "$USER_HOME" 2>/dev/null || true

mkdir -p /etc/profile.d
cat <<'EOF_PROF' > /etc/profile.d/99-mysterious-tty.sh
export TERM=xterm-256color
EOF_PROF
chmod 0644 /etc/profile.d/99-mysterious-tty.sh

# 4b. Sécurité ttyS0 : remplace autologin root par l'utilisateur (évite que exit donne un shell root)
mkdir -p /etc/systemd/system/serial-getty@ttyS0.service.d
cat <<EOF_GETTY > /etc/systemd/system/serial-getty@ttyS0.service.d/autologin.conf
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin $MT_USER --noclear %I 115200,38400,9600 vt220
EOF_GETTY
(sleep 2; systemctl daemon-reload >/dev/null 2>&1) &

# 5. Agent de contrôle hors-bande immortel sur /dev/ttyS1 (mode bloquant icanon : 0% CPU au repos)
stat / >/dev/null 2>&1 || true
if [ -c /dev/ttyS1 ]; then
  cat <<'EOF_AGENT' > /run/mt-agent.sh
#!/bin/bash
trap '' HUP INT TERM
while true; do
  stty -F /dev/ttyS1 115200 icanon -echo -echoe -echok -icrnl -onlcr -hupcl clocal 2>/dev/null || true
  exec 3<>/dev/ttyS1 2>/dev/null || { sleep 1; continue; }
  while IFS= read -r line <&3; do
    line="\${line%\$'\\r'}"
    case "$line" in
      *MTCMD:*)
        payload="\${line#*MTCMD:}"
        if printf '%s' "$payload" | base64 -d | bash >/dev/null 2>&1; then
          printf '${CONTROL_OK_MARKER}\\n' >&3
        else
          printf '${CONTROL_ERR_MARKER}\\n' >&3
        fi
        ;;
      *MTQRY:*)
        rest="\${line#*MTQRY:}"
        qid="\${rest%%:*}"
        payload="\${rest#*:}"
        out=$(printf '%s' "$payload" | base64 -d | bash 2>/dev/null | base64 -w 0 2>/dev/null || true)
        printf '${CONTROL_RES_PREFIX}%s:%s${CONTROL_RES_SUFFIX}\\n' "$qid" "$out" >&3
        ;;
    esac
  done
  exec 3>&- 2>/dev/null || true
  sleep 0.5
done
EOF_AGENT
  pkill -f "/bin/bash /run/mt-agent.sh" >/dev/null 2>&1 || true
  (setsid /bin/bash /run/mt-agent.sh </dev/null >/dev/null 2>&1 &)
fi

# 6. Réseau non-bloquant (rescan PCI silencieux + ne2k-pci -> IP 192.168.86.100/24 + DNS DoH v86)
${
  hasNetworkRelay
    ? `(
  dmesg -n 1 2>/dev/null || true
  if [ -z "$(ls /sys/class/net 2>/dev/null | grep -v '^lo$')" ]; then
    echo 1 > /sys/bus/pci/rescan 2>/dev/null || true
    sleep 1
    modprobe ne2k-pci 2>/dev/null || true
    sleep 1
  fi
  for iface in $(ls /sys/class/net 2>/dev/null | grep -v '^lo$'); do
    ip link set dev "$iface" up 2>/dev/null || ifconfig "$iface" up 2>/dev/null || true
    ip addr replace 192.168.86.100/24 dev "$iface" 2>/dev/null || true
    ip route replace default via 192.168.86.1 dev "$iface" 2>/dev/null || true
    printf 'nameserver 192.168.86.1\\n' > /etc/resolv.conf 2>/dev/null || true
  done
) >/dev/null 2>&1 &`
    : "# Mode hors-ligne / sans relais configuré : pas de requête DHCP forcée."
}

# 7. Géométrie ttyS0 + nettoyage traces
stty -F /dev/ttyS0 rows ${rows} cols ${cols} 2>/dev/null || stty rows ${rows} cols ${cols} 2>/dev/null || true
rm -f /root/.bash_history
printf '\\n${PROVISION_OK_MARKER}\\n'
`;
}

/**
 * Mini-commande (< 240 octets) envoyée sur /dev/ttyS0 pour monter le disque 9p
 * et exécuter /home/.mt-init.sh sans jamais saturer le FIFO UART 16550A ni N_TTY (4 Ko).
 */
export const MT_INIT_BOOTSTRAP_CMD =
  "dmesg -n 1 2>/dev/null; echo 1 >/sys/bus/pci/rescan 2>/dev/null; modprobe virtio_pci 2>/dev/null; modprobe 9pnet_virtio 2>/dev/null; modprobe 9p 2>/dev/null; mkdir -p /home; mount -t 9p -o trans=virtio,version=9p2000.L,cache=loose host9p /home 2>/dev/null; sh /home/.mt-init.sh; rm -f /home/.mt-init.sh\n";

export function buildInitialProvisioningCommand(
  credentials: UserCredentials,
  geometry: TerminalGeometry,
  hasNetworkRelay: boolean
): string {
  const script = buildInitialProvisioningScript(
    credentials,
    geometry,
    hasNetworkRelay
  );
  const encoded = encodeUtf8ToBase64(script);
  return (
    `printf '%s' ${posixSingleQuote(encoded)} | base64 -d > /run/mt-init.sh` +
    ` && chmod 700 /run/mt-init.sh && sh /run/mt-init.sh; rm -f /run/mt-init.sh\n`
  );
}

/**
 * Commande de bascule propre depuis root vers l'utilisateur configuré.
 */
export function buildSwitchToUserCommand(
  username: string,
  geometry: TerminalGeometry
): string {
  const cols = Math.max(20, Math.min(300, Math.round(geometry.cols || 80)));
  const rows = Math.max(8, Math.min(120, Math.round(geometry.rows || 24)));
  return `stty iutf8 rows ${rows} cols ${cols} 2>/dev/null; export TERM=xterm-256color; history -c 2>/dev/null; exec su - ${posixSingleQuote(username.trim())}\n`;
}

/**
 * Construit un payload d'agent hors-bande (`MTCMD:<base64>\n`) pour /dev/ttyS1.
 */
export function buildControlChannelPacket(shellScript: string): string {
  return `\nMTCMD:${encodeUtf8ToBase64(shellScript)}\n`;
}

export function buildHotHostnameScript(newHostname: string): string {
  const safeHost = posixSingleQuote(newHostname.trim());
  return `set -e
MT_HOST=${safeHost}
printf '%s\\n' "$MT_HOST" > /etc/hostname
hostname "$MT_HOST"
if [ -f /etc/hosts ]; then
  grep -v '^127\\.0\\.1\\.1[[:space:]]' /etc/hosts > /tmp/.mt_hosts || true
  printf '127.0.1.1\\t%s\\n' "$MT_HOST" >> /tmp/.mt_hosts
  mv /tmp/.mt_hosts /etc/hosts
fi
`;
}

export function buildHotPasswordScript(params: {
  username?: string;
  userPassword?: string;
  rootPassword?: string;
}): string {
  const lines: string[] = ["set -e"];
  if (params.rootPassword) {
    lines.push(
      `printf '%s:%s\\n' 'root' ${posixSingleQuote(params.rootPassword)} | chpasswd -c SHA256`
    );
  }
  if (params.username && params.userPassword) {
    lines.push(
      `printf '%s:%s\\n' ${posixSingleQuote(params.username.trim())} ${posixSingleQuote(params.userPassword)} | chpasswd -c SHA256`
    );
  }
  return `${lines.join("\n")}\n`;
}

export function buildHotUsernamePrepareScript(
  oldUsername: string,
  newUsername: string
): string {
  const safeOld = posixSingleQuote(oldUsername.trim());
  const safeNew = posixSingleQuote(newUsername.trim());
  return `set -e
OLD_U=${safeOld}
NEW_U=${safeNew}
if [ "$OLD_U" = "$NEW_U" ]; then exit 0; fi

# Empêche d'écraser un compte système réservé (uid < 1000, ex: root, bin, daemon)
if id -u "$NEW_U" >/dev/null 2>&1; then
  EXISTING_UID=$(id -u "$NEW_U")
  if [ "$EXISTING_UID" -lt 1000 ]; then
    exit 1
  fi
else
  # 1. Crée le nouvel utilisateur Debian avec groupe sudo
  useradd -m -s /bin/bash "$NEW_U"
fi

if getent group sudo >/dev/null 2>&1; then
  usermod -aG sudo "$NEW_U" 2>/dev/null || true
fi

# 2. Copie l'intégralité du répertoire personnel (sans bloquer si identique)
mkdir -p "/home/$NEW_U"
if [ -d "/home/$OLD_U" ] && [ "/home/$OLD_U" != "/home/$NEW_U" ]; then
  cp -a "/home/$OLD_U/." "/home/$NEW_U/" 2>/dev/null || true
fi
chown -R "$NEW_U:$NEW_U" "/home/$NEW_U" 2>/dev/null || true

# 3. Préserve le hash de mot de passe réel depuis /etc/shadow (chpasswd -e)
OLD_HASH=$(awk -F: -v u="$OLD_U" '$1==u {print $2; exit}' /etc/shadow)
if [ -n "$OLD_HASH" ] && [ "$OLD_HASH" != "!" ] && [ "$OLD_HASH" != "*" ]; then
  printf '%s:%s\\n' "$NEW_U" "$OLD_HASH" | chpasswd -e
fi

# 4. Met à jour autologin ttyS0 vers le nouvel utilisateur (daemon-reload en arrière-plan)
mkdir -p /etc/systemd/system/serial-getty@ttyS0.service.d
cat <<EOF_GETTY > /etc/systemd/system/serial-getty@ttyS0.service.d/autologin.conf
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin $NEW_U --noclear %I 115200,38400,9600 vt220
EOF_GETTY
(systemctl daemon-reload >/dev/null 2>&1 &)

# 5. Autorisation ponctuelle pour basculer la session active vers le nouvel utilisateur
if [ -d /etc/sudoers.d ]; then
  printf '%s ALL=(root) NOPASSWD: /usr/bin/su - %s, /bin/su - %s\\n' "$OLD_U" "$NEW_U" "$NEW_U" > /etc/sudoers.d/99-mt-switch
  chmod 0440 /etc/sudoers.d/99-mt-switch
fi
`;
}

export function buildHotUsernameCleanupScript(oldUsername: string): string {
  const safeOld = posixSingleQuote(oldUsername.trim());
  return `rm -f /etc/sudoers.d/99-mt-switch
OLD_U=${safeOld}
if [ "$OLD_U" != "root" ] && id -u "$OLD_U" >/dev/null 2>&1; then
  userdel -r "$OLD_U" >/dev/null 2>&1 || true
fi
`;
}

export function buildHotResizeScript(geometry: TerminalGeometry): string {
  const cols = Math.max(20, Math.min(300, Math.round(geometry.cols || 80)));
  const rows = Math.max(8, Math.min(120, Math.round(geometry.rows || 24)));
  return `stty -F /dev/ttyS0 iutf8 rows ${rows} cols ${cols} 2>/dev/null || true
for p in $(ps -t ttyS0 -o pid= 2>/dev/null); do kill -WINCH "$p" 2>/dev/null || true; done
`;
}

/**
 * S'assure que le hook ~/.bash_logout (fermeture de fenêtre sur exit) et l'autologin
 * utilisateur sur ttyS0 sont bien installés, y compris pour les sessions OPFS restaurées.
 */
export function buildEnsureExitHookScript(
  username: string,
  hasNetworkRelay = false
): string {
  const safeUser = posixSingleQuote(username.trim());
  const netSnippet = hasNetworkRelay
    ? `
(
  dmesg -n 1 2>/dev/null || true
  if [ -z "$(ls /sys/class/net 2>/dev/null | grep -v '^lo$')" ]; then
    echo 1 > /sys/bus/pci/rescan 2>/dev/null || true
    sleep 1
    modprobe ne2k-pci 2>/dev/null || true
    sleep 1
  fi
  for iface in $(ls /sys/class/net 2>/dev/null | grep -v '^lo$'); do
    ip link set dev "$iface" up 2>/dev/null || ifconfig "$iface" up 2>/dev/null || true
    ip addr replace 192.168.86.100/24 dev "$iface" 2>/dev/null || true
    ip route replace default via 192.168.86.1 dev "$iface" 2>/dev/null || true
    printf 'nameserver 192.168.86.1\\n' > /etc/resolv.conf 2>/dev/null || true
  done
) >/dev/null 2>&1 &`
    : "";
  return `MT_USER=${safeUser}
# Garantit que sudo ne fait jamais de requête DNS (évite toute lenteur avant le mot de passe)
CUR_HOST=$(hostname 2>/dev/null || cat /etc/hostname 2>/dev/null || echo debian-lab)
if [ -n "$CUR_HOST" ] && ! grep -qE "^127\\.0\\.1\\.1[[:space:]]+$CUR_HOST([[:space:]]|\$)" /etc/hosts 2>/dev/null; then
  grep -v '^127\\.0\\.1\\.1[[:space:]]' /etc/hosts > /tmp/.mt_hosts 2>/dev/null || true
  printf '127.0.1.1\\t%s\\n' "$CUR_HOST" >> /tmp/.mt_hosts
  mv /tmp/.mt_hosts /etc/hosts 2>/dev/null || true
fi
if [ -d /etc/sudoers.d ] && ! grep -q "!use_pty" /etc/sudoers.d/10-mysterious-sudo 2>/dev/null; then
  printf 'Defaults !fqdn, !mail_badpass, !use_pty\\n%%sudo ALL=(ALL:ALL) ALL\\n' > /etc/sudoers.d/10-mysterious-sudo
  chmod 0440 /etc/sudoers.d/10-mysterious-sudo 2>/dev/null || true
fi
if [ -d /etc/apt/apt.conf.d ] && [ ! -f /etc/apt/apt.conf.d/99-mt-fast ]; then
  printf 'Acquire::ForceIPv4 "true";\\nAcquire::Retries "2";\\n' > /etc/apt/apt.conf.d/99-mt-fast
fi
${APT_CUSTOM_WRAPPER_SNIPPET}
${FAST_NANO_AND_TMPFS_SNIPPET}
# Migre à chaud /home vers le disque 9p (256 Go libres) sur les sessions OPFS existantes sans perte de fichiers
# (n'utilise PAS mount --move qui échoue sous systemd shared mount propagation)
if ! grep -q ' /home 9p ' /proc/mounts 2>/dev/null; then
  dmesg -n 1 2>/dev/null || true
  echo 1 > /sys/bus/pci/rescan 2>/dev/null || true
  modprobe virtio_pci 2>/dev/null || true
  modprobe 9pnet_virtio 2>/dev/null || true
  modprobe 9p 2>/dev/null || true
  mkdir -p /run/.mt-home-bak
  cp -a /home/. /run/.mt-home-bak/ 2>/dev/null || true
  if mount -t 9p -o trans=virtio,version=9p2000.L,cache=loose host9p /home 2>/dev/null; then
    cp -a /run/.mt-home-bak/. /home/ 2>/dev/null || true
  fi
  rm -rf /run/.mt-home-bak
fi
USER_HOME=$(getent passwd "$MT_USER" | cut -d: -f6)
[ -n "$USER_HOME" ] || USER_HOME="/home/$MT_USER"
if [ -d "$USER_HOME" ] && ! grep -q "MT_HISTORY_SYNC" "$USER_HOME/.bashrc" 2>/dev/null; then
  cat <<'EOF_HIST' >> "$USER_HOME/.bashrc"

# MT_HISTORY_SYNC — Enregistre immédiatement chaque commande dans ~/.bash_history + checkwinsize
shopt -s histappend checkwinsize 2>/dev/null || true
HISTSIZE=5000
HISTFILESIZE=10000
PROMPT_COMMAND="history -a\${PROMPT_COMMAND:+;\$PROMPT_COMMAND}"
EOF_HIST
  chown "$MT_USER:$MT_USER" "$USER_HOME/.bashrc" 2>/dev/null || true
fi
if [ -d "$USER_HOME" ] && ! grep -q "MT_TERM_EXIT" "$USER_HOME/.bash_logout" 2>/dev/null; then
  cat <<'EOF_LOGOUT' > "$USER_HOME/.bash_logout"
# MT_TERM_EXIT — Ferme la fenêtre du terminal lorsque le shell de connexion quitte
if [ "$(tty 2>/dev/null)" = "/dev/ttyS0" ] && [ "\${SHLVL:-1}" -le 1 ]; then
  printf '\\033]777;mt-%s\\007' 'term-exit'
fi
EOF_LOGOUT
  chown "$MT_USER:$MT_USER" "$USER_HOME/.bash_logout" 2>/dev/null || true
fi
mkdir -p /etc/systemd/system/serial-getty@ttyS0.service.d
if ! grep -q -- "--autologin $MT_USER" /etc/systemd/system/serial-getty@ttyS0.service.d/autologin.conf 2>/dev/null; then
  cat <<EOF_GETTY > /etc/systemd/system/serial-getty@ttyS0.service.d/autologin.conf
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin $MT_USER --noclear %I 115200,38400,9600 vt220
EOF_GETTY
  (systemctl daemon-reload >/dev/null 2>&1 &)
fi${netSnippet}
`;
}

/**
 * Construit un paquet requête/réponse (`MTQRY:<id>:<base64>\n`) pour /dev/ttyS1.
 */
export function buildControlQueryPacket(
  queryId: string,
  shellScript: string
): string {
  return `\nMTQRY:${queryId}:${encodeUtf8ToBase64(shellScript)}\n`;
}

/**
 * Liste les entrées d'un répertoire Debian au format TSV sûr (type\tsize\tmtime\tperms\tname).
 */
export function buildListDirScript(
  dirPath: string,
  includeHidden = false
): string {
  const safeDir = posixSingleQuote(dirPath);
  const lsFlag = includeHidden ? "-A" : "";
  return `TARGET=${safeDir}
if [ ! -d "$TARGET" ]; then exit 0; fi
cd "$TARGET" 2>/dev/null || exit 0
for name in $(ls -1 ${lsFlag} 2>/dev/null | sed 's/ /__MT_SP__/g'); do
  real=$(printf '%s' "$name" | sed 's/__MT_SP__/ /g')
  [ "$real" = "." ] || [ "$real" = ".." ] && continue
  if [ -L "$real" ]; then
    if [ -d "$real" ]; then ftype="dir"; else ftype="symlink"; fi
  elif [ -d "$real" ]; then
    ftype="dir"
  else
    ftype="file"
  fi
  meta=$(stat -c '%s\t%Y\t%A' "$real" 2>/dev/null || printf '0\t0\t----------')
  printf '%s\t%s\t%s\n' "$ftype" "$meta" "$real"
done
`;
}

/**
 * Liste ultra-rapide en un seul appel `stat` (zéro `find`, zéro boucle de fork par fichier).
 * Format TSV strict : type\tsize\tmtime\tperms\tname
 */
export function buildSafeListDirScript(
  dirPath: string,
  includeHidden = false
): string {
  const safeDir = posixSingleQuote(dirPath);
  const shoptFlags = includeHidden ? "nullglob dotglob" : "nullglob";
  return `cd ${safeDir} 2>/dev/null || exit 0
shopt -s ${shoptFlags}
set -- *
[ $# -gt 0 ] && LC_ALL=C stat -c $'%F\\t%s\\t%Y\\t%A\\t%n' -- "$@" 2>/dev/null || true
`;
}

export function buildReadFileScript(filePath: string, maxBytes = 131072): string {
  const safePath = posixSingleQuote(filePath);
  return `head -c ${maxBytes} ${safePath} 2>/dev/null || true\n`;
}

export function buildWriteFileScript(
  filePath: string,
  content: string,
  ownerUser: string
): string {
  const safePath = posixSingleQuote(filePath);
  const safeOwner = posixSingleQuote(ownerUser.trim());
  const b64 = encodeUtf8ToBase64(content);
  return `set -e
printf '%s' ${posixSingleQuote(b64)} | base64 -d > ${safePath}
chown ${safeOwner}:${safeOwner} ${safePath} 2>/dev/null || true
`;
}

export function buildMkdirScript(dirPath: string, ownerUser: string): string {
  const safePath = posixSingleQuote(dirPath);
  const safeOwner = posixSingleQuote(ownerUser.trim());
  return `set -e
mkdir -p ${safePath}
chown ${safeOwner}:${safeOwner} ${safePath} 2>/dev/null || true
`;
}

export function buildTouchFileScript(
  filePath: string,
  ownerUser: string
): string {
  const safePath = posixSingleQuote(filePath);
  const safeOwner = posixSingleQuote(ownerUser.trim());
  return `set -e
touch ${safePath}
chown ${safeOwner}:${safeOwner} ${safePath} 2>/dev/null || true
`;
}

export function buildRenamePathScript(
  oldPath: string,
  newPath: string
): string {
  return `set -e
mv -- ${posixSingleQuote(oldPath)} ${posixSingleQuote(newPath)}
`;
}

export function buildDeletePathScript(
  targetPath: string,
  trashDir: string,
  permanent: boolean
): string {
  const safeTarget = posixSingleQuote(targetPath);
  if (permanent) {
    return `set -e
rm -rf -- ${safeTarget}
`;
  }
  const safeTrash = posixSingleQuote(trashDir);
  return `set -e
mkdir -p ${safeTrash}
base=$(basename -- ${safeTarget})
dest=${safeTrash}/"$base"
if [ -e "$dest" ]; then
  dest=${safeTrash}/"$base.$(date +%s)"
fi
mv -- ${safeTarget} "$dest"
`;
}

/**
 * Lit le répertoire courant réel du shell bash actif de l'utilisateur sur ttyS0.
 */
export function buildGetTerminalCwdScript(username: string): string {
  const safeUser = posixSingleQuote(username.trim());
  return `PID=$(ps -t ttyS0 -o pid=,comm=,user= 2>/dev/null | awk -v u=${safeUser} '($2=="bash"||$2=="-bash") && $3==u {p=$1} END {print p}')
if [ -z "$PID" ]; then
  PID=$(ps -t ttyS0 -o pid=,comm= 2>/dev/null | awk '$2=="bash"||$2=="-bash" {p=$1} END {print p}')
fi
if [ -n "$PID" ] && [ -L "/proc/$PID/cwd" ]; then
  readlink -f "/proc/$PID/cwd" 2>/dev/null || true
fi
`;
}

/**
 * Empaquette /home/<username> (fichiers + .bash_history + .bashrc) dans une archive
 * directement sur le montage 9p (/home/<archiveNameIn9p>) pour lecture instantanée côté JS.
 */
export function buildExportHomeTarScript(
  username: string,
  archiveNameIn9p: string,
  gzip: boolean
): string {
  const safeUser = posixSingleQuote(username.trim());
  const safeArchive = posixSingleQuote(`/home/${archiveNameIn9p}`);
  const tarFlags = gzip ? "-czf" : "-cf";
  return `set -e
grep -q ' /home 9p ' /proc/mounts 2>/dev/null
USER_HOME=$(getent passwd ${safeUser} | cut -d: -f6)
[ -n "$USER_HOME" ] || USER_HOME="/home/"${safeUser}
[ -d "$USER_HOME" ]
rm -f ${safeArchive}
tar ${tarFlags} ${safeArchive} \
  --exclude='.local/share/Trash' \
  --exclude='.cache' \
  --exclude='.mt-*' \
  -C "$USER_HOME" . 2>/dev/null || tar ${tarFlags} ${safeArchive} -C "$USER_HOME" .
sync ${safeArchive} 2>/dev/null || true
`;
}

/**
 * Extrait une archive (.tar ou .tar.gz) déposée par JS sur le montage 9p (/home/<archiveNameIn9p>)
 * directement dans /home/<username>, restaure les propriétaires et préserve les hooks SIMPLE VM.
 */
export function buildImportHomeTarScript(
  username: string,
  archiveNameIn9p: string,
  gzip: boolean
): string {
  const safeUser = posixSingleQuote(username.trim());
  const safeArchive = posixSingleQuote(`/home/${archiveNameIn9p}`);
  const tarFlags = gzip ? "-xzf" : "-xf";
  return `set -e
MT_USER=${safeUser}
USER_HOME=$(getent passwd "$MT_USER" | cut -d: -f6)
[ -n "$USER_HOME" ] || USER_HOME="/home/$MT_USER"
mkdir -p "$USER_HOME"
tar ${tarFlags} ${safeArchive} -C "$USER_HOME"
rm -f ${safeArchive}
if ! grep -q "MT_DEBIAN_PROMPT" "$USER_HOME/.bashrc" 2>/dev/null; then
  cat <<'EOF_BASHRC' >> "$USER_HOME/.bashrc"

# MT_DEBIAN_PROMPT — Prompt Debian 12 standard
export TERM=xterm-256color
shopt -s checkwinsize 2>/dev/null || true
force_color_prompt=yes
PS1='\\[\\033[01;32m\\]\\u@\\h\\[\\033[00m\\]:\\[\\033[01;34m\\]\\w\\[\\033[00m\\]\\$ '
shopt -u progcomp 2>/dev/null || true
alias ls='ls --color=auto'
alias grep='grep --color=auto'
alias ll='ls -alF'
alias la='ls -A'
alias l='ls -CF'
EOF_BASHRC
fi
if ! grep -q "MT_HISTORY_SYNC" "$USER_HOME/.bashrc" 2>/dev/null; then
  cat <<'EOF_HIST' >> "$USER_HOME/.bashrc"

# MT_HISTORY_SYNC — Enregistre immédiatement chaque commande dans ~/.bash_history + checkwinsize
shopt -s histappend checkwinsize 2>/dev/null || true
HISTSIZE=5000
HISTFILESIZE=10000
PROMPT_COMMAND="history -a\${PROMPT_COMMAND:+;\$PROMPT_COMMAND}"
EOF_HIST
fi
chown -R "$MT_USER:$MT_USER" "$USER_HOME" 2>/dev/null || true
`;
}

export function buildCleanup9pFileScript(archiveNameIn9p: string): string {
  return `rm -f ${posixSingleQuote(`/home/${archiveNameIn9p}`)} 2>/dev/null || true\n`;
}

/**
 * Verrouille (/home en lecture seule : EROFS) ou déverrouille (/home en lecture/écriture)
 * le montage /home au niveau du noyau Linux lorsque le stockage externe ou navigateur est plein.
 * Empêche toute création/modification silencieuse dans le terminal tant que l'espace n'est pas libéré
 * ou que l'utilisateur n'a pas basculé vers Google Drive / Disque PC.
 */
export function buildSetHomeReadOnlyScript(readOnly: boolean): string {
  if (readOnly) {
    return `set -e
if grep -q ' /home ' /proc/mounts 2>/dev/null; then
  mount -o remount,ro /home 2>/dev/null || true
fi
`;
  }
  return `set -e
if grep -q ' /home ' /proc/mounts 2>/dev/null; then
  mount -o remount,rw /home 2>/dev/null || true
fi
`;
}

/**
 * Renvoie l'espace disque utilisé/disponible de /home et le poids du répertoire personnel.
 * Format TSV : mountType\ttotalBytes\tavailBytes\thomeUsedBytes
 */
export function buildHomeDiskUsageScript(username: string): string {
  const safeUser = posixSingleQuote(username.trim());
  return `USER_HOME=$(getent passwd ${safeUser} | cut -d: -f6)
[ -n "$USER_HOME" ] || USER_HOME="/home/"${safeUser}
MTYPE=$(awk '$2=="/home"{print $3}' /proc/mounts | tail -n 1)
[ -n "$MTYPE" ] || MTYPE="ext4"
DF_LINE=$(df -B1 /home 2>/dev/null | awk 'NR==2 {print $2 "\\t" $4}')
[ -n "$DF_LINE" ] || DF_LINE="0\\t0"
HOME_USED=$(du -sb "$USER_HOME" 2>/dev/null | awk '{print $1}')
[ -n "$HOME_USED" ] || HOME_USED="0"
printf '%s\\t%s\\t%s\\n' "$MTYPE" "$DF_LINE" "$HOME_USED"
`;
}
