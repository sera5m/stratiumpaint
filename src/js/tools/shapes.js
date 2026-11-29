// Line, rectangle, rounded rectangle and ellipse. While dragging, the shape is drawn into a small
// canvas the size of its bounds and shown as a *float* over its layer (Doc#setFloat), so it
// previews in place (layers above, blend mode and opacity all apply) without touching the layer:
// the preview canvas is that shape's own tile. It owns the pixels it drew. The layer is not
// written until the shape is set down (click off it, Enter, Escape once it is floating, another
// tool, or a menu). Letting go of the mouse only parks it. Drag the inside to move it, a corner
// to scale it, or the rotate icon. The angle in the options bar does the same turn.
// Box shapes can be drawn turned (Rotate option, degrees about the shape's centre); it is a
// vector rotation of the path, so edges stay crisp. To turn a shape that is already drawn,
// select it and use Move Selected Pixels' rotate knob.
import { cropImage } from '../core/image.js';
import { applyWrites, mirrorWrites } from '../core/symmetry.js';
import { rectUnion, rectIntersect, rectGrow } from '../core/util.js';
import { paintImage, rasterize, hardenAlpha, createCanvas } from '../doc/raster.js';
import { layerRect, rgbaCss } from './common.js';
import { rotatedBounds, shapePose, toBoxFrame, fromBoxFrame, boxCorners } from '../core/xform.js';
import { createMask } from '../core/mask.js';

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function poly(ctx, x, y, w, h, n, rot = -Math.PI / 2) {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    const px = cx + Math.cos(a) * rx, py = cy + Math.sin(a) * ry;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function starPath(ctx, x, y, w, h, points = 5, inner = 0.42) {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
  const n = points * 2;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const k = i % 2 === 0 ? 1 : inner;
    const px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function arrowPath(ctx, x, y, w, h) {
  const x0 = x, y0 = y, x1 = x + w, y1 = y + h;
  const shaft = h * 0.35, head = w * 0.38;
  const cy = (y0 + y1) / 2;
  ctx.moveTo(x0, cy - shaft / 2);
  ctx.lineTo(x1 - head, cy - shaft / 2);
  ctx.lineTo(x1 - head, y0);
  ctx.lineTo(x1, cy);
  ctx.lineTo(x1 - head, y1);
  ctx.lineTo(x1 - head, cy + shaft / 2);
  ctx.lineTo(x0, cy + shaft / 2);
  ctx.closePath();
}

function roundTriPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r || 12, w / 4, h / 4);
  const pts = [[x + w / 2, y], [x + w, y + h], [x, y + h]];
  ctx.moveTo((pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2);
  for (let i = 0; i < 3; i++) {
    const a = pts[i], b = pts[(i + 1) % 3];
    ctx.arcTo(a[0], a[1], b[0], b[1], rad);
  }
  ctx.closePath();
}

function capsulePath(ctx, x, y, w, h) {
  const r = Math.min(w, h) / 2;
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + h - r, r, Math.PI / 2, -Math.PI / 2);
  ctx.closePath();
}

function heartPath(ctx, x, y, w, h) {
  const cx = x + w / 2;
  ctx.moveTo(cx, y + h * 0.3);
  ctx.bezierCurveTo(cx, y, x, y, x, y + h * 0.35);
  ctx.bezierCurveTo(x, y + h * 0.6, cx, y + h * 0.75, cx, y + h);
  ctx.bezierCurveTo(cx, y + h * 0.75, x + w, y + h * 0.6, x + w, y + h * 0.35);
  ctx.bezierCurveTo(x + w, y, cx, y, cx, y + h * 0.3);
  ctx.closePath();
}

function crossPath(ctx, x, y, w, h) {
  const t = Math.min(w, h) * 0.3;
  const cx = x + w / 2, cy = y + h / 2;
  ctx.moveTo(cx - t / 2, y);
  ctx.lineTo(cx + t / 2, y);
  ctx.lineTo(cx + t / 2, cy - t / 2);
  ctx.lineTo(x + w, cy - t / 2);
  ctx.lineTo(x + w, cy + t / 2);
  ctx.lineTo(cx + t / 2, cy + t / 2);
  ctx.lineTo(cx + t / 2, y + h);
  ctx.lineTo(cx - t / 2, y + h);
  ctx.lineTo(cx - t / 2, cy + t / 2);
  ctx.lineTo(x, cy + t / 2);
  ctx.lineTo(x, cy - t / 2);
  ctx.lineTo(cx - t / 2, cy - t / 2);
  ctx.closePath();
}

function tracePath(ctx, kind, x0, y0, x1, y1, radius, sides = 5) {
  ctx.beginPath();
  if (kind === 'line') { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); return; }
  const x = Math.min(x0, x1), y = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
  if (kind === 'rect') ctx.rect(x, y, w, h);
  else if (kind === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (kind === 'roundrect') roundRectPath(ctx, x, y, w, h, Math.min(radius, w / 2, h / 2));
  else if (kind === 'triangle') poly(ctx, x, y, w, h, 3);
  else if (kind === 'diamond') poly(ctx, x, y, w, h, 4);
  else if (kind === 'pentagon') poly(ctx, x, y, w, h, 5);
  else if (kind === 'hexagon') poly(ctx, x, y, w, h, 6, 0);
  else if (kind === 'polygon') poly(ctx, x, y, w, h, Math.max(3, sides | 0));
  else if (kind === 'star') starPath(ctx, x, y, w, h, Math.max(3, sides | 0));
  else if (kind === 'arrow') arrowPath(ctx, x, y, w, h);
  else if (kind === 'capsule') capsulePath(ctx, x, y, w, h);
  else if (kind === 'heart') heartPath(ctx, x, y, w, h);
  else if (kind === 'cross') crossPath(ctx, x, y, w, h);
  else if (kind === 'roundtri') roundTriPath(ctx, x, y, w, h, radius);
  else roundRectPath(ctx, x, y, w, h, Math.min(radius, w / 2, h / 2));
}

/** End point after Shift: lines snap to 15° steps, boxes become square. */
function constrain(kind, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  if (kind === 'line') {
    const len = Math.hypot(dx, dy), ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
    return [x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len];
  }
  const d = Math.max(Math.abs(dx), Math.abs(dy));
  return [x0 + (dx < 0 ? -d : d), y0 + (dy < 0 ? -d : d)];
}

/** What a press does to a floating shape: 'rotate', a corner, 'inside', or null (a miss).
 *  The border is only the outline. Edges do not scale. */
export function shapeGesture(e, box, angle = 0) {
  if (!box || !(box.w > 0) || !(box.h > 0)) return null;
  const z = e.zoom > 0 ? e.zoom : 1;
  let x = e.x, y = e.y;
  if (angle) [x, y] = toBoxFrame(e.x, e.y, box, angle);
  const kx = box.x + box.w / 2, ky = box.y - 16 / z;
  if (Math.hypot(x - kx, y - ky) <= 12 / z) return 'rotate';
  const reach = 5.5 / z;
  const corners = [
    ['nw', box.x, box.y], ['ne', box.x + box.w, box.y],
    ['se', box.x + box.w, box.y + box.h], ['sw', box.x, box.y + box.h],
  ];
  for (const [id, cx, cy] of corners) if (Math.hypot(x - cx, y - cy) <= reach) return id;
  if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return 'inside';
  return null;
}

/** Alpha of a placed shape, so a later move lifts only the pixels it painted. Null for a stamp. */
export function shapeCoverage(meta, width, height) {
  if (meta?.stamp || typeof document === 'undefined' || !(width > 0) || !(height > 0)) return null;
  const x0 = +meta.x0 || 0, y0 = +meta.y0 || 0, x1 = +meta.x1 || 0, y1 = +meta.y1 || 0;
  const turn = ((+meta.angle || 0) * Math.PI) / 180;
  const gcx = (x0 + x1) / 2, gcy = (y0 + y1) / 2;
  const img = rasterize(width, height, (ctx) => {
    const pose = shapePose(gcx, gcy, turn, !!meta.invert);
    ctx.transform(pose[0], pose[1], pose[2], pose[3], pose[4], pose[5]);
    tracePath(ctx, meta.shape, x0, y0, x1, y1, meta.radius || 0, meta.sides || 5);
    ctx.lineWidth = Math.max(1, +meta.size || 1);
    ctx.lineJoin = meta.shape === 'rect' ? 'miter' : 'round';
    ctx.lineCap = 'round';
    if (meta.style === 'outline') ctx.stroke();
    else if (meta.style === 'fill') ctx.fill();
    else { ctx.fill(); ctx.stroke(); }
  });
  const mask = createMask(width, height);
  let any = false;
  for (let i = 0; i < mask.data.length; i++) {
    const a = img.data[i * 4 + 3];
    mask.data[i] = a;
    if (a) any = true;
  }
  return any ? mask : null;
}

/** Counters for tests and benchmarks: pixels copied out of the layer, layer writes. */
export const shapeStats = { snapshotPixels: 0, layerWrites: 0, previewFrames: 0 };

/** The selection as an alpha-only canvas, built once per mask (shape previews clip to it). */
const maskCanvases = new WeakMap();
function maskCanvas(mask) {
  let c = maskCanvases.get(mask);
  if (c) return c;
  c = createCanvas(mask.width, mask.height);
  const id = new ImageData(mask.width, mask.height), d = id.data, m = mask.data;
  for (let i = 0; i < m.length; i++) d[i * 4 + 3] = m[i];
  c.getContext('2d').putImageData(id, 0, 0);
  maskCanvases.set(mask, c);
  return c;
}

/**
 * Show `drawShape(ctx)` (document coordinates) as the live preview of `s` over its layer, clipped
 * to `region`. The preview canvas is reused; nothing is read back except when antialiasing is off
 * (the hard edge needs the pixels).
 */
function preview(ed, s, region, opacity, aa, drawShape) {
  const owner = ed.surface?.() || ed.doc;
  if (!region) { if (s.float) { owner.clearFloat(); s.float = null; } return; }
  // CPU-rasterized like the commit (rasterize()), so the preview's antialiased edges are exactly
  // what lands; GPU path rasterizers cover the outermost edge pixels differently.
  if (!s.canvas) { s.canvas = createCanvas(region.w, region.h); s.canvas.getContext('2d', { willReadFrequently: true }); }
  const c = s.canvas;
  if (c.width !== region.w || c.height !== region.h) { c.width = region.w; c.height = region.h; }
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.save();
  ctx.translate(-region.x, -region.y);
  drawShape(ctx);
  ctx.restore();
  if (!aa) {
    const id = ctx.getImageData(0, 0, c.width, c.height);
    hardenAlpha(id);
    ctx.putImageData(id, 0, 0);
  }
  const sel = ed.doc.selection;
  if (sel) {
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(maskCanvas(sel), region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
    ctx.globalCompositeOperation = 'source-over';
  }
  if (!s.float || owner.float !== s.float) s.float = owner.setFloat({ layer: s.layer, canvas: c, box: region, alpha: opacity });
  else { s.float.alpha = opacity; owner.updateFloatContent(region); }
  shapeStats.previewFrames++;
}

/** Drop the preview and write the shape into the layer once: one history step over `region`. */
function commitShape(ed, s, region, drawShape, aa, opacity, name) {
  const owner = ed.surface?.() || ed.doc;
  if (s.float && owner.float === s.float) owner.clearFloat();
  s.float = null;
  if (!region) return;
  const img = rasterize(region.w, region.h, (ctx) => { ctx.translate(-region.x, -region.y); drawShape(ctx); });
  if (!aa) hardenAlpha(img);
  const before = cropImage(s.layer.img, region); // the layer was never touched while dragging
  shapeStats.snapshotPixels += region.w * region.h;
  paintImage(s.layer.img, img, region.x, region.y, ed.doc.selection, opacity);
  shapeStats.layerWrites++;
  s.layer.touch(region);
  const writes = mirrorWrites(s.layer.img, region, before, ed.doc?.mount, ed.opts.symmetry);
  if (writes.length) applyWrites(s.layer.img, writes);
  const commit = () => {
    ed.doc.commitRegion(s.layer, region, before, name, s.meta || null);
    if (writes.length) {
      ed.doc.commitPatches(s.layer, writes.map((w) => ({
        x: w.x, y: w.y, w: 1, h: 1, stride: 1, before: w.before,
      })), name);
    }
  };
  if (writes.length) ed.doc.transaction(name, commit);
  else commit();
}

function cancelShape(ed, s) {
  const owner = ed?.surface?.() || ed?.doc;
  if (owner && s.float && owner.float === s.float) owner.clearFloat();
  s.float = null;
}

function makeShape({ id, name, kind, key }) {
  let S = null;

  const geometry = (s) => {
    let { x0, y0, x1, y1 } = s;
    if (s.shift) [x1, y1] = constrain(kind, x0, y0, x1, y1);
    if (kind !== 'line') { x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1); }
    return { x0, y0, x1, y1 };
  };

  /** Bounds the shape can touch (union over wrap pieces), and the vector drawing itself. */
  const plan = (ed, s) => {
    const { layer } = s, o = ed.opts, g = geometry(s);
    if (s.stamps?.length && kind !== 'line') return stampPlan(ed, s);
    // Read colour live rather than what was captured at mousedown, so changing the primary/secondary
    // colour mid-drag (e.g. via a keyboard shortcut) updates the shape before it's released.
    const stroke = s.swap ? ed.secondary : ed.primary, fill = s.swap ? ed.primary : ed.secondary;
    const pad = Math.ceil(o.size / 2) + 3;
    // A drag that crossed a weld carries one piece per lip: the shape lives in
    // continuous pixels and each piece shifts a copy back onto that lip.
    const pieces = s.wrap?.pieces?.length ? s.wrap.pieces : [{ dx: 0, dy: 0 }];
    const turn = kind === 'line' ? 0 : ((+o.shapeAngle || 0) * Math.PI) / 180;
    const gcx = (g.x0 + g.x1) / 2, gcy = (g.y0 + g.y1) / 2;
    let region = null;
    for (const piece of pieces) {
      const dx = piece.dx || 0, dy = piece.dy || 0;
      let b = {
        x: Math.floor(Math.min(g.x0, g.x1) - dx) - pad,
        y: Math.floor(Math.min(g.y0, g.y1) - dy) - pad,
        w: Math.ceil(Math.abs(g.x1 - g.x0)) + pad * 2,
        h: Math.ceil(Math.abs(g.y1 - g.y0)) + pad * 2,
      };
      if (turn) b = rotatedBounds(b, turn);
      const grown = piece.clip ? rectGrow(piece.clip, pad) : null;
      if (grown) b = rectIntersect(b, grown);
      if (b) {
        const x0 = Math.floor(b.x), y0 = Math.floor(b.y);
        const x1 = Math.ceil(b.x + b.w), y1 = Math.ceil(b.y + b.h);
        b = x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
      }
      b = b && rectIntersect(b, layerRect(layer));
      if (b) region = region ? rectUnion(region, b) : b;
    }
    const invert = !!o.shapeInvert && kind !== 'line';
    const paint = (ctx) => {
      ctx.lineWidth = Math.max(1, o.size);
      ctx.lineCap = 'round';
      ctx.lineJoin = kind === 'rect' ? 'miter' : 'round';
      if (kind === 'line' || o.shape === 'outline') { ctx.strokeStyle = rgbaCss(stroke); ctx.stroke(); }
      else if (o.shape === 'fill') { ctx.fillStyle = rgbaCss(stroke); ctx.fill(); }
      else { ctx.fillStyle = rgbaCss(fill); ctx.fill(); ctx.strokeStyle = rgbaCss(stroke); ctx.stroke(); }
    };
    const drawShape = (ctx) => {
      for (const piece of pieces) {
        ctx.save();
        if (piece.clip) {
          const c = rectGrow(piece.clip, pad);
          ctx.beginPath(); ctx.rect(c.x, c.y, c.w, c.h); ctx.clip();
        }
        ctx.translate(-(piece.dx || 0), -(piece.dy || 0));
        // Turn about the centre. Invert is a point swap through that centre, and the angle is negated.
        const pose = shapePose(gcx, gcy, turn, invert);
        ctx.transform(pose[0], pose[1], pose[2], pose[3], pose[4], pose[5]);
        tracePath(ctx, kind, g.x0, g.y0, g.x1, g.y1, o.radius, o.sides || 5);
        paint(ctx);
        ctx.restore();
      }
    };
    s.meta = {
      kind: 'shape', shape: kind,
      x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1,
      angle: +o.shapeAngle || 0, invert, sides: o.sides || 5, radius: o.radius || 0,
      size: o.size, style: o.shape, opacity: o.opacity / 100, aa: !!o.aa,
      stroke: { ...stroke }, fill: { ...fill }, layerId: layer.id,
    };
    return { region, drawShape, aa: o.aa, opacity: o.opacity / 100 };
  };

  /** One small copy of the shape at each point of the drag. One history step. */
  const stampPlan = (ed, s) => {
    const { layer } = s, o = ed.opts;
    const size = Math.max(1, +o.size || 1);
    const stroke = s.swap ? ed.secondary : ed.primary, fill = s.swap ? ed.primary : ed.secondary;
    const pad = Math.ceil(size / 2) + 3;
    const invert = !!o.shapeInvert;
    let region = null;
    for (const p of s.stamps) {
      const b = rectIntersect({ x: Math.floor(p.x - size / 2) - pad, y: Math.floor(p.y - size / 2) - pad, w: Math.ceil(size) + pad * 2, h: Math.ceil(size) + pad * 2 }, layerRect(layer));
      if (b) region = region ? rectUnion(region, b) : b;
    }
    const paint = (ctx) => {
      ctx.lineWidth = Math.max(1, size);
      ctx.lineCap = 'round';
      ctx.lineJoin = kind === 'rect' ? 'miter' : 'round';
      if (o.shape === 'outline') { ctx.strokeStyle = rgbaCss(stroke); ctx.stroke(); }
      else if (o.shape === 'fill') { ctx.fillStyle = rgbaCss(stroke); ctx.fill(); }
      else { ctx.fillStyle = rgbaCss(fill); ctx.fill(); ctx.strokeStyle = rgbaCss(stroke); ctx.stroke(); }
    };
    const drawShape = (ctx) => {
      for (const pt of s.stamps) {
        const x0 = pt.x - size / 2, y0 = pt.y - size / 2, x1 = pt.x + size / 2, y1 = pt.y + size / 2;
        ctx.save();
        const pose = shapePose(pt.x, pt.y, 0, invert);
        ctx.transform(pose[0], pose[1], pose[2], pose[3], pose[4], pose[5]);
        tracePath(ctx, kind, x0, y0, x1, y1, o.radius, o.sides || 5);
        paint(ctx);
        ctx.restore();
      }
    };
    const p0 = s.stamps[0], p1 = s.stamps[s.stamps.length - 1];
    s.meta = {
      kind: 'shape', shape: kind, stamp: true,
      x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y,
      angle: 0, invert, sides: o.sides || 5, radius: o.radius || 0,
      size, style: o.shape, opacity: o.opacity / 100, aa: !!o.aa,
      stroke: { ...stroke }, fill: { ...fill }, layerId: layer.id,
    };
    return { region, drawShape, aa: o.aa, opacity: o.opacity / 100 };
  };

  const draw = (ed, s) => {
    const p = plan(ed, s);
    preview(ed, s, p.region, p.opacity, p.aa, p.drawShape);
  };

  // 3D options: how a drag on the model maps the shape onto it (see ui/meshview.js).
  const SHAPE3D = ['symmetry', 'shape3d', 'projPlace', 'projOffset', 'projLoc', 'projRot', 'projectFrom', 'projAlign', 'camSave', 'camUse', 'projImage', 'projSource', 'projDist', 'projPoints', 'projSpread', 'projAngle'];
  /** Reused canvas for projectionImage (the 3D view's decal preview reads it every frame). */
  let projCanvas = null;

  const liveBox = (s) => {
    const x = Math.min(s.x0, s.x1), y = Math.min(s.y0, s.y1);
    return { x, y, w: Math.max(1, Math.abs(s.x1 - s.x0)), h: Math.max(1, Math.abs(s.y1 - s.y0)) };
  };
  const turnOf = (ed) => ((+ed.opts.shapeAngle || 0) * Math.PI) / 180;

  const land = (ed) => {
    const s = S;
    S = null;
    if (!s?.moved && s?.phase !== 'edit') { if (s) cancelShape(ed, s); return; }
    const p = plan(ed, s);
    commitShape(ed, s, p.region, p.drawShape, p.aa, p.opacity, name);
    ed.requestOverlay?.();
  };
  const drop = (ed) => {
    const s = S;
    S = null;
    if (s) cancelShape(ed, s);
    ed?.requestOverlay?.();
  };

  const applyEdit = (e, ed) => {
    const d = S.drag;
    if (!d) return;
    if (d.kind === 'inside' || d.kind === 'move') {
      const dx = e.x - d.x, dy = e.y - d.y;
      S.x0 = d.x0 + dx; S.y0 = d.y0 + dy; S.x1 = d.x1 + dx; S.y1 = d.y1 + dy;
    } else if (d.kind === 'rotate') {
      const a = Math.atan2(e.y - d.cy, e.x - d.cx);
      let deg = d.deg + (a - d.p0) * 180 / Math.PI;
      if (e.shift) deg = Math.round(deg / 15) * 15;
      ed.setOpt('shapeAngle', Math.round(deg));
    } else {
      const [lx, ly] = d.angle ? toBoxFrame(e.x, e.y, d.box, d.angle) : [e.x, e.y];
      let x0 = d.box.x, y0 = d.box.y, x1 = d.box.x + d.box.w, y1 = d.box.y + d.box.h;
      if (d.kind.includes('w')) x0 = lx;
      if (d.kind.includes('e')) x1 = lx;
      if (d.kind.includes('n')) y0 = ly;
      if (d.kind.includes('s')) y1 = ly;
      let nb = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.max(1, Math.abs(x1 - x0)), h: Math.max(1, Math.abs(y1 - y0)) };
      if (d.angle) {
        const [cx, cy] = fromBoxFrame(nb.x + nb.w / 2, nb.y + nb.h / 2, d.box, d.angle);
        nb = { x: cx - nb.w / 2, y: cy - nb.h / 2, w: nb.w, h: nb.h };
      }
      S.x0 = nb.x; S.y0 = nb.y; S.x1 = nb.x + nb.w; S.y1 = nb.y + nb.h;
    }
    S.moved = true;
    draw(ed, S);
    ed.requestOverlay?.();
  };

  return {
    id, name, key, group: 'shape', cursor: 'crosshair',
    options: kind === 'line' ? ['size', 'opacity', 'aa', ...SHAPE3D]
      : kind === 'roundrect' ? ['size', 'shape', 'radius', 'shapeAngle', 'shapeInvert', 'stampAlong', 'opacity', 'aa', ...SHAPE3D]
      : (kind === 'polygon' || kind === 'star') ? ['size', 'shape', 'sides', 'shapeAngle', 'shapeInvert', 'stampAlong', 'opacity', 'aa', ...SHAPE3D]
      : ['size', 'shape', 'shapeAngle', 'shapeInvert', 'stampAlong', 'opacity', 'aa', ...SHAPE3D],

    /**
     * The shape between image-plane points a and b ([x, y]) as this tool would draw it (style,
     * colours, rotation, antialiasing), on a plane of RW×RH pixels: { x, y, w, h, canvas, opacity,
     * aa }, or null when empty. Used by the 3D view's Projection mode; nothing is drawn on a layer.
     */
    projectionImage(ed, a, b, { shift = false, swap = false, RW, RH } = {}) {
      const s = { layer: { width: RW, height: RH }, x0: a[0], y0: a[1], x1: b[0], y1: b[1], shift, swap, wrap: null };
      const p = plan(ed, s);
      if (!p.region) return null;
      const { region } = p;
      if (!projCanvas) { projCanvas = createCanvas(region.w, region.h); projCanvas.getContext('2d', { willReadFrequently: true }); }
      const c = projCanvas;
      if (c.width !== region.w || c.height !== region.h) { c.width = region.w; c.height = region.h; }
      const ctx = c.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.save(); ctx.translate(-region.x, -region.y); p.drawShape(ctx); ctx.restore();
      if (!p.aa) { const id = ctx.getImageData(0, 0, c.width, c.height); hardenAlpha(id); ctx.putImageData(id, 0, 0); }
      return { ...region, canvas: c, opacity: p.opacity, aa: p.aa };
    },

    overlay(ctx, ed, v) {
      if (!S) return;
      v = v || ed.view;
      if (!v?.toScreen) return;
      if (S.phase === 'edit' && !S.stamps) {
        const box = liveBox(S);
        const angle = turnOf(ed);
        const z = v.zoom || 1;
        const poly = boxCorners(box, angle).map(([x, y]) => v.toScreen(x, y));
        ctx.save();
        ctx.strokeStyle = 'rgba(70, 130, 220, .95)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        poly.forEach((p, i) => (i ? ctx.lineTo(p.x + 0.5, p.y + 0.5) : ctx.moveTo(p.x + 0.5, p.y + 0.5)));
        ctx.closePath();
        ctx.stroke();
        const [ix, iy] = fromBoxFrame(box.x + box.w / 2, box.y - 16 / z, box, angle);
        const icon = v.toScreen(ix, iy);
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#2a5ccc';
        ctx.beginPath();
        ctx.arc(icon.x, icon.y, 6, 0.4, Math.PI * 2 - 0.3);
        ctx.stroke();
        ctx.fillStyle = '#2a5ccc';
        ctx.beginPath();
        ctx.moveTo(icon.x + 5, icon.y - 2);
        ctx.lineTo(icon.x + 7, icon.y + 2);
        ctx.lineTo(icon.x + 2, icon.y + 3);
        ctx.fill();
        for (const [id, x, y] of [['nw', box.x, box.y], ['ne', box.x + box.w, box.y], ['se', box.x + box.w, box.y + box.h], ['sw', box.x, box.y + box.h]]) {
          const [wx, wy] = fromBoxFrame(x, y, box, angle);
          const p = v.toScreen(wx, wy);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(angle);
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = '#2a5ccc';
          ctx.fillRect(-4, -4, 8, 8);
          ctx.strokeRect(-4.5, -4.5, 9, 9);
          ctx.restore();
          void id;
        }
        ctx.restore();
        return;
      }
      const b = plan(ed, S).region;
      if (!b) return;
      const a = v.toScreen(b.x, b.y);
      const z = v.zoom || 1;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, b.w * z, b.h * z);
      ctx.restore();
    },

    cursorAt(e, ed) {
      if (S?.phase !== 'edit' || S.stamps) return 'crosshair';
      const hit = shapeGesture(e, liveBox(S), turnOf(ed));
      if (hit === 'rotate') return 'grab';
      if (hit === 'nw' || hit === 'se') return 'nwse-resize';
      if (hit === 'ne' || hit === 'sw') return 'nesw-resize';
      if (hit === 'inside') return 'move';
      return 'crosshair';
    },

    down(e, ed) {
      if (S?.phase === 'edit' && !S.stamps) {
        const hit = shapeGesture(e, liveBox(S), turnOf(ed));
        if (e.button === 2 || !hit) {
          land(ed);
          if (e.button !== 0 || e.face != null) return;
        } else {
          const box = liveBox(S);
          S.drag = {
            kind: hit, x: e.x, y: e.y, x0: S.x0, y0: S.y0, x1: S.x1, y1: S.y1,
            box, angle: turnOf(ed), deg: +ed.opts.shapeAngle || 0,
            cx: box.x + box.w / 2, cy: box.y + box.h / 2,
            p0: Math.atan2(e.y - (box.y + box.h / 2), e.x - (box.x + box.w / 2)),
          };
          return;
        }
      }
      const layer = ed.editableLayer();
      if (!layer) return;
      S = {
        layer, x0: e.x, y0: e.y, x1: e.x, y1: e.y, shift: e.shift,
        swap: e.button === 2, moved: false, wrap: e.wrap || null, float: null, canvas: null,
        model: e.face != null, phase: 'draw', drag: null,
        stamps: ed.opts.stampAlong && kind !== 'line' ? [{ x: e.x, y: e.y }] : null,
      };
    },
    move(e, ed) {
      if (!S) return;
      if (S.phase === 'edit' && S.drag && !S.stamps) { applyEdit(e, ed); return; }
      if (S.stamps) {
        const last = S.stamps[S.stamps.length - 1];
        const step = Math.max(4, (+ed.opts.size || 1) * 1.25);
        if (Math.hypot(e.x - last.x, e.y - last.y) >= step) S.stamps.push({ x: e.x, y: e.y });
        S.moved = true;
        draw(ed, S);
        ed.requestOverlay?.();
        return;
      }
      S.x1 = e.x; S.y1 = e.y; S.shift = e.shift; S.moved = true;
      if (e.wrap) S.wrap = e.wrap;
      draw(ed, S);
      ed.requestOverlay?.();
    },
    // Redraw immediately if the colour changes mid-drag, so you don't have to nudge the mouse to
    // see it. Only once a real drag is underway — draw() marks the stroke as "something to commit
    // or revert", so calling it before any move() would happen is not safe.
    colorsChanged(ed) { if (S?.moved || S?.phase === 'edit') draw(ed, S); },
    optionChanged(ed, key) {
      if (!S || (!S.moved && S.phase !== 'edit')) return;
      if (['shapeAngle', 'shapeInvert', 'size', 'shape', 'radius', 'sides', 'opacity', 'aa'].includes(key)) draw(ed, S);
    },
    up(e, ed) {
      if (!S) return;
      if (S.phase === 'edit') { S.drag = null; ed.requestOverlay?.(); return; }
      if (!S.moved) { drop(ed); return; }
      // A stamp trail, or a stroke that came from the model, still lands on release.
      if (S.stamps || S.model || S.wrap) { land(ed); return; }
      S.phase = 'edit';
      S.drag = null;
      ed.requestOverlay?.();
    },
    /** Enter, another tool, or a menu. A floating shape is set down; a bare click is dropped. */
    deactivate(ed) { if (S) land(ed); },
    /** Escape. Still dragging: drop it. Already floating: set it down. */
    cancel(ed) { if (S?.phase === 'edit') land(ed); else if (S) drop(ed); },
  };
}


/** Line that becomes a cubic Bézier after the drag. Drag the handles to bend it; Enter or right-click sets it down. */
function makeCurve() {
  let S = null;

  const samples = (a, c0, c1, b, n = 48) => {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      pts.push({
        x: u*u*u*a.x + 3*u*u*t*c0.x + 3*u*t*t*c1.x + t*t*t*b.x,
        y: u*u*u*a.y + 3*u*u*t*c0.y + 3*u*t*t*c1.y + t*t*t*b.y,
      });
    }
    return pts;
  };

  const boundsOf = (pts, pad) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x: Math.floor(x0 - pad), y: Math.floor(y0 - pad), w: Math.ceil(x1 - x0 + pad * 2), h: Math.ceil(y1 - y0 + pad * 2) };
  };

  const plan = (ed, s) => {
    const o = ed.opts;
    const stroke = s.swap ? ed.secondary : ed.primary;
    const pts = samples(s.a, s.c0, s.c1, s.b);
    const pad = Math.ceil(o.size / 2) + 3;
    const region = rectIntersect(boundsOf(pts, pad), layerRect(s.layer));
    const drawShape = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.bezierCurveTo(s.c0.x, s.c0.y, s.c1.x, s.c1.y, s.b.x, s.b.y);
      ctx.lineWidth = Math.max(1, o.size);
      ctx.lineCap = 'round';
      ctx.strokeStyle = rgbaCss(stroke);
      ctx.stroke();
    };
    return { region, drawShape, aa: o.aa, opacity: o.opacity / 100 };
  };

  const draw = (ed) => {
    const p = plan(ed, S);
    preview(ed, S, p.region, p.opacity, p.aa, p.drawShape);
  };

  const settle = (ed) => {
    const s = S; S = null;
    if (s?.moved) { const p = plan(ed, s); commitShape(ed, s, p.region, p.drawShape, p.aa, p.opacity, 'Line / Curve'); }
    else if (s) cancelShape(ed, s);
    ed.requestOverlay();
  };
  const revert = (ed) => {
    const s = S; S = null;
    if (s) cancelShape(ed, s);
    ed?.requestOverlay();
  };

  const hit = (e, s) => {
    const pts = { a: s.a, b: s.b, c0: s.c0, c1: s.c1 };
    let best = null, bestD = 10;
    for (const [id, p] of Object.entries(pts)) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < bestD) { best = id; bestD = d; }
    }
    return best;
  };

  let projCanvas = null;

  return {
    id: 'line', name: 'Line / Curve', key: 'O', group: 'shape', cursor: 'crosshair',
    options: ['size', 'opacity', 'aa', 'symmetry', 'shape3d', 'projPlace', 'projOffset', 'projLoc', 'projRot', 'projectFrom', 'projAlign', 'camSave', 'camUse', 'projImage', 'projSource', 'projDist', 'projPoints', 'projSpread', 'projAngle'],
    /** Straight stroke between the drag points, on the projector's image plane. */
    projectionImage(ed, a, b, { shift = false, swap = false, RW, RH } = {}) {
      let bx = b[0], by = b[1];
      if (shift) {
        const dx = bx - a[0], dy = by - a[1], len = Math.hypot(dx, dy);
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
        bx = a[0] + Math.cos(ang) * len; by = a[1] + Math.sin(ang) * len;
      }
      const s = {
        layer: { width: RW, height: RH }, swap,
        a: { x: a[0], y: a[1] }, b: { x: bx, y: by },
        c0: { x: a[0] + (bx - a[0]) / 3, y: a[1] + (by - a[1]) / 3 },
        c1: { x: a[0] + (bx - a[0]) * 2 / 3, y: a[1] + (by - a[1]) * 2 / 3 },
      };
      const p = plan(ed, s);
      if (!p.region) return null;
      const { region } = p;
      if (!projCanvas) projCanvas = createCanvas(region.w, region.h);
      const c = projCanvas;
      if (c.width !== region.w || c.height !== region.h) { c.width = region.w; c.height = region.h; }
      const ctx = c.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.save(); ctx.translate(-region.x, -region.y); p.drawShape(ctx); ctx.restore();
      if (!p.aa) { const id = ctx.getImageData(0, 0, c.width, c.height); hardenAlpha(id); ctx.putImageData(id, 0, 0); }
      return { ...region, canvas: c, opacity: p.opacity, aa: p.aa };
    },
    down(e, ed) {
      if (S?.editing) {
        if (e.button === 2) { settle(ed); return; }
        const h = hit(e, S);
        if (h) { S.dragging = h; return; }
        settle(ed);
      }
      const layer = ed.editableLayer();
      if (!layer) return;
      const p = { x: e.x, y: e.y };
      S = {
        layer, a: { ...p }, b: { ...p }, c0: { ...p }, c1: { ...p },
        shift: e.shift, swap: e.button === 2, moved: false, editing: false, dragging: 'b', float: null, canvas: null,
      };
    },
    move(e, ed) {
      if (!S) return;
      if (S.editing && S.dragging) {
        S[S.dragging] = { x: e.x, y: e.y };
        // Keep the unused control on the chord until the user grabs it.
        if (S.dragging === 'a' && !S.c0moved) S.c0 = { ...S.a };
        if (S.dragging === 'b' && !S.c1moved) S.c1 = { ...S.b };
        if (S.dragging === 'c0') S.c0moved = true;
        if (S.dragging === 'c1') S.c1moved = true;
        draw(ed);
        ed.requestOverlay();
        return;
      }
      S.b = { x: e.x, y: e.y };
      if (e.shift) {
        const dx = S.b.x - S.a.x, dy = S.b.y - S.a.y;
        const len = Math.hypot(dx, dy), ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
        S.b = { x: S.a.x + Math.cos(ang) * len, y: S.a.y + Math.sin(ang) * len };
      }
      S.c1 = { ...S.b };
      S.moved = true;
      draw(ed);
    },
    up(e, ed) {
      if (!S) return;
      if (!S.editing) {
        S.editing = true;
        S.dragging = null;
        if (!S.c0moved) S.c0 = { x: S.a.x + (S.b.x - S.a.x) / 3, y: S.a.y + (S.b.y - S.a.y) / 3 };
        if (!S.c1moved) S.c1 = { x: S.a.x + (S.b.x - S.a.x) * 2 / 3, y: S.a.y + (S.b.y - S.a.y) * 2 / 3 };
        ed.requestOverlay();
        return;
      }
      S.dragging = null;
    },
    overlay(ctx, ed, v) {
      if (!S?.editing) return;
      const pts = [S.a, S.c0, S.c1, S.b].map((p) => v.toScreen(p.x, p.y));
      ctx.save();
      ctx.strokeStyle = 'rgba(70,130,220,.7)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pts[3].x, pts[3].y); ctx.lineTo(pts[2].x, pts[2].y); ctx.stroke();
      ctx.setLineDash([]);
      for (const p of pts) {
        ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#2a5ccc'; ctx.stroke();
      }
      ctx.restore();
    },
    colorsChanged(ed) { if (S?.moved) draw(ed); },
    deactivate(ed) { if (S) settle(ed); },
    cancel(ed) { if (S) revert(ed); },
  };
}

export const shapeTools = () => [
  makeCurve(),
  makeShape({ id: 'rect', name: 'Rectangle', kind: 'rect', key: 'R' }),
  makeShape({ id: 'roundrect', name: 'Rounded Rectangle', kind: 'roundrect', key: 'R' }),
  makeShape({ id: 'ellipse', name: 'Ellipse', kind: 'ellipse', key: 'O' }),
  makeShape({ id: 'triangle', name: 'Triangle', kind: 'triangle', key: 'O' }),
  makeShape({ id: 'diamond', name: 'Diamond', kind: 'diamond', key: 'O' }),
  makeShape({ id: 'pentagon', name: 'Pentagon', kind: 'pentagon', key: 'O' }),
  makeShape({ id: 'hexagon', name: 'Hexagon', kind: 'hexagon', key: 'O' }),
  makeShape({ id: 'polygon', name: 'Polygon', kind: 'polygon', key: 'O' }),
  makeShape({ id: 'star', name: 'Star', kind: 'star', key: 'O' }),
  makeShape({ id: 'arrow', name: 'Arrow', kind: 'arrow', key: 'O' }),
  makeShape({ id: 'capsule', name: 'Capsule', kind: 'capsule', key: 'O' }),
  makeShape({ id: 'heart', name: 'Heart', kind: 'heart', key: 'O' }),
  makeShape({ id: 'cross', name: 'Cross', kind: 'cross', key: 'O' }),
  makeShape({ id: 'roundtri', name: 'Rounded Triangle', kind: 'roundtri', key: 'O' }),
];
