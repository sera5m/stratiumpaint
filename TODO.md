# TODO / Notes

Quick-and-dirty became actually useful. Tracking remaining work.

## Scaling
- [x] Interactive scale (handles, wheel, W/H fields) is visual only: a `drawImage` stretch of the lifted pixels in the overlay, no `resizeImage` per event.
- [x] Real resample runs once: after set-down (Enter / right-click) and 0.5s idle since the last size change, with a thin border fading out meanwhile. The resampled result is the history step.
- [x] Left-click outside the box sets down immediately. Tool switch, undo and menu commands (`Editor#commitPending`) land a waiting scale at once instead of dropping it; Escape after set-down lands it too.
- [x] Preview now composites in place (layers above, opacity and blend mode show while dragging).
- Possible further: a GPU bake of the set-down was tried (`canvasBake`) and taken back out. Reading a GPU canvas on Vulkan returns the tile store, so the resampled pixels become the cubes. Set-down stays on `resampleFloat`.

## Move / rotate
- [x] Drag, scale and rotate of lifted pixels are a float drawn with a transform each frame (no per-event CPU blend, layer write or recomposite). See docs/WEBGPU_PLAN.md "Move / drag performance" and `npm run bench:move`.
- [x] Rotate knob above the box (Shift snaps to 15°), Angle ° field, one combined scale+rotate resample at set-down / 0.5 s idle, one undo step; the selection outline turns too. Move Selection rotates the mask.
- [x] Shapes: Rotate option (degrees about the shape's centre). Already-drawn shapes: select and use Move Selected Pixels.
- [x] Moving after a scale/turn: cached transformed preview (blit per frame), status/options bar coalesced to one update per frame. `test/move-scale.test.mjs`, `npm run profile:ui`.
- [x] Rotate on the GPU at set-down (resample is CPU, once). When the WebGPU compositor is up, set-down bakes through OffscreenCanvas (one resample). No device: the CPU path, still once.

## Uninstall
- [x] `scripts/uninstall.sh` (`--dry-run`, `--purge`, `--yes`), `make uninstall`, `npm run uninstall:app`. README covers NSIS / deb / AppImage.
- [x] Help → Uninstall removes the home-folder copy and launcher. An Arch package still needs `sudo pacman -R stratum` (shown in the toast).

## 3D features
- [x] Connected-component split: a group that does not share vertices becomes separate objects (`body 1`, `body 2`). Named groups that are connected stay as named.
- [x] Temporary object move: object list on the model pane when there are 2+ objects. Move mode, Shift-drag slides the selected object. Hide/Show drops it from the view and the raycast. Isolate hides every other object (press again to show all). Reset puts them back. Offsets are view-only and never saved.
- [x] Shape option **3D**: Surface (per chart) / Surface (wrap seams) / **Projection** (docs/PROJECTION.md). Projection shoots the shape from the View or a world axis onto the first surface hit (depth map, no paint through surfaces), across objects/charts/seams; hidden objects skipped; max-angle fade; 2-texel gutter dilation; one history step; WebGPU or CPU.
- [x] Projection: projector object (location + XYZ Euler rotation, fires along local −Z): place by clicking the model (+ offset along the normal), X/Y/Z fields (type, scrub, Tab) and a translate/rotate gizmo (Shift snaps 0.1 / 15°), presets + Set from view, Parallel / Point origin, 1–8 origins in a ring with spread (union, own depth map each, best facing). Persisted.
- [x] Projection: local-axis (not world) translate arrows, a view-facing free-rotate ring, numeric expressions in the fields.
- [x] Projection: occlusion in the drag preview (the decal hides where a nearer surface already won the depth map; the paint on release was already right).
- [x] Projection: Line / Curve and brush strokes as projected decals; image (stencil) projection; projection from a saved camera.
- [x] Shape option **Wrap seams** (on by default). Off clips a shape to the UV chart the drag started on instead of continuing across the weld. (Clip is the chart's UV bounding box, so a neighbouring chart packed inside that box can still catch paint.)

## Shape brushes
Current (`src/js/tools/shapes.js`): line/curve, rect, roundrect, ellipse, triangle, diamond, pentagon, hexagon, polygon, star, arrow (fill/outline/both, radius, sides).

Add as needed:
- [x] Capsule / pill
- [x] Heart
- [x] Cross / plus
- [x] Rounded triangle
- [x] Stamp-along-stroke mode for any shape
- More as needed: keep adding to this list when a shape comes up.

## 3D paint (Substance-style subset)
- [x] Polygon fill (Y): click a face on the model. Fill: Object, or Shift, fills that object. One history step.
- [x] Path (I): click points on the canvas or the model, Enter strokes them with the brush. Right-click drops the last point, Esc clears.
- [x] Symmetry: Off / X / Y / Z on the brush, eraser, shapes, polygon fill and path. The other side of the model gets the same paint, in the same history step.
- [x] Projection and object isolation were already in.

## WebGPU (see docs/WEBGPU_PLAN.md)
- [x] Phase 1: shared device, layer textures, WebGPU 2D compositor (all 16 blend modes), with automatic Canvas 2D fallback.
- [x] Phase 2 (part): 3D view on WebGPU, sampling the composite texture directly (no per-stroke readback/upload). Projection painting's depth and UV passes run on the same device.
- [x] Phase 2 (rest): GPU pick pass.
- [x] Phase 3 (part): move/scale/rotate preview as a GPU float texture, dirty-rect scissored recomposite, cached below/above stacks.
- [x] Phase 3 (rest): GPU resample at set-down.
- [x] Phase 4: GPU filters and adjustments.
- [x] Phase 5: GPU-authoritative painting, GPU undo textures. Behind View → GPU Paint Undo (off by default, so paint stays CPU-authoritative until you ask).
- [x] Phase 6: default on. WebGPU is the renderer unless `?renderer=canvas`, a saved Canvas choice, or `--canvas`. No GPU: Canvas 2D, same as before.
- [x] Default taken back. Canvas 2D starts. WebGPU is labeled experimental (colours panel and View) because Chromium's Vulkan canvas still tiles strokes. A saved WebGPU choice is still honoured.

## Updates
- [x] Check for Updates on a non-Arch build (AppImage, deb, Windows, portable) looks at itch.io (`gray.itch.io/stratum`) first, then GitHub. An Arch package keeps the git/GitHub check. The itch page has to exist for that path to find a version.

## Context
Polygon fill, path and symmetry are in. Projection and object isolation were already in.

## Node materials
- [x] Repeating textures. Noise, voronoi, wave, checker and brick tile. Tile, warp, normal-from-height, make seamless, levels, grunge, and water (colour, height, normal, RG distortion where 0.5 is still). Nodes → Water Distortion. Photo packs are not bundled.
- [x] Node editor: the local model sits behind an AI icon. The viewer picture is in the side panel. Backdrop (V) stays off until asked, and is not drawn on the nodes.
- [x] Toolbox icons for capsule, heart, cross, and rounded triangle.
- [x] Shape Invert in 2.17 mirrored after the turn. 2.18 swaps each point with the one opposite it through the centre, and the angle runs the other way on that plane.
- [x] A box shape stays floating until you click off, press Enter, press Escape once it is parked, switch tools, or use a menu. Letting go only parks it. Escape during the first drag throws it away. The inside moves it, only the corners scale, and a rotate icon plus the options angle turn it. Text has the same chrome. After set-down the shape is pixels in the layer; Elements lifts only the pixels that shape painted. Move Selected Pixels still goes back on Escape.
- [x] 2.19 node editor. Elements shows a hover tooltip and “right-click to edit”. A formula is plain PEMDAS or LaTeX, with extra inputs, Apply, and r; g; b; a. Multiply is RGB × RGB, colour × alpha (the mask), or vector × vector. Stripes, dots, hex, generated colour, dither, glitch, and a bit-depth bake. Coordinates add absolute X/Y and Z as the layer, kept in step with u and v. Curves can be dragged. An image node can import a file. Desmos sits under the formula. File → Convert to → RGB565 raw is a 16-byte header plus pixels (Godot’s Image.FORMAT_RGB565 is that block, not a Godot project). Animation GIF samples the graph at t = frame/fps. Motion is x + t × speed, and speed is the Time node’s px/s.

## Next
The WebGPU switch is on the colours panel as well as View, and it is experimental. Canvas 2D is the renderer. Turn WebGPU on only if you want to try it. Strokes can break into cubes on Chromium's Vulkan canvas (not a paint bug). Do not mark that smear fixed.

### Camera
The model frames itself once, when it opens (`#frame`). After that, middle-drag slides the target and the view cube only changes yaw and pitch, so Front can leave the mesh in the corner. Scroll zooms toward the target, not the cursor. Turning is Alt-drag or the little cube. Space pans the flat canvas, not the model. The one saved camera belongs to the projector.

- [ ] Frame (Home): centre the target on the mesh bounds and set the distance so it fits. View-cube faces should frame too, not only spin.
- [ ] Frame the selected object the same way.
- [ ] Reset camera on the model view, next to the cube.
- [ ] Zoom toward the cursor.
- [ ] Orbit without holding Alt. A Camera tool, or Space-drag on the model. Keep Alt-drag.
- [ ] A short list of saved cameras for the model, separate from the projector's one slot.
- [ ] Keys for the six faces, once framing works.

### 3D paint, one step further
- [ ] Brush ring on the model, the same radius as on the canvas.
- [ ] The 3D view shows the colour texture only. A normal or height from the node graph does not light the model yet.
- [ ] Left-drag paints, so looking around means Alt or the middle button. The camera control above is the fix, not a second set of hidden shortcuts.
- [ ] Object moves stay view-only. Reset is already there; it should stay obvious.

