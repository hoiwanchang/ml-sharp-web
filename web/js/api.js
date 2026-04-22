/**
 * Photo Splat Wall — API Client
 */

const API_BASE = window.location.origin;

async function apiFetch(path, options = {}) {
  const headers = {
    ...(options.headers || {}),
  };

  // Add bearer key if configured
  const bearerKey = localStorage.getItem('splat_bearer_key');
  if (bearerKey) {
    headers['Authorization'] = `Bearer ${bearerKey}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    const error = new Error(err.detail || res.statusText);
    error.status = res.status;
    error.body = err;
    throw error;
  }

  return res.json();
}

const api = {
  health: () => apiFetch('/api/health'),
  authStatus: () => apiFetch('/api/auth'),

  upload: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return fetch(`${API_BASE}/api/photos/upload`, {
      method: 'POST',
      headers: {
        ...(localStorage.getItem('splat_bearer_key') ? { Authorization: `Bearer ${localStorage.getItem('splat_bearer_key')}` } : {}),
      },
      body: formData,
    }).then(r => r.json());
  },

  list: (page = 1, pageSize = 24, status = null) => {
    const params = new URLSearchParams({ page, page_size: pageSize });
    if (status) params.set('status', status);
    return apiFetch(`/api/photos?${params}`);
  },

  get: (id) => apiFetch(`/api/photos/${id}`),

  process: (id) => apiFetch(`/api/photos/${id}/process`, { method: 'POST' }),

  render: (id, data) =>
    apiFetch(`/api/photos/${id}/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  delete: (id) => apiFetch(`/api/photos/${id}`, { method: 'DELETE' }),

  batchProcess: () =>
    apiFetch('/api/batch/process', { method: 'POST' }),

  stats: () => apiFetch('/api/stats'),

  gaussianUrl: (id) => `${API_BASE}/api/gaussians/${id}.ply`,
  renderUrl: (id, filename) => `${API_BASE}/api/renders/${id}/${filename}`,
  thumbnailUrl: (id) => `${API_BASE}/api/thumbnails/${id}_thumb.jpg`,
};
