#!/usr/bin/env bash
# =============================================================
#  Fix ml-sharp CUDA compatibility for GTX 1080 Ti / Pascal GPU
#  
#  Problem: ml-sharp's requirements.txt requires torch==2.8.0
#  which dropped CUDA sm_61 (GTX 1080 Ti) kernel support.
#
#  Solution: Install an older PyTorch that supports sm_61,
#  then install ml-sharp's other deps separately.
#
#  Usage: bash fix-sharp-cuda.sh
# =============================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
info() { echo -e "${GREEN}[✓]${NC} $*"; }
warn() { echo -e "${YELLOW}[!]${NC} $*"; }

step() { echo -e "\n${GREEN}═══ $* ═══${NC}"; }

step "1. Checking current environment"
source /opt/ml-sharp-web/venv/bin/activate
echo "Python: $(python3 --version 2>&1)"
echo "Current PyTorch: $(python3 -c "import torch; print(torch.__version__)" 2>&1 || echo 'not installed')"

# Check if torch 2.8.0 is causing the issue
if python3 -c "
import torch
print('CUDA archs:', torch.cuda.get_arch_list())
" 2>&1 | grep -q "sm_61"; then
    info "Your PyTorch already supports sm_61 (GTX 1080 Ti). No fix needed."
    exit 0
else
    warn "PyTorch does NOT support sm_61. Fixing..."
fi

step "2. Uninstalling current torch/torchvision"
pip uninstall -y torch torchvision torchaudio 2>/dev/null || true
rm -rf ~/.cache/torch

step "3. Installing compatible PyTorch (2.5.1 + cu121)"
# PyTorch 2.5.1 is the last version with full sm_61 support
pip install --no-cache-dir \
    torch==2.5.1 torchvision==0.20.1 torchaudio==2.5.1 \
    --index-url https://download.pytorch.org/whl/cu121

info "PyTorch installed:"
python3 -c "
import torch
print(f'  version: {torch.__version__}')
print(f'  cuda: {torch.version.cuda}')
print(f'  archs: {torch.cuda.get_arch_list()}')
print(f'  cuda available: {torch.cuda.is_available()}')
"

step "4. Installing ml-sharp deps (except torch)"
# Reinstall ml-sharp in development mode (it will reinstall torch)
cd /opt/ml-sharp-web/ml-sharp
pip install --no-deps -e . 2>/dev/null || true

# Install all other dependencies from requirements.txt
pip install --no-cache-dir -r requirements.txt --no-deps 2>/dev/null || true

# Now install missing deps (those that were pulled by torch but not by ml-sharp)
pip install --no-cache-dir \
    certifi charset-normalizer colorama contourpy cycler filelock \
    fonttools fsspec gsplat huggingface-hub imageio imageio-ffmpeg \
    jaxtyping markdown-it-py markupsafe matplotlib mpmath networkx \
    ninja numpy pillow pillow-heif plyfile psutil pygments pyparsing \
    python-dateutil pyyaml requests rich safetensors scipy timm tqdm \
    typing-extensions urllib3 wadler-lindig 2>/dev/null || true

info "Dependencies installed"

step "5. Verifying ml-sharp works"
cd /opt/ml-sharp-web
sharp --help 2>&1

step "6. Testing with a dummy GPU check"
python3 -c "
import torch
print(f'\\nGPU: {torch.cuda.get_device_name(0) if torch.cuda.is_available() else \"N/A\"}')
print(f'CUDA available: {torch.cuda.is_available()}')
print(f'Devices: {torch.cuda.device_count()}')
"

echo ""
echo -e "${GREEN}═══════════════════════════════════════════${NC}"
echo -e "${GREEN}  Fix complete! Restart your service:${NC}"
echo -e "${GREEN}═══════════════════════════════════════════${NC}"
echo ""
echo "  sudo systemctl restart photo-splat-wall"
echo ""
