"""
Photo Splat Wall — Pydantic models for API schemas
"""

from datetime import datetime
from enum import Enum
from typing import Optional
from pydantic import BaseModel, Field


class TrajectoryType(str, Enum):
    PARALLAX = "parallax"
    ORBIT = "orbit"
    SHAKE = "shake"
    FORWARD = "forward"
    ZOOM = "zoom"


class RenderStyle(str, Enum):
    VIDEO = "video"       # .mp4
    GIF = "gif"           # .gif
    FRAMES = "frames"     # individual .png frames


class PhotoStatus(str, Enum):
    PENDING = "pending"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class PhotoItem(BaseModel):
    """Single photo entry in the wall."""
    id: str
    original_filename: str
    status: PhotoStatus
    created_at: datetime
    processed_at: Optional[datetime] = None
    thumbnail_url: Optional[str] = None
    gaussian_url: Optional[str] = None
    render_url: Optional[str] = None
    render_format: Optional[str] = None
    render_filename: Optional[str] = None
    width: Optional[int] = None
    height: Optional[int] = None
    file_size: Optional[int] = None

    class Config:
        from_attributes = True


class PhotoListResponse(BaseModel):
    """Paginated photo list."""
    photos: list[PhotoItem]
    total: int
    page: int
    page_size: int

    class Config:
        from_attributes = True


class UploadResponse(BaseModel):
    """Response after upload (async processing)."""
    id: str
    original_filename: str
    status: PhotoStatus
    message: str
    created_at: datetime


class ProcessResponse(BaseModel):
    """Response after processing."""
    id: str
    status: PhotoStatus
    gaussian_url: Optional[str] = None
    message: str


class RenderRequest(BaseModel):
    """Request to generate render for a photo."""
    trajectory: TrajectoryType = TrajectoryType.PARALLAX
    render_format: RenderStyle = RenderStyle.VIDEO
    frames: Optional[int] = None
    fps: Optional[int] = None
    resolution: Optional[int] = None
    fov: Optional[float] = None

    class Config:
        from_attributes = True


class RenderResponse(BaseModel):
    """Response after render generation."""
    id: str
    status: PhotoStatus
    render_url: Optional[str] = None
    render_format: Optional[str] = None
    message: str


class WallStats(BaseModel):
    """Summary stats for the photo wall."""
    total_photos: int
    completed_photos: int
    processing_photos: int
    failed_photos: int
    total_storage_bytes: int


class AuthCheckResponse(BaseModel):
    """Auth status."""
    authenticated: bool
    has_bearer_key: bool


class ErrorResponse(BaseModel):
    error: str
    detail: Optional[str] = None
