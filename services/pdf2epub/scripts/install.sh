#!/usr/bin/env bash
set -euo pipefail

# Single-command installer for Ubuntu 24.04 (Python 3.12) / Debian 12
# Usage: bash scripts/install.sh [--add-swap]

ADD_SWAP=0
for arg in "$@"; do
  case "$arg" in
    --add-swap) ADD_SWAP=1 ;;
    *) echo "Unknown flag: $arg" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
EPUBCHECK_VERSION="5.4.0"
EPUBCHECK_URL="https://github.com/w3c/epubcheck/releases/download/v${EPUBCHECK_VERSION}/epubcheck-${EPUBCHECK_VERSION}.zip"

echo "==> [1/6] Installing OS packages (Poppler, Tesseract eng/ind, Python venv, Java JRE)..."
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  poppler-utils \
  tesseract-ocr \
  tesseract-ocr-eng \
  tesseract-ocr-ind \
  python3-venv \
  default-jre-headless \
  curl \
  unzip

echo "==> [2/6] Installing epubcheck v${EPUBCHECK_VERSION}..."
mkdir -p "${SERVICE_DIR}/lib"
if [ ! -f "${SERVICE_DIR}/lib/epubcheck.jar" ]; then
  TMPZIP="$(mktemp /tmp/epubcheck-XXXXXX.zip)"
  TMPEX="$(mktemp -d /tmp/epubcheck-ex-XXXXXX)"
  trap 'rm -rf "$TMPZIP" "$TMPEX"' EXIT
  curl -fsSL "$EPUBCHECK_URL" -o "$TMPZIP"
  unzip -q "$TMPZIP" -d "$TMPEX"
  SUBDIR="$(find "$TMPEX" -maxdepth 1 -mindepth 1 -type d | head -n 1)"
  rm -rf "${SERVICE_DIR}/lib/epubcheck"
  mv "$SUBDIR" "${SERVICE_DIR}/lib/epubcheck"
  ln -sf "epubcheck/epubcheck.jar" "${SERVICE_DIR}/lib/epubcheck.jar"
fi
java -jar "${SERVICE_DIR}/lib/epubcheck.jar" --version

echo "==> [3/6] Checking swap..."
if [ "$ADD_SWAP" -eq 1 ]; then
  if [ ! -f /swapfile-pdf2epub ]; then
    sudo fallocate -l 2G /swapfile-pdf2epub
    sudo chmod 600 /swapfile-pdf2epub
    sudo mkswap /swapfile-pdf2epub
    sudo swapon /swapfile-pdf2epub
    if ! grep -q '/swapfile-pdf2epub' /etc/fstab; then
      echo '/swapfile-pdf2epub none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
    fi
  fi
  sudo sysctl -w vm.swappiness=10
else
  echo "Leaving existing swap untouched (pass --add-swap to add a 2 GB swapfile)."
fi

echo "==> [4/6] Creating Python virtualenv and installing requirements..."
if [ ! -x "${SERVICE_DIR}/.venv/bin/python" ]; then
  python3 -m venv "${SERVICE_DIR}/.venv"
fi
"${SERVICE_DIR}/.venv/bin/pip" install --upgrade pip
"${SERVICE_DIR}/.venv/bin/pip" install -r "${SERVICE_DIR}/requirements.txt"

if [ ! -f "${SERVICE_DIR}/.env" ]; then
  cp "${SERVICE_DIR}/.env.example" "${SERVICE_DIR}/.env"
  echo "Created ${SERVICE_DIR}/.env from .env.example"
fi

echo "==> [5/6] Installing systemd units..."
sudo cp "${SCRIPT_DIR}/pdf2epub-api.service" /etc/systemd/system/
sudo cp "${SCRIPT_DIR}/pdf2epub-worker.service" /etc/systemd/system/
sudo cp "${SCRIPT_DIR}/pdf2epub-cleanup.service" /etc/systemd/system/
sudo cp "${SCRIPT_DIR}/pdf2epub-cleanup.timer" /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now pdf2epub-api.service pdf2epub-worker.service pdf2epub-cleanup.timer

echo "==> [6/6] Running health smoke check..."
for _ in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:8080/readyz >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
curl -fsS http://127.0.0.1:8080/healthz
echo ""
curl -fsS http://127.0.0.1:8080/readyz
echo ""
systemctl --no-pager status pdf2epub-api.service pdf2epub-worker.service | head -n 25
