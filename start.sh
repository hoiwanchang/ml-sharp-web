#!/bin/bash
# Photo Splat Wall — Startup Script
# Usage: ./start.sh [dev|prod]

set -e

cd "$(dirname "$0")"

# Load .env if exists
if [ -f .env ]; then
    set -a
    source .env
    set -a
fi

# Activate uv-managed venv if it exists
if [ -d ".venv" ] && [ -f ".venv/bin/activate" ]; then
    source .venv/bin/activate
elif [ -d "venv" ] && [ -f "venv/bin/activate" ]; then
    source venv/bin/activate
fi

MODE="${1:-dev}"

echo "========================================="
echo "  Photo Splat Wall"
echo "========================================="
echo "  Mode: $MODE"
echo "  Host: ${HOST:-0.0.0.0}:${PORT:-8080}"
echo "  API Docs: http://localhost:${PORT:-8080}/api/docs"
echo "========================================="

if [ "$MODE" = "dev" ]; then
    echo "Starting in development mode..."
    uvicorn server.app:app \
        --host "${HOST:-0.0.0.0}" \
        --port "${PORT:-8080}" \
        --reload \
        --reload-dir server \
        --reload-dir web
elif [ "$MODE" = "prod" ]; then
    echo "Starting in production mode..."
    uvicorn server.app:app \
        --host "${HOST:-0.0.0.0}" \
        --port "${PORT:-8080}" \
        --workers "${WORKERS:-1}" \
        --log-level info
else
    echo "Usage: $0 [dev|prod]"
    exit 1
fi
