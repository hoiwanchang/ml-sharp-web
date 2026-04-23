# 🐙 Photo Splat Wall

AI-powered 3D photo gallery using [Apple ml-sharp](https://github.com/apple/ml-sharp) — transform any single photo into a 3D Gaussian Splat and render camera trajectory videos.

**Upload** a photo → **Process** with ml-sharp → **Render** MP4 video → **Play/Download**

## Features

- **📸 Photo Upload** — Drag & drop or click to upload JPG/PNG/WebP with instant thumbnail generation
- **🎬 3D Gaussian Splat** — ML model generates .ply files from single photos
- **📹 Camera Trajectory Rendering** — Export 3D splats to MP4 video with camera animation
- **🖼️ Gallery Browser** — Dark-themed responsive grid with photo detail modal
- **🔌 REST API** — Full API with optional Bearer token authentication
- **🐳 Docker Ready** — GPU-enabled container support

## Architecture

```
Browser (HTML/CSS/JS)
    │
    ▼
FastAPI Server (REST API + Static Files)
    │
    ├─ Photo Upload → Thumbnail Generation
    ├─ ML Processing → ml-sharp predict → .ply output
    └─ Rendering → ml-sharp render → MP4 video
```

## Quick Start

### Prerequisites

- **Python** 3.13+ (managed by [uv](https://github.com/astral-sh/uv))
- **NVIDIA GPU** with CUDA 12.x (for ml-sharp inference)
- **ffmpeg** (for video rendering)

### 1. Clone & Setup

```bash
git clone https://github.com/your-username/photo-splat-wall.git
cd photo-splat-wall
git submodule update --init --recursive  # Clone ml-sharp
```

### 2. Install Dependencies

```bash
uv venv --python 3.13
source .venv/bin/activate

# Install ml-sharp (submodule)
uv pip install -e ./ml-sharp

# Install app dependencies
uv pip install -e .
```

### 3. Download Model Checkpoint

```bash
mkdir -p ~/.cache/torch/hub/checkpoints
wget -O ~/.cache/torch/hub/checkpoints/sharp_2572gikvuh.pt \
  https://ml-site.cdn-apple.com/models/sharp/sharp_2572gikvuh.pt
```

### 4. Configure

```bash
cp .env.example .env
# Edit .env to set BEARER_KEY and other settings
```

### 5. Start Server

```bash
# Development mode (hot reload)
./start.sh dev

# Production mode
./start.sh prod
```

Server runs at: `http://localhost:8080`
API docs at: `http://localhost:8080/api/docs`

### 6. Docker (Alternative)

```bash
# Build GPU image
docker build -t photo-splat-wall .

# Run
docker run --gpus all -p 8080:8080 \
  -v ~/photo-splat-wall/data:/home/appuser/gaussians \
  -e BEARER_KEY=your-secret-key \
  photo-splat-wall
```

## API Usage

### Upload a Photo

```bash
curl -X POST http://localhost:8080/api/photos/upload \
  -F "file=@photo.jpg"
```

### Check Status

```bash
curl http://localhost:8080/api/photos/abc123
```

### Render Video

```bash
curl -X POST http://localhost:8080/api/photos/abc123/render \
  -H "Content-Type: application/json" \
  -d '{"trajectory": "parallax", "render_format": "video"}'
```

### Download 3D Gaussian

```bash
curl -O http://localhost:8080/api/gaussians/abc123.ply
```

### Authentication

Optional Bearer token. Set `BEARER_KEY` in `.env`:

```bash
# With auth
curl -H "Authorization: Bearer my-secret-key" \
  http://localhost:8080/api/photos
```

## Configuration

| Environment Variable | Default | Description |
|---------------------|---------|-------------|
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `8080` | Server port |
| `WORKERS` | `1` | uvicorn workers |
| `BEARER_KEY` | *(empty)* | Auth token (empty = no auth) |
| `SHARP_DEVICE` | `auto` | Device: auto/cuda/cpu |
| `RENDER_RESOLUTION` | `1024` | Output resolution |
| `RENDER_FOV` | `50.0` | Camera FOV (degrees) |
| `RENDER_FRAMES` | `120` | Default frames per render |
| `RENDER_FPS` | `30` | Default FPS |
| `RENDER_TRAJECTORY` | `parallax` | Default camera path |
| `MAX_PHOTO_SIZE` | `4096` | Max image edge length |
| `MAX_UPLOAD_MB` | `20` | Max upload size (MB) |

## Project Structure

```
photo-splat-wall/
├── server/                  # FastAPI backend
│   ├── app.py               # Main application & routes
│   ├── config.py            # Configuration
│   ├── models.py            # Pydantic schemas
│   ├── utils.py             # Helpers (auth, thumbnails)
│   └── worker.py            # ml-sharp worker
├── web/                     # Frontend
│   ├── index.html           # Photo wall page
│   ├── css/main.css         # Styles
│   └── js/
│       ├── api.js           # API client
│       └── app.js           # Main app logic
├── data/                    # Runtime data (auto-created)
├── ml-sharp/                # Apple ml-sharp (git submodule)
├── start.sh                 # Startup script
├── Dockerfile               # GPU Docker image
├── setup-server.sh          # Server deployment script
└── pyproject.toml           # Python project config
```

## Known Limitations

- **ml-sharp supports one fixed camera trajectory** (`rotate_forward`) — frontend trajectory selectors are placeholders
- **Model weights** are licensed for research purposes only under Apple's terms
- **GPU required** for both prediction and rendering (CPU inference is extremely slow)
- **Single photo only** — no multi-photo stitching or scene reconstruction

## License

This project is MIT licensed. See `LICENSE` for details.

**Important:** This project includes [Apple ml-sharp](https://github.com/apple/ml-sharp) as a git submodule. ml-sharp is licensed under Apple's proprietary license terms. The model weights are restricted to research purposes under `ml-sharp/LICENSE_MODEL`. Please review Apple's licensing terms before use.

## Acknowledgements

- [Apple ml-sharp](https://github.com/apple/ml-sharp) — SHARP 3D Gaussian Splatting model
- [gsplat](https://github.com/nerfstudio-project/gsplat) — GPU-accelerated differentiable rasterization
