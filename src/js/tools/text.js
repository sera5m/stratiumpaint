// Text: click to place a box, type, and it stays floating. Drag the bar to move it, a corner
// to change the size, the icon to turn it. Enter, click off, Escape, another tool, or a menu
// sets it down. Shift+Enter inserts a line break. An empty box commits nothing.
import { cropImage } from '../core/image.js';
import { paintImage, rasterize, hardenAlpha, createCanvas } from '../doc/raster.js';
import { rectIntersect } from '../core/util.js';
import { rotatedBounds } from '../core/xform.js';
import { layerRect, rgbaCss } from './common.js';

const LINE = 1.2; // line height as a multiple of the font size

const cssFamily = (f) => f.split(',').map((p) => { p = p.trim(); return /^[\w-]+$/.test(p) || /^["']/.test(p) ? p : `"${p}"`; }).join(', ');
const fontString = (o) => `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${o.fontSize}px ${cssFamily(o.font)}`;

export function textTool() {
  let S = null; // { x, y, el, color, layer }

  const place = (v) => {
    if (!S || !v?.toScreen) return;
    const p = v.toScreen(S.x, S.y), o = S.opts;
    Object.assign(S.wrap.style, {
      left: `${p.x}px`, top: `${p.y}px`,
      transform: `rotate(${S.angle || 0}deg)`,
    });
    Object.assign(S.el.style, {
      fontSize: `${o.fontSize * v.zoom}px`, fontFamily: cssFamily(o.font),
      fontWeight: o.bold ? '700' : '400', fontStyle: o.italic ? 'italic' : 'normal',
      color: rgbaCss(S.color), lineHeight: String(LINE),
    });
  };

  const fit = (el) => {
    const lines = el.value.split('\n');
    el.rows = Math.max(1, lines.length);
    el.cols = Math.max(4, ...lines.map((l) => l.length + 1));
  };

  const close = () => { S?.wrap?.remove(); S = null; };

  const commit = (ed) => {
    if (!S) return;
    const s = S, text = s.el.value;
    close();
    if (!text.trim()) return;
    const doc = s.doc, layer = s.layer, o = s.opts;
    if (!doc.layers.includes(layer)) return;
    const measure = createCanvas(1, 1).getContext('2d');
    measure.font = fontString(o);
    const lines = text.split('\n');
    const lineH = Math.round(o.fontSize * LINE);
    const width = Math.ceil(Math.max(...lines.map((l) => measure.measureText(l).width))) + 4;
    const height = lineH * lines.length + 4;
    const dx = Math.round(s.x) - 2, dy = Math.round(s.y) - 2;
    const turn = ((+s.angle || 0) * Math.PI) / 180;
    const box = turn ? rotatedBounds({ x: dx, y: dy, w: width, h: height }, turn) : { x: dx, y: dy, w: width, h: height };
    const img = rasterize(box.w, box.h, (ctx) => {
      const cx = dx + width / 2, cy = dy + height / 2;
      ctx.translate(cx - box.x, cy - box.y);
      if (turn) ctx.rotate(turn);
      ctx.translate(-width / 2, -height / 2);
      ctx.font = fontString(o);
      ctx.textBaseline = 'top';
      ctx.fillStyle = rgbaCss(s.color);
      lines.forEach((l, i) => ctx.fillText(l, 2, 2 + i * lineH + (lineH - o.fontSize) / 2));
    });
    if (!o.aa) hardenAlpha(img);
    const r = rectIntersect(box, layerRect(layer));
    if (!r) return;
    const before = cropImage(layer.img, r);
    paintImage(layer.img, img, box.x, box.y, doc.selection, o.opacity / 100);
    layer.touch(r);
    doc.commitRegion(layer, r, before, 'Text');
  };

  const track = (ev, onMove) => {
    ev.preventDefault();
    ev.stopPropagation();
    const move = (e2) => onMove(e2);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return {
    id: 'text', name: 'Text', key: 'T', group: 'text', cursor: 'text',
    options: ['font', 'fontSize', 'bold', 'italic', 'opacity', 'aa'],

    down(e, ed) {
      if (S) { commit(ed); }
      const layer = ed.editableLayer();
      if (!layer) return;
      const wrap = document.createElement('div');
      wrap.className = 'text-float';
      const grip = document.createElement('div');
      grip.className = 'text-grip';
      grip.title = 'Drag to move';
      const rot = document.createElement('button');
      rot.type = 'button';
      rot.className = 'text-rot';
      rot.title = 'Drag to turn';
      rot.textContent = '↻';
      const el = document.createElement('textarea');
      el.className = 'text-editor';
      el.spellcheck = false;
      el.rows = 1; el.cols = 6;
      el.addEventListener('input', () => fit(el));
      el.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') { ev.preventDefault(); commit(ed); }
        else if (ev.key === 'Enter' && ev.shiftKey) {
          ev.preventDefault();
          const { selectionStart: s, selectionEnd: e2 } = el;
          el.value = `${el.value.slice(0, s)}\n${el.value.slice(e2)}`;
          el.selectionStart = el.selectionEnd = s + 1;
          fit(el);
        } else if (ev.key === 'Enter') { ev.preventDefault(); commit(ed); }
      });
      el.addEventListener('contextmenu', (ev) => { ev.preventDefault(); commit(ed); });
      for (const id of ['nw', 'ne', 'se', 'sw']) {
        const c = document.createElement('i');
        c.className = `text-corner ${id}`;
        c.title = 'Drag to resize';
        c.addEventListener('pointerdown', (ev) => {
          const start = S?.opts.fontSize || 32;
          const origin = S?.wrap?.getBoundingClientRect();
          if (!origin) return;
          const cx = origin.left + origin.width / 2, cy = origin.top + origin.height / 2;
          const d0 = Math.hypot(ev.clientX - cx, ev.clientY - cy) || 1;
          track(ev, (e2) => {
            if (!S) return;
            const d = Math.hypot(e2.clientX - cx, e2.clientY - cy) || 1;
            const size = Math.max(6, Math.min(512, Math.round(start * d / d0)));
            S.opts.fontSize = size;
            ed.setOpt('fontSize', size);
            place(ed.view);
          });
        });
        wrap.append(c);
      }
      grip.addEventListener('pointerdown', (ev) => {
        const z = ed.view?.zoom || 1;
        const x0 = S?.x || 0, y0 = S?.y || 0, sx = ev.clientX, sy = ev.clientY;
        track(ev, (e2) => {
          if (!S) return;
          S.x = x0 + (e2.clientX - sx) / z;
          S.y = y0 + (e2.clientY - sy) / z;
          place(ed.view);
        });
      });
      rot.addEventListener('pointerdown', (ev) => {
        const origin = S?.wrap?.getBoundingClientRect();
        if (!origin) return;
        const cx = origin.left + origin.width / 2, cy = origin.top + origin.height / 2;
        const a0 = S?.angle || 0;
        const p0 = Math.atan2(ev.clientY - cy, ev.clientX - cx);
        track(ev, (e2) => {
          if (!S) return;
          let deg = a0 + (Math.atan2(e2.clientY - cy, e2.clientX - cx) - p0) * 180 / Math.PI;
          if (e2.shiftKey) deg = Math.round(deg / 15) * 15;
          S.angle = Math.round(deg);
          place(ed.view);
        });
      });
      wrap.append(grip, rot, el);
      ed.view.stage.appendChild(wrap);
      S = { x: e.x, y: e.y, angle: 0, el, wrap, layer, doc: ed.doc, color: e.button === 2 ? ed.secondary : ed.primary, opts: { ...ed.opts } };
      place(ed.view);
      requestAnimationFrame(() => el.focus());
    },

    overlay(ctx, ed, v) { place(v); },
    deactivate(ed) { commit(ed); },
    /** Escape sets the text down (an empty box writes nothing). */
    cancel(ed) { commit(ed); },
  };
}
