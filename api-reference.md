# Photo Splat Wall — API Reference

> Base URL: `http://localhost:8080`
> Version: 0.1.0

## Authentication

### Bearer Token

The API supports optional Bearer token authentication.

- Set `BEARER_KEY` environment variable to require authentication
- If `BEARER_KEY` is empty/unset, **no authentication is required** (public access)

```
Authorization: Bearer YOUR_SECRET_KEY
```

### Health Check (No Auth)

```
GET /api/health
```

**Response:**
```json
{
  "status": "ok",
  "sharp_available": true,
  "bearer_key_configured": false,
  "sharp_version": "installed"
}
```

---

## Endpoints

### 1. Upload Photo

Upload a single photo for 3D Gaussian Splat processing.

```http
POST /api/photos/upload
Content-Type: multipart/form-data

file: <binary image file>
```

**Parameters:**
| Name | Location | Type | Required | Description |
|------|----------|------|----------|-------------|
| file | body | file | Yes | Image file (jpg, jpeg, png, webp, max 20MB) |

**Response (200):**
```json
{
  "id": "a1b2c3d4e5f6",
  "original_filename": "photo.jpg",
  "status": "pending",
  "message": "Photo uploaded. Processing started.",
  "created_at": "2026-04-22T15:30:00+00:00"
}
```

**Status codes:**
- `200` — Uploaded successfully
- `400` — Invalid file format or size exceeded
- `503` — ml-sharp not installed

---

### 2. List Photos

Get paginated list of all photos in the wall.

```http
GET /api/photos?page=1&page_size=24&status=completed
```

**Query Parameters:**
| Name | Type | Default | Description |
|------|------|---------|-------------|
| page | integer | 1 | Page number (1-indexed) |
| page_size | integer | 24 | Items per page (max 200) |
| status | string | all | Filter by status: `pending`, `processing`, `completed`, `failed` |

**Response (200):**
```json
{
  "photos": [
    {
      "id": "a1b2c3d4e5f6",
      "original_filename": "photo.jpg",
      "status": "completed",
      "created_at": "2026-04-22T15:30:00+00:00",
      "processed_at": "2026-04-22T15:30:15+00:00",
      "thumbnail_url": "/static/thumbnails/a1b2c3d4e5f6_thumb.jpg",
      "gaussian_url": "/api/gaussians/a1b2c3d4e5f6.ply",
      "render_url": "/api/renders/a1b2c3d4e5f6/output.mp4",
      "render_format": "mp4",
      "width": 4032,
      "height": 3024,
      "file_size": 5242880
    }
  ],
  "total": 42,
  "page": 1,
  "page_size": 24
}
```

---

### 3. Get Photo Details

```http
GET /api/photos/{photo_id}
```

**Path Parameters:**
| Name | Type | Description |
|------|------|-------------|
| photo_id | string | Photo ID from upload response |

**Response (200):** Returns a single `PhotoItem` object (same structure as in list).

---

### 4. Process Photo

Manually trigger processing for an uploaded photo.

```http
POST /api/photos/{photo_id}/process
```

**Path Parameters:**
| Name | Type | Description |
|------|------|-------------|
| photo_id | string | Photo ID |

**Response (200):**
```json
{
  "id": "a1b2c3d4e5f6",
  "status": "processing",
  "message": "Processing started."
}
```

---

### 5. Generate Render

Generate a camera trajectory animation from the 3D Gaussian Splat.

```http
POST /api/photos/{photo_id}/render
Content-Type: application/json

{
  "trajectory": "parallax",
  "render_format": "video",
  "frames": 120,
  "fps": 30,
  "resolution": 1024,
  "fov": 50.0
}
```

**Body Parameters:**
| Name | Type | Default | Description |
|------|------|---------|-------------|
| trajectory | string | `parallax` | Camera path: `parallax`, `orbit`, `shake`, `forward`, `zoom` |
| render_format | string | `video` | Output format: `video` (.mp4), `gif` (.gif), `frames` (.png) |
| frames | integer | 120 | Number of frames |
| fps | integer | 30 | Frames per second |
| resolution | integer | 1024 | Output resolution in pixels |
| fov | float | 50.0 | Field of view in degrees |

**Trajectory Descriptions:**
- `parallax` — Horizontal left-to-right camera movement (classic depth effect)
- `orbit` — Full circular camera rotation around the subject
- `shake` — Subtle handheld camera jitter
- `forward` — Camera pushes forward into the scene
- `zoom` — Zoom in/out effect

**Response (200):**
```json
{
  "id": "a1b2c3d4e5f6",
  "status": "processing",
  "message": "Render started (video, parallax)."
}
```

---

### 6. Get Gaussian Splat File

Download the generated `.ply` 3D Gaussian Splat file.

```http
GET /api/gaussians/{filename}
```

**Path Parameters:**
| Name | Type | Description |
|------|------|-------------|
| filename | string | e.g., `a1b2c3d4e5f6.ply` |

**Response:** Binary `.ply` file, Content-Type: `application/octet-stream`

---

### 7. Get Render Output

Download the generated video or GIF.

```http
GET /api/renders/{photo_id}/{filename}
```

**Path Parameters:**
| Name | Type | Description |
|------|------|-------------|
| photo_id | string | Photo ID |
| filename | string | e.g., `output.mp4` or `output.gif` |

**Response:** Binary video/GIF file

---

### 8. Delete Photo

```http
DELETE /api/photos/{photo_id}
```

**Response (200):**
```json
{
  "detail": "Photo a1b2c3d4e5f6 deleted"
}
```

---

### 9. Batch Process

Start processing all pending photos at once.

```http
POST /api/batch/process
```

**Response (200):**
```json
{
  "message": "Started processing 3 photos",
  "processed": 3
}
```

---

### 10. Wall Statistics

```http
GET /api/stats
```

**Response (200):**
```json
{
  "total_photos": 42,
  "completed_photos": 38,
  "processing_photos": 2,
  "failed_photos": 2,
  "total_storage_bytes": 157286400
}
```

---

### 11. Auth Status

```http
GET /api/auth
```

**Response (200):**
```json
{
  "authenticated": false,
  "has_bearer_key": false
}
```

---

## Error Responses

All error responses follow this format:

```json
{
  "error": "error_type",
  "detail": "Human-readable description"
}
```

**Common status codes:**
| Code | Meaning |
|------|---------|
| 400 | Bad request (invalid input, unsupported format) |
| 401 | Unauthorized (invalid Bearer token) |
| 404 | Not found (photo or file doesn't exist) |
| 409 | Conflict (photo already being processed) |
| 500 | Internal server error |
| 503 | Service unavailable (ml-sharp not installed) |

---

## Curl Examples

### Upload a photo
```bash
curl -X POST http://localhost:8080/api/photos/upload \
  -F "file=@photo.jpg"
```

### With authentication
```bash
curl -X POST http://localhost:8080/api/photos/upload \
  -H "Authorization: Bearer my-secret-key" \
  -F "file=@photo.jpg"
```

### List photos
```bash
curl http://localhost:8080/api/photos?page=1&page_size=10
```

### Generate render
```bash
curl -X POST http://localhost:8080/api/photos/abc123/render \
  -H "Content-Type: application/json" \
  -d '{"trajectory": "parallax", "render_format": "gif", "frames": 60}'
```

### Download Gaussian
```bash
curl -o splat.ply http://localhost:8080/api/gaussians/abc123.ply
```

### Health check
```bash
curl http://localhost:8080/api/health
```

---

## Integration Example (JavaScript)

```javascript
// Upload photo
const upload = async (file) => {
  const formData = new FormData();
  formData.append('file', file);

  const res = await fetch('http://localhost:8080/api/photos/upload', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer my-secret-key', // optional
    },
    body: formData,
  });

  const data = await res.json();
  console.log('Upload ID:', data.id);
  return data.id;
};

// Poll for processing status
const pollStatus = async (photoId) => {
  const interval = setInterval(async () => {
    const res = await fetch(`http://localhost:8080/api/photos/${photoId}`);
    const data = await res.json();
    console.log(`Status: ${data.status}`);

    if (data.status === 'completed') {
      clearInterval(interval);
      // Generate render
      const render = await fetch(`http://localhost:8080/api/photos/${photoId}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trajectory: 'parallax',
          render_format: 'video',
        }),
      });
      console.log('Render started');
    }
  }, 2000);
};

// Use
const fileInput = document.querySelector('input[type="file"]');
fileInput.addEventListener('change', (e) => {
  const id = upload(e.target.files[0]);
  pollStatus(id);
});
```

---

## Interactive API Documentation

Swagger UI is available at: `http://localhost:8080/api/docs`
ReDoc is available at: `http://localhost:8080/api/redoc`
