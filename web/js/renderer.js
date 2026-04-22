/**
 * Photo Splat Wall — 3D Gaussian Splat Renderer
 * Uses Three.js + GaussianSplats3D for browser-based Gaussian Splat rendering.
 */

class GaussianSplatRenderer {
  constructor(container) {
    this.container = container;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.splatMesh = null;
    this.controls = null;
    this.animationId = null;
    this.isPlaying = false;
    this.isHovering = false;
    this.autoRotateSpeed = 0.3;
    this.clock = null;
    this.width = container.clientWidth || 600;
    this.height = container.clientHeight || 400;
    this.gs3d = null; // GaussianSplats3D namespace
    this._three = null; // THREE namespace
    this.viewer = null; // GaussianSplats3D Viewer instance

    this.init();
  }

  init() {
    // Get references to Three.js and GaussianSplats3D globals
    this._three = window.THREE;
    this.gs3d = window["Gaussian Splats 3D"] || window.GaussianSplats3D;

    if (!this._three) {
      this.showPlaceholder('Three.js not loaded');
      return;
    }

    this.scene = new this._three.Scene();
    this.clock = new this._three.Clock();

    this.camera = new this._three.PerspectiveCamera(
      50, this.width / this.height, 0.01, 1000
    );
    this.camera.position.set(0, 0, 2);

    this.renderer = new this._three.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(this.width, this.height);
    this.renderer.setClearColor(0x000000, 0);
    this.container.appendChild(this.renderer.domElement);

    if (this._three.OrbitControls) {
      this.controls = new this._three.OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.05;
      this.controls.minDistance = 0.5;
      this.controls.maxDistance = 10;
      this.controls.enablePan = false;
    }

    this._resizeObserver = new ResizeObserver(() => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      if (w === 0 || h === 0) return;
      this.width = w;
      this.height = h;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });
    this._resizeObserver.observe(this.container);
  }

  async loadSplat(plyUrl) {
    if (!this.gs3d || !this.gs3d.PLYLoader) {
      // Fallback to our own parser
      await this.fallbackRender(plyUrl);
      return;
    }

    try {
      const response = await fetch(plyUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await response.arrayBuffer();
      await this.renderSplatFromBuffer(buffer);
    } catch (err) {
      console.error('Failed to load splat:', err);
      this.showPlaceholder(`Failed to load 3D scene: ${err.message}`);
    }
  }

  async renderSplatFromBuffer(buffer) {
    const gs3d = this.gs3d;

    // Use GaussianSplats3D's PLYLoader
    try {
      const loader = new gs3d.PLYLoader();
      const splat = loader.parse(buffer);
      if (splat && this.scene) {
        // Dispose old scene content
        while (this.scene.children.length > 0) {
          const child = this.scene.children[0];
          this.scene.remove(child);
          child.dispose?.();
        }
        this.splatMesh = splat;
        this.scene.add(splat);
        this.isPlaying = true;
        this.animate();
        return;
      }
    } catch (e) {
      console.warn('GaussianSplats3D PLYLoader failed, trying alternative:', e);
    }

    // Try the SplatLoader (for .ksplat format, may also handle PLY)
    try {
      if (gs3d.SplatLoader) {
        const splatData = await gs3d.SplatLoader.loadSplatFromBuffer(buffer);
        if (splatData) {
          while (this.scene.children.length > 0) {
            const child = this.scene.children[0];
            this.scene.remove(child);
            child.dispose?.();
          }
          const splatObj = gs3d.SplatLoader.createSplatObject(splatData, this._three);
          this.splatMesh = splatObj;
          this.scene.add(splatObj);
          this.isPlaying = true;
          this.animate();
          return;
        }
      }
    } catch (e) {
      console.warn('SplatLoader failed:', e);
    }

    // Ultimate fallback
    await this.fallbackRender(null, buffer);
  }

  async fallbackRender(plyUrl, buffer) {
    try {
      if (!buffer) {
        const response = await fetch(plyUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        buffer = await response.arrayBuffer();
      }

      // Try binary PLY first, then ASCII
      let vertices = this.parseBinaryPly(buffer);
      if (!vertices) {
        vertices = this.parseAsciiPly(buffer);
      }

      if (!vertices || vertices.length === 0) {
        this.showPlaceholder('Unable to parse PLY file');
        return;
      }

      // Downsample if too many
      const maxPts = 50000;
      if (vertices.length > maxPts) {
        const step = Math.ceil(vertices.length / maxPts);
        vertices = vertices.filter((_, i) => i % step === 0);
      }

      while (this.scene.children.length > 0) {
        const child = this.scene.children[0];
        this.scene.remove(child);
        child.dispose?.();
      }

      const geometry = new this._three.BufferGeometry();
      const positions = new Float32Array(vertices.length * 3);
      const colors = new Float32Array(vertices.length * 3);

      for (let i = 0; i < vertices.length; i++) {
        positions[i * 3] = vertices[i].x;
        positions[i * 3 + 1] = vertices[i].y;
        positions[i * 3 + 2] = vertices[i].z;
        colors[i * 3] = (vertices[i].r || 128) / 255;
        colors[i * 3 + 1] = (vertices[i].g || 128) / 255;
        colors[i * 3 + 2] = (vertices[i].b || 128) / 255;
      }

      geometry.setAttribute('position', new this._three.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new this._three.BufferAttribute(colors, 3));

      // Compute bounding box for camera positioning
      let minX = Infinity, maxX = -Infinity;
      let minY = Infinity, maxY = -Infinity;
      let minZ = Infinity, maxZ = -Infinity;
      for (const v of vertices) {
        minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
        minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
        minZ = Math.min(minZ, v.z); maxZ = Math.max(maxZ, v.z);
      }
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const cz = (minZ + maxZ) / 2;
      const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;

      this.camera.position.set(cx, cy, cz + span * 2);
      this.camera.lookAt(cx, cy, cz);

      const material = new this._three.PointsMaterial({
        size: span * 0.03,
        vertexColors: true,
        sizeAttenuation: true,
      });

      this.splatMesh = new this._three.Points(geometry, material);
      this.scene.add(this.splatMesh);
      this.isPlaying = true;
      this.animate();
    } catch (e) {
      console.error('Fallback render failed:', e);
      this.showPlaceholder('3D rendering requires GaussianSplats3D library');
    }
  }

  parseBinaryPly(buffer) {
    const view = new DataView(buffer);
    const text = new TextDecoder().decode(buffer.slice(0, 8192));
    const lines = text.split('\n');

    // Find header end
    let headerEnd = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === 'end_header') {
        headerEnd = i;
        break;
      }
    }
    if (headerEnd < 0) return null;

    // Count vertices
    let vertexCount = 0;
    for (let i = 0; i < headerEnd; i++) {
      const m = lines[i].match(/element\s+vertex\s+(\d+)/);
      if (m) vertexCount = parseInt(m[1]);
    }
    if (vertexCount === 0) return null;

    // Parse header properties to find coordinate and color offsets
    let propDefs = [];
    for (let i = 0; i < headerEnd; i++) {
      const m = lines[i].match(/property\s+(float|char|uchar|int|uint|short|ushort)\s+(\w+)/);
      if (m) {
        propDefs.push({ type: m[1], name: m[2] });
      }
    }

    // Calculate byte offset for each property
    const typeSizes = {
      float: 4, char: 1, uchar: 1, int: 4, uint: 4, short: 2, ushort: 2
    };

    // Find data start offset from header text
    let dataOffset = 0;
    for (let i = 0; i <= headerEnd; i++) {
      dataOffset += lines[i].length + 1; // +1 for \n
    }

    // Calculate offsets for simple (non-list) properties
    let byteOffset = dataOffset;
    let propOffsets = {};
    for (const prop of propDefs) {
      propOffsets[prop.name] = byteOffset;
      byteOffset += typeSizes[prop.type] || 4;
    }

    // Skip list properties
    for (let i = 0; i < headerEnd; i++) {
      const m = lines[i].match(/property\s+list\s+(\w+)\s+(\w+)\s+(\w+)/);
      if (m) {
        propOffsets[m[3]] = byteOffset;
        byteOffset += 4; // count size
      }
    }

    // Parse vertices
    const LE = true;
    const vertices = [];

    // Determine vertex byte size
    let vertexByteSize = byteOffset - dataOffset;
    if (vertexByteSize <= 0) return null;

    const sampleCount = Math.min(vertexCount, 50000);
    const sampleStep = Math.max(1, Math.ceil(vertexCount / sampleCount));

    // Find color property - try f_dc_0, f_dc, red, or the first float after xyz
    const colorOffset = propOffsets.f_dc_0 ?? propOffsets.f_dc ?? -1;

    for (let i = 0; i < sampleCount; i++) {
      const vIdx = i * sampleStep;
      const vOffset = dataOffset + vIdx * vertexByteSize;

      if (vOffset + 12 > buffer.byteLength) break;

      const x = view.getFloat32(vOffset + (propOffsets.x ?? 0), LE);
      const y = view.getFloat32(vOffset + (propOffsets.y ?? 4), LE);
      const z = view.getFloat32(vOffset + (propOffsets.z ?? 8), LE);

      let r = 128, g = 128, b = 128;
      if (colorOffset >= 0 && colorOffset + 12 < vertexByteSize) {
        const f0 = view.getFloat32(vOffset + colorOffset, LE);
        const f1 = view.getFloat32(vOffset + colorOffset + 4, LE);
        const f2 = view.getFloat32(vOffset + colorOffset + 8, LE);
        r = Math.max(0, Math.min(255, Math.round(((f0 + 1) / 2) * 255)));
        g = Math.max(0, Math.min(255, Math.round(((f1 + 1) / 2) * 255)));
        b = Math.max(0, Math.min(255, Math.round(((f2 + 1) / 2) * 255)));
      }

      vertices.push({ x, y, z, r, g, b });
    }

    return vertices;
  }

  parseAsciiPly(buffer) {
    const text = new TextDecoder().decode(buffer);
    const lines = text.split('\n');
    const vertices = [];

    let headerEnd = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === 'end_header') {
        headerEnd = i;
        break;
      }
    }
    if (headerEnd < 0) return null;

    for (let i = headerEnd + 1; i < lines.length && vertices.length < 20000; i++) {
      const parts = lines[i].trim().split(/\s+/);
      if (parts.length >= 3) {
        vertices.push({
          x: parseFloat(parts[0]) || 0,
          y: parseFloat(parts[1]) || 0,
          z: parseFloat(parts[2]) || 0,
          r: parseInt(parts[3]) || 128,
          g: parseInt(parts[4]) || 128,
          b: parseInt(parts[5]) || 128,
        });
      }
    }

    return vertices;
  }

  showPlaceholder(text) {
    this.container.innerHTML = `
      <div class="viewer-placeholder">
        <div class="viewer-placeholder-icon">🎨</div>
        <div>${text}</div>
      </div>
    `;
  }

  setParallaxAnimation(enabled) {
    this.isHovering = enabled;
  }

  setOrbitAnimation(enabled) {
    if (enabled && this.controls) {
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = this.autoRotateSpeed;
    } else if (this.controls) {
      this.controls.autoRotate = false;
    }
    this.isHovering = enabled;
  }

  animate() {
    if (!this.isPlaying) return;

    this.animationId = requestAnimationFrame(() => this.animate());
    const delta = this.clock.getDelta();

    if (this.isHovering && !this.controls?.autoRotate) {
      const t = this.clock.getElapsedTime();
      this.camera.position.x += Math.sin(t * 0.8) * 0.001;
      this.camera.position.y += Math.cos(t * 0.6) * 0.0005;
      this.camera.lookAt(0, 0, 0);
    }

    if (this.controls) {
      this.controls.update();
    }

    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    this.stopAnimation();
    this._resizeObserver?.disconnect();
    if (this.renderer) {
      this.renderer.dispose();
      if (this.container.contains(this.renderer.domElement)) {
        this.container.removeChild(this.renderer.domElement);
      }
    }
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
  }
}
