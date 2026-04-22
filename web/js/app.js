/**
 * Photo Splat Wall — Main Application
 */

class PhotoSplatWall {
  constructor() {
    this.currentPage = 1;
    this.pageSize = 24;
    this.filterStatus = 'all';
    this.sortOrder = 'newest';
    this.photos = [];
    this.total = 0;
    this.currentModalPhoto = null;
    this.currentRenderer = null;
    this.pollTimers = new Map();
    this.config = { bearerKey: '', baseUrl: window.location.origin };
  }

  async init() {
    this._loadConfig();
    this._bindEvents();
    await this._loadPhotos();
    console.log('Photo Splat Wall initialized');
  }

  _loadConfig() {
    this.config.bearerKey = localStorage.getItem('splat_bearer_key') || '';
    this.config.apiDocsUrl = `${window.location.origin}/api/docs`;
  }

  _bindEvents() {
    const uploadBtn = document.getElementById('uploadBtn');
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('fileInput');

    uploadBtn?.addEventListener('click', () => fileInput.click());
    dropzone?.addEventListener('click', (e) => {
      if (e.target !== fileInput) fileInput.click();
    });

    dropzone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });

    dropzone?.addEventListener('dragleave', () => {
      dropzone.classList.remove('drag-over');
    });

    dropzone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'));
      this._handleUpload(files);
    });

    fileInput?.addEventListener('change', (e) => {
      this._handleUpload(Array.from(e.target.files));
      fileInput.value = '';
    });

    document.getElementById('filterSelect')?.addEventListener('change', (e) => {
      this.filterStatus = e.target.value;
      this.currentPage = 1;
      this._loadPhotos();
    });

    document.getElementById('sortSelect')?.addEventListener('change', (e) => {
      this.sortOrder = e.target.value;
      this._loadPhotos();
    });

    document.getElementById('statsBtn')?.addEventListener('click', () => this._showStats());
    document.getElementById('statsClose')?.addEventListener('click', () => this._closeStats());
    document.getElementById('modalClose')?.addEventListener('click', () => this._closeModal());

    document.getElementById('modalOverlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this._closeModal();
    });
    document.getElementById('statsOverlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this._closeStats();
    });
    document.getElementById('renderOverlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this._closeRenderModal();
    });

    document.getElementById('renderSubmit')?.addEventListener('click', () => this._submitRender());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this._closeModal();
        this._closeStats();
        this._closeRenderModal();
      }
    });
  }

  async _handleUpload(files) {
    if (!files.length) return;

    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      if (file.size > 20 * 1024 * 1024) {
        this._toast(`"${file.name}" is too large (max 20MB)`, 'error');
        continue;
      }

      try {
        this._toast(`Uploading "${file.name}"...`, 'info');
        const result = await api.upload(file);
        this._toast(`"${file.name}" uploaded! ID: ${result.id}`, 'success');
        await this._loadPhotos();
      } catch (err) {
        this._toast(`Upload failed: ${err.message}`, 'error');
      }
    }
  }

  async _loadPhotos() {
    try {
      const data = await api.list(this.currentPage, this.pageSize,
        this.filterStatus === 'all' ? null : this.filterStatus);
      this.photos = data.photos;
      this.total = data.total;
      this._renderGrid();
      this._renderPagination();
      this._startPolling();
    } catch (err) {
      this._toast(`Failed to load photos: ${err.message}`, 'error');
    }
  }

  _renderGrid() {
    const grid = document.getElementById('photoGrid');
    if (!grid) return;

    if (this.photos.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-state-icon">📷</div>
          <div class="empty-state-text">No photos yet</div>
          <div class="empty-state-hint">Upload a photo to get started</div>
        </div>`;
      return;
    }

    grid.innerHTML = this.photos.map(p => this._photoCardHtml(p)).join('');

    grid.querySelectorAll('.photo-card').forEach(card => {
      card.addEventListener('click', () => this._openPhotoDetail(card.dataset.id));
    });
  }

  _photoCardHtml(photo) {
    const statusClass = `status-${photo.status}`;
    const statusText = { pending: '📥 Pending', processing: '⏳ Processing', completed: '✅ Completed', failed: '❌ Failed' }[photo.status] || photo.status;
    const statusIcon = { processing: '<span class="spinner"></span>', failed: '⚠️' }[photo.status] || '';
    const dims = photo.width && photo.height ? `${photo.width}×${photo.height}` : '';
    const thumbUrl = photo.thumbnail_url || '';

    return `
      <div class="photo-card" data-id="${photo.id}">
        ${thumbUrl
          ? `<img class="card-image" src="${thumbUrl}" alt="${this._esc(photo.original_filename)}" loading="lazy">`
          : `<div class="card-image-placeholder">📸</div>`
        }
        <div class="card-overlay">
          <div class="card-info">
            <div class="card-name" title="${this._esc(photo.original_filename)}">${this._esc(photo.original_filename)}</div>
            <div class="card-meta">
              <span class="card-status ${statusClass}">${statusIcon} ${statusText}</span>
              ${dims ? `<span class="card-dimensions">${dims}</span>` : ''}
            </div>
          </div>
        </div>
      </div>`;
  }

  _renderPagination() {
    const pagination = document.getElementById('pagination');
    if (!pagination) return;

    const totalPages = Math.ceil(this.total / this.pageSize);
    if (totalPages <= 1) { pagination.innerHTML = ''; return; }

    let html = `<button class="page-btn" ${this.currentPage <= 1 ? 'disabled' : ''} data-page="${this.currentPage - 1}">‹</button>`;

    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || (i >= this.currentPage - 2 && i <= this.currentPage + 2)) {
        html += `<button class="page-btn ${i === this.currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
      } else if (i === this.currentPage - 3 || i === this.currentPage + 3) {
        html += `<span style="color: var(--text-muted); padding: 0 4px;">...</span>`;
      }
    }

    html += `<button class="page-btn" ${this.currentPage >= totalPages ? 'disabled' : ''} data-page="${this.currentPage + 1}">›</button>`;
    pagination.innerHTML = html;

    pagination.querySelectorAll('.page-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const page = parseInt(btn.dataset.page);
        if (page && page !== this.currentPage) {
          this.currentPage = page;
          this._loadPhotos();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    });
  }

  _startPolling() {
    this.pollTimers.forEach(t => clearInterval(t));
    this.pollTimers.clear();

    const hasProcessing = this.photos.some(p => p.status === 'processing' || p.status === 'pending');
    if (!hasProcessing) return;

    const timer = setInterval(async () => {
      if (!this.photos.some(p => p.status === 'processing' || p.status === 'pending')) {
        clearInterval(timer);
        return;
      }
      await this._loadPhotos();
    }, 3000);
    this.pollTimers.set('main', timer);
  }

  async _openPhotoDetail(photoId) {
    try {
      const photo = await api.get(photoId);
      this.currentModalPhoto = photo;
      const modal = document.getElementById('modalBody');
      if (!modal) return;

      const viewerId = 'splatViewer';
      const renderUrl = photo.render_url || '';
      const hasGaussian = !!photo.gaussian_url;
      const hasRender = !!renderUrl;

      modal.innerHTML = `
        <div class="detail-grid">
          <div class="detail-preview">
            ${photo.thumbnail_url
              ? `<img src="${photo.thumbnail_url}" alt="${this._esc(photo.original_filename)}" style="width:100%;border-radius:var(--radius-sm);display:block;">`
              : `<div class="viewer-placeholder"><div class="viewer-placeholder-icon">📸</div><div>No preview available</div></div>`
            }
            ${hasGaussian ? `
              <div id="${viewerId}" style="margin-top:16px;border-radius:var(--radius-sm);overflow:hidden;background:#000;display:none;">
                <div class="viewer-placeholder">
                  <div class="viewer-placeholder-icon">🔄</div>
                  <div>Loading 3D Splat...</div>
                </div>
              </div>
            ` : ''}
            ${hasRender ? `
              <div style="margin-top:16px;">
                <h4 style="margin-bottom:8px;font-size:0.95rem;">🎬 Render Output</h4>
                ${renderUrl.endsWith('.mp4') || renderUrl.includes('.mp4')
                  ? `<video controls style="width:100%;border-radius:var(--radius-sm);background:#000;">
                       <source src="${renderUrl}" type="video/mp4">
                       Your browser does not support video.
                     </video>`
                  : renderUrl.endsWith('.gif') || renderUrl.includes('.gif')
                    ? `<img src="${renderUrl}" style="width:100%;border-radius:var(--radius-sm);" alt="Render GIF">`
                    : `<p style="color:var(--text-muted);">Render file: ${renderUrl}</p>`
                }
              </div>
            ` : ''}
          </div>
          <div>
            <div class="detail-info">
              <div class="detail-field">
                <div class="detail-label">Status</div>
                <div class="detail-value">${{ pending: '📥 Pending', processing: '⏳ Processing...', completed: '✅ Completed', failed: '❌ Failed' }[photo.status] || photo.status}</div>
              </div>
              <div class="detail-field">
                <div class="detail-label">Dimensions</div>
                <div class="detail-value">${photo.width || '?'} × ${photo.height || '?'}</div>
              </div>
              <div class="detail-field">
                <div class="detail-label">File Size</div>
                <div class="detail-value">${photo.file_size ? this._formatBytes(photo.file_size) : '?'}</div>
              </div>
              <div class="detail-field">
                <div class="detail-label">Uploaded</div>
                <div class="detail-value">${new Date(photo.created_at).toLocaleString()}</div>
              </div>
              <div class="detail-field">
                <div class="detail-label">Processed</div>
                <div class="detail-value">${photo.processed_at ? new Date(photo.processed_at).toLocaleString() : '—'}</div>
              </div>
              <div class="detail-field">
                <div class="detail-label">Render Format</div>
                <div class="detail-value">${photo.render_format ? photo.render_format.toUpperCase() : '—'}</div>
              </div>
            </div>
            <div class="detail-actions">
              ${hasGaussian ? `<button class="btn btn-secondary" onclick="wallApp.showSplatViewer('${photo.id}')">🎨 View 3D Splat</button>` : ''}
              ${photo.status === 'completed' && !hasRender ? `<button class="btn btn-primary" onclick="wallApp.openRenderModal('${photo.id}')">🎬 Generate Render</button>` : ''}
              ${(photo.status === 'pending' || photo.status === 'failed') ? `<button class="btn btn-primary" onclick="wallApp.reprocess('${photo.id}')">🔄 Re-process</button>` : ''}
              <a class="btn btn-secondary" href="${photo.gaussian_url || '#'}" ${!photo.gaussian_url ? 'disabled' : ''} download>📥 Download .PLY</a>
              <button class="btn btn-secondary" style="color:var(--error);" onclick="wallApp.deletePhoto('${photo.id}')">🗑️ Delete</button>
            </div>
          </div>
        </div>
      `;

      // Try to load 3D viewer if Gaussian Splat available
      if (hasGaussian) {
        const viewerEl = document.getElementById(viewerId);
        if (viewerEl) {
          viewerEl.style.display = 'block';
          this._initViewer(viewerEl, photo.gaussian_url);
        }
      }

      document.getElementById('modalOverlay').classList.add('active');
    } catch (err) {
      this._toast(`Failed to load photo detail: ${err.message}`, 'error');
    }
  }

  async _initViewer(container, plyUrl) {
    try {
      await this._loadThreeJs();

      if (this.currentRenderer) {
        this.currentRenderer.destroy();
      }

      this.currentRenderer = new GaussianSplatRenderer(container);
      await this.currentRenderer.loadSplat(plyUrl);
    } catch (err) {
      console.error('3D viewer init failed:', err);
      container.style.display = 'block';
      container.innerHTML = `
        <div class="viewer-placeholder">
          <div class="viewer-placeholder-icon">🎨</div>
          <div>3D Viewer: ${err.message}</div>
          <div style="font-size:0.8rem;margin-top:8px;color:var(--text-muted);">
            For full Gaussian Splat support, install Three.js + GaussianSplats3D
          </div>
        </div>`;
    }
  }

  async _loadThreeJs() {
    if (!window.THREE) {
      await this._loadScript('https://cdn.jsdelivr.net/npm/three@0.164.1/build/three.min.js');
    }
    if (window.THREE && !window.THREE.OrbitControls) {
      // Load OrbitControls separately
      const ctrlUrl = 'https://cdn.jsdelivr.net/npm/three@0.164.1/examples/js/controls/OrbitControls.js';
      if (!document.querySelector(`script[src="${ctrlUrl}"]`)) {
        await new Promise((resolve) => {
          const s = document.createElement('script');
          s.src = ctrlUrl;
          s.onload = resolve;
          s.onerror = resolve; // Non-fatal
          document.head.appendChild(s);
        });
      }
    }
    // GaussianSplats3D optional
    if (!window.GaussianSplats3D) {
      try {
        await this._loadScript('https://cdn.jsdelivr.net/npm/gaussian-splats-3d@0.4.0/dist/three.min.js');
      } catch (e) {
        console.warn('GaussianSplats3D not available, using fallback');
      }
    }
  }

  _loadScript(url) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${url}"]`)) { resolve(); return; }
      const s = document.createElement('script');
      s.src = url;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  showSplatViewer(photoId) { this._openPhotoDetail(photoId); }

  async reprocess(photoId) {
    try {
      this._toast('Re-processing...', 'info');
      await api.process(photoId);
      await this._loadPhotos();
      this._toast('Processing started', 'success');
    } catch (err) {
      this._toast(`Failed: ${err.message}`, 'error');
    }
  }

  async deletePhoto(photoId) {
    if (!confirm('Delete this photo and all associated data?')) return;
    try {
      await api.delete(photoId);
      this._toast('Photo deleted', 'success');
      this._closeModal();
      await this._loadPhotos();
    } catch (err) {
      this._toast(`Failed: ${err.message}`, 'error');
    }
  }

  openRenderModal(photoId) {
    document.getElementById('renderPhotoId').value = photoId;
    document.getElementById('renderOverlay').classList.add('active');
  }

  async _submitRender() {
    const photoId = document.getElementById('renderPhotoId').value;
    try {
      this._toast('Generating render...', 'info');
      await api.render(photoId, {
        trajectory: document.getElementById('renderTrajectory').value,
        render_format: document.getElementById('renderFormat').value,
        frames: parseInt(document.getElementById('renderFrames').value) || 120,
        fps: parseInt(document.getElementById('renderFps').value) || 30,
        resolution: parseInt(document.getElementById('renderRes').value) || 1024,
        fov: parseFloat(document.getElementById('renderFov').value) || 50,
      });
      this._closeRenderModal();
      await this._loadPhotos();
      this._toast('Render started! Check back shortly.', 'success');
    } catch (err) {
      this._toast(`Render failed: ${err.message}`, 'error');
    }
  }

  _closeRenderModal() {
    document.getElementById('renderOverlay').classList.remove('active');
  }

  async _showStats() {
    try {
      const data = await api.stats();
      const modal = document.getElementById('statsContent');
      if (!modal) return;

      modal.innerHTML = `
        <h3 style="margin:20px 24px 16px;font-size:1.2rem;font-weight:600;">Wall Statistics</h3>
        <div style="padding:0 24px 24px;">
          <div class="stats-grid">
            <div class="stat-card"><div class="stat-number">${data.total_photos}</div><div class="stat-label">Total Photos</div></div>
            <div class="stat-card"><div class="stat-number">${data.completed_photos}</div><div class="stat-label">Completed</div></div>
            <div class="stat-card"><div class="stat-number">${data.processing_photos}</div><div class="stat-label">Processing</div></div>
            <div class="stat-card"><div class="stat-number">${data.failed_photos}</div><div class="stat-label">Failed</div></div>
            <div class="stat-card" style="grid-column:1/-1;"><div class="stat-number">${this._formatBytes(data.total_storage_bytes)}</div><div class="stat-label">Storage Used</div></div>
          </div>
          <div style="margin-top:16px;text-align:center;">
            <a href="${this.config.apiDocsUrl}" target="_blank" class="btn btn-secondary">📖 API Docs (Swagger)</a>
          </div>
        </div>`;

      document.getElementById('statsOverlay').classList.add('active');
    } catch (err) {
      this._toast(`Failed to load stats: ${err.message}`, 'error');
    }
  }

  _closeStats() { document.getElementById('statsOverlay').classList.remove('active'); }
  _closeModal() {
    document.getElementById('modalOverlay').classList.remove('active');
    if (this.currentRenderer) { this.currentRenderer.destroy(); this.currentRenderer = null; }
    this.currentModalPhoto = null;
  }

  _formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
  }

  _esc(str) {
    if (!str) return '';
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  _toast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = '0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }
}

const wallApp = new PhotoSplatWall();
document.addEventListener('DOMContentLoaded', () => wallApp.init());
