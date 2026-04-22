FROM nvidia/cuda:12.4.1-runtime-ubuntu22.04 AS runtime

LABEL maintainer="Kane"
LABEL description="Photo Splat Wall — 3D Gaussian Splat Photo Gallery"

# Install system dependencies
RUN apt-get update && apt-get install -y \
    python3 python3-pip python3-venv \
    ffmpeg curl git wget ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Create app user
RUN useradd -r -s /bin/bash appuser
USER appuser
WORKDIR /home/appuser

# Python environment
ENV VIRTUAL_ENV=/home/appuser/venv
RUN python3 -m venv $VIRTUAL_ENV
ENV PATH="$VIRTUAL_ENV/bin:$PATH"

# Install PyTorch with CUDA 12.4
RUN pip install --no-cache-dir "torch torchvision torchaudio" --index-url "https://download.pytorch.org/whl/cu124"

# Install app dependencies
COPY --chown=appuser:appuser requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Clone and install ml-sharp from source
RUN git clone --depth 1 https://github.com/apple/ml-sharp.git /tmp/ml-sharp \
    && cd /tmp/ml-sharp \
    && pip install --no-cache-dir -e . \
    && rm -rf /tmp/ml-sharp

# Copy app
COPY --chown=appuser:appuser . .

# Create data directories
RUN mkdir -p uploads gaussians renders thumbnails

# Download ml-sharp checkpoint
ENV HF_HOME=/home/appuser/.cache/hf
RUN mkdir -p $HF_HOME/checkpoints && \
    wget -q --show-progress -O $HF_HOME/checkpoints/sharp_2572gikvuh.pt \
    "https://ml-site.cdn-apple.com/models/sharp/sharp_2572gikvuh.pt" || true

# Environment variables
ENV SHARP_DEVICE=cuda
ENV HOST=0.0.0.0
ENV PORT=8080
ENV WORKERS=1

# Expose port
EXPOSE 8080

# Run
CMD ["uvicorn", "server.app:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
