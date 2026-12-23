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
 * Construit le script d'initialisation root exécuté dans Debian 12 via ttyS0
 * derrière l'écran de chargement, avant le basculement vers l'utilisateur.
 */
export function buildInitialProvisioningCommand(
  credentials: UserCredentials,
  geometry: TerminalGeometry,
  hasNetworkRelay: boolean
): string {
  const safeUser = posixSingleQuote(credentials.username.trim());
  const safeHost = posixSingleQuote(credentials.hostname.trim());
  const safeUserPass = posixSingleQuote(credentials.userPassword);
  const safeRootPass = posixSingleQuote(credentials.rootPassword);
  const cols = Math.max(40, Math.min(300, Math.round(geometry.cols || 100)));
  const rows = Math.max(12, Math.min(120, Math.round(geometry.rows || 30)));

  const script = `#!/bin/sh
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

# 1b. Accélération apt (IPv4 uniquement -> évite les timeouts DNS IPv6 en v86/Wisp)
if [ -d /etc/apt/apt.conf.d ]; then
  printf 'Acquire::ForceIPv4 "true";\nAcquire::Retries "2";\n' > /etc/apt/apt.conf.d/99-mt-fast
fi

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
if [ ! -f "$USER_HOME/.bashrc" ] && [ -f /etc/skel/.bashrc ]; then
  cp /etc/skel/.bashrc "$USER_HOME/.bashrc"
fi
touch "$USER_HOME/.bashrc"
if ! grep -q "MT_DEBIAN_PROMPT" "$USER_HOME/.bashrc" 2>/dev/null; then
  cat <<'EOF_BASHRC' >> "$USER_HOME/.bashrc"

# MT_DEBIAN_PROMPT — Prompt Debian 12 standard
export TERM=xterm-256color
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

  const encoded = encodeUtf8ToBase64(script);
  // Utilise un script temporaire en RAM (/run) immédiatement supprimé après exécution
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
  const cols = Math.max(40, Math.min(300, Math.round(geometry.cols || 100)));
  const rows = Math.max(12, Math.min(120, Math.round(geometry.rows || 30)));
  return `stty rows ${rows} cols ${cols} 2>/dev/null; export TERM=xterm-256color; history -c 2>/dev/null; exec su - ${posixSingleQuote(username.trim())}\n`;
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
  const cols = Math.max(40, Math.min(300, Math.round(geometry.cols || 100)));
  const rows = Math.max(12, Math.min(120, Math.round(geometry.rows || 30)));
  return `stty -F /dev/ttyS0 rows ${rows} cols ${cols} 2>/dev/null || true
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
USER_HOME=$(getent passwd "$MT_USER" | cut -d: -f6)
[ -n "$USER_HOME" ] || USER_HOME="/home/$MT_USER"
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
