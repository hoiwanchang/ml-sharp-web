# 🐙 Photo Splat Wall

AI-powered 3D photo wall using Apple's [ml-sharp](https://github.com/apple/ml-sharp) — transform any single photo into an interactive 3D Gaussian Splat experience.

Upload a photo → ML model generates 3D representation → Browse in a beautiful gallery with 3D viewer and camera animations.

## Features

- **📸 Photo Upload** — Drag & drop or click to upload JPG/PNG/WebP
- **🎨 3D Gaussian Splat** — Real-time 3D rendering in browser via GaussianSplats3D
- **🎬 Camera Animations** — Parallax, orbit, shake, forward, zoom trajectories
- **📱 Beautiful UI** — Dark theme, responsive grid, hover effects
- **🔌 REST API** — Full API for remote integration with Bearer key auth
- **📖 Swagger Docs** — Interactive API documentation at `/api/docs`
- **🐳 Docker Ready** — GPU-enabled container support

## Architecture

```
┌─────────────┐     ┌──────────────┐     ┌──────────────────┐
│  Browser     │────▶│  FastAPI     │────▶│  ml-sharp GPU    │
│  (React/JS)  │◀────│  (REST API)  │◀────│  (.ply generation)│
└─────────────┘     └──────────────┘     └──────────────────┘
       │                                      │
       ▼                                      ▼
┌─────────────┐                       ┌──────────────────┐
│ Three.js    │                       │ GPU Worker       │
│ + Gaussian  │                       │ (Celery/Async)   │
│ Splat3D     │                       └──────────────────┘
└─────────────┘
```

## Quick Start (Local)

### Prerequisites

- Python 3.10+
- NVIDIA GPU with CUDA 12.x (for ml-sharp)
- ffmpeg (for video/GIF rendering)

### 1. Install Python Dependencies

```bash
cd ~/photo-splat-wall
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

### 2. Install ml-sharp

```bash
pip install ml-sharp
```

Verify:
```bash
sharp --help
```

### 3. Configure

```bash
cp .env.example .env
# Edit .env to set BEARER_KEY (optional) and other settings
```

### 4. Start Server

```bash
# Development mode (hot reload)
./start.sh dev

# Production mode
./start.sh prod
```

Server runs at: `http://localhost:8080`
API docs at: `http://localhost:8080/api/docs`

### 5. Docker (Alternative)

```bash
docker build -t photo-splat-wall .
docker run --gpus all -p 8080:8080 \
  -v ~/photo-splat-wall/data:/home/appuser/gaussians \
  -e BEARER_KEY=your-secret-key \
  photo-splat-wall
```

## API Reference

Full API documentation is available at `/api/docs` (Swagger UI) and `api-reference.md`.

### Key Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/photos/upload` | Upload a photo |
| GET | `/api/photos` | List all photos (paginated) |
| GET | `/api/photos/{id}` | Get photo details |
| POST | `/api/photos/{id}/process` | Trigger 3D processing |
| POST | `/api/photos/{id}/render` | Generate camera animation |
| GET | `/api/gaussians/{id}.ply` | Download 3D Gaussian |
| GET | `/api/renders/{id}/{file}` | Download render output |
| DELETE | `/api/photos/{id}` | Delete photo |
| GET | `/api/stats` | Wall statistics |
| GET | `/api/health` | Health check (no auth) |

### Authentication

Optional Bearer token. Set `BEARER_KEY` environment variable:

```bash
# No auth (default)
BEARER_KEY=

# With auth
BEARER_KEY=my-super-secret-key
```

When auth is enabled, include:
```
Authorization: Bearer my-super-secret-key
```

### Example: Upload & Process

```bash
# Upload
curl -X POST http://localhost:8080/api/photos/upload \
  -F "file=@photo.jpg"

# Response:
# {"id": "abc123", "status": "pending", ...}

# Check status
curl http://localhost:8080/api/photos/abc123

# Generate render
curl -X POST http://localhost:8080/api/photos/abc123/render \
  -H "Content-Type: application/json" \
  -d '{"trajectory": "parallax", "render_format": "video"}'
```

## Camera Trajectories

| Trajectory | Description | Best For |
|------------|-------------|----------|
| `parallax` | Horizontal left-right shift | Classic depth effect |
| `orbit` | 360° rotation around subject | Objects with depth |
| `shake` | Handheld camera jitter | Realistic feel |
| `forward` | Camera pushes into scene | Immersive zoom |
| `zoom` | Zoom in/out effect | Dramatic reveal |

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
│       ├── renderer.js      # 3D Gaussian Splat renderer
│       └── app.js           # Main app logic
├── data/                    # Runtime data (auto-created)
│   ├── uploads/             # Uploaded photos
│   ├── gaussians/           # Generated .ply files
│   ├── renders/             # Rendered videos/GIFs
│   └── thumbnails/          # Preview thumbnails
├── api-reference.md         # Full API documentation
├── requirements.txt         # Python dependencies
├── Dockerfile               # GPU Docker image
├── start.sh                 # Startup script
└── .env.example             # Environment template
```

## Configuration

| Environment Variable | Default | Description |
|---------------------|---------|-------------|
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `8080` | Server port |
| `WORKERS` | `1` | uvicorn workers |
| `BEARER_KEY` | *(empty)* | Auth token (empty = no auth) |
| `SHARP_CHECKPOINT` | *(auto)* | ml-sharp checkpoint path |
| `SHARP_DEVICE` | `auto` | Device: auto/cuda/cpu |
| `RENDER_RESOLUTION` | `1024` | Output resolution |
| `RENDER_FOV` | `50.0` | Camera FOV degrees |
| `RENDER_FRAMES` | `120` | Default frames per render |
| `RENDER_FPS` | `30` | Default frames per second |
| `RENDER_TRAJECTORY` | `parallax` | Default camera path |
| `MAX_UPLOAD_MB` | `20` | Max upload size |
| `MAX_PHOTO_SIZE` | `4096` | Max image edge length |

## Troubleshooting

**ml-sharp not found:**
```bash
pip install ml-sharp
sharp --help  # Verify installation
```

**CUDA errors:**
- Ensure NVIDIA driver >= 535
- Verify: `nvidia-smi` shows CUDA 12.x
- Docker: `docker run --gpus all nvidia/cuda:12.2.0-runtime-ubuntu22.04 nvidia-smi`

**Render hangs:**
- Large photos take longer to process
- Check GPU memory: `nvidia-smi`
- Reduce `RENDER_RESOLUTION` or `RENDER_FRAMES`

**3D viewer shows blank:**
- Install GaussianSplats3D: `npm install gaussian-splats-3d`
- Check browser console for WebGL errors
- GPU required for 3D rendering (not just CPU)

## License

MIT
