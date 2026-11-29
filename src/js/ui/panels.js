// Toolbox, tool options bar, layers / history / colours panels, document tabs and the status bar.
import { GRADIENT_TYPES, GRADIENT_MODES, PATTERN_TYPES } from '../core/fill.js';
import { maskBounds, rectMask } from '../core/mask.js';
import { shapeFootprint } from '../core/xform.js';
import { shapeCoverage } from '../tools/shapes.js';
import { rgbToHex } from '../core/color.js';
import { debounce, clear, h, raf } from './dom.js';
import { icon } from './icons.js';
import { colorDialog, formDialog } from './dialogs.js';
import { evalExpr } from '../core/expr.js';


const FALLOFFS = [
  ['hard', 'Hard', 100],
  ['linear', 'Soft (linear)', 55],
  ['smooth', 'Smooth', 40],
  ['gaussian', 'Gaussian', 35],
  ['airbrush', 'Airbrush', 20],
];

function showFalloffMenu(e, ed, toolId) {
  document.querySelector('.falloff-menu')?.remove();
  const menu = h('div', { class: 'falloff-menu', role: 'menu' });
  for (const [id, label, hardness] of FALLOFFS) {
    const active = (ed.opts.falloff || 'linear') === id;
    menu.append(h('button', {
      class: `falloff-item${active ? ' active' : ''}`, type: 'button', role: 'menuitem',
      onClick: () => {
        ed.setTool(toolId);
        ed.setOpt('falloff', id);
        ed.setOpt('hardness', hardness);
        menu.remove();
      },
    }, label));
  }
  menu.style.left = `${e.clientX}px`;
  menu.style.top = `${e.clientY}px`;
  document.body.append(menu);
  const close = (ev) => {
    if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('pointerdown', close, true); }
  };
  setTimeout(() => document.addEventListener('pointerdown', close, true), 0);
}

// ---------------------------------------------------------------------- toolbox

export function buildToolbox(root, ed) {
  const buttons = new Map();
  let lastGroup = null;
  for (const t of ed.tools) {
    if (lastGroup && t.group !== lastGroup) root.append(h('div', { class: 'tool-sep' }));
    lastGroup = t.group;
    const b = h('button', {
      class: 'tool-btn', type: 'button', title: `${t.name} (${t.key})`, 'aria-label': t.name,
      onClick: () => ed.setTool(t.id),
    }, icon(t.id, 20));
    if (t.id === 'brush' || t.id === 'eraser' || t.id === 'clone') {
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); showFalloffMenu(e, ed, t.id); });
      b.title = `${t.name} (${t.key}) — right-click for pen falloff`;
    }
    buttons.set(t.id, b);
    root.append(b);
  }
  const sync = () => buttons.forEach((b, id) => b.classList.toggle('active', ed.tool.id === id));
  ed.on('tool', sync);
  sync();
}

// ---------------------------------------------------------------------- tool options

const FONTS = ['DejaVu Sans', 'DejaVu Serif', 'DejaVu Sans Mono', 'Liberation Sans', 'Liberation Serif', 'Liberation Mono',
  'Noto Sans', 'Noto Serif', 'Noto Sans Mono', 'Ubuntu', 'Cantarell', 'Inter', 'Roboto', 'Fira Sans', 'JetBrains Mono',
  'Source Code Pro', 'Arial', 'Times New Roman', 'Courier New', 'sans-serif', 'serif', 'monospace'];

const OPTIONS = {
  selMode: { type: 'seg', label: 'Mode', items: [['replace', 'Replace'], ['union', 'Add'], ['subtract', 'Subtract'], ['xor', 'Xor'], ['intersect', 'Intersect']] },
  size: { type: 'range', label: 'Size', min: 1, max: 200, unit: 'px' },
  hardness: { type: 'range', label: 'Hardness', min: 0, max: 100, unit: '%' },
  mirror: { type: 'select', label: 'Mirror', items: [['none', 'Off'], ['h', 'Horizontal'], ['v', 'Vertical'], ['both', 'Both'], ['radial4', 'Radial 4'], ['radial8', 'Radial 8']] },
  symmetry: { type: 'select', label: 'Symmetry', title: 'Also paint the mirrored side of the model', items: [['none', 'Off'], ['x', 'X'], ['y', 'Y'], ['z', 'Z']] },
  polyScope: { type: 'select', label: 'Fill', title: 'One polygon, or every polygon in that object. Shift fills the object either way.', items: [['face', 'Polygon'], ['object', 'Object']] },
  repeatX: { type: 'range', label: 'Repeat X', min: 0, max: 128, unit: 'px' },
  repeatY: { type: 'range', label: 'Repeat Y', min: 0, max: 128, unit: 'px' },
  repeatN: { type: 'range', label: 'Copies', min: 1, max: 8, unit: '' },
  opacity: { type: 'range', label: 'Opacity', min: 0, max: 100, unit: '%' },
  radius: { type: 'range', label: 'Corners', min: 0, max: 100, unit: 'px' },
  tolerance: { type: 'range', label: 'Tolerance', min: 0, max: 100, unit: '%' },
  patternSize: { type: 'range', label: 'Cell', min: 2, max: 128, unit: 'px' },
  fontSize: { type: 'number', label: 'Size', min: 4, max: 500 },
  aa: { type: 'toggle', label: 'Antialiasing' },
  bold: { type: 'toggle', label: 'B', title: 'Bold', cls: 'bold' },
  italic: { type: 'toggle', label: 'I', title: 'Italic', cls: 'italic' },
  flood: { type: 'select', label: 'Fill', items: [['contiguous', 'Contiguous'], ['global', 'Global']] },
  sampling: { type: 'select', label: 'Sample', items: [['image', 'Image'], ['layer', 'Layer']] },
  shape: { type: 'select', label: 'Style', items: [['outline', 'Outline'], ['fill', 'Filled'], ['both', 'Outline + fill']] },
  wrapShapes: { type: 'toggle', label: 'Wrap seams', title: 'Continue shapes across UV seams so they stay one surface' },
  shape3d: {
    type: 'select', label: '3D', title: 'How a shape dragged on the 3D model lands on it',
    items: [['chart', 'Surface (per chart)'], ['wrap', 'Surface (wrap seams)'], ['projection', 'Projection']],
  },
  // The projector object (Projection mode). Location in world units, rotation XYZ Euler degrees.
  projPlace: { type: 'action', label: 'Place', title: 'Click the model to put the projector there (Ctrl+click on the model does the same)', event: 'projector:place', when: (o) => o.shape3d === 'projection' },
  projOffset: { type: 'float', label: 'Offset', step: 0.01, title: 'Placing lifts the projector this far off the surface, along its normal', when: (o) => o.shape3d === 'projection' },
  projLoc: { type: 'vec3', label: 'Location', step: 0.01, snap: 0.1, digits: 3, title: 'Projector location (world units). Drag a letter to scrub, Shift snaps to 0.1', when: (o) => o.shape3d === 'projection' },
  projRot: { type: 'vec3', label: 'Rotation XYZ°', step: 1, snap: 15, digits: 1, wrap: 180, title: 'Projector rotation, XYZ Euler degrees (Blender order); it fires along its local −Z. Shift snaps to 15°', when: (o) => o.shape3d === 'projection' },
  projectFrom: {
    type: 'select', label: 'Preset', title: 'Turn the projector to a preset direction', when: (o) => o.shape3d === 'projection',
    items: [['custom', 'Custom'], ['view', 'View (align to camera)'], ['down', 'Down (−Y)'], ['up', 'Up (+Y)'], ['front', 'Front (−Z)'], ['back', 'Back (+Z)'], ['right', 'Right (−X)'], ['left', 'Left (+X)']],
  },
  projAlign: { type: 'action', label: 'Set from view', title: 'Turn the projector to look the way the 3D view does', event: 'projector:fromView', when: (o) => o.shape3d === 'projection' },
  camSave: { type: 'action', label: 'Save camera', title: 'Remember this view and projector, and project from it later', event: 'projector:saveCam', when: (o) => o.shape3d === 'projection' },
  camUse: { type: 'action', label: 'Use camera', title: 'Jump back to the saved view and projector', event: 'projector:useCam', when: (o) => o.shape3d === 'projection' && !!o.savedCam },
  projImage: { type: 'action', label: 'Project image', title: 'Project the image on the clipboard through the projector', event: 'projector:imageAsk', when: (o) => o.shape3d === 'projection' },
  projSource: { type: 'select', label: 'Origin', title: 'Parallel rays, or rays from a point behind the projector', items: [['parallel', 'Parallel'], ['point', 'Point']], when: (o) => o.shape3d === 'projection' },
  projDist: { type: 'range', label: 'Distance', min: 10, max: 500, unit: '%', title: 'Point source distance behind the projector, % of the model size', when: (o) => o.shape3d === 'projection' && o.projSource === 'point' },
  projPoints: { type: 'range', label: 'Points', min: 1, max: 8, title: 'Fire from this many origins in a ring around the direction', when: (o) => o.shape3d === 'projection' },
  projSpread: { type: 'range', label: 'Spread', min: 0, max: 60, unit: '°', title: 'Ring angle of the origins', when: (o) => o.shape3d === 'projection' && o.projPoints > 1 },
  projAngle: { type: 'range', label: 'Max angle', min: 10, max: 90, unit: '°', when: (o) => o.shape3d === 'projection' },
  sides: { type: 'range', label: 'Sides', min: 3, max: 16, unit: '' },
  shapeAngle: { type: 'range', label: 'Rotate', min: -180, max: 180, unit: '°' },
  shapeInvert: { type: 'toggle', label: 'Invert', title: 'Swap every point with the one opposite it through the centre. The angle runs the other way.' },
  stampAlong: { type: 'toggle', label: 'Stamp along', title: 'Repeat the shape along the drag, one history step' },
  gradient: { type: 'select', label: 'Type', items: GRADIENT_TYPES },
  gradientMode: { type: 'select', label: 'Blend', items: GRADIENT_MODES },
  pattern: { type: 'select', label: 'Fill with', items: [['solid', 'Solid colour'], ...PATTERN_TYPES] },
  font: { type: 'font', label: 'Font' },
};

/** Width / height for the move tools. Typing a size scales the selection; Lock keeps the proportions. */
function appendMoveSize(root, ed, syncs) {
  const wIn = h('input', { type: 'number', class: 'num', min: 1, max: 8192, 'aria-label': 'Width' });
  const hIn = h('input', { type: 'number', class: 'num', min: 1, max: 8192, 'aria-label': 'Height' });
  const lock = h('input', { type: 'checkbox', title: 'Keep proportions', 'aria-label': 'Keep proportions' });
  const aIn = ed.tool.setAngle ? h('input', { type: 'number', class: 'num', min: -180, max: 180, step: 1, 'aria-label': 'Angle', title: 'Rotation in degrees (Shift-drag the knob to snap to 15°)' }) : null;
  let aspect = 1;
  const read = () => ed.tool.metrics?.(ed);
  const sync = () => {
    const m = read();
    // Only write when the value changed: this runs on every overlay frame during a drag.
    const put = (el, v) => { if (el && document.activeElement !== el && el.value !== String(v)) el.value = v; };
    if (!m) { put(wIn, ''); put(hIn, ''); put(aIn, ''); return; }
    put(wIn, m.w);
    put(hIn, m.h);
    put(aIn, m.angle ?? 0);
    if (!lock.checked && m.h) aspect = m.w / m.h;
  };
  const apply = (which) => {
    let w = Math.round(+wIn.value), hh = Math.round(+hIn.value);
    if (!(w > 0) || !(hh > 0)) { sync(); return; }
    if (lock.checked && aspect > 0) {
      if (which === 'w') hh = Math.max(1, Math.round(w / aspect));
      else w = Math.max(1, Math.round(hh * aspect));
      wIn.value = w; hIn.value = hh;
    }
    ed.tool.setSize?.(ed, w, hh);
    sync();
  };
  const onKey = (which) => (e) => {
    e.stopPropagation();
    if (e.key !== 'Enter') return;
    e.preventDefault();
    apply(which);
    ed.commitTool();
  };
  if (aIn) {
    const applyAngle = () => { const a = +aIn.value; if (Number.isFinite(a)) ed.tool.setAngle?.(ed, a); sync(); };
    aIn.addEventListener('change', applyAngle);
    aIn.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key !== 'Enter') return;
      e.preventDefault();
      applyAngle();
      ed.commitTool();
    });
  }
  wIn.addEventListener('change', () => apply('w'));
  hIn.addEventListener('change', () => apply('h'));
  wIn.addEventListener('keydown', onKey('w'));
  hIn.addEventListener('keydown', onKey('h'));
  lock.addEventListener('change', () => { const m = read(); if (m?.h) aspect = m.w / m.h; });
  syncs.push(sync);
  sync();
  root.append(
    h('label', { class: 'opt' }, h('span', { class: 'opt-label' }, 'Width'), wIn),
    h('label', { class: 'opt' }, h('span', { class: 'opt-label' }, 'Height'), hIn),
    h('label', { class: 'opt' }, h('span', { class: 'opt-label' }, 'Lock'), lock),
  );
  if (aIn) root.append(h('label', { class: 'opt' }, h('span', { class: 'opt-label' }, 'Angle °'), aIn));
}

export function buildOptionsBar(root, ed) {
  let syncs = [];

  const control = (key) => {
    const def = OPTIONS[key];
    if (!def) return null;
    const get = () => ed.opts[key];
    const wrap = (...kids) => h('label', { class: 'opt', title: def.title ?? null }, def.label ? h('span', { class: 'opt-label' }, def.label) : null, ...kids);

    switch (def.type) {
      case 'range': {
        const rng = h('input', { type: 'range', min: def.min, max: def.max, step: 1, value: get(), 'aria-label': def.label });
        const out = h('span', { class: 'opt-value' });
        // Option syncs run on every overlay frame during a drag: only touch the DOM on a change.
        const sync = () => { const v = String(get()), t = `${v}${def.unit ?? ''}`; if (rng.value !== v) rng.value = v; if (out.textContent !== t) out.textContent = t; };
        rng.addEventListener('input', () => ed.setOpt(key, parseInt(rng.value, 10)));
        syncs.push(sync); sync();
        return wrap(rng, out);
      }
      case 'number': {
        const num = h('input', { type: 'number', class: 'num', min: def.min, max: def.max, step: 1, value: get(), 'aria-label': def.label });
        num.addEventListener('input', () => { const v = parseInt(num.value, 10); if (v >= def.min && v <= def.max) ed.setOpt(key, v); });
        syncs.push(() => { const v = String(get()); if (document.activeElement !== num && num.value !== v) num.value = v; });
        return wrap(num);
      }
      case 'toggle': {
        const b = h('button', { type: 'button', class: `opt-toggle ${def.cls ?? ''}`, title: def.title ?? def.label, onClick: () => ed.setOpt(key, !get()) }, def.label);
        const sync = () => { b.classList.toggle('on', !!get()); b.setAttribute('aria-pressed', String(!!get())); };
        syncs.push(sync); sync();
        return h('div', { class: 'opt' }, b);
      }
      case 'select': {
        const sel = h('select', { 'aria-label': def.label }, def.items.map(([v, l]) => h('option', { value: v }, l)));
        sel.addEventListener('change', () => ed.setOpt(key, sel.value));
        syncs.push(() => { sel.value = get(); }); sel.value = get();
        return wrap(sel);
      }
      case 'seg': {
        const group = h('div', { class: 'seg', role: 'group', 'aria-label': def.label });
        const btns = def.items.map(([v, l]) => {
          const b = h('button', { type: 'button', title: l, class: `seg-btn seg-${v}`, onClick: () => ed.setOpt(key, v) }, l);
          group.append(b);
          return [v, b];
        });
        const sync = () => btns.forEach(([v, b]) => b.classList.toggle('on', get() === v));
        syncs.push(sync); sync();
        return h('div', { class: 'opt' }, h('span', { class: 'opt-label' }, def.label), group);
      }
      case 'float': {
        const num = h('input', { type: 'number', class: 'num', step: def.step ?? 0.01, value: get(), 'aria-label': def.label });
        num.addEventListener('change', () => { const v = evalExpr(num.value); if (v != null) ed.setOpt(key, v); else num.value = String(get() ?? ''); });
        syncs.push(() => { const v = String(get()); if (document.activeElement !== num && num.value !== v) num.value = v; });
        return wrap(num);
      }
      case 'action': {
        const b = h('button', { type: 'button', class: 'opt-toggle', title: def.title ?? def.label, onClick: () => ed.emit(def.event) }, def.label);
        return h('div', { class: 'opt', title: def.title ?? null }, b);
      }
      case 'vec3': {
        // Three fields: type a value (Enter / Tab / leaving the field sets it), or drag the X / Y / Z
        // letter to scrub (Shift snaps). An unset value (null) shows empty fields.
        const fmt = (v) => (Number.isFinite(v) ? String(+v.toFixed(def.digits ?? 3)) : '');
        const norm = (v) => { if (def.wrap) { v = ((v % 360) + 540) % 360 - 180; if (v === -180) v = 180; } return +v.toFixed(6); };
        const setK = (k, v) => { const cur = get() ? get().slice() : [0, 0, 0]; cur[k] = norm(v); ed.setOpt(key, cur); };
        const fields = [0, 1, 2].map((k) => {
          const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'num vec3', 'aria-label': `${def.label} ${'XYZ'[k]}`, placeholder: '—' });
          inp.addEventListener('change', () => { const v = evalExpr(inp.value); if (v != null) setK(k, v); else inp.value = fmt(get()?.[k]); });
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
          const tag = h('span', { class: `vec3-axis axis-${'xyz'[k]}`, title: 'Drag to scrub' }, 'XYZ'[k]);
          tag.style.cursor = 'ew-resize';
          tag.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const x0 = e.clientX, v0 = get()?.[k] ?? 0;
            const move = (ev) => {
              let v = v0 + (ev.clientX - x0) * (def.step ?? 0.01);
              if (ev.shiftKey && def.snap) v = Math.round(v / def.snap) * def.snap;
              setK(k, v);
            };
            const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
            addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
          });
          syncs.push(() => { const t = fmt(get()?.[k]); if (document.activeElement !== inp && inp.value !== t) inp.value = t; });
          return h('span', { class: 'vec3-field' }, tag, inp);
        });
        syncs.slice(-3).forEach((f) => f());
        return h('div', { class: 'opt', title: def.title ?? null }, h('span', { class: 'opt-label' }, def.label), ...fields);
      }
      case 'font': {
        const inp = h('input', { type: 'text', class: 'font-input', list: 'font-list', value: get(), spellcheck: false, 'aria-label': 'Font family' });
        inp.addEventListener('input', () => { if (inp.value.trim()) ed.setOpt(key, inp.value.trim()); });
        syncs.push(() => { if (document.activeElement !== inp) inp.value = get(); });
        return wrap(inp);
      }
      default:
        return null;
    }
  };

  const rebuild = () => {
    syncs = [];
    clear(root);
    root.append(h('span', { class: 'opt-tool' }, ed.tool.name));
    for (const key of ed.tool.options ?? []) {
      const c = control(key);
      if (!c) continue;
      root.append(c);
      // Shown only in some modes: hidden / shown on every sync, never rebuilt (a slider being
      // dragged keeps working).
      const when = OPTIONS[key]?.when;
      if (when) { const vis = () => { const show = !!when(ed.opts); if ((c.style.display === 'none') === show) c.style.display = show ? '' : 'none'; }; syncs.push(vis); vis(); }
    }
    if (ed.tool.metrics && ed.tool.setSize) appendMoveSize(root, ed, syncs);
    root.append(h('span', { class: 'opt-spacer' }));
    if (ed.tool.id === 'clone') root.append(h('span', { class: 'opt-hint' }, 'Ctrl+click to set the source'));
    if (ed.tool.id === 'text') root.append(h('span', { class: 'opt-hint' }, 'Enter sets it down. Shift+Enter is a new line.'));
    if (ed.tool.id === 'path') root.append(h('span', { class: 'opt-hint' }, 'Enter paints · right-click undoes a point · Esc clears'));
  };

  document.getElementById('font-list')?.append(...FONTS.map((f) => h('option', { value: f })));
  ed.on('tool', rebuild);
  const resync = () => syncs.forEach((s) => s());
  // Options shown only in some modes (`when`) appear or go when the mode changes.
  ed.on('opts', resync);
  ed.on('overlay', raf(resync)); // overlay fires per pointer sample during a drag: sync once a frame
  ed.on('doc:selection', resync);
  rebuild();
}

// ---------------------------------------------------------------------- document tabs

export function buildTabs(root, ed, closeDoc) {
  const render = () => {
    clear(root);
    for (const doc of ed.docs) {
      const tab = h('div', {
        class: `tab${doc === ed.doc ? ' active' : ''}${doc.session ? ' on-model' : ''}`, role: 'tab',
        title: doc.session ? `${doc.name} — on the model` : (doc.path ?? doc.name),
        onPointerdown: (e) => { if (e.button === 1) { e.preventDefault(); closeDoc(doc); } else if (e.button === 0) ed.activate(doc); },
      },
      h('span', { class: 'tab-name' }, doc.name), doc.modified ? h('span', { class: 'tab-dot', title: 'Unsaved changes' }, '•') : null,
      h('button', {
        class: 'tab-close', type: 'button', 'aria-label': `Close ${doc.name}`,
        onPointerdown: (e) => e.stopPropagation(), onClick: (e) => { e.stopPropagation(); closeDoc(doc); },
      }, icon('x', 12)));
      root.append(tab);
    }
    root.hidden = ed.docs.length === 0;
  };
  ed.on('docs', render);
  ed.on('doc', render);
  ed.on('doc:meta', render);
  render();
}

// ---------------------------------------------------------------------- layers

export function buildLayersPanel(root, ed, cmds) {
  const list = h('div', { class: 'layer-list', role: 'listbox', 'aria-label': 'Layers' });
  const iconBtn = (name, title, id) => h('button', {
    class: 'icon-btn', type: 'button', title, 'aria-label': title,
    onClick: () => { const c = cmds.get(id); if (c && (!c.enabled || c.enabled())) c.run(); },
  }, icon(name, 16));
  const buttons = h('div', { class: 'panel-buttons' },
    iconBtn('plus', 'Add new layer', 'layerAdd'), iconBtn('copy', 'Duplicate layer', 'layerDuplicate'),
    iconBtn('trash', 'Delete layer', 'layerDelete'), iconBtn('up', 'Move layer up', 'layerUp'),
    iconBtn('down', 'Move layer down', 'layerDown'), iconBtn('merge', 'Merge layer down', 'layerMerge'),
    iconBtn('props', 'Layer properties', 'layerProps'));
  root.append(h('h3', null, 'Layers'), list, buttons);

  const thumbs = new Map(); // layer → canvas

  const drawThumb = (canvas, layer) => {
    const g = canvas.getContext('2d'), w = canvas.width, hh = canvas.height;
    g.clearRect(0, 0, w, hh);
    const k = Math.min(w / layer.width, hh / layer.height), dw = layer.width * k, dh = layer.height * k;
    g.imageSmoothingQuality = 'medium';
    g.drawImage(layer.canvas, (w - dw) / 2, (hh - dh) / 2, dw, dh);
  };

  const render = () => {
    clear(list);
    thumbs.clear();
    const doc = ed.doc;
    if (!doc) return;
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i];
      const thumb = h('canvas', { class: 'thumb', width: 44, height: 32 });
      thumbs.set(l, thumb);
      drawThumb(thumb, l);
      const row = h('div', {
        class: `layer-row${i === doc.active ? ' active' : ''}${l.visible ? '' : ' hidden-layer'}`, role: 'option', 'aria-selected': String(i === doc.active),
        onClick: () => doc.selectLayer(i),
        onDblclick: () => cmds.get('layerProps').run(),
      },
      h('button', {
        class: 'eye', type: 'button', title: l.visible ? 'Hide layer' : 'Show layer', 'aria-label': l.visible ? 'Hide layer' : 'Show layer',
        onClick: (e) => { e.stopPropagation(); doc.setLayerProps(l, { visible: !l.visible }, l.visible ? 'Hide Layer' : 'Show Layer'); },
      }, icon(l.visible ? 'eye' : 'eye-off', 16)),
      thumb,
      h('div', { class: 'layer-info' },
        h('span', { class: 'layer-name' }, l.name),
        h('span', { class: 'layer-sub' }, `${Math.round(l.opacity * 100)}%${l.blend !== 'source-over' ? ` · ${l.blend}` : ''}`)));
      list.append(row);
    }
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };

  const refreshThumbs = debounce(() => { for (const [l, c] of thumbs) drawThumb(c, l); }, 250);
  ed.on('doc', render);
  ed.on('doc:layers', render);
  ed.on('doc:size', render);
  ed.on('doc:render', refreshThumbs);
  render();
}


/** The drag box, before the turn. The dialog edits this, not the turned footprint. */
function shapeGeom(meta) {
  const x = Math.min(meta.x0, meta.x1), y = Math.min(meta.y0, meta.y1);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.abs(meta.x1 - meta.x0)) || 1, h: Math.round(Math.abs(meta.y1 - meta.y0)) || 1 };
}

/** Select the painted footprint (stroke and turn included) and switch to Move. */
function floatShape(ed, meta) {
  const doc = ed.doc;
  if (!doc) return;
  const mask = shapeCoverage(meta, doc.width, doc.height);
  if (mask) doc.setSelection(mask, 'Select');
  else {
    const b = shapeFootprint(meta);
    doc.setSelection(rectMask(doc.width, doc.height, b.x, b.y, b.x + b.w, b.y + b.h), 'Select');
  }
  ed.setTool('move-pixels');
  ed.requestOverlay?.();
  ed.toast('Shape selected. Drag inside to move it — only the pixels it painted come along.');
}

async function editShape(ed, meta) {
  const b = shapeGeom(meta);
  const values = { x: b.x, y: b.y, w: b.w, h: b.h, points: meta.sides || 5 };
  const fields = [
    { id: 'x', label: 'X', type: 'number' },
    { id: 'y', label: 'Y', type: 'number' },
    { id: 'w', label: 'Width', type: 'number' },
    { id: 'h', label: 'Height', type: 'number' },
  ];
  if (meta.shape === 'polygon' || meta.shape === 'star') fields.push({ id: 'points', label: 'Points', type: 'number' });
  const r = await formDialog({ title: `Edit ${meta.shape}`, fields, values, okLabel: 'Apply' });
  if (!r) return;
  const next = {
    ...meta,
    x0: +r.x, y0: +r.y, x1: +r.x + Math.max(1, +r.w), y1: +r.y + Math.max(1, +r.h),
    sides: Math.max(3, +r.points || meta.sides || 5),
  };
  floatShape(ed, next);
  if (meta.shape === 'polygon' || meta.shape === 'star') ed.opts.sides = next.sides;
}

// ---------------------------------------------------------------------- history

export function buildHistoryPanel(root, ed) {
  let mode = 'history'; // 'history' | 'elements'
  const list = h('div', { class: 'history-list', role: 'tree', 'aria-label': 'History' });
  const undo = h('button', { class: 'icon-btn', type: 'button', title: 'Undo', 'aria-label': 'Undo', onClick: () => ed.doc?.undo() }, icon('undo', 16));
  const redo = h('button', { class: 'icon-btn', type: 'button', title: 'Redo', 'aria-label': 'Redo', onClick: () => ed.doc?.redo() }, icon('redo', 16));
  const histBtn = h('button', { class: 'mode-btn', type: 'button', title: 'Flat edit history' }, 'History');
  const elemBtn = h('button', { class: 'mode-btn', type: 'button', title: 'Things currently on the canvas' }, 'Elements');
  const modes = h('div', { class: 'mode-switch', role: 'tablist' }, histBtn, elemBtn);
  const buttons = h('div', { class: 'panel-buttons' }, undo, redo);
  root.append(modes, list, buttons);

  const setMode = (next) => {
    mode = next;
    histBtn.classList.toggle('active', mode === 'history');
    elemBtn.classList.toggle('active', mode === 'elements');
    histBtn.setAttribute('aria-selected', String(mode === 'history'));
    elemBtn.setAttribute('aria-selected', String(mode === 'elements'));
    list.setAttribute('aria-label', mode === 'history' ? 'History' : 'Elements');
    buttons.hidden = mode !== 'history';
    render();
  };
  histBtn.addEventListener('click', () => setMode('history'));
  elemBtn.addEventListener('click', () => setMode('elements'));

  const renderHistory = (doc) => {
    undo.disabled = !doc?.history.canUndo;
    redo.disabled = !doc?.history.canRedo;
    if (!doc) return;
    const flat = [];
    const walk = (node) => { flat.push(node); for (const child of node.children) walk(child); };
    walk(doc.history.tree());
    for (const node of flat) {
      list.append(h('div', {
        class: `history-row${node.current ? ' current' : ''}${node.future ? ' undone' : ''}${node.side ? ' side' : ''}`,
        role: 'treeitem',
        'aria-selected': String(node.current),
        style: { paddingLeft: `${8 + node.depth * 14}px` },
        title: node.meta?.kind === 'shape' ? 'Right-click to edit position and points' : (node.side ? 'Another branch of edits' : node.name),
        onClick: () => doc.history.goTo(node.id),
        onContextmenu: (e) => { if (node.meta?.kind === 'shape') { e.preventDefault(); editShape(ed, node.meta); } },
      }, node.name));
    }
    list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  };

  const renderElements = (doc) => {
    if (!doc) {
      list.append(h('div', { class: 'history-row empty' }, 'No document open'));
      return;
    }
    // Layers, top of the stack first — these are the things composited on screen.
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i];
      const sub = `${Math.round(l.opacity * 100)}%${l.visible ? '' : ' · hidden'}${l.blend !== 'source-over' ? ` · ${l.blend}` : ''}`;
      list.append(h('div', {
        class: `history-row element-row${i === doc.active ? ' current' : ''}${l.visible ? '' : ' undone'}`,
        role: 'treeitem',
        'aria-selected': String(i === doc.active),
        title: l.visible ? 'Layer on the canvas' : 'Hidden layer',
        onClick: () => doc.selectLayer(i),
      },
      h('span', { class: 'element-kind' }, 'Layer'),
      h('span', { class: 'element-name' }, l.name),
      h('span', { class: 'element-sub' }, sub)));
    }
    if (doc.selection) {
      const b = maskBounds(doc.selection);
      const label = b ? `${b.w}×${b.h} at ${b.x},${b.y}` : 'active';
      list.append(h('div', {
        class: 'history-row element-row',
        role: 'treeitem',
        title: 'The current selection outline',
      },
      h('span', { class: 'element-kind' }, 'Selection'),
      h('span', { class: 'element-name' }, 'Selection'),
      h('span', { class: 'element-sub' }, label)));
    }
    const shapes = [];
    const walk = (node) => {
      if (node.meta?.kind === 'shape' && !node.future && !node.side) shapes.push(node);
      for (const c of node.children) walk(c);
    };
    if (doc.history) walk(doc.history.tree());
    if (shapes.length) {
      list.append(h('div', {
        class: 'history-row empty',
        title: 'Right-click a shape in this list to edit its position and points. Left-click selects only the pixels that shape painted.',
      }, 'Right-click a shape to edit it'));
    }
    for (const node of shapes) {
      const m = node.meta;
      const label = `${m.shape} ${Math.round(Math.abs(m.x1 - m.x0))}×${Math.round(Math.abs(m.y1 - m.y0))}`;
      list.append(h('div', {
        class: 'history-row element-row',
        role: 'treeitem',
        title: 'Right-click to edit the position and points. Left-click selects only the pixels this shape painted.',
        onClick: () => floatShape(ed, m),
        onContextmenu: (e) => { e.preventDefault(); editShape(ed, m); },
      },
      h('span', { class: 'element-kind' }, 'Shape'),
      h('span', { class: 'element-name' }, node.name),
      h('span', { class: 'element-sub' }, `${label} · right-click to edit`)));
    }
    if (!doc.layers.length && !doc.selection && !shapes.length) {
      list.append(h('div', { class: 'history-row empty' }, 'Nothing on the canvas'));
    }
  };

  const render = () => {
    clear(list);
    const doc = ed.doc;
    if (mode === 'elements') renderElements(doc);
    else renderHistory(doc);
  };
  ed.on('doc', render);
  ed.on('doc:history', render);
  ed.on('doc:layers', render);
  ed.on('doc:selection', render);
  setMode('history');
}

// ---------------------------------------------------------------------- colours

const PALETTE = ['#000000', '#404040', '#808080', '#c0c0c0', '#ffffff', '#7f0000', '#ff0000', '#ff7f00', '#ffd400', '#ffff00', '#7fff00', '#00c800',
  '#007f3f', '#00ffff', '#007fff', '#0000ff', '#3f007f', '#7f00ff', '#ff00ff', '#ff007f', '#7f3f00', '#ffb27f', '#ffd7b5', '#a0522d'];

export function buildColorsPanel(root, ed) {
  const css = (c) => `rgba(${c.r},${c.g},${c.b},${c.a ?? 1})`;
  const prim = h('button', { class: 'swatch primary', type: 'button', title: 'Primary colour (click to change)', 'aria-label': 'Primary colour', onClick: () => colorDialog(ed, 'primary') }, h('span', { class: 'fill' }));
  const sec = h('button', { class: 'swatch secondary', type: 'button', title: 'Secondary colour (click to change)', 'aria-label': 'Secondary colour', onClick: () => colorDialog(ed, 'secondary') }, h('span', { class: 'fill' }));
  const swap = h('button', { class: 'icon-btn swap', type: 'button', title: 'Swap colours (X)', 'aria-label': 'Swap colours', onClick: () => ed.swapColors() }, icon('swap', 14));
  const reset = h('button', { class: 'icon-btn reset', type: 'button', title: 'Reset to black and white', 'aria-label': 'Reset colours', onClick: () => ed.resetColors() }, icon('reset', 14));

  const palette = h('div', { class: 'palette' }, PALETTE.map((hex) => {
    const b = h('button', { class: 'pal', type: 'button', title: `${hex} (left: primary, right: secondary)`, 'aria-label': hex, style: { background: hex } });
    const c = { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16), a: 1 };
    b.addEventListener('click', () => { ed.setPrimary(c); ed.noteRecentColor(c); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); ed.setSecondary(c); ed.noteRecentColor(c); });
    return b;
  }));

  const recentLabel = h('h3', { class: 'recent-label' }, 'Recent');
  const recent = h('div', { class: 'palette recent' });
  const renderRecent = () => {
    clear(recent);
    for (const c of ed.recentColors) {
      const hex = rgbToHex(c);
      const b = h('button', { class: 'pal', type: 'button', title: `${hex} (left: primary, right: secondary)`, 'aria-label': hex, style: { background: `rgba(${c.r},${c.g},${c.b},${c.a})` } });
      b.addEventListener('click', () => ed.setPrimary(c));
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); ed.setSecondary(c); });
      recent.append(b);
    }
    recentLabel.hidden = recent.hidden = ed.recentColors.length === 0;
  };
  ed.on('recentColors', renderRecent);
  renderRecent();

  root.append(h('h3', null, 'Colors'), h('div', { class: 'swatches' }, sec, prim, swap, reset), palette, recentLabel, recent);
  const sync = () => {
    prim.firstChild.style.background = css(ed.primary);
    sec.firstChild.style.background = css(ed.secondary);
    prim.title = `Primary colour ${rgbToHex(ed.primary)}`;
    sec.title = `Secondary colour ${rgbToHex(ed.secondary)}`;
  };
  ed.on('colors', sync);
  sync();
}

/** Experimental WebGPU switch. Canvas 2D is the renderer unless this is on. */
export function buildRendererToggle(root, ed, view) {
  const box = h('input', { type: 'checkbox', 'aria-label': 'WebGPU, experimental' });
  const note = h('span', { class: 'renderer-note' });
  const sync = () => {
    const on = view.renderer === 'webgpu';
    box.checked = on;
    note.textContent = on
      ? 'Experimental. On. Turn off if strokes break into cubes.'
      : 'Experimental. Off. Canvas 2D is drawing.';
  };
  box.addEventListener('change', () => { view.useRenderer(box.checked ? 'webgpu' : 'canvas'); });
  ed.on('renderer', sync);
  root.append(h('div', { class: 'renderer-row' },
    h('label', {
      class: 'renderer-toggle',
      title: 'Experimental. Same as View → WebGPU. Canvas 2D draws the same picture.',
    }, box, h('span', null, 'WebGPU')),
    note));
  sync();
}

// ---------------------------------------------------------------------- status bar

export function buildStatusbar(root, ed, view) {
  const hint = h('span', { class: 'st-hint' });
  const pos = h('span', { class: 'st-item', title: 'Pointer position' });
  const sel = h('span', { class: 'st-item', title: 'Selection size' });
  const size = h('span', { class: 'st-item', title: 'Image size' });
  const zoomOut = h('button', { class: 'icon-btn', type: 'button', title: 'Zoom out', 'aria-label': 'Zoom out', onClick: () => view.zoomAt(1 / 1.25, view.width / 2, view.height / 2) }, '−');
  const zoomIn = h('button', { class: 'icon-btn', type: 'button', title: 'Zoom in', 'aria-label': 'Zoom in', onClick: () => view.zoomAt(1.25, view.width / 2, view.height / 2) }, '+');
  const zoom = h('button', { class: 'st-zoom', type: 'button', title: 'Click for best fit', onClick: () => view.fit() });
  const release = h('button', {
    class: 'st-release', type: 'button', title: 'Drop the selection (Ctrl+D)',
    onClick: () => ed.doc?.deselect(),
  }, 'release selection');
  root.append(hint, h('span', { class: 'opt-spacer' }), pos, sel, release, size, zoomOut, zoom, zoomIn);

  const HINTS = {
    'rect-select': 'Drag to select. Ctrl adds, Alt subtracts, Shift makes a square.',
    'ellipse-select': 'Drag to select. Ctrl adds, Alt subtracts, Shift makes a circle.',
    lasso: 'Drag to draw a free-form selection.',
    wand: 'Click to select similar colours.',
    'move-pixels': 'Drag inside to move. Corners scale. The border is only the outline. The rotate icon turns it, and so does Angle. Enter, click off, or a menu sets it down. Esc puts it back.',
    'move-selection': 'Drag inside to move the outline. Corners scale it. The rotate icon turns it. Enter or right-click sets it down. Esc puts it back.',
    'poly-fill': 'Click a face on the model to fill that polygon. Shift, or Fill: Object, fills the whole object. Symmetry paints the other side.',
    path: 'Click to drop points on the canvas or the model. Enter strokes them with the brush. Right-click removes the last point. Esc clears.',
    zoom: 'Click to zoom in, right-click to zoom out, drag a box to zoom to it.',
    pan: 'Drag to pan. You can also hold Space with any tool.',
    bucket: 'Click to fill. Right-click fills with the secondary colour.',
    gradient: 'Drag from start to end. Right-drag reverses the colours. Blend can fade to transparent.',
    brush: 'Drag to paint. Right button uses the secondary colour. [ and ] change size.',
    pencil: 'Hard 1px. Mirror reflects across the canvas (or selection) centre. Repeat X/Y + Copies stamps the stroke on a grid — set the interval to your tile size.',
    eraser: 'Drag to erase to transparency.',
    clone: 'Ctrl+click to choose a source, then drag to paint from it.',
    picker: 'Click to pick a colour. Right-click sets the secondary colour.',
    line: 'Drag a line, then drag the handles to bend it into a curve. Enter or right-click sets it down. Shift snaps the first drag to 15°.',
    rect: 'Drag a box. It stays floating: inside moves, a corner scales, the rotate icon turns it. Click off, Enter, Escape, another tool, or a menu sets it down.',
    roundrect: 'Drag a rounded box. It stays floating until you click off, press Enter or Escape, or leave the tool.',
    ellipse: 'Drag an ellipse. It stays floating: inside moves, a corner scales, the rotate icon turns it. Click off, Enter, Escape, another tool, or a menu sets it down. Shift makes a circle.',
    text: 'Click to start. Drag the bar to move, a corner to resize, the icon to turn. Enter, click off, Escape, or another tool sets it down.',
  };

  // Bounds per selection mask, computed once (a full mask scan) instead of on every overlay event.
  const boundsOf = new WeakMap();
  const selBounds = (m) => { if (!boundsOf.has(m)) boundsOf.set(m, maskBounds(m)); return boundsOf.get(m); };
  const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
  const update = () => {
    const doc = ed.doc;
    setText(hint, ed.surfaceMode === 'nodes'
      ? 'Node editor: Shift+A adds a node, drag sockets to link, M mutes, Ctrl+G groups, Tab enters a group. Apply writes the composite onto the layer.'
      : (HINTS[ed.tool.id] ?? ''));
    setText(size, doc ? `${doc.width} × ${doc.height}` : '');
    const off = ed.marchOffset;
    const b = doc?.selection && selBounds(doc.selection);
    const live = b && off?.to ? off.to : b;
    setText(sel, live ? `Selection ${live.w} × ${live.h}` : '');
    release.disabled = !doc?.selection;
    setText(zoom, doc ? `${Math.round(view.zoom * (view.zoom < 0.1 ? 1000 : 100)) / (view.zoom < 0.1 ? 10 : 1)}%` : '');
    zoomIn.disabled = zoomOut.disabled = zoom.disabled = !doc;
  };
  ed.on('cursor', (x, y) => setText(pos, x == null || !ed.doc ? '' : `${Math.floor(x)}, ${Math.floor(y)}`));
  for (const ev of ['doc', 'tool', 'view', 'doc:selection', 'doc:size', 'surface']) ed.on(ev, update);
  ed.on('overlay', raf(update)); // per pointer sample during a drag: once a frame is plenty
  update();
}
