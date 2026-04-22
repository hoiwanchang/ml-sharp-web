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
        trajectory: TrajectoryType,
        fmt: RenderStyle,
        frames: int = 120,
        fps: int = 30,
        resolution: int = 1024,
        fov: float = 50.0,
    ) -> Optional[Path]:
        """Run 'sharp render' to generate camera trajectory output."""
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
            "--frames", str(frames),
            "--fps", str(fps),
            "--resolution", str(resolution),
            "--fov", str(fov),
        ]

        # Add trajectory type
        traj_map = {
            TrajectoryType.PARALLAX: "parallax",
            TrajectoryType.ORBIT: "orbit",
            TrajectoryType.SHAKE: "shake",
            TrajectoryType.FORWARD: "forward",
            TrajectoryType.ZOOM: "zoom",
        }
        cmd.extend(["--trajectory", traj_map.get(trajectory, "parallax")])

        print(f"[worker] Running sharp render: {' '.join(cmd)}")
        try:
            result = subprocess.run(
                cmd, capture_output=True, text=True,
                timeout=600,  # rendering can take a while
            )
            if result.returncode != 0:
                print(f"[worker] sharp render failed (rc={result.returncode}):")
                print(result.stderr[-1000:] if result.stderr else "no stderr")
                return None

            # Find output files
            if fmt == RenderStyle.VIDEO:
                # Look for mp4
                mp4_files = list(output_dir.glob("*.mp4"))
                if mp4_files:
                    return mp4_files[0]
            elif fmt == RenderStyle.GIF:
                gif_files = list(output_dir.glob("*.gif"))
                if gif_files:
                    return gif_files[0]

            # If no video/gif, check for frames and convert
            frame_files = sorted(output_dir.glob("frame_*.png"))
            if not frame_files:
                frame_files = sorted(output_dir.glob("*.png"))

            if frame_files and fmt == RenderStyle.VIDEO:
                # Convert frames to video with ffmpeg
                video_path = output_dir / "output.mp4"
                ffmpeg_cmd = [
                    "ffmpeg", "-y", "-framerate", str(fps),
                    "-i", str(output_dir / "frame_%04d.png"),
                    "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    str(video_path)
                ]
                subprocess.run(ffmpeg_cmd, capture_output=True, timeout=300)
                if video_path.exists():
                    return video_path

            if frame_files and fmt == RenderStyle.GIF:
                gif_path = output_dir / "output.gif"
                ffmpeg_cmd = [
                    "ffmpeg", "-y", "-framerate", str(fps),
                    "-i", str(output_dir / "frame_%04d.png"),
                    "-vf", "split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
                    "-loop", "0", str(gif_path)
                ]
                subprocess.run(ffmpeg_cmd, capture_output=True, timeout=300)
                if gif_path.exists():
                    return gif_path

            # Return first found file
            all_outputs = (
                list(output_dir.glob("*.mp4")) +
                list(output_dir.glob("*.gif")) +
                list(output_dir.glob("*.png"))
            )
            if all_outputs:
                return all_outputs[0]

            return None

        except subprocess.TimeoutExpired:
            print("[worker] sharp render timed out")
            return None
        except Exception as e:
            print(f"[worker] sharp render error: {e}")
            return None

    def convert_gif_optimized(self, video_path: Path, output_path: Path,
                               fps: int = 15, scale: str = "0.5:1") -> bool:
        """Use ffmpeg to create an optimized GIF from video."""
        cmd = [
            "ffmpeg", "-y", "-i", str(video_path),
            "-vf", f"fps={fps},scale={scale},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
            "-loop", "0", str(output_path)
        ]
        try:
            result = subprocess.run(cmd, capture_output=True, timeout=300)
            return result.returncode == 0 and output_path.exists()
        except Exception:
            return False


# Global worker instance
worker = SharpWorker()
