#!/usr/bin/env bash
# =============================================================
#  Photo Splat Wall — Server Setup Script
#  Target: Ubuntu 20.04/22.04/24.04 + NVIDIA GPU
#  Uses: uv for Python management, Python 3.13
#  Usage: sudo bash setup-server.sh
# =============================================================
set -euo pipefail

# ── Colors ────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; NC='\033[0m'

info()  { echo -e "${GREEN}[✓]${NC} $*"; }
warn()  { echo -e "${YELLOW}[!]${NC} $*"; }
error() { echo -e "${RED}[✗]${NC} $*" >&2; }
step()  { echo -e "\n${CYAN}═══════ $* ═══════${NC}"; }

# ── Root check ────────────────────────────────────────────────
if [[ $EUID -ne 0 ]]; then
    error "This script must be run as root (sudo bash setup-server.sh)"
    exit 1
fi

# ── Find nvidia-smi (works on bare metal, Docker, WSL2) ──────
NVIDIA_SMII=""
for p in /usr/bin/nvidia-smi /usr/lib/wsl/lib/nvidia-smi /usr/local/nvidia/bin/nvidia-smi; do
    if [[ -x "$p" ]]; then NVIDIA_SMII="$p"; break; fi
done
if [[ -z "$NVIDIA_SMII" ]]; then
    error "No NVIDIA driver detected. ml-sharp requires a CUDA GPU."
    exit 1
fi
info "nvidia-smi: $NVIDIA_SMII"

# ── GPU Info ──────────────────────────────────────────────────
step "GPU Detection"
GPU_INFO=$("$NVIDIA_SMII" --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null | head -1)
info "GPU: $GPU_INFO"

# ── System dependencies ───────────────────────────────────────
step "Installing system dependencies"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3 python3-pip python3-venv python3.13 python3.13-venv \
    ffmpeg curl git wget ca-certificates build-essential
info "Done"

# ── Install uv ────────────────────────────────────────────────
step "Installing uv (Python package manager)"
if ! command -v uv &>/dev/null; then
    curl -LsSf https://astral.sh/uv/install.sh | sh
    export PATH="$HOME/.local/bin:$PATH"
fi
info "uv $(uv --version)"

# ── App user & directories ────────────────────────────────────
step "Setting up directories"
APP_USER="splatwall"
APP_DIR="/opt/photo-splat-wall"
DATA_DIR="/var/lib/photo-splat-wall"

id "$APP_USER" &>/dev/null || useradd -r -s /usr/sbin/nologin "$APP_USER"
mkdir -p "$DATA_DIR"/{uploads,gaussians,renders,thumbnails}
mkdir -p "$APP_DIR"

# ── Clone app ─────────────────────────────────────────────────
step "Installing Photo Splat Wall"
cd /tmp

# Try local copy first, then git
if [[ -d ~/photo-splat-wall ]]; then
    cp -r ~/photo-splat-wall /tmp/photo-splat-wall-src
else
    git clone --depth 1 https://git.icm.sustech.edu.cn/icm-apps/ml-sharp-web.git /tmp/photo-splat-wall-src 2>/dev/null || {
        error "Cannot clone project. Please copy ~/photo-splat-wall to this server first."
        exit 1
    }
fi

# ── Create venv with uv + Python 3.13 ────────────────────────
step "Creating Python 3.13 virtual environment with uv"
cd "$APP_DIR"

# Use uv to create venv with Python 3.13
uv venv --python 3.13 .venv 2>/dev/null || uv venv --python 3.13 .venv

info "venv: $APP_DIR/.venv (Python 3.13)"

# ── PyTorch ──────────────────────────────────────────────────
step "PyTorch (CUDA auto-detect)"
source "$APP_DIR/.venv/bin/activate"

# Auto-detect CUDA version from nvidia-smi
CUDA_VER=$("$NVIDIA_SMII" --query-gpu=driver_version --format=csv,noheader 2>/dev/null | head -1)
CUDA_MAJOR=${CUDA_VER%%.*}

if [[ "$CUDA_MAJOR" -ge 12 ]]; then
    CUDA_TAG="cu124"
elif [[ "$CUDA_MAJOR" -ge 11 ]]; then
    CUDA_TAG="cu121"
else
    warn "CUDA $CUDA_VER — using CPU-only PyTorch (slow inference)"
    CUDA_TAG="cpu"
fi
info "PyTorch CUDA tag: $CUDA_TAG"

uv pip install --no-cache-dir "torch torchvision torchaudio" \
    --index-url "https://download.pytorch.org/whl/$CUDA_TAG" -q
info "PyTorch installed ($CUDA_TAG)"

# ── ml-sharp ──────────────────────────────────────────────────
step "Installing ml-sharp from GitHub"
rm -rf /tmp/ml-sharp
git clone --depth 1 https://github.com/apple/ml-sharp.git /tmp/ml-sharp 2>/dev/null || {
    error "Failed to clone ml-sharp from GitHub."
    exit 1
}

cd /tmp/ml-sharp
uv pip install --no-cache-dir -r requirements.txt -q
uv pip install --no-cache-dir -e . -q
cd /tmp
info "ml-sharp installed"

# ── Install app dependencies ──────────────────────────────────
step "App dependencies"
cd /tmp/photo-splat-wall-src
uv pip install --no-cache-dir -e . -q
info "App dependencies installed"

# ── Deploy app ────────────────────────────────────────────────
step "Deploying app to $APP_DIR"
rm -rf "$APP_DIR"/*
cp -a /tmp/photo-splat-wall-src/. "$APP_DIR/"

# ── Configure ─────────────────────────────────────────────────
step "Configuring"

cat > "$APP_DIR/.env" << 'ENVEOF'
HOST=0.0.0.0
PORT=8080
WORKERS=1
BEARER_KEY=
SHARP_CHECKPOINT=
SHARP_DEVICE=cuda
RENDER_RESOLUTION=1024
RENDER_FOV=50.0
RENDER_FRAMES=120
RENDER_FPS=30
RENDER_TRAJECTORY=parallax
MAX_PHOTO_SIZE=4096
MAX_UPLOAD_MB=20
ENVEOF

# Systemd service
cat > /etc/systemd/system/photo-splat-wall.service << 'SVCEOF'
[Unit]
Description=Photo Splat Wall — 3D Gaussian Splat Photo Gallery
After=network.target

[Service]
Type=simple
User=splatwall
Group=splatwall
WorkingDirectory=/opt/photo-splat-wall
Environment=PATH=/opt/photo-splat-wall/.venv/bin:/usr/local/bin:/usr/bin:/home/splatwall/.local/bin
EnvironmentFile=/opt/photo-splat-wall/.env
ExecStart=/opt/photo-splat-wall/.venv/bin/uvicorn server.app:app \
    --host 0.0.0.0 \
    --port 8080 \
    --workers 1 \
    --log-level info
Restart=on-failure
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
SVCEOF

chown -R splatwall:splatwall "$APP_DIR"
chown -R splatwall:splatwall "$DATA_DIR"

# ── Download checkpoint ───────────────────────────────────────
step "Downloading ml-sharp checkpoint (~500MB)"
CHECKPOINT_DIR="$HOME/.cache/torch/hub/checkpoints"
mkdir -p "$CHECKPOINT_DIR"
CHECKPOINT_PATH="$CHECKPOINT_DIR/sharp_2572gikvuh.pt"
if [[ ! -f "$CHECKPOINT_PATH" ]]; then
    wget --show-progress -q -O "$CHECKPOINT_PATH" \
        "https://ml-site.cdn-apple.com/models/sharp/sharp_2572gikvuh.pt"
    info "Checkpoint downloaded"
else
    info "Checkpoint already exists"
fi

# ── Enable + Start ────────────────────────────────────────────
step "Starting service"
systemctl daemon-reload
systemctl enable photo-splat-wall
systemctl start photo-splat-wall

sleep 3

if systemctl is-active --quiet photo-splat-wall; then
    info "Service running successfully"
else
    error "Service failed to start."
    echo "  journalctl -u photo-splat-wall -n 50 --no-pager"
    exit 1
fi

# ── Done ──────────────────────────────────────────────────────
echo ""
echo -e "${GREEN}═══════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  🐙 Photo Splat Wall is running!${NC}"
echo -e "${GREEN}═══════════════════════════════════════════════════════${NC}"
echo ""
echo -e "  🌐 Web UI:       ${BLUE}http://<server-ip>:8080${NC}"
echo -e "  📖 API Docs:     ${BLUE}http://<server-ip>:8080/api/docs${NC}"
echo ""
echo -e "  ${CYAN}Management:${NC}"
echo "    sudo systemctl status photo-splat-wall"
echo "    sudo systemctl restart photo-splat-wall"
echo "    sudo journalctl -u photo-splat-wall -f"
echo ""
echo -e "  ${CYAN}Files:${NC}"
echo "    App:    $APP_DIR"
echo "    Data:   $DATA_DIR"
echo "    Config: $APP_DIR/.env"
echo "    Venv:   $APP_DIR/.venv  (uv managed, Python 3.13)"
echo ""
echo -e "  ${CYAN}Firewall (if needed):${NC}"
echo "    sudo ufw allow 8080/tcp"
echo ""
