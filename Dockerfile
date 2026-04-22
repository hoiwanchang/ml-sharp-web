FROM nvidia/cuda:12.2.0-runtime-ubuntu22.04 AS runtime

LABEL maintainer="Kane"
LABEL description="Photo Splat Wall — 3D Gaussian Splat Photo Gallery"

# Install system dependencies
RUN apt-get update && apt-get install -y \
    python3 python3-pip python3-venv \
    ffmpeg curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Create app user
RUN useradd -m -s /bin/bash appuser
USER appuser
WORKDIR /home/appuser

# Python environment
ENV VIRTUAL_ENV=/home/appuser/venv
RUN python3 -m venv $VIRTUAL_ENV
ENV PATH="$VIRTUAL_ENV/bin:$PATH"

# Install Python dependencies
COPY --chown=appuser:appuser requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Install ml-sharp (CUDA)
RUN pip install --no-cache-dir ml-sharp

# Copy app
COPY --chown=appuser:appuser . .

# Create data directories
RUN mkdir -p uploads gaussians renders thumbnails

# Expose port
EXPOSE 8080

# Run
CMD ["uvicorn", "server.app:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
