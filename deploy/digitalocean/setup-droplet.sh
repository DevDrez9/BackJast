#!/usr/bin/env bash
set -euo pipefail

if (( EUID != 0 )); then
  echo "Ejecuta este script con sudo." >&2
  exit 1
fi

. /etc/os-release
if [[ "$ID" != ubuntu || "$VERSION_ID" != 24.04 ]]; then
  echo "Se requiere Ubuntu 24.04." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl git ufw unattended-upgrades python3
install -m 0755 -d /etc/apt/keyrings
curl -fsSL --retry 3 https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod 0644 /etc/apt/keyrings/docker.asc
cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker compose version

# Conserva el swap existente. En un Droplet nuevo crea 2 GiB.
if [[ -z "$(swapon --noheadings --show=NAME)" ]]; then
  if [[ ! -e /swapfile ]]; then
    install -m 0600 /dev/null /swapfile
    fallocate -l 2G /swapfile
  fi
  chmod 0600 /swapfile
  if [[ "$(blkid -p -s TYPE -o value /swapfile || true)" != swap ]]; then
    mkswap /swapfile
  fi
  swapon /swapfile
fi
if swapon --noheadings --show=NAME | grep -qx /swapfile; then
  if ! grep -Eq '^[[:space:]]*/swapfile[[:space:]]' /etc/fstab; then
    printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
  fi
fi

ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
systemctl enable --now apt-daily.timer apt-daily-upgrade.timer
install -d -m 0755 -o "${SUDO_USER:-root}" /opt/jast
