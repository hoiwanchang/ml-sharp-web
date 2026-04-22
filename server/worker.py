"""
Photo Splat Wall — ML-SHARP worker for processing photos.

Handles:
1. Uploading & validating photos
2. Running ml-sharp predict to generate .ply (3D Gaussian Splat)
3. Rendering camera trajectories → video/GIF/frames
4. Thumbnail generation
"""

import asyncio
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

from PIL import Image

from .config import config
from .models import PhotoStatus, TrajectoryType, RenderStyle
from .utils import (
    create_thumbnail, generate_id, get_image_dimensions, format_size
)


class SharpWorker:
    """Manages ml-sharp prediction and rendering."""

    def __init__(self):
        self.sharp_available = False
        self._check_sharp()

    def _check_sharp(self):
        """Check if ml-sharp is installed and accessible."""
        try:
            import sharp  # noqa: F401
            self.sharp_available = True
        except ImportError:
            self.sharp_available = False
            print("[worker] ml-sharp not installed. Install with: pip install ml-sharp")

    def _sharp_predict(self, image_path: Path, output_dir: Path) -> Optional[Path]:
        """Run 'sharp predict' on an image. Returns path to .ply file."""
        # Find sharp executable (from pip install or venv bin)
        sharp_cmd = shutil.which("sharp")
        if not sharp_cmd:
            # Try using the same python venv's scripts directory
            scripts_dir = Path(sys.executable).parent / "Scripts" if sys.platform == "win32" else Path(sys.executable).parent / "bin"
            sharp_cmd = str(scripts_dir / "sharp")
            if not Path(sharp_cmd).exists():
                print("[worker] sharp executable not found")
                return None

        cmd = [
            sharp_cmd, "predict",
            "-i", str(image_path),
            "-o", str(output_dir),
        ]
        if config.sharp_checkpoint:
            cmd.extend(["-c", config.sharp_checkpoint])
        if config.sharp_device != "auto":
            cmd.extend(["--device", config.sharp_device])

        print(f"[worker] Running sharp predict: {' '.join(cmd)}")
        print(f"[worker] timeout={config.sharp_predict_timeout}s, device={config.sharp_device}")
        try:
            result = subprocess.run(
                cmd, capture_output=True, text=True,
                timeout=config.sharp_predict_timeout,
            )
            if result.returncode != 0:
                print(f"[worker] sharp predict failed (rc={result.returncode}):")
                stderr = result.stderr.strip()
                if stderr:
                    for line in stderr.split('\n')[-20:]:
                        print(f"  [stderr] {line}")
                else:
                    print("  [stderr] (empty)")
                stdout = result.stdout.strip()
                if stdout:
                    for line in stdout.split('\n')[-20:]:
                        print(f"  [stdout] {line}")
                return None

            # ml-sharp outputs .ply files in the output dir
            ply_files = list(output_dir.glob("*.ply"))
            if not ply_files:
                # Try finding in subdirectories
                for p in output_dir.rglob("*.ply"):
                    ply_files.append(p)
                    break

            if ply_files:
                return ply_files[0]

            # ml-sharp may output a specific filename
            # Check if there's any .ply in output dir
            all_ply = list(output_dir.glob("**/*.ply"))
            if all_ply:
                return all_ply[0]

            return None

        except subprocess.TimeoutExpired:
            print(f"[worker] sharp predict TIMED OUT after {config.sharp_predict_timeout}s")
            print("[worker] This likely means ml-sharp is stuck (no GPU / model loading issue).")
            return None
        except Exception as e:
            print(f"[worker] sharp predict error: {e}")
            return None

    def _sharp_render(
        self,
        gaussian_path: Path,
        output_dir: Path,
        trajectory: TrajectoryType = TrajectoryType.PARALLAX,
        fmt: RenderStyle = RenderStyle.VIDEO,
        frames: int = 120,
        fps: int = 30,
        resolution: int = 1024,
        fov: float = 50.0,
    ) -> Optional[Path]:
        """Run 'sharp render' to generate camera trajectory video.

        Note: ml-sharp's 'sharp render' only supports -i, -o, -v flags.
        All trajectory/resolution parameters are controlled by ml-sharp's
        internal camera.TrajectoryParams defaults:
          - type: rotate_forward (default)
          - num_steps: 60
          - num_repeats: 1
          - resolution: auto from metadata
        Output is always an MP4 video.
        """
        output_dir.mkdir(parents=True, exist_ok=True)
        # Find sharp executable
        sharp_cmd = shutil.which("sharp")
        if not sharp_cmd:
            scripts_dir = Path(sys.executable).parent / "Scripts" if sys.platform == "win32" else Path(sys.executable).parent / "bin"
            sharp_cmd = str(scripts_dir / "sharp")
            if not Path(sharp_cmd).exists():
                print("[worker] sharp executable not found for render")
                return None

        cmd = [
            sharp_cmd, "render",
            "-i", str(gaussian_path),
            "-o", str(output_dir),
        ]
        if fmt == RenderStyle.VIDEO:
            cmd.append("-v")

        print(f"[worker] Running sharp render: {' '.join(cmd)}")
        try:
            result = subprocess.run(
                cmd, capture_output=True, text=True,
                timeout=600,
            )
            if result.returncode != 0:
                print(f"[worker] sharp render failed (rc={result.returncode}):")
                stderr = result.stderr.strip()
                if stderr:
                    for line in stderr.split('\n')[-20:]:
                        print(f"  [stderr] {line}")
                return None

            # ml-sharp outputs: {output_dir}/{photo_id}.mp4 and optionally {photo_id}.depth.mp4
            # Prefer the non-depth render (the main video)
            main_render = output_dir / f"{gaussian_path.stem}.mp4"
            if main_render.exists():
                return main_render

            # Fallback: find first non-depth mp4
            for f in output_dir.glob("*.mp4"):
                if ".depth." not in f.name:
                    return f

            # Last resort: any mp4
            mp4_files = list(output_dir.glob("*.mp4"))
            if mp4_files:
                return mp4_files[0]
            return None

        except subprocess.TimeoutExpired:
            print(f"[worker] sharp render TIMED OUT after 600s")
            return None
        except Exception as e:
            print(f"[worker] sharp render error: {e}")
            return None


# Global worker instance
worker = SharpWorker()
