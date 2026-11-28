// Which renderer draws the main 2D view. Pure functions so the choice is testable in node.
//
// Canvas 2D is the default. WebGPU is experimental: Chromium's Vulkan canvas tiles strokes,
// so it never starts on. Ask for it explicitly:
//   - URL query      ?renderer=webgpu   asks for WebGPU; ?renderer=canvas forces Canvas 2D
//   - localStorage   stratum.renderer = 'webgpu' | 'canvas'
//   - Electron       --canvas or STRATUM_RENDERER=canvas forces Canvas 2D and skips the GPU switches.
// Anything missing (no navigator.gpu, no adapter, device creation fails, document larger than the
// GPU allows, device lost later) stays on Canvas 2D.

export const RENDERERS = ['canvas', 'webgpu'];
export const STORAGE_KEY = 'stratum.renderer';

/** The renderer the user asked for. URL beats storage. Default is Canvas 2D. */
export function requestedRenderer({ search = '', storage = null } = {}) {
  let q = null;
  try { q = new URLSearchParams(search).get('renderer'); } catch { q = null; }
  if (RENDERERS.includes(q)) return q;
  let saved = null;
  try { saved = storage?.getItem?.(STORAGE_KEY) ?? null; } catch { saved = null; }
  return RENDERERS.includes(saved) ? saved : 'canvas';
}

/**
 * Final choice once we know what the platform offers.
 * env: { requested, hasGPU (navigator.gpu exists), adapter (bool), device (bool),
 *        maxTexture (device limit), docSize (largest side of the open document), failed (bool) }
 * Returns { renderer: 'webgpu'|'canvas', reason }.
 */
export function chooseRenderer(env = {}) {
  const { requested = 'canvas', hasGPU = false, adapter = false, device = false, maxTexture = 0, docSize = 0, failed = false } = env;
  if (requested !== 'webgpu') return { renderer: 'canvas', reason: 'default' };
  if (failed) return { renderer: 'canvas', reason: 'webgpu failed earlier this session' };
  if (!hasGPU) return { renderer: 'canvas', reason: 'navigator.gpu is missing' };
  if (!adapter) return { renderer: 'canvas', reason: 'no WebGPU adapter' };
  if (!device) return { renderer: 'canvas', reason: 'could not create a WebGPU device' };
  if (docSize > 0 && maxTexture > 0 && docSize > maxTexture) return { renderer: 'canvas', reason: `document is larger than the GPU limit (${maxTexture}px)` };
  return { renderer: 'webgpu', reason: 'ok' };
}
