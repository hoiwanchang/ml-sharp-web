"""
Photo Splat Wall — Shared utilities: auth, thumbnails, file helpers
"""

import hashlib
import secrets
from pathlib import Path
from PIL import Image

from .config import config


def generate_id(filename: str) -> str:
    """Generate a unique short ID from filename + random salt."""
    salt = secrets.token_hex(4)
    raw = f"{filename}_{salt}"
    return hashlib.sha256(raw.encode()).hexdigest()[:12]


def check_auth(header_value: str | None) -> bool:
    """Check if request has valid Bearer key. Returns True if no key set."""
    if not config.bearer_key:
        return True
    if not header_value:
        return False
    if header_value.startswith("Bearer "):
        token = header_value[7:]
    else:
        token = header_value
    return token == config.bearer_key


def create_thumbnail(image_path: Path, max_edge: int = 512) -> Path | None:
    """Create a thumbnail JPEG for the photo wall grid."""
    try:
        with Image.open(image_path) as img:
            img.thumbnail((max_edge, max_edge), Image.LANCZOS)
            thumb_path = config.thumbnail_dir / f"{image_path.stem}_thumb.jpg"
            if img.mode in ("RGBA", "P"):
                img = img.convert("RGB")
            img.save(thumb_path, "JPEG", quality=85)
            return thumb_path
    except Exception as e:
        print(f"[thumbnail] Error creating thumb for {image_path}: {e}")
        return None


def get_image_dimensions(image_path: Path) -> tuple[int, int]:
    """Get image width x height without loading full image."""
    with Image.open(image_path) as img:
        return img.size  # (width, height)


def format_size(nbytes: int) -> str:
    """Format bytes to human-readable string."""
    for unit in ("B", "KB", "MB", "GB"):
        if nbytes < 1024:
            return f"{nbytes:.1f} {unit}"
        nbytes /= 1024
    return f"{nbytes:.1f} TB"
