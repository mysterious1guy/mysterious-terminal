# Environnement Docker reproductible pour construire l'image Debian 12 i386
# compatible v86 depuis n'importe quel OS (Linux, macOS, Windows WSL2).
#
# Usage :
#   docker build -f scripts/build-debian-image.Dockerfile -t mt-debian-builder .
#   docker run --rm --privileged \
#     -v "$(pwd)/debian-build:/work/debian-build" \
#     mt-debian-builder

FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    debootstrap \
    e2fsprogs \
    grub-pc-bin \
    grub2-common \
    kmod \
    mount \
    parted \
    util-linux \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /work
COPY scripts/build-debian-image.sh /work/build-debian-image.sh
RUN chmod +x /work/build-debian-image.sh

ENV OUTPUT_DIR=/work/debian-build
ENTRYPOINT ["/work/build-debian-image.sh"]
