#!/usr/bin/env bash
# ==============================================================================
# SIMPLE VM — Mise à niveau rapide de l'image Debian existante (sans debootstrap)
# ==============================================================================
# Monte l'image `debian12-bookworm-i386.img` existante (~912 Mo libres), y installe
# tous les outils essentiels (SSH, gcc/g++/make, Python, Git, curl/wget, vim, etc.),
# configure sudo instantané (`Defaults !fqdn, !mail_badpass`), apt IPv4 et `ne2k-pci`,
# puis nettoie et recalcule la taille & SHA-256.
#
# Usage :
#   sudo ./scripts/upgrade-debian-image.sh
# ==============================================================================

set -euo pipefail

IMAGE_PATH="${IMAGE_PATH:-./debian-build/debian12-bookworm-i386.img}"
MOUNT_DIR=""
LOOP_DEV=""

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERREUR] Exécutez ce script avec sudo : sudo $0" >&2
  exit 1
fi

if [[ ! -f "${IMAGE_PATH}" ]]; then
  echo "[ERREUR] Image introuvable : ${IMAGE_PATH}" >&2
  exit 1
fi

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

MOUNT_DIR="$(mktemp -d /tmp/mt-debian-upgrade.XXXXXX)"
LOOP_DEV="$(losetup --find --partscan --show "${IMAGE_PATH}")"
PART_DEV="${LOOP_DEV}p1"

for _ in $(seq 1 20); do
  [[ -b "${PART_DEV}" ]] && break
  sleep 0.25
done
if [[ ! -b "${PART_DEV}" ]]; then
  echo "[ERREUR] Partition ${PART_DEV} introuvable." >&2
  exit 1
fi

echo "==> [1/4] Montage de ${IMAGE_PATH}..."
mount "${PART_DEV}" "${MOUNT_DIR}"
mount --bind /dev "${MOUNT_DIR}/dev"
mount --bind /dev/pts "${MOUNT_DIR}/dev/pts"
mount -t proc proc "${MOUNT_DIR}/proc"
mount -t sysfs sysfs "${MOUNT_DIR}/sys"
cp /etc/resolv.conf "${MOUNT_DIR}/etc/resolv.conf"

echo "==> [2/4] Installation des outils Linux essentiels + optimisations boot v86 / sudo / apt / ne2k..."
chroot "${MOUNT_DIR}" /bin/bash -euo pipefail <<'CHROOT_EOF'
export DEBIAN_FRONTEND=noninteractive

# Pilotes disque IDE PIIX3 de v86 + blacklist floppy (évite les timeouts fd0/fd1 et initramfs)
mkdir -p /etc/initramfs-tools /etc/modprobe.d
for mod in pata_legacy ata_piix ata_generic sd_mod ext4; do
  grep -qxF "$mod" /etc/initramfs-tools/modules 2>/dev/null || echo "$mod" >> /etc/initramfs-tools/modules
done
echo "blacklist floppy" > /etc/modprobe.d/no-floppy.conf
echo "options pata_legacy all=1" > /etc/modprobe.d/v86-ide.conf

if [[ -f /etc/default/grub ]] && ! grep -q "modprobe.blacklist=floppy" /etc/default/grub; then
  sed -i 's/GRUB_CMDLINE_LINUX_DEFAULT="\(.*\)"/GRUB_CMDLINE_LINUX_DEFAULT="\1 modprobe.blacklist=floppy"/' /etc/default/grub
fi

if [[ "${FIX_BOOT_ONLY:-0}" != "1" ]]; then
  apt-get update
  apt-get install -y --no-install-recommends \
    openssh-client openssh-server \
    curl wget net-tools rsync traceroute tcpdump netcat-openbsd \
    nmap whois socat mtr-tiny iputils-tracepath \
    gcc g++ make gdb libc6-dev python3 python3-pip python3-venv git bc jq patch diffutils \
    sqlite3 gawk flex bison shellcheck ripgrep fzf \
    strace ltrace psmisc pciutils ncdu dos2unix pv time \
    vim tree htop tmux screen unzip zip bzip2 xz-utils file lsof man-db cron dialog ncurses-term
fi

# Services lourds désactivés au boot (activables à la demande avec sudo systemctl start ssh)
systemctl disable ssh.service cron.service >/dev/null 2>&1 || true

# sudo instantané : jamais de requête DNS, jamais de mail, jamais de PTY secondaire sur ttyS0
mkdir -p /etc/sudoers.d
cat <<'SUDO_EOF' > /etc/sudoers.d/10-mysterious-sudo
Defaults !fqdn, !mail_badpass, !use_pty
%sudo ALL=(ALL:ALL) ALL
SUDO_EOF
chmod 0440 /etc/sudoers.d/10-mysterious-sudo

# apt IPv4 uniquement (évite les timeouts DNS IPv6 en v86/Wisp)
mkdir -p /etc/apt/apt.conf.d
cat <<'APT_EOF' > /etc/apt/apt.conf.d/99-mt-fast
Acquire::ForceIPv4 "true";
Acquire::Retries "2";
APT_EOF

# Précharge ne2k-pci pour eth0 immédiat sans rescan PCI
grep -qxF "ne2k-pci" /etc/modules 2>/dev/null || echo "ne2k-pci" >> /etc/modules

# Reconstruit l'initramfs et GRUB avec les pilotes IDE v86 et blacklist floppy
update-initramfs -u -k all
update-grub

# Nettoyage du cache APT (économie de place + chargement plus rapide)
apt-get autoremove -y
apt-get clean
rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/* /var/log/*.log /var/log/apt/*
CHROOT_EOF

echo "==> [3/4] Espace disque restant + zéro-remplissage..."
df -h "${MOUNT_DIR}"
dd if=/dev/zero of="${MOUNT_DIR}/zero.fill" bs=1M status=none || true
rm -f "${MOUNT_DIR}/zero.fill"
sync

echo "==> [4/4] Démontage et empreinte SHA-256..."
cleanup
trap - EXIT

IMG_BYTES="$(stat -c %s "${IMAGE_PATH}")"
IMG_SHA256="$(sha256sum "${IMAGE_PATH}" | awk '{print $1}')"
echo "================================================================"
echo "Image mise à niveau : ${IMAGE_PATH}"
echo "Taille  : ${IMG_BYTES} octets ($((IMG_BYTES / 1024 / 1024)) Mo)"
echo "SHA-256 : ${IMG_SHA256}"
echo "================================================================"
echo "Pensez à régénérer ensuite debian12-init.state.gz et à ré-uploader les 2 fichiers."
