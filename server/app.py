"""
Photo Splat Wall — FastAPI Application
Main entry point. Sets up routes, middleware, and lifecycle.
"""

import asyncio
import json
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path

import aiofiles
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, Header, Query, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .config import config
from .models import (
    ErrorResponse, AuthCheckResponse, PhotoItem, PhotoListResponse,
    PhotoStatus, ProcessResponse, RenderRequest, RenderResponse,
    UploadResponse, WallStats, TrajectoryType, RenderStyle
)
from .utils import check_auth, create_thumbnail, generate_id, get_image_dimensions, format_size
from .worker import worker

# ── App ───────────────────────────────────────────────────────────────

app = FastAPI(
    title="Photo Splat Wall",
    description="AI-powered 3D photo wall with Gaussian Splatting",
    version="0.1.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Ensure data directories exist
config.upload_dir.mkdir(parents=True, exist_ok=True)
config.gaussian_dir.mkdir(parents=True, exist_ok=True)
config.render_dir.mkdir(parents=True, exist_ok=True)
config.thumbnail_dir.mkdir(parents=True, exist_ok=True)
config.static_dir.mkdir(parents=True, exist_ok=True)

# Serve static files (web frontend)
# web/ directory is mounted under multiple prefixes so index.html references work
web_dir = str(config.static_dir)
app.mount("/static", StaticFiles(directory=web_dir), name="static")
app.mount("/js", StaticFiles(directory=web_dir + "/js"), name="js")
app.mount("/css", StaticFiles(directory=web_dir + "/css"), name="css")

# Serve thumbnails
app.mount("/thumbnails", StaticFiles(directory=str(config.thumbnail_dir)), name="thumbnails")

# Serve rendered videos/GIFs
app.mount("/renders", StaticFiles(directory=str(config.render_dir)), name="renders")

# ── Auth Middleware ───────────────────────────────────────────────────

async def require_auth(request: Request):
    """Dependency: check bearer key if configured."""
    if not config.bearer_key:
        return  # No auth required
    auth_header = request.headers.get("authorization", "")
    if not check_auth(auth_header):
        raise HTTPException(status_code=401, detail="Invalid or missing authentication")
    return True


def optional_auth(request: Request):
    """Dependency: check bearer key if configured, but don't block on missing for health endpoints."""
    if not config.bearer_key:
        return True
    auth_header = request.headers.get("authorization", "")
    return check_auth(auth_header)


# ── DB Layer (SQLite JSON file) ──────────────────────────────────────

DB_PATH = config.base_dir / "wall.db.json"


def _load_db() -> dict:
    """Load the JSON database file."""
    if DB_PATH.exists():
        try:
            with open(DB_PATH) as f:
                return json.load(f)
        except (json.JSONDecodeError, IOError):
            return {"photos": []}
    return {"photos": []}


def _save_db(db: dict):
    """Save the JSON database file atomically."""
    tmp_path = DB_PATH.with_suffix(".tmp")
    with open(tmp_path, "w") as f:
        json.dump(db, f, indent=2, default=str)
    shutil.move(str(tmp_path), str(DB_PATH))


def _find_photo(db: dict, photo_id: str) -> dict | None:
    """Find a photo entry by ID."""
    for p in db["photos"]:
        if p["id"] == photo_id:
            return p
    return None


def _update_photo(db: dict, photo_id: str, updates: dict):
    """Update a photo entry."""
    for i, p in enumerate(db["photos"]):
        if p["id"] == photo_id:
            db["photos"][i].update(updates)
            _save_db(db)
            return
    raise HTTPException(status_code=404, detail=f"Photo {photo_id} not found")


# ── Pages ─────────────────────────────────────────────────────────────

@app.get("/", response_class=HTMLResponse)
async def index():
    """Serve the photo wall frontend."""
    index_path = config.static_dir / "index.html"
    if index_path.exists():
        return index_path.read_text()
    return HTMLResponse("""
        <html><head><title>Photo Splat Wall</title></head>
        <body><h1>Photo Splat Wall</h1>
        <p>Upload photos to create 3D Gaussian Splat experiences.</p>
        <p><a href="/api/docs">API Docs</a></p>
        </body></html>
    """)


# ── Auth Endpoints ────────────────────────────────────────────────────

@app.get("/api/auth", response_model=AuthCheckResponse)
async def auth_status():
    """Check current authentication configuration."""
    return AuthCheckResponse(
        authenticated=not not config.bearer_key,
        has_bearer_key=bool(config.bearer_key),
    )


# ── Upload ────────────────────────────────────────────────────────────

@app.post("/api/photos/upload", response_model=UploadResponse)
async def upload_photo(
    file: UploadFile = File(...),
    _auth: bool = Depends(optional_auth),
):
    """Upload a photo. Returns immediately with an ID; processing happens async."""
    if not worker.sharp_available:
        raise HTTPException(
            status_code=503,
            detail="ml-sharp is not installed. Install with: pip install ml-sharp",
        )

    # Validate file
    ext = file.filename.rsplit(".", 1)[-1].lower() if file.filename else ""
    if ext not in config.supported_formats:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported format '{ext}'. Supported: {config.supported_formats}",
        )

    # Check file size
    content = await file.read()
    if len(content) > config.max_upload_mb * 1024 * 1024:
        raise HTTPException(
            status_code=400,
            detail=f"File too large. Max {config.max_upload_mb}MB",
        )

    photo_id = generate_id(file.filename)
    now = datetime.now(timezone.utc)

    # Save uploaded file
    upload_path = config.upload_dir / f"{photo_id}.{ext}"
    with open(upload_path, "wb") as f:
        f.write(content)

    # Create thumbnail
    thumb_path = config.thumbnail_dir / f"{photo_id}_thumb.jpg"
    try:
        with Image.open(upload_path) as img:
            img.thumbnail((512, 512), Image.LANCZOS)
            if img.mode in ("RGBA", "P"):
                img = img.convert("RGB")
            img.save(thumb_path, "JPEG", quality=85)
    except Exception as e:
        print(f"[thumbnail] Warning: could not create thumbnail for {upload_path}: {e}")
        thumb_path = None

    # Get dimensions
    width, height = get_image_dimensions(upload_path)

    photo = {
        "id": photo_id,
        "filename": f"{photo_id}.{ext}",
        "original_filename": file.filename,
        "status": PhotoStatus.PENDING.value,
        "created_at": now.isoformat(),
        "processed_at": None,
        "width": width,
        "height": height,
        "file_size": len(content),
        "thumbnail_url": f"/thumbnails/{thumb_path.name}" if thumb_path else None,
    }

    db = _load_db()
    db["photos"].insert(0, photo)
    _save_db(db)

    # Start async processing
    asyncio.create_task(_process_photo(photo_id))

    return UploadResponse(
        id=photo_id,
        original_filename=file.filename,
        status=PhotoStatus.PENDING,
        message="Photo uploaded. Processing started.",
        created_at=now,
    )


# ── Process ───────────────────────────────────────────────────────────

async def _process_photo(photo_id: str):
    """Background task: run ml-sharp predict on uploaded photo."""
    db = _load_db()
    photo = _find_photo(db, photo_id)
    if not photo:
        return

    # Update status
    _update_photo(db, photo_id, {"status": PhotoStatus.PROCESSING.value})

    try:
        upload_path = config.upload_dir / photo["filename"]
        output_dir = config.gaussian_dir / photo_id

        print(f"[api] Processing photo {photo_id}...")
        ply_path = worker._sharp_predict(upload_path, output_dir)

        if ply_path and ply_path.exists():
            # Move to structured path
            final_ply = config.gaussian_dir / f"{photo_id}.ply"
            shutil.move(str(ply_path), str(final_ply))

            _update_photo(db, photo_id, {
                "status": PhotoStatus.COMPLETED.value,
                "processed_at": datetime.now(timezone.utc).isoformat(),
                "gaussian_url": f"/api/gaussians/{photo_id}.ply",
            })
            print(f"[api] Photo {photo_id} processed successfully → {final_ply}")
        else:
            _update_photo(db, photo_id, {
                "status": PhotoStatus.FAILED.value,
                "processed_at": datetime.now(timezone.utc).isoformat(),
            })
            print(f"[api] Photo {photo_id} processing failed")

    except Exception as e:
        print(f"[api] Photo {photo_id} error: {e}")
        _update_photo(db, photo_id, {
            "status": PhotoStatus.FAILED.value,
            "processed_at": datetime.now(timezone.utc).isoformat(),
        })


@app.post("/api/photos/{photo_id}/process", response_model=ProcessResponse)
async def process_photo(
    photo_id: str,
    _auth: bool = Depends(optional_auth),
):
    """Manually trigger processing for an uploaded photo."""
    if not worker.sharp_available:
        raise HTTPException(
            status_code=503,
            detail="ml-sharp is not installed. Install with: pip install ml-sharp",
        )

    db = _load_db()
    photo = _find_photo(db, photo_id)
    if not photo:
        raise HTTPException(status_code=404, detail="Photo not found")

    if photo["status"] == PhotoStatus.PROCESSING.value:
        raise HTTPException(status_code=409, detail="Photo is already being processed")

    if photo["status"] == PhotoStatus.COMPLETED.value:
        return ProcessResponse(
            id=photo_id, status=PhotoStatus.COMPLETED,
            gaussian_url=photo.get("gaussian_url"),
            message="Already processed.",
        )

    # Re-upload
    ext = photo["filename"].rsplit(".", 1)[-1]
    upload_path = config.upload_dir / photo["filename"]
    if not upload_path.exists():
        # Try to re-upload from original
        raise HTTPException(status_code=400, detail="Original file not found")

    output_dir = config.gaussian_dir / photo_id
    _update_photo(db, photo_id, {"status": PhotoStatus.PROCESSING.value})

    asyncio.create_task(_process_photo(photo_id))

    return ProcessResponse(
        id=photo_id, status=PhotoStatus.PROCESSING,
        message="Processing started.",
    )


# ── Render ────────────────────────────────────────────────────────────

@app.post("/api/photos/{photo_id}/render", response_model=RenderResponse)
async def render_photo(
    photo_id: str,
    req: RenderRequest = RenderRequest(),
    _auth: bool = Depends(optional_auth),
):
    """Generate a camera trajectory render for a photo's 3D Gaussian Splat."""
    db = _load_db()
    photo = _find_photo(db, photo_id)
    if not photo:
        raise HTTPException(status_code=404, detail="Photo not found")

    if photo["status"] != PhotoStatus.COMPLETED.value:
        raise HTTPException(
            status_code=400,
            detail="Photo must be processed before rendering. Current status: " + photo["status"],
        )

    ply_path = config.gaussian_dir / f"{photo_id}.ply"
    if not ply_path.exists():
        raise HTTPException(status_code=404, detail="Gaussian file not found")

    render_dir = config.render_dir / photo_id
    _update_photo(db, photo_id, {"status": PhotoStatus.PROCESSING.value})

    async def _do_render():
        _update_photo(db, photo_id, {"status": PhotoStatus.PROCESSING.value})

        render_path = worker._sharp_render(
            gaussian_path=ply_path,
            output_dir=render_dir,
            trajectory=req.trajectory,
            fmt=req.render_format,
            frames=req.frames or config.render_frames,
            fps=req.fps or config.render_fps,
            resolution=req.resolution or config.render_resolution,
            fov=req.fov or config.render_fov,
        )

        if render_path and render_path.exists():
            fmt = render_path.suffix.lstrip(".")
            # The render file is in the photo_id subdirectory, serve it as output.{fmt}
            render_url = f"/api/renders/{photo_id}/output.{fmt}"

            # Update photo record
            db2 = _load_db()
            _update_photo(db2, photo_id, {
                "status": PhotoStatus.COMPLETED.value,
                "render_url": render_url,
                "render_format": fmt,
                "render_filename": render_path.name,
            })

    asyncio.create_task(_do_render())

    return RenderResponse(
        id=photo_id, status=PhotoStatus.PROCESSING,
        message=f"Render started ({req.render_format.value}, {req.trajectory.value}).",
    )


# ── File Serving ──────────────────────────────────────────────────────

@app.get("/api/gaussians/{filename}")
async def serve_gaussian(
    filename: str,
    request: Request,
    _auth: bool = Depends(optional_auth),
):
    """Serve a .ply Gaussian Splat file."""
    path = config.gaussian_dir / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Gaussian file not found")
    return FileResponse(
        path, media_type="application/octet-stream",
        filename=filename,
    )


@app.get("/api/renders/{photo_id}/{filename}")
async def serve_render(
    photo_id: str,
    filename: str,
    request: Request,
    _auth: bool = Depends(optional_auth),
):
    """Serve a rendered video/GIF."""
    render_dir = config.render_dir / photo_id
    path = render_dir / filename
    if not path.exists():
        # Try resolving "output.mp4" to the actual filename from DB
        db = _load_db()
        photo = _find_photo(db, photo_id)
        if photo and photo.get("render_filename"):
            path = render_dir / photo["render_filename"]
        if not path.exists():
            raise HTTPException(status_code=404, detail="Render file not found")
    media_type = "video/mp4" if path.suffix.lower() == ".mp4" else "image/gif"
    return FileResponse(path, media_type=media_type, filename=path.name)


@app.get("/api/thumbnails/{filename}")
async def serve_thumbnail(filename: str):
    """Serve a thumbnail image."""
    path = config.thumbnail_dir / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    return FileResponse(path, media_type="image/jpeg")


# ── List Photos ───────────────────────────────────────────────────────

@app.get("/api/photos", response_model=PhotoListResponse)
async def list_photos(
    page: int = Query(1, ge=1),
    page_size: int = Query(24, ge=1, le=200),
    status: str | None = Query(None),
    _auth: bool = Depends(optional_auth),
):
    """List all photos in the wall with pagination."""
    db = _load_db()
    photos = db["photos"]

    if status:
        photos = [p for p in photos if p["status"] == status]

    total = len(photos)
    start = (page - 1) * page_size
    end = start + page_size
    page_photos = photos[start:end]

    return PhotoListResponse(
        photos=[
            PhotoItem(
                id=p["id"],
                original_filename=p["original_filename"],
                status=PhotoStatus(p["status"]),
                created_at=datetime.fromisoformat(p["created_at"]),
                processed_at=datetime.fromisoformat(p["processed_at"]) if p.get("processed_at") else None,
                thumbnail_url=p.get("thumbnail_url"),
                gaussian_url=p.get("gaussian_url"),
                render_url=p.get("render_url"),
                render_format=p.get("render_format"),
                render_filename=p.get("render_filename"),
                width=p.get("width"),
                height=p.get("height"),
                file_size=p.get("file_size"),
            )
            for p in page_photos
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


# ── Photo Detail ──────────────────────────────────────────────────────

@app.get("/api/photos/{photo_id}", response_model=PhotoItem)
async def get_photo(
    photo_id: str,
    _auth: bool = Depends(optional_auth),
):
    """Get details for a single photo."""
    db = _load_db()
    photo = _find_photo(db, photo_id)
    if not photo:
        raise HTTPException(status_code=404, detail="Photo not found")

    return PhotoItem(
        id=photo["id"],
        original_filename=photo["original_filename"],
        status=PhotoStatus(photo["status"]),
        created_at=datetime.fromisoformat(photo["created_at"]),
        processed_at=datetime.fromisoformat(photo["processed_at"]) if photo.get("processed_at") else None,
        thumbnail_url=photo.get("thumbnail_url"),
        gaussian_url=photo.get("gaussian_url"),
        render_url=photo.get("render_url"),
        render_format=photo.get("render_format"),
        render_filename=photo.get("render_filename"),
        width=photo.get("width"),
        height=photo.get("height"),
        file_size=photo.get("file_size"),
    )


# ── Delete Photo ──────────────────────────────────────────────────────

@app.delete("/api/photos/{photo_id}", response_class=JSONResponse)
async def delete_photo(
    photo_id: str,
    _auth: bool = Depends(optional_auth),
):
    """Delete a photo and all its associated files."""
    db = _load_db()
    photo = _find_photo(db, photo_id)
    if not photo:
        raise HTTPException(status_code=404, detail="Photo not found")

    # Remove files
    for d in [config.upload_dir, config.gaussian_dir, config.thumbnail_dir]:
        for f in d.glob(f"{photo_id}*"):
            if f.is_dir():
                shutil.rmtree(f, ignore_errors=True)
            else:
                f.unlink(missing_ok=True)

    # Remove render dir
    render_dir = config.render_dir / photo_id
    if render_dir.exists():
        shutil.rmtree(render_dir, ignore_errors=True)

    # Remove from DB
    db["photos"] = [p for p in db["photos"] if p["id"] != photo_id]
    _save_db(db)

    return {"detail": f"Photo {photo_id} deleted"}


# ── Wall Stats ────────────────────────────────────────────────────────

@app.get("/api/stats", response_model=WallStats)
async def wall_stats(_auth: bool = Depends(optional_auth)):
    """Get photo wall statistics."""
    db = _load_db()
    photos = db["photos"]

    total = len(photos)
    completed = sum(1 for p in photos if p["status"] == "completed")
    processing = sum(1 for p in photos if p["status"] == "processing")
    failed = sum(1 for p in photos if p["status"] == "failed")

    # Calculate storage
    total_storage = 0
    for d in [config.upload_dir, config.gaussian_dir, config.render_dir, config.thumbnail_dir]:
        for f in d.rglob("*"):
            if f.is_file():
                total_storage += f.stat().st_size

    return WallStats(
        total_photos=total,
        completed_photos=completed,
        processing_photos=processing,
        failed_photos=failed,
        total_storage_bytes=total_storage,
    )


# ── Batch Process ─────────────────────────────────────────────────────

@app.post("/api/batch/process", response_class=JSONResponse)
async def batch_process(
    _auth: bool = Depends(optional_auth),
):
    """Start processing all pending photos."""
    db = _load_db()
    pending = [p["id"] for p in db["photos"] if p["status"] == PhotoStatus.PENDING.value]

    if not pending:
        return {"message": "No pending photos", "processed": 0}

    for pid in pending:
        asyncio.create_task(_process_photo(pid))

    # Update status
    for pid in pending:
        _update_photo(db, pid, {"status": PhotoStatus.PROCESSING.value})

    return {"message": f"Started processing {len(pending)} photos", "processed": len(pending)}


# ── Health ────────────────────────────────────────────────────────────

@app.get("/api/health", response_class=JSONResponse)
async def health():
    """Health check endpoint (no auth required)."""
    return {
        "status": "ok",
        "sharp_available": worker.sharp_available,
        "bearer_key_configured": bool(config.bearer_key),
        "sharp_version": "installed" if worker.sharp_available else "not installed",
    }
