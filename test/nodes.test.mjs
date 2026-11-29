import assert from 'node:assert/strict';
import test from 'node:test';
import { Editor } from '../src/js/ui/editor.js';
import { Doc } from '../src/js/doc/document.js';
import { compileFormula, evalFormula, formulaEnv, formulaVarNames, parseFormula } from '../src/js/nodes/formula.js';
import { ensureGraph, installWater, linkSockets, groupNodes, graphForSave, addNode, setParam, unlinkSockets } from '../src/js/nodes/graph.js';
import { evaluateGraph, graphFrames, makeContext, primaryOutput, summarize } from '../src/js/nodes/eval.js';
import { executeLine } from '../src/js/nodes/script.js';
import { encodeJob, decodeJob } from '../src/js/core/job.js';
import { extractCommands, ollamaEndpoint, runCommands, taskPrompt, checkModelName, agentReadout, formatAgentDebug } from '../src/js/nodes/agent.js';
import { socketsOf } from '../src/js/nodes/types.js';

test('latex formulas compile and evaluate', () => {
  const env = formulaEnv({ u: 1, v: 0, x: 0, y: 0, r: 0, g: 0, b: 0, a: 1, A: 0, B: 0, C: 0, t: 0, W: 1, H: 1 });
  const run = (src, extra) => evalFormula(compileFormula(src), formulaEnv({ ...env, ...extra }));
  assert.equal(run('\\frac{u}{2}'), 0.5);
  assert.ok(Math.abs(run('\\sin(u \\cdot \\pi)') - Math.sin(Math.PI)) < 1e-9);
  assert.equal(run('u^2+v^2', { u: 3, v: 4 }), 25);
  assert.equal(run('2u'), 2);
  assert.ok(Math.abs(run('sin(u)', { u: Math.PI / 2 }) - 1) < 1e-9);
  assert.equal(parseFormula('\\min{1}{2}').op, 'min');
});

test('the default graph is a checker, not a flat colour', () => {
  const doc = new Doc(32, 16);
  const g = ensureGraph(doc);
  const { values } = evaluateGraph(g, makeContext(doc, 32, 16));
  const comp = g.nodes.find((n) => n.type === 'composite');
  const summary = summarize(primaryOutput(values, comp), 32, 16, [[0.05, 0.05], [0.2, 0.05]]);
  assert.ok(Math.abs(summary.samples[0].r - summary.samples[1].r) > 0.2);
});

test('a formula node follows u and v', () => {
  const ed = new Editor();
  executeLine(ed, { cmd: 'new', width: 8, height: 4, name: 'F' });
  executeLine(ed, { cmd: 'add', type: 'formula', id: 'fx', params: { latex: 'u' } });
  executeLine(ed, { cmd: 'link', from: 'fx', out: 'value', to: 'comp', in: 'image' });
  const out = executeLine(ed, { cmd: 'eval', node: 'comp', sample: [[0.1, 0.5], [0.9, 0.5]] });
  assert.equal(out.ok, true, out.error);
  assert.ok(out.samples[1].r > out.samples[0].r);
});

test('mute passes the first input through and delete can reconnect', () => {
  const ed = new Editor();
  executeLine(ed, { cmd: 'new', width: 4, height: 4 });
  executeLine(ed, { cmd: 'add', type: 'value', id: 'src', params: { value: 0.25 } });
  executeLine(ed, { cmd: 'add', type: 'math', id: 'add', params: { op: 'add' } });
  executeLine(ed, { cmd: 'link', from: 'src', out: 'value', to: 'add', in: 'a' });
  executeLine(ed, { cmd: 'link', from: 'add', out: 'value', to: 'view', in: 'image' });
  executeLine(ed, { cmd: 'mute', id: 'add', muted: true });
  let out = executeLine(ed, { cmd: 'eval', node: 'view', sample: [[0.5, 0.5]] });
  assert.ok(Math.abs(out.samples[0].r - 0.25) < 0.02, JSON.stringify(out));
  executeLine(ed, { cmd: 'delete', id: 'add', reconnect: true });
  const graph = executeLine(ed, { cmd: 'graph' });
  assert.ok(graph.links.some((l) => l.from === 'src' && l.to === 'view'));
  out = executeLine(ed, { cmd: 'eval', node: 'view', sample: [[0.5, 0.5]] });
  assert.ok(Math.abs(out.samples[0].r - 0.25) < 0.02);
});

test('grouping a math node keeps the value flowing', () => {
  const doc = new Doc(4, 4);
  const g = ensureGraph(doc);
  const src = g.nodes.find((n) => n.id === 'chk');
  // Replace the default checker path with an explicit value so the group is easy to read.
  const ed = new Editor();
  ed.addDoc(doc);
  executeLine(ed, { cmd: 'add', type: 'value', id: 'src', params: { value: 0.4 } });
  executeLine(ed, { cmd: 'add', type: 'math', id: 'plus', params: { op: 'add' } });
  executeLine(ed, { cmd: 'link', from: 'src', out: 'value', to: 'plus', in: 'a' });
  executeLine(ed, { cmd: 'link', from: 'plus', out: 'value', to: 'comp', in: 'image' });
  const grouped = groupNodes(g, ['plus']);
  assert.equal(grouped.type, 'group');
  assert.ok(grouped && src);
  const { values, errors } = evaluateGraph(g, makeContext(doc, 4, 4));
  assert.equal(errors.length, 0, JSON.stringify(errors));
  const summary = summarize(primaryOutput(values, g.nodes.find((n) => n.id === 'comp')), 4, 4);
  assert.ok(Math.abs(summary.mean.r - 0.4) < 0.02, JSON.stringify(summary.mean));
});

test('apply writes the composite and undo restores the layer', () => {
  const ed = new Editor();
  executeLine(ed, { cmd: 'new', width: 6, height: 4, name: 'Apply' });
  executeLine(ed, { cmd: 'add', type: 'rgb', id: 'red', params: { color: { r: 1, g: 0, b: 0, a: 1 } } });
  executeLine(ed, { cmd: 'link', from: 'red', out: 'color', to: 'comp', in: 'image' });
  const applied = executeLine(ed, { cmd: 'apply', node: 'comp' });
  assert.equal(applied.ok, true, applied.error);
  const px = ed.doc.layer.img.data;
  assert.ok(px[0] > 200 && px[1] < 20);
  ed.doc.undo();
  assert.equal(ed.doc.layer.img.data[0], 0);
});

test('a cycle is refused and help describes the pipe', () => {
  const ed = new Editor();
  executeLine(ed, { cmd: 'new', width: 2, height: 2 });
  executeLine(ed, { cmd: 'add', type: 'math', id: 'a' });
  executeLine(ed, { cmd: 'add', type: 'math', id: 'b' });
  executeLine(ed, { cmd: 'link', from: 'a', out: 'value', to: 'b', in: 'a' });
  const cyc = executeLine(ed, { cmd: 'link', from: 'b', out: 'value', to: 'a', in: 'a' });
  assert.equal(cyc.ok, false);
  const help = executeLine(ed, { cmd: 'help' });
  assert.match(help.pipe, /--script/);
  assert.ok(help.commands.formula);
});

test('a job keeps the node graph', async () => {
  const doc = new Doc(4, 4, { name: 'Job' });
  const g = ensureGraph(doc);
  linkSockets(g, 'chk', 'color', 'comp', 'image');
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
  const bytes = encodeJob({
    id: 'n-1', name: 'Job', width: 4, height: 4, active: 0, savepoint: 't',
    layers: [{ id: 1, name: 'Background', png }],
    nodeGraph: graphForSave(g),
  });
  const job = await decodeJob(bytes);
  assert.equal(job.nodeGraph.nodes.some((n) => n.type === 'formula' || n.type === 'checker'), true);
  assert.ok(job.nodeGraph.links.length >= 1);
});

test('a model completion becomes commands, and thinking text is ignored', () => {
  const text = [
    '<think>link the checker first</think>',
    'Here you go:',
    '```',
    '{"cmd":"delete","id":"chk"}',
    '{"cmd":"add","type":"wave","id":"wv"}',
    '```',
    'done',
  ].join('\n');
  const cmds = extractCommands(text);
  assert.equal(cmds.length, 2);
  assert.equal(cmds[0].id, 'chk');
  assert.deepEqual(extractCommands('[{"cmd":"apply"},{"cmd":"info"}]').map((c) => c.cmd), ['apply', 'info']);
  assert.equal(extractCommands('no json here').length, 0);
  const ed = new Editor();
  ed.addDoc(new Doc(8, 8));
  const results = runCommands(ed, [{ cmd: 'add', type: 'rgb', id: 'red', params: { r: 1, g: 0, b: 0, a: 1 } }]);
  assert.equal(results[0].ok, true);
  assert.ok(ed.doc.nodeGraph.nodes.some((n) => n.id === 'red'));
  assert.match(taskPrompt('red waves', ed.doc), /red waves/);
  assert.match(taskPrompt('red waves', ed.doc), /"id":"comp"/);
  assert.match(taskPrompt('red waves', ed.doc), /"in":\["image"\]/);
  assert.equal(checkModelName('qwen2.5-coder:7b'), 'qwen2.5-coder:7b');
  assert.throws(() => checkModelName(''));
  assert.equal(ollamaEndpoint('http://127.0.0.1:11434'), 'http://127.0.0.1:11434/api/generate');
  assert.throws(() => ollamaEndpoint('http://example.com/api'));
});

test('gradient colours follow two vectors, and booleans combine pictures', () => {
  const ed = new Editor();
  executeLine(ed, { cmd: 'new', width: 8, height: 4, name: 'G' });
  executeLine(ed, { cmd: 'add', type: 'rgb', id: 'black', params: { color: { r: 0, g: 0, b: 0, a: 1 } } });
  executeLine(ed, { cmd: 'add', type: 'rgb', id: 'red', params: { color: { r: 1, g: 0, b: 0, a: 1 } } });
  executeLine(ed, { cmd: 'add', type: 'gradient', id: 'grad' });
  executeLine(ed, { cmd: 'link', from: 'black', out: 'color', to: 'grad', in: 'color1' });
  executeLine(ed, { cmd: 'link', from: 'red', out: 'color', to: 'grad', in: 'color2' });
  let out = executeLine(ed, { cmd: 'eval', node: 'grad', sample: [[0.05, 0.5], [0.95, 0.5]] });
  assert.equal(out.ok, true, out.error);
  assert.ok(out.samples[1].r > out.samples[0].r + 0.5, JSON.stringify(out.samples));
  executeLine(ed, { cmd: 'add', type: 'combinexyz', id: 's', params: { x: 1, y: 0.5, z: 0 } });
  executeLine(ed, { cmd: 'add', type: 'combinexyz', id: 'e', params: { x: 0, y: 0.5, z: 0 } });
  executeLine(ed, { cmd: 'link', from: 's', out: 'vector', to: 'grad', in: 'start' });
  executeLine(ed, { cmd: 'link', from: 'e', out: 'vector', to: 'grad', in: 'end' });
  out = executeLine(ed, { cmd: 'eval', node: 'grad', sample: [[0.05, 0.5], [0.95, 0.5]] });
  assert.ok(out.samples[0].r > out.samples[1].r + 0.5, JSON.stringify(out.samples));

  executeLine(ed, { cmd: 'add', type: 'rgb', id: 'green', params: { color: { r: 0, g: 1, b: 0, a: 1 } } });
  executeLine(ed, { cmd: 'add', type: 'add', id: 'sum' });
  executeLine(ed, { cmd: 'link', from: 'red', out: 'color', to: 'sum', in: 'a' });
  executeLine(ed, { cmd: 'link', from: 'green', out: 'color', to: 'sum', in: 'b' });
  out = executeLine(ed, { cmd: 'eval', node: 'sum', sample: [[0.5, 0.5]] });
  assert.ok(out.samples[0].r > 0.9 && out.samples[0].g > 0.9, JSON.stringify(out.samples));

  executeLine(ed, { cmd: 'add', type: 'sub', id: 'diff' });
  executeLine(ed, { cmd: 'link', from: 'sum', out: 'color', to: 'diff', in: 'a' });
  executeLine(ed, { cmd: 'link', from: 'red', out: 'color', to: 'diff', in: 'b' });
  out = executeLine(ed, { cmd: 'eval', node: 'diff', sample: [[0.5, 0.5]] });
  assert.ok(out.samples[0].r < 0.05 && out.samples[0].g > 0.9, JSON.stringify(out.samples));

  executeLine(ed, { cmd: 'add', type: 'xor', id: 'xx' });
  executeLine(ed, { cmd: 'link', from: 'red', out: 'color', to: 'xx', in: 'a' });
  executeLine(ed, { cmd: 'link', from: 'green', out: 'color', to: 'xx', in: 'b' });
  out = executeLine(ed, { cmd: 'eval', node: 'xx', sample: [[0.5, 0.5]] });
  assert.ok(Math.abs(out.samples[0].r - 1) < 0.05 && Math.abs(out.samples[0].g - 1) < 0.05);

  executeLine(ed, { cmd: 'add', type: 'intersect', id: 'both' });
  executeLine(ed, { cmd: 'add', type: 'rgb', id: 'half', params: { color: { r: 0.5, g: 1, b: 0, a: 1 } } });
  executeLine(ed, { cmd: 'link', from: 'red', out: 'color', to: 'both', in: 'a' });
  executeLine(ed, { cmd: 'link', from: 'half', out: 'color', to: 'both', in: 'b' });
  out = executeLine(ed, { cmd: 'eval', node: 'both', sample: [[0.5, 0.5]] });
  assert.ok(Math.abs(out.samples[0].r - 0.5) < 0.05 && out.samples[0].g < 0.05, JSON.stringify(out.samples));
});

test('shapes cover their interior and a formula can count pixels', () => {
  const ed = new Editor();
  executeLine(ed, { cmd: 'new', width: 32, height: 32, name: 'S' });
  for (const type of ['circle', 'oval', 'triangle', 'ngon', 'line', 'curve']) {
    executeLine(ed, { cmd: 'add', type, id: type, params: type === 'curve' ? { width: 0.3 } : undefined });
    const out = executeLine(ed, { cmd: 'eval', node: type, sample: [[0.5, 0.5], [0.02, 0.02]] });
    assert.equal(out.ok, true, out.error);
    assert.ok(out.samples[0].a > 0.5, `${type} centre ${JSON.stringify(out.samples[0])}`);
    assert.ok(out.samples[1].a < 0.2, `${type} corner ${JSON.stringify(out.samples[1])}`);
  }
  executeLine(ed, { cmd: 'add', type: 'formula', id: 'px', params: { latex: 'u', pixels: true } });
  const out = executeLine(ed, { cmd: 'eval', node: 'px', sample: [[0.02, 0.5], [0.9, 0.5]] });
  assert.ok(out.samples[1].r > 10, JSON.stringify(out.samples));
  assert.ok(out.samples[0].r < 2, JSON.stringify(out.samples));
});

test('the agent readout names the model, the token rate, and the harness', () => {
  const text = agentReadout({ model: 'bonsai', token: 'add', tokens: 12, tps: 9.13, commands: 2, source: 'Ollama' });
  assert.equal(text, '[agent: bonsai [12 add][9.1 tok/s] [2 commands]]\n[Ollama]');
});

test('a reply can hold several commands on one line, and a cut-off tail is kept', () => {
  const oneLine = '{"cmd":"add","type":"rgb","id":"a"} {"cmd":"link","source":"a","output":"image","target":"comp","input":"picture"}';
  const cmds = extractCommands(oneLine);
  assert.equal(cmds.length, 2);
  assert.equal(cmds[1].cmd, 'link');
  assert.equal(cmds[1].from, 'a');
  assert.equal(cmds[1].to, 'comp');
  assert.equal(cmds[1].out, 'image');
  assert.deepEqual(extractCommands('{"commands":[{"cmd":"apply"},{"cmd":"info"}]}').map((c) => c.cmd), ['apply', 'info']);
  assert.deepEqual(extractCommands('{"cmd":"apply"}\n{"cmd":"add","type":"rgb"').map((c) => c.cmd), ['apply']);
  assert.deepEqual(extractCommands('{"cmd":"apply",}').map((c) => c.cmd), ['apply']);
  const ed = new Editor();
  executeLine(ed, { cmd: 'new', width: 4, height: 4 });
  executeLine(ed, { cmd: 'add', type: 'rgb', id: 'red' });
  const linked = executeLine(ed, { cmd: 'link', from: 'red', output: 'image', to: 'comp', input: 'picture' });
  assert.equal(linked.ok, true, linked.error);
  assert.equal(linked.link.out, 'color');
  assert.equal(linked.link.in, 'image');
  const debug = formatAgentDebug({ model: 'bonsai', output: oneLine, commands: cmds, doneReason: 'length', prompt: 'task' });
  assert.match(debug, /stop: length/);
  assert.match(debug, /raw output/);
  assert.match(debug, /"id":"a"/);
});

function edgeGap(img) {
  const w = img.width, h = img.height;
  const at = (x, y) => img.data[(y * w + x) * 4];
  let seam = 0, near = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    seam += Math.abs(at(0, y) - at(w - 1, y));
    near += Math.abs(at(0, y) - at(1, y));
    seam += Math.abs(at(y % w, 0) - at(y % w, h - 1));
    near += Math.abs(at(y % w, 0) - at(y % w, 1));
    n += 2;
  }
  return { seam: seam / n, near: near / n };
}

test('tiled noise meets its own edges, and a photo seam can be closed', () => {
  const doc = new Doc(32, 32);
  const noise = { id: 'n', type: 'noise', x: 0, y: 0, params: { scale: 4, detail: 3, seed: 2, tile: true } };
  let ev = evaluateGraph({ nodes: [noise], links: [] }, makeContext(doc, 32, 32));
  assert.equal(ev.errors.length, 0, JSON.stringify(ev.errors));
  const gap = edgeGap(ev.values.get('n').color);
  assert.ok(gap.near > 0.001, JSON.stringify(gap));
  assert.ok(gap.seam < gap.near * 2.5 + 0.02, JSON.stringify(gap));

  const open = { id: 'o', type: 'noise', x: 0, y: 0, params: { scale: 4.7, detail: 4, seed: 1, tile: false } };
  const sea = { id: 's', type: 'seamless', x: 0, y: 0, params: { margin: 0.25 } };
  ev = evaluateGraph({
    nodes: [open, sea],
    links: [{ id: 'l', from: 'o', out: 'color', to: 's', in: 'image' }],
  }, makeContext(doc, 32, 32));
  assert.equal(ev.errors.length, 0, JSON.stringify(ev.errors));
  const raw = edgeGap(ev.values.get('o').color);
  const closed = edgeGap(ev.values.get('s').image);
  assert.ok(closed.seam < raw.seam, JSON.stringify({ raw, closed }));
  assert.ok(closed.seam < closed.near * 2.5 + 0.02, JSON.stringify(closed));

  const tile = { id: 't', type: 'tile', x: 0, y: 0, params: { repeat: 2, offset: 0 } };
  ev = evaluateGraph({ nodes: [tile], links: [] }, makeContext(doc, 32, 32));
  const uv = ev.values.get('t').vector;
  const left = uv.data[0];
  const mid = uv.data[((16 * 32) + 0) * 4];
  assert.ok(left < 0.1 && mid < 0.15, JSON.stringify({ left, mid }));
});

test('water distortion repeats and stays centered on 0.5', () => {
  const doc = new Doc(32, 32);
  const g = ensureGraph(doc);
  const water = installWater(g);
  assert.equal(water.type, 'water');
  assert.equal(g.nodes.some((n) => n.type === 'checker'), false);
  assert.equal(g.undo.length, 1);
  const comp = g.nodes.find((n) => n.id === 'comp');
  const distortView = g.nodes.find((n) => n.label === 'Distortion');
  assert.ok(distortView);
  const ev = evaluateGraph(g, makeContext(doc, 32, 32));
  assert.equal(ev.errors.length, 0, JSON.stringify(ev.errors));
  const gap = edgeGap(ev.values.get(comp.id).image);
  assert.ok(gap.seam < gap.near * 2.5 + 0.03, JSON.stringify(gap));
  const distort = ev.values.get(distortView.id).image;
  let sum = 0, n = 0;
  for (let i = 0; i < distort.data.length; i += 4) {
    sum += distort.data[i] + distort.data[i + 1];
    n += 2;
  }
  const mean = sum / n;
  assert.ok(mean > 0.35 && mean < 0.65, mean);
  const normal = ev.values.get(water.id).normal;
  let z = 0;
  for (let i = 0; i < normal.data.length; i += 4) z += normal.data[i + 2];
  assert.ok(z / (normal.data.length / 4) > 0.5);

  const used = new Doc(8, 8);
  const busy = ensureGraph(used);
  addNode(busy, 'rgb', { id: 'red' });
  const kept = busy.links.filter((l) => l.to === 'comp' && l.in === 'image').map((l) => l.from);
  installWater(busy);
  const after = busy.links.filter((l) => l.to === 'comp' && l.in === 'image').map((l) => l.from);
  assert.deepEqual(after, kept);
  assert.equal(busy.nodes.filter((n) => n.type === 'water').length, 1);
});

test('plain math, extra inputs, colour output, and multiply modes', () => {
  const env = formulaEnv({ u: 0, v: 0, x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, a: 1, A: 0, B: 0, C: 0, t: 0, W: 1, H: 1, k: 3 });
  assert.equal(evalFormula(compileFormula('2 + 3 * 4'), env), 14);
  assert.equal(evalFormula(compileFormula('(2 + 3) * 4'), env), 20);
  assert.equal(evalFormula(compileFormula('k * 2', { names: ['k'] }), env), 6);
  assert.deepEqual(formulaVarNames('k, n, u'), ['k', 'n']);

  const doc = new Doc(4, 4);
  const g = ensureGraph(doc);
  const fx = addNode(g, 'formula', { id: 'fx', params: { latex: '1; 0; 0.5; 0.25', vars: 'k' } });
  assert.ok(socketsOf(fx).inputs.some((s) => s.id === 'k'));
  addNode(g, 'value', { id: 'src', params: { value: 0.5 } });
  linkSockets(g, 'src', 'value', 'fx', 'k');
  setParam(g, 'fx', 'vars', '');
  assert.equal(g.links.some((l) => l.to === 'fx' && l.in === 'k'), false);
  setParam(g, 'fx', 'vars', 'k');
  linkSockets(g, 'src', 'value', 'fx', 'k');
  const named = executeLine(new Editor(), { cmd: 'formula', id: 'fx', latex: '2 + 3 * 4' });
  // no document yet on that editor
  assert.equal(named.ok, false);

  const ed = new Editor();
  ed.addDoc(doc);
  const set = executeLine(ed, { cmd: 'formula', id: 'fx', latex: '1; 0; 0.5; 0.25', names: ['k'] });
  assert.equal(set.ok, true, set.error);
  let ev = evaluateGraph(g, makeContext(doc, 4, 4));
  assert.equal(ev.errors.length, 0, JSON.stringify(ev.errors));
  const color = ev.values.get('fx').color.data;
  assert.ok(Math.abs(color[0] - 1) < 1e-6 && Math.abs(color[2] - 0.5) < 1e-6 && Math.abs(color[3] - 0.25) < 1e-6, [...color.slice(0, 4)]);
  assert.ok(Math.abs(ev.values.get('fx').alpha.data[0] - 0.25) < 1e-6);

  const math = addNode(g, 'math', { id: 'sum', params: { op: 'add' } });
  linkSockets(g, 'src', 'value', 'sum', 'a');
  addNode(g, 'value', { id: 'b', params: { value: 0.25 } });
  linkSockets(g, 'b', 'value', 'sum', 'b');
  ev = evaluateGraph(g, makeContext(doc, 4, 4));
  const bag = ev.values.get(math.id);
  assert.ok(Math.abs(bag.value.v - 0.75) < 1e-6);
  assert.ok(Math.abs(bag.color.r - 0.75) < 1e-6 && Math.abs(bag.alpha.v - 0.75) < 1e-6);

  const nodes = [
    { id: 'ca', type: 'rgb', x: 0, y: 0, params: { color: { r: 1, g: 0.5, b: 0, a: 0.4 } } },
    { id: 'cb', type: 'rgb', x: 0, y: 0, params: { color: { r: 0.5, g: 1, b: 0, a: 0.25 } } },
    { id: 'mul', type: 'multiply', x: 0, y: 0, params: { mode: 'alpha' } },
  ];
  const links = [
    { id: 'l1', from: 'ca', out: 'color', to: 'mul', in: 'a' },
    { id: 'l2', from: 'cb', out: 'color', to: 'mul', in: 'b' },
  ];
  ev = evaluateGraph({ nodes, links }, makeContext(doc, 2, 2));
  let px = ev.values.get('mul').color.data;
  assert.ok(Math.abs(px[0] - 0.25) < 1e-5 && Math.abs(px[1] - 0.125) < 1e-5 && Math.abs(px[3] - 0.25) < 1e-5, [...px.slice(0, 4)]);
  nodes[2] = { ...nodes[2], params: { mode: 'rgb' } };
  ev = evaluateGraph({ nodes, links }, makeContext(doc, 2, 2));
  px = ev.values.get('mul').color.data;
  assert.ok(Math.abs(px[0] - 0.5) < 1e-5 && Math.abs(px[3] - 0.4) < 1e-5, [...px.slice(0, 4)]);
  nodes[2] = { ...nodes[2], params: { mode: 'vector' } };
  ev = evaluateGraph({ nodes, links }, makeContext(doc, 2, 2));
  assert.ok(Math.abs(ev.values.get('mul').color.data[3] - 1) < 1e-5);
  unlinkSockets(g, 'src', 'value', 'fx', 'k');
  assert.equal(g.links.some((l) => l.to === 'fx' && l.in === 'k'), false);
});

test('stripes, dither, bit depth, absolute coordinates, and animation frames', () => {
  const doc = new Doc(8, 8);
  const g = ensureGraph(doc);
  addNode(g, 'stripes', { id: 'st', params: { scale: 2 } });
  addNode(g, 'dots', { id: 'dt', params: { scale: 2, radius: 0.32 } });
  addNode(g, 'hexgrid', { id: 'hx' });
  addNode(g, 'gencolor', { id: 'gc' });
  addNode(g, 'rgb', { id: 'src', params: { color: { r: 0.5, g: 0.5, b: 0.5, a: 1 } } });
  addNode(g, 'bitdepth', { id: 'bd', params: { preset: 'rgb565' } });
  addNode(g, 'dither', { id: 'di', params: { preset: 'bw' } });
  addNode(g, 'curves', { id: 'cv', params: { curve: '0,0 0.5,1 1,0' } });
  linkSockets(g, 'src', 'color', 'bd', 'image');
  linkSockets(g, 'src', 'color', 'di', 'image');
  linkSockets(g, 'src', 'color', 'cv', 'color');
  addNode(g, 'texcoord', { id: 'uv' });
  addNode(g, 'glitch', { id: 'gl', params: { amount: 0, split: 4, seed: 1 } });
  linkSockets(g, 'st', 'color', 'gl', 'image');
  const ev = evaluateGraph(g, makeContext(doc, 8, 8));
  assert.equal(ev.errors.length, 0, JSON.stringify(ev.errors));
  const st = ev.values.get('st').color.data;
  assert.ok(st[0] < st[4 * 4], `${st[0]} ${st[4 * 4]}`);
  const dt = ev.values.get('dt').color.data;
  assert.ok(dt[(2 * 8 + 2) * 4] > dt[0], `${dt[(2 * 8 + 2) * 4]} ${dt[0]}`);
  assert.equal(ev.values.get('hx').color.kind, 'image');
  const gc = ev.values.get('gc').color.data;
  const far = 7 * 4;
  assert.ok(Math.abs(gc[0] - gc[far]) + Math.abs(gc[1] - gc[far + 1]) + Math.abs(gc[2] - gc[far + 2]) > 0.05);
  const q = Math.round(0.5 * 31) / 31;
  const qg = Math.round(0.5 * 63) / 63;
  const baked = ev.values.get('bd').image.data;
  assert.ok(Math.abs(baked[0] - q) < 1e-5 && Math.abs(baked[1] - qg) < 1e-5, [...baked.slice(0, 3)]);
  let lo = 1, hi = 0;
  const dither = ev.values.get('di').image.data;
  for (let i = 0; i < dither.length; i += 4) { lo = Math.min(lo, dither[i]); hi = Math.max(hi, dither[i]); }
  assert.ok(lo < 0.2 && hi > 0.8, `${lo} ${hi}`);
  const curved = ev.values.get('cv').color;
  assert.ok(Math.abs(curved.r - 1) < 1e-4, curved.r);
  assert.ok(Math.abs(ev.values.get('uv').x.data[0] - 0.5) < 1e-4);
  assert.ok(Math.abs(ev.values.get('uv').y.data[0] - 0.5) < 1e-4);
  assert.equal(ev.values.get('uv').z.v, 0);
  const gl = ev.values.get('gl').image.data;
  let moved = false;
  for (let i = 0; i < st.length; i += 4) if (Math.abs(gl[i] - st[i]) > 0.05) { moved = true; break; }
  assert.equal(moved, true);

  addNode(g, 'formula', { id: 'fx', params: { latex: 't' } });
  linkSockets(g, 'fx', 'value', 'comp', 'image');
  addNode(g, 'time', { id: 'tm', params: { speed: 40 } });
  const frames = graphFrames(doc, { frames: 3, fps: 2 });
  assert.equal(frames.frames, 3);
  assert.equal(frames.fps, 2);
  assert.equal(frames.speed, 40);
  assert.ok(frames.images[0].data[0] < 5, frames.images[0].data[0]);
  assert.ok(frames.images[2].data[0] > 200, frames.images[2].data[0]);
});
