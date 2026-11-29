// The editor session: open documents, the active tool, colours and tool options.
// No DOM in here, so the whole thing can be driven from tests. The UI listens to its events:
//   'doc' 'docs' 'tool' 'colors' 'opts' 'toast' 'overlay' and 'doc:<event>' re-emitted from the active document.
import { Emitter, clamp } from '../core/util.js';
import { createTools } from '../tools/index.js';
import { ROT_PRESETS, presetOf } from '../core/projection.js';

export const DEFAULT_OPTS = {
  size: 12, hardness: 80, opacity: 100, aa: true, radius: 12,
  tolerance: 30, flood: 'contiguous', sampling: 'image',
  selMode: 'replace',
  shape: 'outline',
  wrapShapes: true, // 3D: continue a shape across UV seams instead of stopping at the chart
  shape3d: 'wrap', // 3D shape mode: 'chart' (surface, one UV chart) | 'wrap' (surface, across seams) | 'projection'
  // Projection: the projector object (core/projection.js). Location in world units (null until it
  // is placed on the model), rotation XYZ Euler degrees (fires along its local −Z).
  projLoc: null,
  projRot: [-90, 0, 0],
  projOffset: 0, // placing: lift the projector this far off the surface, along its normal
  projectFrom: 'down', // the rotation preset it matches: view (an action), down up front back left right, or custom
  projSource: 'parallel', // 'parallel' (orthographic rays) or 'point' (rays from a point source)
  projDist: 150, // point source distance behind the projector, % of the model's size
  projPoints: 1, // fire from this many origins, in a ring around the direction
  projSpread: 20, // ring angle (degrees) for projPoints > 1
  projAngle: 80, // Projection: surfaces turned further than this from the projector get no paint
  savedCam: null, // { yaw, pitch, dist, target, loc, rot } — projection from a saved camera
  stampAlong: false, // shapes: repeat the shape along the drag
  gpuPaint: false, // phase 5: snapshot the layer's GPU texture at stroke start (off: CPU undo only)
  gpuFilters: false, // phase 4: adjustments/effects try the GPU path
  sides: 5,
  shapeAngle: 0, // shapes: drawn turned by this many degrees about their centre
  shapeInvert: false, // shapes: each point swaps with the one opposite the centre; the angle runs the other way
  gradient: 'linear',
  gradientMode: 'color',
  falloff: 'linear',
  mirror: 'none', repeatX: 0, repeatY: 0, repeatN: 1,
  symmetry: 'none', // 3D: also paint the other side of the model, 'x' | 'y' | 'z'
  polyScope: 'face', // polygon fill: one triangle, or the whole object group
  pattern: 'solid', patternSize: 16,
  font: 'DejaVu Sans', fontSize: 32, bold: false, italic: false,
  grid: false,
  wholeImage: false, // fill/erase/adjustments/effects ignore the selection and apply everywhere
};

/** Options kept between sessions (persistOptions). */
export const PERSISTED_OPTS = ['shape3d', 'wrapShapes', 'projectFrom', 'projLoc', 'projRot', 'projOffset', 'projSource', 'projDist', 'projPoints', 'projSpread', 'projAngle', 'savedCam', 'stampAlong', 'gpuPaint', 'gpuFilters', 'symmetry', 'polyScope'];

const DOC_EVENTS = ['render', 'layers', 'selection', 'size', 'history', 'meta', 'float'];

export class Editor extends Emitter {
  constructor({ tools = createTools() } = {}) {
    super();
    this.docs = [];
    this.doc = null;
    this.primary = { r: 0, g: 0, b: 0, a: 1 };
    this.secondary = { r: 255, g: 255, b: 255, a: 1 };
    this.recentColors = []; // most-recent-first, deduped by rgba; see noteRecentColor
    this.opts = { ...DEFAULT_OPTS };
    this.tools = tools;
    this.tool = tools[0];
    this.view = null; // set by the UI
    this.hover = null; // last pointer position in document coordinates
    this.marchOffset = null; // selection outline offset while a move tool drags
    this.clipboard = null; // in-app fallback when the system clipboard is unavailable
    this.layout = 'split'; // 2d | 3d | split, only when a model is mounted
    this.surfaceMode = 'canvas'; // canvas | nodes
    this._off = [];
  }

  // ---------------------------------------------------------------- tools

  toolById(id) { return this.tools.find((t) => t.id === id); }

  setTool(id) {
    const t = this.toolById(id);
    if (!t || t === this.tool) return;
    this.commitPending(); // finish (not discard) whatever the old tool was doing, e.g. an open text box
    // A selection belongs to selecting, moving it, or just looking (pan, zoom, eyedropper).
    // A tool that paints the canvas drops the marquee, or the stroke is clipped to a box
    // you are no longer working on.
    if (this.doc?.selection && !keepsSelection(t)) this.doc.deselect();
    this.tool = t;
    this.emit('tool', t);
    this.requestOverlay();
  }

  /**
   * Finalize the current tool's pending work without switching away from it: commits an open
   * text box, then cancels any leftover in-progress drag. Call this before anything that changes
   * the document out from under the active tool (switching tools/documents, menu commands, ...).
   */
  commitPending() {
    this.tool.deactivate?.(this, { immediate: true }); // land it now, don't leave it on a timer
    this.tool.cancel?.(this);
  }

  /** Pressing a tool's letter again cycles through the tools that share it. */
  cycleTool(key) {
    const group = this.tools.filter((t) => t && t.key === key);
    if (!group.length) return false;
    const i = group.indexOf(this.tool);
    this.setTool(group[(i + 1) % group.length].id);
    return true;
  }

  setOpt(key, value) {
    const old = this.opts[key];
    if (old === value || (Array.isArray(old) && Array.isArray(value) && old.length === value.length && old.every((v, i) => v === value[i]))) return;
    this.opts[key] = value;
    // The 3D shape mode and the older Wrap seams toggle describe the same thing: keep them agreeing.
    if (key === 'shape3d' && value !== 'projection') this.setOpt('wrapShapes', value === 'wrap');
    if (key === 'wrapShapes' && this.opts.shape3d !== 'projection') this.setOpt('shape3d', value ? 'wrap' : 'chart');
    // Projector rotation presets: picking one sets the rotation ('view' asks the 3D view to align it
    // to the camera); any rotation shows the preset it matches, or Custom.
    if (key === 'projectFrom' && !this._aiming) {
      if (ROT_PRESETS[value]) this.setOpt('projRot', ROT_PRESETS[value].slice());
      else if (value === 'view') this.emit('projector:fromView');
    }
    if (key === 'projRot' && !this._aiming) {
      this._aiming = true;
      this.setOpt('projectFrom', presetOf(value));
      this._aiming = false;
    }
    if ((key === 'gpuFilters' || key === 'gpuPaint') && this.doc) this.doc[key] = !!value;
    this.emit('opts', key);
    this.tool?.optionChanged?.(this, key);
    this.requestOverlay();
  }

  /**
   * Keep `keys` of the options in `storage` (localStorage-like): load them now (values of the
   * wrong type are ignored), save on every change. The 3D shape / projection settings by default.
   */
  persistOptions(storage, keys = PERSISTED_OPTS, name = 'stratum.toolOptions') {
    if (!storage) return;
    let saved = {};
    try { saved = JSON.parse(storage.getItem(name) || '{}') || {}; } catch { saved = {}; }
    this._aiming = true; // restore as saved, without the preset ↔ yaw/pitch sync
    const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
    for (const k of keys) {
      if (!(k in saved)) continue;
      const v = saved[k], d = DEFAULT_OPTS[k];
      if (k === 'projLoc' ? v === null || vec3(v) : Array.isArray(d) ? vec3(v) : typeof v === typeof d) this.opts[k] = Array.isArray(v) ? v.slice() : v;
    }
    this._aiming = false;
    this.on('opts', (key) => {
      if (!keys.includes(key)) return;
      const out = {};
      for (const k of keys) out[k] = this.opts[k];
      try { storage.setItem(name, JSON.stringify(out)); } catch { /* full or private */ }
    });
  }

  nudgeSize(delta) { this.setOpt('size', clamp(Math.round(this.opts.size + delta), 1, 500)); }

  // ---------------------------------------------------------------- colours

  setPrimary(c) { this.primary = { r: c.r, g: c.g, b: c.b, a: c.a ?? 1 }; this.#colorsChanged(); }
  setSecondary(c) { this.secondary = { r: c.r, g: c.g, b: c.b, a: c.a ?? 1 }; this.#colorsChanged(); }
  swapColors() { [this.primary, this.secondary] = [this.secondary, this.primary]; this.#colorsChanged(); }
  resetColors() {
    this.primary = { r: 0, g: 0, b: 0, a: 1 };
    this.secondary = { r: 255, g: 255, b: 255, a: 1 };
    this.#colorsChanged();
  }

  #colorsChanged() {
    this.emit('colors');
    this.tool.colorsChanged?.(this); // let a tool with an in-progress draw (e.g. a shape) live-update
  }

  /**
   * Record a colour as "recently used" (most-recent-first, capped, deduped by exact rgba).
   * Called when a colour pick is *finished* — a swatch click, a completed eyedropper sample, the
   * colour dialog's OK — not on every intermediate value while a slider or the SV square is dragged.
   */
  noteRecentColor(c) {
    const rgba = { r: c.r, g: c.g, b: c.b, a: c.a ?? 1 };
    const key = (x) => `${x.r},${x.g},${x.b},${x.a}`;
    this.recentColors = [rgba, ...this.recentColors.filter((x) => key(x) !== key(rgba))].slice(0, 12);
    this.emit('recentColors');
  }

  // ---------------------------------------------------------------- documents

  addDoc(doc) {
    this.docs.push(doc);
    this.activate(doc);
    this.emit('docs');
  }

  activate(doc) {
    if (doc === this.doc) return;
    this.commitPending();
    for (const off of this._off) off();
    this._off = [];
    this.doc = doc;
    if (doc) {
      doc.gpuFilters = !!this.opts.gpuFilters;
      doc.gpuPaint = !!this.opts.gpuPaint;
      if (this.gpuCompositor) doc.authority = this.gpuCompositor;
      for (const ev of DOC_EVENTS) this._off.push(doc.on(ev, (...a) => this.emit(`doc:${ev}`, ...a)));
    }
    this.emit('doc', doc);
  }

  closeDoc(doc) {
    const i = this.docs.indexOf(doc);
    if (i < 0) return;
    this.docs.splice(i, 1);
    if (doc === this.doc) this.activate(this.docs[Math.min(i, this.docs.length - 1)] ?? null);
    this.emit('docs');
  }

  /** The document a stroke should change. A stroke on the model targets the object texture, not a source image. */
  surface() { return this._modelTarget || this.doc; }

  /** The active layer if it can be painted on, otherwise null (with a hint for the user). */
  editableLayer() {
    const doc = this.surface();
    const l = doc?.layer;
    if (!l) return null;
    if (!l.visible) { this.toast('The active layer is hidden. Show it to paint on it.'); return null; }
    return l;
  }

  // ---------------------------------------------------------------- plumbing for the UI

  toast(msg) { this.emit('toast', msg); }
  requestOverlay() { this.emit('overlay'); }

  /** e = {x, y, sx, sy, button, shift, ctrl, alt}: document coords, stage coords, mouse button, modifiers. */
  pointer(type, e) {
    const t = this.tool;
    if (!t || !this.doc) return;
    // Clicking off the marching ants drops them. A click inside still clips, so Select All then
    // a brush stroke in the picture keeps working.
    if (type === 'down' && this.doc.selection && !keepsSelection(t) && !hitSelection(this.doc.selection, e.x, e.y)) {
      this.doc.deselect();
    }
    try {
      if (type === 'down') t.down?.(e, this);
      else if (type === 'move') t.move?.(e, this);
      else if (type === 'up') t.up?.(e, this);
    } catch (err) {
      console.error(err);
      this.toast(`${t.name} failed: ${err.message}`);
      t.cancel?.(this);
    }
  }

  /** Abort whatever drag is in progress (Escape). */
  cancelTool() { this.tool.cancel?.(this); this.requestOverlay(); }
  /** Enter: set down whatever the current tool has pending (a floating move, an open text box). */
  commitTool() { this.tool.deactivate?.(this); this.requestOverlay(); }
}

/** Select, move, and navigation own the selection. Anything that paints the canvas does not. */
function keepsSelection(tool) {
  return tool?.group === 'select' || tool?.group === 'move' || tool?.group === 'nav';
}

function hitSelection(mask, x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= mask.width || iy >= mask.height) return false;
  return mask.data[iy * mask.width + ix] > 0;
}
