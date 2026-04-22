"""
Photo Splat Wall — Configuration
"""

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env(key: str, default: str = "", cast=None):
    v = os.getenv(key, default)
    if cast and v:
        return cast(v)
    return v


@dataclass
class Config:
    # Server
    host: str = _env("HOST", "0.0.0.0")
    port: int = _env("PORT", 8080, int)
    workers: int = _env("WORKERS", 1, int)

    # Bearer key authentication (empty = no auth)
    bearer_key: str = _env("BEARER_KEY", "")

    # Paths
    base_dir: Path = field(default_factory=lambda: Path(os.getenv(
        "BASE_DIR", str(Path(__file__).parent.parent / "data")
    )))
    upload_dir: Path = field(init=False)
    gaussian_dir: Path = field(init=False)
    render_dir: Path = field(init=False)
    thumbnail_dir: Path = field(init=False)
    static_dir: Path = field(default_factory=lambda: Path(__file__).parent.parent / "web")

    # ml-sharp
    sharp_checkpoint: str = _env("SHARP_CHECKPOINT", "")
    sharp_device: str = _env("SHARP_DEVICE", "auto")
    sharp_batch_size: int = _env("SHARP_BATCH_SIZE", 1, int)
    sharp_predict_timeout: int = _env("SHARP_PREDICT_TIMEOUT", 600, int)

    # Rendering
    render_resolution: int = _env("RENDER_RESOLUTION", 1024, int)
    render_fov: float = _env("RENDER_FOV", 50.0, float)
    render_frames: int = _env("RENDER_FRAMES", 120, int)
    render_fps: int = _env("RENDER_FPS", 30, int)
    render_trajectory: str = _env("RENDER_TRAJECTORY", "parallax")

    # Processing
    max_photo_size: int = _env("MAX_PHOTO_SIZE", 4096, int)  # max edge in px
    max_upload_mb: int = _env("MAX_UPLOAD_MB", 20, int)
    supported_formats: list = field(default_factory=lambda: ["jpg", "jpeg", "png", "webp"])

    # Allowed origins for CORS
    cors_origins: list = field(default_factory=lambda: ["*"])

    def __post_init__(self):
        self.upload_dir = self.base_dir / "uploads"
        self.gaussian_dir = self.base_dir / "gaussians"
        self.render_dir = self.base_dir / "renders"
        self.thumbnail_dir = self.base_dir / "thumbnails"
        for d in [self.upload_dir, self.gaussian_dir, self.render_dir,
                  self.thumbnail_dir, self.static_dir]:
            d.mkdir(parents=True, exist_ok=True)


config = Config()
