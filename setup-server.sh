#!/usr/bin/env bash
# =============================================================
#  Photo Splat Wall — Server Setup Script
#  Target: Ubuntu 22.04/24.04 + NVIDIA GPU (GTX 1080 Ti / A4000 etc.)
#  Usage: sudo bash setup-server.sh
# =============================================================
set -euo pipefail

# ── Colors ────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; NC='\033[0m'

info()  { echo -e "${GREEN}[✓]${NC} $*"; }
warn()  { echo -e "${YELLOW}[!]${NC} $*"; }
error() { echo -e "${RED}[✗]${NC} $*" >&2; }
step()  { echo -e "\n${CYAN}═══ $* ═══${NC}"; }

# ── Root check ────────────────────────────────────────────────
if [[ $EUID -ne 0 ]]; then
    error "This script must be run as root (sudo bash setup-server.sh)"
    exit 1
fi

# ── 1. Check NVIDIA GPU ───────────────────────────────────────
step "1. Checking NVIDIA GPU"
if ! command -v nvidia-smi &>/dev/null; then
    warn "nvidia-smi not found. Checking for NVIDIA driver..."
    # Try WSL2 path
    if [[ -f /usr/lib/wsl/lib/nvidia-smi ]]; then
        export PATH="/usr/lib/wsl/lib:$PATH"
        info "Found WSL2 nvidia-smi"
    else
        error "No NVIDIA driver detected. ml-sharp requires a CUDA-capable GPU."
        error "Install NVIDIA drivers first: https://www.nvidia.com/Download/index.aspx"
        exit 1
    fi
fi

GPU_INFO=$(/usr/bin/nvidia-smi --query-gpu=name,memory.total,driver_version,cuda_version --format=csv,noheader 2>/dev/null | head -1)
info "GPU detected: $GPU_INFO"

CUDA_VERSION=$(/usr/bin/nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>/dev/null | head -1)
CUDA_MAJOR=${CUDA_VERSION%%.*}

# CUDA 12.x vs 11.x for PyTorch
if [[ "$CUDA_MAJOR" -ge 12 ]]; then
    CUDA_TAG="cu124"
elif [[ "$CUDA_MAJOR" -ge 11 ]]; then
    CUDA_TAG="cu121"
else
    warn "CUDA $CUDA_VERSION detected — using CPU-only PyTorch fallback"
    CUDA_TAG="cpu"
fi
info "PyTorch CUDA tag: $CUDA_TAG"

# ── 2. System dependencies ────────────────────────────────────
step "2. Installing system dependencies"
export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y \
    python3 python3-pip python3-venv \
    ffmpeg curl git wget ca-certificates \
    build-essential

info "System dependencies installed"

# ── 3. Create application user ────────────────────────────────
step "3. Creating application"
APP_USER="splatwall"
APP_DIR="/opt/photo-splat-wall"
DATA_DIR="/var/lib/photo-splat-wall"

if id "$APP_USER" &>/dev/null; then
    warn "User $APP_USER already exists"
else
    useradd -r -s /usr/sbin/nologin -d "$APP_DIR" "$APP_USER"
    info "Created user $APP_USER"
fi

# Create directories
mkdir -p "$DATA_DIR"/{uploads,gaussians,renders,thumbnails}
mkdir -p "$APP_DIR"

# ── 4. Clone & install app ────────────────────────────────────
step "4. Installing Photo Splat Wall"
cd /tmp
if [[ -d /tmp/ml-sharp ]]; then
    rm -rf /tmp/ml-sharp
fi

# Clone ml-sharp
git clone --depth 1 https://github.com/apple/ml-sharp.git /tmp/ml-sharp
info "Cloned ml-sharp"

# Clone app (use local copy if available)
if [[ -d ~/photo-splat-wall ]]; then
    cp -r ~/photo-splat-wall /tmp/photo-splat-wall-src
else
    warn "~/photo-splat-wall not found. Please copy the project to this server first."
    error "Aborting. Copy ~/photo-splat-wall (or your local copy) to this server."
    exit 1
fi

# Create Python venv
python3 -m venv "$APP_DIR/venv"
source "$APP_DIR/venv/bin/activate"

# Install PyTorch with CUDA
step "   Installing PyTorch ($CUDA_TAG)..."
pip install --no-cache-dir "torch torchvision torchaudio" --index-url "https://download.pytorch.org/whl/$CUDA_TAG"
info "PyTorch installed"

# Install ml-sharp from source
step "   Installing ml-sharp..."
cd /tmp/ml-sharp
pip install --no-cache-dir -r requirements.txt
pip install --no-cache-dir -e .
cd /tmp
info "ml-sharp installed"

# Install app dependencies
step "   Installing app dependencies..."
cd /tmp/photo-splat-wall-src
pip install --no-cache-dir -r requirements.txt
info "App dependencies installed"

# Copy app to final location
rm -rf "$APP_DIR"/*
cp -a /tmp/photo-splat-wall-src/. "$APP_DIR/"

# ── 5. Configure ─────────────────────────────────────────────
step "5. Configuring"

# Create .env
cat > "$APP_DIR/.env" << 'ENVEOF'
# Photo Splat Wall — Server Configuration
HOST=0.0.0.0
PORT=8080
WORKERS=1

# Bearer key authentication (set to something secret if you want auth)
BEARER_KEY=

# ml-sharp
SHARP_CHECKPOINT=
SHARP_DEVICE=cuda

# Rendering defaults
RENDER_RESOLUTION=1024
RENDER_FOV=50.0
RENDER_FRAMES=120
RENDER_FPS=30
RENDER_TRAJECTORY=parallax

# Limits
MAX_PHOTO_SIZE=4096
MAX_UPLOAD_MB=20
ENVEOF

# Create systemd service
cat > /etc/systemd/system/photo-splat-wall.service << 'SVCEOF'
[Unit]
Description=Photo Splat Wall — 3D Gaussian Splat Photo Gallery
After=network.target

[Service]
Type=simple
User=splatwall
Group=splatwall
WorkingDirectory=/opt/photo-splat-wall
Environment=PATH=/opt/photo-splat-wall/venv/bin:/usr/bin:/usr/local/bin
EnvironmentFile=/opt/photo-splat-wall/.env
ExecStart=/opt/photo-splat-wall/venv/bin/uvicorn server.app:app \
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

# Set ownership
chown -R splatwall:splatwall "$APP_DIR"
chown -R splatwall:splatwall "$DATA_DIR"

# Create symlink for data
ln -sf "$DATA_DIR" "$APP_DIR/data" || true

# ── 6. Download ml-sharp checkpoint ──────────────────────────
step "6. Downloading ml-sharp model checkpoint"
CHECKPOINT_DIR="$HOME/.cache/torch/hub/checkpoints"
mkdir -p "$CHECKPOINT_DIR"
CHECKPOINT_PATH="$CHECKPOINT_DIR/sharp_2572gikvuh.pt"
if [[ ! -f "$CHECKPOINT_PATH" ]]; then
    info "Downloading ml-sharp checkpoint (~500MB)..."
    wget -q --show-progress -O "$CHECKPOINT_PATH" \
        "https://ml-site.cdn-apple.com/models/sharp/sharp_2572gikvuh.pt"
    info "Checkpoint downloaded"
else
    info "Checkpoint already exists"
fi

# ── 7. Enable service ────────────────────────────────────────
step "7. Enabling service"
systemctl daemon-reload
systemctl enable photo-splat-wall

# ── 8. Health check ───────────────────────────────────────────
step "8. Starting service"
systemctl start photo-splat-wall

sleep 3

if systemctl is-active --quiet photo-splat-wall; then
    info "Service started successfully"
else
    error "Service failed to start. Check logs:"
    error "  journalctl -u photo-splat-wall -n 50 --no-pager"
    error "  tail -50 /opt/photo-splat-wall/error.log"
    exit 1
fi

# ── Done ──────────────────────────────────────────────────────
echo ""
echo -e "${GREEN}═══════════════════════════════════════════════${NC}"
echo -e "${GREEN}  🐙 Photo Splat Wall is running!${NC}"
echo -e "${GREEN}═══════════════════════════════════════════════${NC}"
echo ""
echo -e "  🌐 Web UI:        ${BLUE}http://0.0.0.0:8080${NC}"
echo -e "  📖 API Docs:      ${BLUE}http://0.0.0.0:8080/api/docs${NC}"
echo ""
echo -e "  ${CYAN}Management:${NC}"
echo "    systemctl status photo-splat-wall   # status"
echo "    systemctl restart photo-splat-wall  # restart"
echo "    systemctl stop photo-splat-wall     # stop"
echo "    journalctl -u photo-splat-wall -f   # logs"
echo ""
echo -e "  ${CYAN}Configuration:${NC}"
echo "    Edit: $APP_DIR/.env"
echo "    Install: $APP_DIR/venv"
echo "    App dir: $APP_DIR"
echo "    Data dir: $DATA_DIR"
echo ""
echo -e "  ${CYAN}Security:${NC}"
echo "    Set BEARER_KEY in $APP_DIR/.env for API auth"
echo "    Open firewall: sudo ufw allow 8080/tcp"
echo ""
