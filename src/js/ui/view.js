// The canvas viewport: draws the document, the selection outline and tool overlays, and turns
// mouse/touch/pen input into tool events in document coordinates.
import { maskOutline } from '../core/mask.js';
import { clamp, rectUnion } from '../core/util.js';
import { h, raf } from './dom.js';
import { requestedRenderer, chooseRenderer, STORAGE_KEY } from '../gpu/backend.js';
import { getGPU, onDeviceLost } from '../gpu/device.js';
import { GpuCompositor } from '../gpu/compositor.js';

const MIN_ZOOM = 0.02, MAX_ZOOM = 64;
const outlines = new WeakMap(); // mask → marching-ants segments (computed once per mask)
const outlineFor = (mask) => {
  let o = outlines.get(mask);
  if (!o) { o = maskOutline(mask); outlines.set(mask, o); }
  return o;
};

export class View {
  constructor(ed, stage) {
    this.ed = ed;
    this.stage = stage;
    this.zoom = 1;
    this.ox = 0;
    this.oy = 0;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.spaceDown = false;
    this.pressed = null; // mouse button currently driving a tool
    this.panning = null;
    this.antPhase = 0;

    this.canvas = h('canvas', { class: 'view-canvas' });
    this.overlay = h('canvas', { class: 'overlay-canvas' });
    stage.append(this.canvas, this.overlay);
    this.ctx = this.canvas.getContext('2d');
    this.octx = this.overlay.getContext('2d');
    this.checker = null;

    // 'canvas' unless the user asked for the experimental WebGPU renderer. See gpu/backend.js.
    this.renderer = 'canvas';
    this.rendererReason = 'default';
    this.gpu = null; // GpuCompositor while WebGPU is active
    this.gpuCanvas = null;
    this._gpuFailed = false;

    this._draw = raf(() => this.#paint());
    this.paintStats = { frames: 0, pixels: 0 }; // screen pixels redrawn, for tests and benchmarks
    this._damage = 'all';
    this._needBase = true;
    this._needOverlay = true;

    new ResizeObserver(() => this.resize()).observe(stage);
    this.#initRenderer();
    this.#bindPointer();
    this.#bindWheel();

    ed.on('doc', (doc) => this.attach(doc));
    // Changes carry their document rect: only that part of the screen is redrawn (one rAF).
    ed.on('doc:render', (r) => this.requestDamage(r));
    ed.on('doc:float', (r) => this.requestDamage(r)); // a drag: where the float was ∪ is
    ed.on('doc:size', () => { const s = ed.doc?.viewState; if (s) s.fitted = true; this.fit(); });
    ed.on('doc:selection', () => this.requestOverlay());
    ed.on('overlay', () => this.requestOverlay());
    ed.on('tool', () => { this.#updateCursor(); this.requestOverlay(); });
    ed.on('opts', () => this.requestOverlay());

    setInterval(() => { // animate the marching ants (skipped for huge outlines)
      const sel = ed.doc?.selection;
      if (!sel || outlineFor(sel).length > 4 * 20000) return;
      this.antPhase = (this.antPhase + 1) % 8;
      this.requestOverlay();
    }, 130);
  }

  // ------------------------------------------------------------------ geometry

  toScreen(x, y) { return { x: this.ox + x * this.zoom, y: this.oy + y * this.zoom }; }
  toDoc(sx, sy) { return { x: (sx - this.ox) / this.zoom, y: (sy - this.oy) / this.zoom }; }

  /** The part of the document currently on screen, in document pixels. */
  visibleRect() {
    const doc = this.ed.doc;
    if (!doc) return null;
    const a = this.toDoc(0, 0), b = this.toDoc(this.width, this.height);
    const x0 = clamp(Math.floor(a.x), 0, doc.width), y0 = clamp(Math.floor(a.y), 0, doc.height);
    return { x: x0, y: y0, w: clamp(Math.ceil(b.x), 0, doc.width) - x0, h: clamp(Math.ceil(b.y), 0, doc.height) - y0 };
  }

  resize() {
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    if (!w || !h) return;
    this.dpr = window.devicePixelRatio || 1;
    this.width = w;
    this.height = h;
    for (const c of [this.canvas, this.overlay, this.gpuCanvas].filter(Boolean)) {
      c.width = Math.round(w * this.dpr);
      c.height = Math.round(h * this.dpr);
    }
    const s = this.ed.doc?.viewState;
    if (!s || s.fitted) this.fit(); else { this.#constrain(); this.requestRender(); }
  }

  attach(doc) {
    if (!doc) { this.requestRender(); this.ed.emit('view'); return; }
    if (!doc.viewState) doc.viewState = { fitted: true };
    const s = doc.viewState;
    if (s.fitted || s.zoom === undefined) this.fit();
    else { this.zoom = s.zoom; this.ox = s.ox; this.oy = s.oy; this.#constrain(); this.requestRender(); this.ed.emit('view'); }
    this.#updateCursor();
  }

  #save(fitted = false) {
    const doc = this.ed.doc;
    if (doc) doc.viewState = { zoom: this.zoom, ox: this.ox, oy: this.oy, fitted };
  }

  /** Keep the image reachable: centre it when it is smaller than the window, otherwise limit overscroll. */
  #constrain() {
    const doc = this.ed.doc;
    if (!doc || !this.width) return;
    const fit = (size, view, o) => {
      if (size <= view - 40) return Math.round((view - size) / 2);
      return Math.round(clamp(o, view - size - 120, 120));
    };
    this.ox = fit(doc.width * this.zoom, this.width, this.ox);
    this.oy = fit(doc.height * this.zoom, this.height, this.oy);
  }

  fit(allowUpscale = false) {
    const doc = this.ed.doc;
    if (!doc || !this.width) return;
    const z = Math.min((this.width - 48) / doc.width, (this.height - 48) / doc.height, allowUpscale ? MAX_ZOOM : 1);
    this.zoom = clamp(z, MIN_ZOOM, MAX_ZOOM);
    this.ox = 0; this.oy = 0;
    this.#constrain();
    this.#save(true);
    this.requestRender();
    this.ed.emit('view');
  }

  setZoom(z, ax = this.width / 2, ay = this.height / 2) {
    const doc = this.ed.doc;
    if (!doc) return;
    z = clamp(z, MIN_ZOOM, MAX_ZOOM);
    const p = this.toDoc(ax, ay);
    this.zoom = z;
    this.ox = ax - p.x * z;
    this.oy = ay - p.y * z;
    this.#constrain();
    this.#save();
    this.requestRender();
    this.ed.emit('view');
  }

  zoomAt(factor, ax, ay) { this.setZoom(this.zoom * factor, ax, ay); }

  zoomToRect(x0, y0, x1, y1) {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    if (w < 1 || h < 1) return;
    const z = clamp(Math.min(this.width / w, this.height / h), MIN_ZOOM, MAX_ZOOM);
    this.zoom = z;
    this.ox = this.width / 2 - ((x0 + x1) / 2) * z;
    this.oy = this.height / 2 - ((y0 + y1) / 2) * z;
    this.#constrain();
    this.#save();
    this.requestRender();
    this.ed.emit('view');
  }

  panBy(dx, dy) {
    this.ox += dx;
    this.oy += dy;
    this.#constrain();
    this.#save();
    this.requestRender();
    this.ed.emit('view');
  }

  // ------------------------------------------------------------------ drawing

  /** Redraw everything (pan, zoom, resize, new document…). */
  requestRender() { this._damage = 'all'; this._needBase = true; this._needOverlay = true; this._draw(); }
  /** Redraw only document rect `r` (none = everything) on the next frame. */
  requestDamage(r) {
    if (!r) { this.requestRender(); return; }
    if (this._damage !== 'all') this._damage = this._damage ? rectUnion(this._damage, r) : { ...r };
    this._needBase = true; this._needOverlay = true; this._draw();
  }
  /** Screen rect (CSS px, whole pixels, a pixel of margin for smoothing) of document rect r. */
  #screenRect(r) {
    const z = this.zoom;
    const x0 = Math.max(0, Math.floor(this.ox + r.x * z) - 1), y0 = Math.max(0, Math.floor(this.oy + r.y * z) - 1);
    const x1 = Math.min(this.width, Math.ceil(this.ox + (r.x + r.w) * z) + 1), y1 = Math.min(this.height, Math.ceil(this.oy + (r.y + r.h) * z) + 1);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
  requestOverlay() { this._needOverlay = true; this._draw(); }

  #paint() {
    if (this._needBase) {
      this._needBase = false;
      const damage = this._damage ?? 'all';
      this._damage = null;
      // A different document / zoom / pan / size since the last frame means a full redraw.
      if (this._paintDoc !== this.ed.doc) { this._paintDoc = this.ed.doc; this._paintKey = null; }
      const key = `${this.ox}|${this.oy}|${this.zoom}|${this.width}|${this.height}|${this.dpr}|${this.renderer}`;
      const full = damage === 'all' || key !== this._paintKey;
      this._paintKey = key;
      const rect = full ? null : this.#screenRect(damage);
      if (full || rect) this.#paintBase(rect);
      this.paintStats.frames++;
      this.paintStats.pixels += full ? this.width * this.height : rect ? rect.w * rect.h : 0;
    }
    if (this._needOverlay) { this._needOverlay = false; this.#paintOverlay(); }
  }

  #checkerPattern() {
    if (this.checker) return this.checker;
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 16, 16);
    g.fillStyle = '#cfcfd4'; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
    this.checker = this.ctx.createPattern(c, 'repeat');
    return this.checker;
  }

  // ------------------------------------------------------------------ renderer choice

  /** Switch to WebGPU if it was asked for and works; otherwise stay on Canvas 2D. Never throws. */
  async #initRenderer(force) {
    let requested = force || 'canvas';
    if (!force) {
      try { requested = requestedRenderer({ search: location.search, storage: window.localStorage }); } catch { /* no storage */ }
    }
    if (requested !== 'webgpu') return;
    const gpu = await getGPU();
    const choice = chooseRenderer({
      requested, hasGPU: typeof navigator !== 'undefined' && !!navigator.gpu,
      adapter: !!gpu?.adapter, device: !!gpu?.device, failed: this._gpuFailed,
    });
    if (choice.renderer !== 'webgpu') { this.#fallback(choice.reason); return; }
    try {
      const c = h('canvas', { class: 'view-canvas gpu-canvas' });
      c.width = this.canvas.width; c.height = this.canvas.height;
      this.canvas.after(c);
      this.gpuCanvas = c;
      this.gpu = new GpuCompositor(gpu, c);
      this._offLost = onDeviceLost((info) => this.#fallback(`WebGPU device lost (${info?.reason || 'unknown'})`));
      this.renderer = 'webgpu';
      this.rendererReason = 'ok';
      this.canvas.style.visibility = 'hidden';
      this.ed.gpuCompositor = this.gpu; // the 3D view draws with it too
      if (!this._gpuMark) {
        this._gpuMark = () => { if (this.ed.doc && this.gpu) this.ed.doc.authority = this.gpu; };
        this.ed.on('doc', this._gpuMark);
      }
      this._gpuMark();
      console.info('Stratum: WebGPU renderer active');
      this.requestRender();
      this.ed.emit('renderer', this.renderer);
    } catch (err) {
      console.error(err);
      this.#fallback(`WebGPU init failed: ${err.message || err}`);
    }
  }

  /**
   * Turn the renderer on or off now, and remember it. `which` is 'webgpu' or 'canvas'.
   * A failure stays on Canvas 2D and explains itself. Never throws.
   */
  async useRenderer(which) {
    const want = which === 'webgpu' ? 'webgpu' : 'canvas';
    try { localStorage.setItem(STORAGE_KEY, want); } catch { /* no storage */ }
    if (want === 'canvas') {
      if (this.gpu || this.renderer === 'webgpu') this.#releaseGPU('turned off');
      this.ed.toast('Canvas 2D is drawing.');
      return;
    }
    if (this.renderer === 'webgpu' && this.gpu) {
      this.ed.toast('WebGPU is drawing. It is experimental.');
      return;
    }
    this._gpuFailed = false;
    await this.#initRenderer('webgpu');
    if (this.renderer === 'webgpu') this.ed.toast('WebGPU is drawing. Experimental: strokes can break into cubes.');
  }

  /** Drop the GPU canvas and draw with Canvas 2D. `failed` blocks another try until asked again. */
  #releaseGPU(reason, { failed = false } = {}) {
    if (failed) this._gpuFailed = true;
    if (this.ed.doc?.authority && this.ed.doc.authority === this.gpu) this.ed.doc.authority = null;
    try { this.gpu?.destroy(); } catch { /* ignore */ }
    this._offLost?.();
    this._offLost = null;
    this.gpu = null;
    if (this.ed.gpuCompositor) this.ed.gpuCompositor = null;
    this.gpuCanvas?.remove();
    this.gpuCanvas = null;
    this.canvas.style.visibility = '';
    this.renderer = 'canvas';
    this.rendererReason = reason;
    this.requestRender();
    this.ed.emit('renderer', this.renderer);
  }

  /** Back to Canvas 2D for the rest of the session, unless the user asks again. */
  #fallback(reason) {
    const was = this.renderer;
    console.warn(`Stratum: using the Canvas 2D renderer (${reason})`);
    this.#releaseGPU(reason, { failed: true });
    if (was === 'webgpu' || reason !== 'default') this.ed.toast(`WebGPU renderer unavailable, using Canvas 2D: ${reason}`);
  }

  #paintBase(rect = null) {
    const doc = this.ed.doc;
    if (this.gpu) {
      const ok = !doc || this.gpu.canDraw(doc);
      // A document too big for a GPU texture draws with Canvas 2D; the next one may fit again.
      this.canvas.style.visibility = ok ? 'hidden' : '';
      this.gpuCanvas.style.visibility = ok ? '' : 'hidden';
      if (ok) {
        try {
          this.gpu.present(doc, { ox: this.ox, oy: this.oy, zoom: this.zoom, width: this.width, height: this.height, dpr: this.dpr }, rect);
          return;
        } catch (err) {
          console.error(err);
          this.#fallback(`WebGPU draw failed: ${err.message || err}`);
        }
      }
    }
    this.#paintBase2D(rect);
  }

  #paintBase2D(rect = null) {
    const { ctx, dpr } = this, doc = this.ed.doc;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    if (rect) { ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip(); }
    this.#paintBase2DIn(rect || { x: 0, y: 0, w: this.width, h: this.height }, ctx, doc);
    ctx.restore();
  }

  /** Checkerboard + composite, clipped by the caller to `r` (screen CSS px). */
  #paintBase2DIn(r, ctx, doc) {
    ctx.clearRect(r.x, r.y, r.w, r.h);
    if (!doc) return;
    const z = this.zoom, w = doc.width * z, hh = doc.height * z;
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.ox, this.oy, w, hh);
    ctx.clip();
    ctx.translate(this.ox, this.oy);
    ctx.fillStyle = this.#checkerPattern();
    ctx.fillRect(0, 0, w, hh);
    ctx.restore();
    ctx.imageSmoothingEnabled = z < 1;
    ctx.imageSmoothingQuality = 'high';
    const comp = doc.composite();
    if (r.w >= this.width && r.h >= this.height) { ctx.drawImage(comp, this.ox, this.oy, w, hh); return; }
    // Partial: draw only the matching part of the composite (plus a pixel of filter footprint,
    // which the caller's clip trims) so a small change does not walk the whole image.
    const m = Math.ceil(2 / Math.min(1, z)) + 1;
    const sx0 = clamp(Math.floor((r.x - this.ox) / z) - m, 0, doc.width), sy0 = clamp(Math.floor((r.y - this.oy) / z) - m, 0, doc.height);
    const sx1 = clamp(Math.ceil((r.x + r.w - this.ox) / z) + m, 0, doc.width), sy1 = clamp(Math.ceil((r.y + r.h - this.oy) / z) + m, 0, doc.height);
    if (sx1 <= sx0 || sy1 <= sy0) return;
    const sw = sx1 - sx0, sh = sy1 - sy0;
    const dx = this.ox + sx0 * z, dy = this.oy + sy0 * z;
    if (z >= 1) { ctx.drawImage(comp, sx0, sy0, sw, sh, dx, dy, sw * z, sh * z); return; }
    // Zoomed out, drawImage of a *sub-rect* of a large canvas is filtered through that canvas's
    // mipmaps and comes back as ~64px tiles (the stroke turns into cubes; a flat fill hides it).
    // Copy the rect 1:1 first so the filtered draw's source is the whole image it samples.
    let scratch = this._blitScratch;
    if (!scratch) scratch = this._blitScratch = document.createElement('canvas');
    if (scratch.width !== sw || scratch.height !== sh) { scratch.width = sw; scratch.height = sh; }
    const sctx = scratch.getContext('2d');
    sctx.imageSmoothingEnabled = false;
    sctx.clearRect(0, 0, sw, sh);
    sctx.drawImage(comp, sx0, sy0, sw, sh, 0, 0, sw, sh);
    ctx.drawImage(scratch, dx, dy, sw * z, sh * z);
  }

  #paintOverlay() {
    const c = this.octx, { dpr } = this, ed = this.ed, doc = ed.doc;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, this.width, this.height);
    if (!doc) return;
    const z = this.zoom;

    c.strokeStyle = 'rgba(0,0,0,.55)';
    c.lineWidth = 1;
    c.strokeRect(this.ox - 0.5, this.oy - 0.5, doc.width * z + 1, doc.height * z + 1);

    if (ed.opts.grid && z >= 8) this.#paintGrid(c, doc);
    if (doc.atlas && doc.mount && doc.mount.showWires !== false) this.#paintWires(c, doc);
    if (doc.selection) this.#paintAnts(c, doc.selection);
    ed.tool.overlay?.(c, ed, this);

    if (ed.tool.ring && ed.hover && !this.panning && !this.spaceDown) { // brush size ring
      const p = this.toScreen(ed.hover.x, ed.hover.y), r = Math.max(1, (ed.opts.size / 2) * z);
      c.lineWidth = 1;
      c.strokeStyle = 'rgba(0,0,0,.8)';
      c.beginPath(); c.arc(p.x, p.y, r + 0.5, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.9)';
      c.beginPath(); c.arc(p.x, p.y, Math.max(0.5, r - 0.5), 0, Math.PI * 2); c.stroke();
    }
  }

  #paintWires(c, doc) {
    const m = doc.mount;
    if (!m?.wires?.length) return;
    if (!m._wire || m._wireW !== doc.width || m._wireH !== doc.height) {
      const off = document.createElement('canvas');
      off.width = doc.width;
      off.height = doc.height;
      const g = off.getContext('2d');
      g.strokeStyle = 'rgba(140, 196, 255, 0.95)';
      g.lineWidth = Math.max(1, Math.min(doc.width, doc.height) / 512);
      g.beginPath();
      const w = m.wires;
      for (let i = 0; i < w.length; i += 4) {
        g.moveTo(w[i] * doc.width, w[i + 1] * doc.height);
        g.lineTo(w[i + 2] * doc.width, w[i + 3] * doc.height);
      }
      g.stroke();
      m._wire = off;
      m._wireW = doc.width;
      m._wireH = doc.height;
    }
    c.imageSmoothingEnabled = this.zoom < 2;
    c.drawImage(m._wire, this.ox, this.oy, doc.width * this.zoom, doc.height * this.zoom);
  }

  #paintGrid(c, doc) {
    const z = this.zoom;
    const a = this.toDoc(0, 0), b = this.toDoc(this.width, this.height);
    const x0 = Math.max(0, Math.floor(a.x)), x1 = Math.min(doc.width, Math.ceil(b.x));
    const y0 = Math.max(0, Math.floor(a.y)), y1 = Math.min(doc.height, Math.ceil(b.y));
    c.beginPath();
    for (let x = x0; x <= x1; x++) { const sx = Math.round(this.ox + x * z) + 0.5; c.moveTo(sx, this.oy + y0 * z); c.lineTo(sx, this.oy + y1 * z); }
    for (let y = y0; y <= y1; y++) { const sy = Math.round(this.oy + y * z) + 0.5; c.moveTo(this.ox + x0 * z, sy); c.lineTo(this.ox + x1 * z, sy); }
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(128,128,128,.35)';
    c.stroke();
  }

  #paintAnts(c, mask) {
    const segs = outlineFor(mask), z = this.zoom, off = this.ed.marchOffset ?? { dx: 0, dy: 0 };
    if (!segs.length) return;
    const cos = Math.cos(off.angle || 0), sin = Math.sin(off.angle || 0);
    const tcx = off.to ? off.to.x + off.to.w / 2 : 0, tcy = off.to ? off.to.y + off.to.h / 2 : 0;
    const map = off.from && off.to && off.from.w && off.from.h
      ? (x, y) => { // scale into the new box, then turn about its centre (same as the float)
        const dx = off.to.x + ((x - off.from.x) * off.to.w) / off.from.w - tcx;
        const dy = off.to.y + ((y - off.from.y) * off.to.h) / off.from.h - tcy;
        return [tcx + dx * cos - dy * sin, tcy + dx * sin + dy * cos];
      }
      : (x, y) => [x + (off.dx || 0), y + (off.dy || 0)];
    // The outline path only changes with the mask, its offset or the view; the 130 ms ant
    // animation and other overlay redraws reuse it.
    const key = `${JSON.stringify(off)}|${z}|${this.ox}|${this.oy}`;
    let path = this._antsPath;
    if (!path || this._antsMask !== mask || this._antsKey !== key) {
      path = new Path2D();
      for (let i = 0; i < segs.length; i += 4) {
        const a = map(segs[i], segs[i + 1]), b = map(segs[i + 2], segs[i + 3]);
        path.moveTo(this.ox + a[0] * z + 0.5, this.oy + a[1] * z + 0.5);
        path.lineTo(this.ox + b[0] * z + 0.5, this.oy + b[1] * z + 0.5);
      }
      this._antsPath = path; this._antsMask = mask; this._antsKey = key;
    }
    c.lineWidth = 1;
    c.setLineDash([]);
    c.strokeStyle = '#fff';
    c.stroke(path);
    c.setLineDash([4, 4]);
    c.lineDashOffset = -this.antPhase;
    c.strokeStyle = '#000';
    c.stroke(path);
    c.setLineDash([]);
  }

  // ------------------------------------------------------------------ input

  #updateCursor() {
    this.overlay.style.cursor = this.panning ? 'grabbing' : this.spaceDown ? 'grab' : this.ed.tool.cursor ?? 'crosshair';
  }

  setSpace(down) {
    if (this.spaceDown === down) return;
    this.spaceDown = down;
    this.#updateCursor();
  }

  #toolEvent(e, r = this.stage.getBoundingClientRect()) {
    const sx = e.clientX - r.left, sy = e.clientY - r.top, p = this.toDoc(sx, sy);
    return { x: p.x, y: p.y, sx, sy, zoom: this.zoom, ox: this.ox, oy: this.oy, button: e.button === 2 || (e.buttons & 2) ? 2 : 0, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey };
  }

  #bindPointer() {
    const o = this.overlay, ed = this.ed;
    o.addEventListener('contextmenu', (e) => e.preventDefault());
    // Backstop for Linux/X11's "middle-click pastes the primary selection" convention: pointerdown
    // below already preventDefault()s this, but suppress it as early as possible too, since that
    // convention lives outside pointer-event semantics on some platforms.
    o.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, true);
    o.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

    o.addEventListener('pointerdown', (e) => {
      if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
        e.preventDefault(); // always suppress default middle-click behaviour, doc or no doc
        if (!ed.doc) return;
        o.setPointerCapture(e.pointerId);
        this.panning = { x: e.clientX, y: e.clientY };
        this.#updateCursor();
        return;
      }
      if (!ed.doc) return;
      o.setPointerCapture(e.pointerId);
      if (e.button !== 0 && e.button !== 2) return;
      if (this.pressed !== null) return; // ignore a second button while a stroke is running
      this.pressed = e.button;
      ed.pointer('down', this.#toolEvent(e));
    });

    o.addEventListener('pointermove', (e) => {
      if (!ed.doc) return;
      if (this.panning) {
        this.panBy(e.clientX - this.panning.x, e.clientY - this.panning.y);
        this.panning = { x: e.clientX, y: e.clientY };
        return;
      }
      const events = this.pressed !== null ? (e.getCoalescedEvents?.() ?? []) : [];
      const list = events.length ? events : [e];
      // One layout read per DOM event, not one per coalesced sample (each read after a DOM write
      // forces a synchronous layout).
      const rect = this.stage.getBoundingClientRect();
      for (const ce of list) {
        const t = this.#toolEvent(ce, rect);
        if (this.pressed !== null) { t.button = this.pressed; ed.pointer('move', t); }
      }
      const t = this.#toolEvent(e, rect);
      ed.hover = { x: t.x, y: t.y };
      ed.emit('cursor', t.x, t.y);
      if (!this.panning && !this.spaceDown) {
        this.overlay.style.cursor = ed.tool.cursorAt?.(t, ed) || ed.tool.cursor || 'crosshair';
      }
      if (ed.tool.ring) this.requestOverlay();
    });

    const end = (e) => {
      if (this.panning) { this.panning = null; this.#updateCursor(); return; }
      if (this.pressed === null) return;
      const t = this.#toolEvent(e);
      t.button = this.pressed;
      this.pressed = null;
      ed.pointer('up', t);
    };
    o.addEventListener('pointerup', end);
    o.addEventListener('pointercancel', end);

    o.addEventListener('pointerleave', () => {
      ed.hover = null;
      ed.emit('cursor', null, null);
      if (ed.tool.ring) this.requestOverlay();
    });
  }

  #bindWheel() {
    this.overlay.addEventListener('wheel', (e) => {
      if (!this.ed.doc) return;
      e.preventDefault();
      const r = this.stage.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        this.zoomAt(Math.pow(1.0018, -e.deltaY * (e.deltaMode === 1 ? 16 : 1)), e.clientX - r.left, e.clientY - r.top);
      } else if (this.ed.tool.wheel?.(e, this.ed, this)) {
        /* the tool used the wheel — Move scales a selection instead of sliding the canvas */
      } else {
        const k = e.deltaMode === 1 ? 16 : 1;
        if (e.shiftKey) this.panBy(-(e.deltaY || e.deltaX) * k, 0);
        else this.panBy(-e.deltaX * k, -e.deltaY * k);
      }
    }, { passive: false });
  }
}
