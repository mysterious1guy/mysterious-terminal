#!/usr/bin/env bash
# ==============================================================================
# Mysterious Terminal — Constructeur reproductible d'image Debian 12 (Bookworm) i386
# ==============================================================================
# Génère une image disque brute bootable (MBR + ext4 + GRUB série ttyS0 + noyau
# linux-image-686) optimisée pour v86 (WebAssembly).
#
# Prérequis sur l'hôte Linux (ou utilisez `scripts/build-debian-image.Dockerfile`) :
#   sudo apt-get install -y debootstrap parted dosfstools e2fsprogs grub-pc-bin \
#                           grub2-common mount util-linux ca-certificates
#
# Usage :
#   sudo ./scripts/build-debian-image.sh
#   sudo IMAGE_SIZE_MB=1536 OUTPUT_DIR=./debian-build ./scripts/build-debian-image.sh
#
# IMPORTANT :
# Ne commitez JAMAIS les fichiers `.img` générés dans Git (.gitignore les exclut).
# Hébergez l'image sur Cloudflare R2, Hugging Face ou GitHub Releases (voir fin du script).
# ==============================================================================

set -euo pipefail

DEBIAN_SUITE="${DEBIAN_SUITE:-bookworm}"
DEBIAN_ARCH="i386"
DEBIAN_MIRROR="${DEBIAN_MIRROR:-http://deb.debian.org/debian}"
IMAGE_SIZE_MB="${IMAGE_SIZE_MB:-2048}"
OUTPUT_DIR="${OUTPUT_DIR:-./debian-build}"
IMAGE_NAME="${IMAGE_NAME:-debian12-bookworm-i386.img}"
IMAGE_PATH="${OUTPUT_DIR}/${IMAGE_NAME}"
MOUNT_DIR=""
LOOP_DEV=""

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERREUR] Ce script doit être exécuté en root (utilisez sudo ou build-debian-image.Dockerfile)." >&2
  exit 1
fi

for cmd in debootstrap parted losetup mkfs.ext4 grub-install chroot sha256sum; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "[ERREUR] Commande requise introuvable : ${cmd}" >&2
    exit 1
  fi
done

cleanup() {
  set +e
  if [[ -n "${MOUNT_DIR}" && -d "${MOUNT_DIR}" ]]; then
    umount -lf "${MOUNT_DIR}/dev/pts" 2>/dev/null || true
    umount -lf "${MOUNT_DIR}/dev" 2>/dev/null || true
    umount -lf "${MOUNT_DIR}/proc" 2>/dev/null || true
    umount -lf "${MOUNT_DIR}/sys" 2>/dev/null || true
    umount -lf "${MOUNT_DIR}" 2>/dev/null || true
    rmdir "${MOUNT_DIR}" 2>/dev/null || true
  fi
  if [[ -n "${LOOP_DEV}" ]]; then
    losetup -d "${LOOP_DEV}" 2>/dev/null || true
  fi
}
trap cleanup EXIT

mkdir -p "${OUTPUT_DIR}"
MOUNT_DIR="$(mktemp -d /tmp/mt-debian-root.XXXXXX)"

echo "==> [1/7] Création du disque brut ${IMAGE_PATH} (${IMAGE_SIZE_MB} Mo)..."
rm -f "${IMAGE_PATH}"
truncate -s "${IMAGE_SIZE_MB}M" "${IMAGE_PATH}"

echo "==> [2/7] Partitionnement MBR + ext4..."
parted -s "${IMAGE_PATH}" mklabel msdos
parted -s "${IMAGE_PATH}" mkpart primary ext4 1MiB 100%
parted -s "${IMAGE_PATH}" set 1 boot on

LOOP_DEV="$(losetup --find --partscan --show "${IMAGE_PATH}")"
PART_DEV="${LOOP_DEV}p1"

# Attend que le nœud de partition soit exposé par le noyau
for _ in $(seq 1 20); do
  [[ -b "${PART_DEV}" ]] && break
  sleep 0.25
done
if [[ ! -b "${PART_DEV}" ]]; then
  echo "[ERREUR] Partition ${PART_DEV} introuvable après losetup." >&2
  exit 1
fi

mkfs.ext4 -F -m 1 -L "DEBIAN12" "${PART_DEV}"
ROOT_UUID="$(blkid -s UUID -o value "${PART_DEV}")"
mount "${PART_DEV}" "${MOUNT_DIR}"

echo "==> [3/7] Bootstrap minimal Debian ${DEBIAN_SUITE} (${DEBIAN_ARCH})..."
debootstrap \
  --arch="${DEBIAN_ARCH}" \
  --variant=minbase \
  --include="apt-utils,ca-certificates,systemd-sysv,udev,kmod,sudo,locales,nano,less,procps,iproute2,isc-dhcp-client,iputils-ping,dnsutils,bash-completion,initramfs-tools,gnupg" \
  "${DEBIAN_SUITE}" \
  "${MOUNT_DIR}" \
  "${DEBIAN_MIRROR}"

echo "==> [4/7] Montage des systèmes virtuels et configuration système..."
mount --bind /dev "${MOUNT_DIR}/dev"
mount --bind /dev/pts "${MOUNT_DIR}/dev/pts"
mount -t proc proc "${MOUNT_DIR}/proc"
mount -t sysfs sysfs "${MOUNT_DIR}/sys"

cat <<EOF > "${MOUNT_DIR}/etc/fstab"
UUID=${ROOT_UUID}  /  ext4  errors=remount-ro,noatime  0  1
EOF

echo "debian" > "${MOUNT_DIR}/etc/hostname"
cat <<'EOF' > "${MOUNT_DIR}/etc/hosts"
127.0.0.1	localhost
127.0.1.1	debian
::1		localhost ip6-localhost ip6-loopback
EOF

cat <<EOF > "${MOUNT_DIR}/etc/apt/sources.list"
deb ${DEBIAN_MIRROR} ${DEBIAN_SUITE} main contrib non-free-firmware
deb ${DEBIAN_MIRROR} ${DEBIAN_SUITE}-updates main contrib non-free-firmware
deb http://security.debian.org/debian-security ${DEBIAN_SUITE}-security main contrib non-free-firmware
EOF

# Configuration réseau DHCP automatique sur eth0 (virtio_net / ne2k)
mkdir -p "${MOUNT_DIR}/etc/network/interfaces.d"
cat <<'EOF' > "${MOUNT_DIR}/etc/network/interfaces"
auto lo
iface lo inet loopback

allow-hotplug eth0
iface eth0 inet dhcp
EOF

# Autologin root sur ttyS0 : le contrôleur JS Mysterious Terminal injecte ensuite
# l'utilisateur, le hostname et les mots de passe, puis exécute `exec su - <user>`.
mkdir -p "${MOUNT_DIR}/etc/systemd/system/serial-getty@ttyS0.service.d"
cat <<'EOF' > "${MOUNT_DIR}/etc/systemd/system/serial-getty@ttyS0.service.d/autologin.conf"
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin root --noclear %I 115200,38400,9600 vt220
EOF

# Désactive les services inutiles en VM navigateur pour accélérer le boot v86
chroot "${MOUNT_DIR}" /bin/bash -euo pipefail <<'CHROOT_EOF'
export DEBIAN_FRONTEND=noninteractive

# Locales UTF-8
sed -i 's/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen
sed -i 's/^# *fr_FR.UTF-8/fr_FR.UTF-8/' /etc/locale.gen
locale-gen
update-locale LANG=fr_FR.UTF-8

# Mot de passe root temporaire (immédiatement remplacé par le formulaire au démarrage)
echo "root:debian" | chpasswd

# Précharge les pilotes disque IDE PIIX3 de v86 dans l'initramfs et bloque floppy (évite 60s de timeout I/O fd0/fd1)
mkdir -p /etc/initramfs-tools /etc/modprobe.d
cat <<'MODS_EOF' >> /etc/initramfs-tools/modules
pata_legacy
ata_piix
ata_generic
sd_mod
ext4
MODS_EOF
echo "blacklist floppy" > /etc/modprobe.d/no-floppy.conf
echo "options pata_legacy all=1" > /etc/modprobe.d/v86-ide.conf

# Libère le cache APT issu de debootstrap avant d'installer le noyau et l'initramfs
apt-get clean

# Installation du noyau 32-bit x86 (i686), GRUB PC (SeaBIOS compatible v86)
# et de la suite complète d'outils Linux pour les étudiants (SSH, C/C++, Python, Git, réseau, etc.)
# afin que `sudo apt install` ne soit presque jamais nécessaire.
apt-get update
apt-get install -y --no-install-recommends \
  linux-image-686 grub-pc \
  openssh-client openssh-server \
  curl wget net-tools rsync traceroute tcpdump netcat-openbsd \
  nmap whois socat mtr-tiny iputils-tracepath \
  gcc g++ make gdb libc6-dev python3 python3-pip python3-venv git bc jq patch diffutils \
  sqlite3 gawk flex bison shellcheck ripgrep fzf \
  strace ltrace psmisc pciutils ncdu dos2unix pv time \
  vim tree htop tmux screen unzip zip bzip2 xz-utils file lsof man-db cron dialog ncurses-term

# Désactive sshd et cron au démarrage (0 Mo RAM / 0 CPU gaspillés ; activables via `sudo systemctl start ssh`)
systemctl disable ssh.service cron.service >/dev/null 2>&1 || true

# Configuration sudo instantanée (jamais de requête DNS, mail ni PTY secondaire avant le mot de passe)
mkdir -p /etc/sudoers.d
cat <<'SUDO_EOF' > /etc/sudoers.d/10-mysterious-sudo
Defaults !fqdn, !mail_badpass, !use_pty
%sudo ALL=(ALL:ALL) ALL
SUDO_EOF
chmod 0440 /etc/sudoers.d/10-mysterious-sudo

# Accélération apt (IPv4 uniquement -> évite les timeouts DNS IPv6 en v86/Wisp)
mkdir -p /etc/apt/apt.conf.d
cat <<'APT_EOF' > /etc/apt/apt.conf.d/99-mt-fast
Acquire::ForceIPv4 "true";
Acquire::Retries "2";
APT_EOF

# Précharge la carte réseau ne2k-pci (eth0 immédiat sans rescan PCI)
echo "ne2k-pci" >> /etc/modules

# Configuration GRUB optimisée pour boot instantané sur console série ttyS0
cat <<'GRUB_EOF' > /etc/default/grub
GRUB_DEFAULT=0
GRUB_TIMEOUT=0
GRUB_DISTRIBUTOR="Debian"
GRUB_CMDLINE_LINUX_DEFAULT="console=ttyS0,115200n8 net.ifnames=0 biosdevname=0 quiet mitigations=off modprobe.blacklist=floppy"
GRUB_CMDLINE_LINUX=""
GRUB_TERMINAL="serial"
GRUB_SERIAL_COMMAND="serial --speed=115200 --unit=0 --word=8 --parity=no --stop=1"
GRUB_DISABLE_OS_PROBER=true
GRUB_EOF

# Active la console série ttyS0 et masque getty sur tty2..tty6 pour économiser la RAM
systemctl enable serial-getty@ttyS0.service
systemctl mask getty@tty1.service || true
systemctl mask systemd-timesyncd.service || true

# Nettoyage strict des caches APT pour réduire la taille de l'image
apt-get autoremove -y
apt-get clean
rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/* /var/log/*.log /var/log/apt/*
CHROOT_EOF

echo "==> [5/7] Installation de GRUB sur le MBR de ${LOOP_DEV}..."
grub-install \
  --target=i386-pc \
  --boot-directory="${MOUNT_DIR}/boot" \
  --modules="part_msdos ext2" \
  --recheck \
  "${LOOP_DEV}"

chroot "${MOUNT_DIR}" update-grub

echo "==> [6/7] Zéro-remplissage de l'espace libre (améliore la compression)..."
dd if=/dev/zero of="${MOUNT_DIR}/zero.fill" bs=1M status=none || true
rm -f "${MOUNT_DIR}/zero.fill"
sync

echo "==> [7/7] Finalisation et calcul de l'empreinte SHA-256..."
cleanup
trap - EXIT

IMG_BYTES="$(stat -c %s "${IMAGE_PATH}")"
IMG_SHA256="$(sha256sum "${IMAGE_PATH}" | awk '{print $1}')"

cat <<SUMMARY

================================================================================
Image Debian 12 (Bookworm) i386 générée avec succès !
================================================================================
Fichier : ${IMAGE_PATH}
Taille  : ${IMG_BYTES} octets ($((IMG_BYTES / 1024 / 1024)) Mo)
SHA-256 : ${IMG_SHA256}

--- Variables à renseigner dans .env.local / Vercel ---
NEXT_PUBLIC_DEBIAN_IMAGE_URL=<URL_PUBLIQUE_CDN>/${IMAGE_NAME}
NEXT_PUBLIC_DEBIAN_IMAGE_SIZE_BYTES=${IMG_BYTES}
NEXT_PUBLIC_DEBIAN_IMAGE_SHA256=${IMG_SHA256}

--- Option 1 : Upload vers Cloudflare R2 (Recommandé — gratuit 10 Go) ---
1) wrangler r2 bucket create mysterious-terminal-assets
2) wrangler r2 object put mysterious-terminal-assets/${IMAGE_NAME} --file="${IMAGE_PATH}" --content-type="application/octet-stream"
3) Activez le domaine public R2 (ou custom domain) et ajoutez les en-têtes CORS/CORP :
   - Access-Control-Allow-Origin: *
   - Cross-Origin-Resource-Policy: cross-origin

--- Option 2 : Upload vers Hugging Face Datasets (Gratuit + CORS natif) ---
   huggingface-cli upload <votre-user>/mysterious-terminal-assets "${IMAGE_PATH}" "${IMAGE_NAME}" --repo-type dataset
   URL directe : https://huggingface.co/datasets/<votre-user>/mysterious-terminal-assets/resolve/main/${IMAGE_NAME}

--- Option 3 : Upload vers GitHub Releases ---
   gh release create v1.0-assets "${IMAGE_PATH}" --title "Debian 12 i386 Assets"
   (Note : GitHub Releases n'envoie pas toujours CORP: cross-origin ; utilisez
   Cloudflare R2 ou un Worker proxy CORS/CORP en production COOP/COEP.)

--- Générer un snapshot mémoire rapide (NEXT_PUBLIC_DEBIAN_STATE_URL) ---
1) Chargez "${IMAGE_PATH}" localement dans /terminal.
2) Une fois le premier boot terminé, ouvrez Paramètres -> Exporter la session
   (ou utilisez v86 save_state() à l'état root) et hébergez le fichier sur le
   même bucket CDN.
================================================================================
SUMMARY
