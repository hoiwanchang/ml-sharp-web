/**
 * Photo Splat Wall — 3D Gaussian Splat Renderer
 * Uses Three.js for browser-based Gaussian Splat rendering.
 * Supports GaussianSplats3D (preferred) or a WebGL fallback.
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
    this._three = null;

    this.init();
  }

  init() {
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
    try {
      const response = await fetch(plyUrl);
      const buffer = await response.arrayBuffer();
      await this.renderSplatFromBuffer(buffer);
    } catch (err) {
      console.error('Failed to load splat:', err);
      this.showPlaceholder('Failed to load 3D scene');
    }
  }

  async renderSplatFromBuffer(buffer) {
    // Strategy 1: Try GaussianSplats3D (PLYLoader)
    if (window.GaussianSplats3D && window.GaussianSplats3D.PLYLoader) {
      try {
        const loader = new window.GaussianSplats3D.PLYLoader();
        const splat = loader.parse(buffer);
        if (splat && this.scene) {
          this.scene.clear();
          this.splatMesh = splat;
          this.scene.add(splat);
          this.isPlaying = true;
          this.animate();
          return;
        }
      } catch (e) {
        console.warn('GaussianSplats3D PLYLoader failed:', e);
      }
    }

    // Strategy 2: Try to use gaussian-splatting npm package renderer
    if (window.createGaussianSplatRenderer) {
      try {
        const splatData = this.parseBinaryPly(buffer);
        if (splatData) {
          this.scene.clear();
          this.splatMesh = createGaussianSplat(splatData, this._three);
          this.scene.add(this.splatMesh);
          this.isPlaying = true;
          this.animate();
          return;
        }
      } catch (e) {
        console.warn('Custom splat renderer failed:', e);
      }
    }

    // Strategy 3: Fallback to point cloud
    await this.fallbackRender(buffer);
  }

  async fallbackRender(buffer) {
    try {
      // Try binary PLY first, then ASCII
      let vertices = this.parseBinaryPly(buffer);
      if (!vertices) {
        vertices = this.parseAsciiPly(buffer);
      }

      if (!vertices || vertices.length === 0) {
        this.showPlaceholder('Unable to parse PLY file. Use GaussianSplats3D for full support.');
        return;
      }

      // Downsample if too many
      const maxPts = 20000;
      if (vertices.length > maxPts) {
        const step = Math.ceil(vertices.length / maxPts);
        vertices = vertices.filter((_, i) => i % step === 0);
      }

      this.scene.clear();

      // Create a textured plane with the original image to show something useful
      const geometry = new this._three.BufferGeometry();
      const positions = new Float32Array(vertices.length * 3);
      const colors = new Float32Array(vertices.length * 3);

      for (let i = 0; i < vertices.length; i++) {
        positions[i * 3] = vertices[i].x * 2;
        positions[i * 3 + 1] = -vertices[i].y * 2;
        positions[i * 3 + 2] = vertices[i].z * 2;
        colors[i * 3] = (vertices[i].r || 128) / 255;
        colors[i * 3 + 1] = (vertices[i].g || 128) / 255;
        colors[i * 3 + 2] = (vertices[i].b || 128) / 255;
      }

      geometry.setAttribute('position', new this._three.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new this._three.BufferAttribute(colors, 3));

      const material = new this._three.PointsMaterial({
        size: 0.03,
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
    // Parse binary PLY (little-endian)
    const view = new DataView(buffer);
    const text = new TextDecoder().decode(buffer.slice(0, 4096));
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
    // For ml-sharp output, standard 3DGS PLY format:
    // x, y, z, scales (3), rotations (4), f_dc (3*N), opacity, f_rest (45*N), nitrous
    // Simplified: just extract x,y,z and f_dc[0..2] for color

    // Detect byte offset of header end
    let offset = 0;
    for (let i = 0; i <= headerEnd; i++) {
      offset += lines[i].length + 1; // +1 for \n
    }

    // For ml-sharp PLY, parse the binary data
    const LE = true; // little endian
    const vertices = [];

    // Try to detect format by looking for known patterns
    // ml-sharp generates 3DGS format with: x, y, z, scale_0, scale_1, scale_2,
    //   rot_0, rot_1, rot_2, rot_3, f_dc_0..f_dc_N, opacity, f_rest_0..f_rest_M, mask
    // We need to find the property declarations

    let propDefs = [];
    for (let i = 0; i < headerEnd; i++) {
      const m = lines[i].match(/property\s+(float|char|uchar|int|uint)\s+(\w+)/);
      if (m) {
        propDefs.push({ type: m[1], name: m[2] });
      }
    }

    // Calculate byte offset for each property
    const typeSizes = {
      float: 4, char: 1, uchar: 1, int: 4, uint: 4, short: 2, ushort: 2
    };

    let propOffsets = {};
    let byteOffset = offset;
    for (const prop of propDefs) {
      propOffsets[prop.name] = byteOffset;
      byteOffset += typeSizes[prop.type] || 4;
    }

    // Check if there's a list type (e.g., f_rest)
    let listCount = 0;
    for (let i = 0; i < headerEnd; i++) {
      const m = lines[i].match(/property\s+list\s+(\w+)\s+(\w+)\s+(\w+)/);
      if (m) {
        propOffsets[m[3]] = byteOffset; // offset of the list
        // Find the element count property before it
        let elemCountProp = null;
        for (let j = i - 1; j >= 0; j--) {
          const em = lines[j].match(/property\s+(\w+)\s+(\w+)/);
          if (em && em[2] === m[2]) {
            elemCountProp = em;
            break;
          }
        }
        if (elemCountProp) {
          // List: [count_type] [count] [elem_type] [elem1] ... [elemN]
          const countSize = typeSizes[elemCountProp[1]] || 4;
          byteOffset += countSize; // skip count
          const elemSize = typeSizes[m[1]] || 4;
          byteOffset += propOffsets[m[3]] - byteOffset; // this is already set
          // Actually we need to calculate: count + N * elem_size
          // For simplicity, we'll just skip based on property order
        }
      }
    }

    // Simplified approach: assume standard 3DGS PLY format from ml-sharp
    // x, y, z, scale_0, scale_1, scale_2, rot_0..rot_3, f_dc_0..f_dc_3 (for 1 channel)
    // opacity, f_rest..., mask
    // Use a more robust binary reader

    if (vertexCount > 500000) {
      // For very large files, just read first N vertices
      const sampleCount = Math.min(vertexCount, 30000);
      const sampleStep = Math.ceil(vertexCount / sampleCount);

      for (let i = 0; i < sampleCount; i++) {
        const vIdx = i * sampleStep;
        const vOffset = offset + vIdx * this._vertexByteSize;

        if (vOffset + 12 > buffer.byteLength) break;

        const x = view.getFloat32(vOffset + (propOffsets.x || 0), LE);
        const y = view.getFloat32(vOffset + (propOffsets.y || 4), LE);
        const z = view.getFloat32(vOffset + (propOffsets.z || 8), LE);

        // f_dc properties come after rotations, get color
        const colorIdx = propOffsets.f_dc_0 ?? -1;
        let r = 128, g = 128, b = 128;
        if (colorIdx >= 0) {
          const f0 = view.getFloat32(vOffset + colorIdx, LE);
          const f1 = view.getFloat32(vOffset + colorIdx + 4, LE);
          const f2 = view.getFloat32(vOffset + colorIdx + 8, LE);
          r = Math.round(((f0 + 1) / 2) * 255);
          g = Math.round(((f1 + 1) / 2) * 255);
          b = Math.round(((f2 + 1) / 2) * 255);
        }

        vertices.push({ x, y, z, r, g, b });
      }
    } else {
      const vertexSize = this._vertexByteSize || (byteOffset - offset);
      for (let i = 0; i < vertexCount; i++) {
        const vOffset = offset + i * vertexSize;
        if (vOffset + 12 > buffer.byteLength) break;

        const x = view.getFloat32(vOffset + (propOffsets.x || 0), LE);
        const y = view.getFloat32(vOffset + (propOffsets.y || 4), LE);
        const z = view.getFloat32(vOffset + (propOffsets.z || 8), LE);

        const colorIdx = propOffsets.f_dc_0 ?? -1;
        let r = 128, g = 128, b = 128;
        if (colorIdx >= 0 && colorIdx + 12 < buffer.byteLength - vOffset) {
          const f0 = view.getFloat32(vOffset + colorIdx, LE);
          const f1 = view.getFloat32(vOffset + colorIdx + 4, LE);
          const f2 = view.getFloat32(vOffset + colorIdx + 8, LE);
          r = Math.round(((f0 + 1) / 2) * 255);
          g = Math.round(((f1 + 1) / 2) * 255);
          b = Math.round(((f2 + 1) / 2) * 255);
        }

        vertices.push({ x, y, z, r, g, b });
      }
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
          x: parseFloat(parts[0]),
          y: parseFloat(parts[1]),
          z: parseFloat(parts[2]),
          r: parseInt(parts[3]) || 128,
          g: parseInt(parts[4]) || 128,
          b: parseInt(parts[5]) || 128,
        });
      }
    }

    return vertices;
  }

  _calcVertexByteSize() {
    // Estimate vertex byte size from binary header
    const text = new TextDecoder().decode(new Uint8Array(this._testBuffer || new ArrayBuffer(0)));
    // This is called lazily, set this._testBuffer before loadSplat if needed
    return 256; // default estimate
  }

  showPlaceholder(text) {
    this.container.innerHTML = `
      <div class="viewer-placeholder">
        <div class="viewer-placeholder-icon">🎨</div>
        <div>${text}</div>
        <div style="font-size: 0.8rem; margin-top: 4px; color: var(--text-muted);">
          For full Gaussian Splat support, install Three.js + GaussianSplats3D
        </div>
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
      this.camera.position.x = Math.sin(t * 0.8) * 0.15;
      this.camera.position.y = Math.cos(t * 0.6) * 0.05;
      this.camera.lookAt(0, 0, 0);
    }

    if (this.controls) {
      this.controls.update();
    }

    this.renderer.render(this.scene, this.camera);
  }

  startAnimation() {
    this.isPlaying = true;
    this.clock.start();
    this.animate();
  }

  stopAnimation() {
    this.isPlaying = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  resetCamera() {
    this.camera.position.set(0, 0, 2);
    this.camera.lookAt(0, 0, 0);
    if (this.controls) this.controls.reset();
  }

  destroy() {
    this.stopAnimation();
    this._resizeObserver?.disconnect();
    if (this.splatMesh) {
      this.scene.remove(this.splatMesh);
    }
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
