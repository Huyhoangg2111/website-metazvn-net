#!/usr/bin/env bash
# Tạo swap 2G nếu VPS chưa có — tránh OOM khi docker build (npm ci + vite build).
if grep -q $'\r' "$0" 2>/dev/null; then
  sed -i 's/\r$//' "$0"
  exec "$0" "$@"
fi
set -euo pipefail

SUDO=""
[[ $(id -u) -ne 0 ]] && SUDO="sudo"
SIZE_MB=2048

if $SUDO swapon --show 2>/dev/null | grep -q .; then
  echo "Đã có swap:"
  $SUDO swapon --show
  exit 0
fi

echo "Chưa có swap. Tạo /swapfile ${SIZE_MB}M ..."
$SUDO fallocate -l "${SIZE_MB}M" /swapfile || $SUDO dd if=/dev/zero of=/swapfile bs=1M count=$SIZE_MB
$SUDO chmod 600 /swapfile
$SUDO mkswap /swapfile
$SUDO swapon /swapfile
if ! grep -q '/swapfile' /etc/fstab 2>/dev/null; then
  echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab
fi
$SUDO sysctl vm.swappiness=10
grep -q '^vm.swappiness' /etc/sysctl.conf 2>/dev/null || echo 'vm.swappiness=10' | $SUDO tee -a /etc/sysctl.conf
echo "Xong:"
$SUDO swapon --show
free -h
