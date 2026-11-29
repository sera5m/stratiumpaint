// Node catalogue for the compositor. Sockets are value | color | vector | image.
// Kinds convert on their own: a number fills an image, an image used as a number is its average.
// This is a raster compositor plus texture nodes, not a path tracer. Shader BSDFs, movie
// clips, render layers, cryptomatte, tracking and physical defocus are intentionally absent.
import { formulaVarNames } from './formula.js';

export const CATEGORIES = [
  ['input', 'Input', '#6aa2ff'],
  ['output', 'Output', '#e2a24a'],
  ['color', 'Color', '#d46ad4'],
  ['converter', 'Converter', '#5ec8c4'],
  ['texture', 'Texture', '#7dba5a'],
  ['filter', 'Filter', '#e06a6a'],
  ['transform', 'Transform', '#d4a24a'],
  ['matte', 'Matte', '#8a84e0'],
  ['layout', 'Layout', '#8b919c'],
];

const num = (id, label, def, min, max, step = 0.01) => ({ id, label, type: 'number', default: def, min, max, step });
const sel = (id, label, def, options) => ({ id, label, type: 'select', default: def, options });
const txt = (id, label, def) => ({ id, label, type: 'text', default: def });
const col = (id, label, r, g, b, a = 1) => ({ id, label, type: 'color', default: { r, g, b, a } });
const bool = (id, label, def = false) => ({ id, label, type: 'bool', default: def });

const sock = (id, name, kind) => ({ id, name, kind });

export const NODE_TYPES = {
  value: {
    category: 'input', label: 'Value',
    inputs: [], outputs: [sock('value', 'Value', 'value')],
    params: [num('value', 'Value', 0.5, -1000, 1000, 0.01)],
  },
  rgb: {
    category: 'input', label: 'RGB',
    inputs: [], outputs: [sock('color', 'Color', 'color')],
    params: [col('color', 'Color', 0.8, 0.2, 0.15, 1)],
  },
  image: {
    category: 'input', label: 'Image',
    inputs: [], outputs: [sock('image', 'Image', 'image')],
    params: [
      sel('source', 'Source', 'active', [['active', 'Active layer'], ['index', 'Layer index']]),
      num('index', 'Layer', 0, 0, 64, 1),
    ],
  },
  texcoord: {
    category: 'input', label: 'Texture Coordinate',
    inputs: [],
    outputs: [
      sock('uv', 'UV', 'image'), sock('u', 'U', 'value'), sock('v', 'V', 'value'),
      sock('x', 'X px', 'value'), sock('y', 'Y px', 'value'), sock('z', 'Layer', 'value'),
    ],
    params: [],
  },
  time: {
    category: 'input', label: 'Time',
    inputs: [],
    outputs: [sock('value', 'Seconds', 'value'), sock('speed', 'px/s', 'value')],
    params: [num('speed', 'Speed (px/s)', 32, -4000, 4000, 1)],
  },
  viewer: {
    category: 'output', label: 'Viewer',
    inputs: [sock('image', 'Image', 'image')], outputs: [sock('image', 'Image', 'image')],
    params: [],
  },
  composite: {
    category: 'output', label: 'Composite',
    inputs: [sock('image', 'Image', 'image')], outputs: [sock('image', 'Image', 'image')],
    params: [],
  },
  mix: {
    category: 'color', label: 'Mix',
    inputs: [sock('fac', 'Fac', 'value'), sock('a', 'A', 'color'), sock('b', 'B', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [
      sel('mode', 'Mode', 'mix', [
        ['mix', 'Mix'], ['add', 'Add'], ['subtract', 'Subtract'], ['multiply', 'Multiply'],
        ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'],
        ['difference', 'Difference'], ['divide', 'Divide'], ['hue', 'Hue'], ['saturation', 'Saturation'],
        ['color', 'Color'], ['luminosity', 'Luminosity'],
      ]),
      num('fac', 'Fac', 1, 0, 1, 0.01),
    ],
  },
  add: {
    category: 'color', label: 'Add',
    inputs: [sock('a', 'A', 'color'), sock('b', 'B', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [],
  },
  sub: {
    category: 'color', label: 'Subtract',
    inputs: [sock('a', 'A', 'color'), sock('b', 'B', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [],
  },
  xor: {
    category: 'color', label: 'XOR',
    inputs: [sock('a', 'A', 'color'), sock('b', 'B', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [],
  },
  intersect: {
    category: 'color', label: 'Intersect',
    inputs: [sock('a', 'A', 'color'), sock('b', 'B', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [],
  },
  brightcontrast: {
    category: 'color', label: 'Bright / Contrast',
    inputs: [sock('color', 'Color', 'color'), sock('bright', 'Bright', 'value'), sock('contrast', 'Contrast', 'value')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('bright', 'Bright', 0, -1, 1, 0.01), num('contrast', 'Contrast', 0, -1, 4, 0.01)],
  },
  gamma: {
    category: 'color', label: 'Gamma',
    inputs: [sock('color', 'Color', 'color'), sock('gamma', 'Gamma', 'value')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('gamma', 'Gamma', 1, 0.01, 10, 0.01)],
  },
  exposure: {
    category: 'color', label: 'Exposure',
    inputs: [sock('color', 'Color', 'color'), sock('exposure', 'Exposure', 'value')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('exposure', 'Exposure', 0, -8, 8, 0.01)],
  },
  invert: {
    category: 'color', label: 'Invert',
    inputs: [sock('fac', 'Fac', 'value'), sock('color', 'Color', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('fac', 'Fac', 1, 0, 1, 0.01)],
  },
  hsv: {
    category: 'color', label: 'Hue Saturation Value',
    inputs: [sock('color', 'Color', 'color'), sock('hue', 'Hue', 'value'), sock('sat', 'Sat', 'value'), sock('val', 'Val', 'value')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('hue', 'Hue', 0.5, 0, 1, 0.01), num('sat', 'Saturation', 1, 0, 4, 0.01), num('val', 'Value', 1, 0, 4, 0.01)],
  },
  alphaover: {
    category: 'color', label: 'Alpha Over',
    inputs: [sock('fac', 'Fac', 'value'), sock('bg', 'Background', 'color'), sock('fg', 'Foreground', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('fac', 'Fac', 1, 0, 1, 0.01)],
  },
  setalpha: {
    category: 'color', label: 'Set Alpha',
    inputs: [sock('color', 'Color', 'color'), sock('alpha', 'Alpha', 'value')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('alpha', 'Alpha', 1, 0, 1, 0.01)],
  },
  separatecolor: {
    category: 'color', label: 'Separate Color',
    inputs: [sock('color', 'Color', 'color')],
    outputs: [sock('r', 'R', 'value'), sock('g', 'G', 'value'), sock('b', 'B', 'value'), sock('a', 'A', 'value')],
    params: [sel('mode', 'Mode', 'rgb', [['rgb', 'RGB'], ['hsv', 'HSV']])],
  },
  combinecolor: {
    category: 'color', label: 'Combine Color',
    inputs: [sock('r', 'R', 'value'), sock('g', 'G', 'value'), sock('b', 'B', 'value'), sock('a', 'A', 'value')],
    outputs: [sock('color', 'Color', 'color')],
    params: [sel('mode', 'Mode', 'rgb', [['rgb', 'RGB'], ['hsv', 'HSV']]), num('a', 'Alpha', 1, 0, 1, 0.01)],
  },
  colorramp: {
    category: 'color', label: 'Color Ramp',
    inputs: [sock('fac', 'Fac', 'value')],
    outputs: [sock('color', 'Color', 'color'), sock('alpha', 'Alpha', 'value')],
    params: [txt('stops', 'Stops', '0 #000000, 1 #ffffff')],
  },
  curves: {
    category: 'color', label: 'Curves',
    inputs: [sock('color', 'Color', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [txt('curve', 'Curve', '0,0 1,1')],
  },
  colorbalance: {
    category: 'color', label: 'Color Balance',
    inputs: [sock('color', 'Color', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('lift', 'Lift', 0, -1, 1, 0.01), num('gamma', 'Gamma', 1, 0.01, 4, 0.01), num('gain', 'Gain', 1, 0, 4, 0.01)],
  },
  levels: {
    category: 'color', label: 'Levels',
    inputs: [sock('color', 'Color', 'color')],
    outputs: [sock('color', 'Color', 'color')],
    params: [
      num('black', 'Black', 0, 0, 1, 0.01), num('white', 'White', 1, 0, 1, 0.01),
      num('gamma', 'Gamma', 1, 0.05, 4, 0.01),
    ],
  },
  rgb2bw: {
    category: 'color', label: 'RGB to BW',
    inputs: [sock('color', 'Color', 'color')],
    outputs: [sock('value', 'Value', 'value')],
    params: [],
  },
  math: {
    category: 'converter', label: 'Math',
    inputs: [sock('a', 'A', 'value'), sock('b', 'B', 'value'), sock('c', 'C', 'value')],
    outputs: [sock('value', 'Value', 'value'), sock('color', 'Color', 'color'), sock('alpha', 'Alpha', 'value')],
    params: [sel('op', 'Operation', 'add', [
      ['add', 'Add'], ['subtract', 'Subtract'], ['multiply', 'Multiply'], ['divide', 'Divide'],
      ['power', 'Power'], ['log', 'Log'], ['sqrt', 'Square Root'], ['abs', 'Absolute'],
      ['min', 'Minimum'], ['max', 'Maximum'], ['round', 'Round'], ['floor', 'Floor'], ['ceil', 'Ceil'],
      ['fract', 'Fraction'], ['modulo', 'Modulo'], ['snap', 'Snap'], ['pingpong', 'Ping-Pong'],
      ['sin', 'Sine'], ['cos', 'Cosine'], ['tan', 'Tangent'], ['asin', 'Arcsine'], ['acos', 'Arccosine'],
      ['atan', 'Arctangent'], ['atan2', 'Arctan2'], ['sinh', 'Hyperbolic Sine'], ['sign', 'Sign'],
      ['smoothmin', 'Smooth Minimum'], ['clamp', 'Clamp'], ['compare', 'Less Than'],
    ])],
  },
  multiply: {
    category: 'color', label: 'Multiply',
    inputs: [sock('a', 'A', 'color'), sock('b', 'B', 'color'), sock('fac', 'Mask', 'value')],
    outputs: [sock('color', 'Color', 'color'), sock('alpha', 'Alpha', 'value')],
    params: [sel('mode', 'Mode', 'alpha', [
      ['rgb', 'RGB × RGB (keep A’s alpha)'],
      ['alpha', 'Colour × alpha (alpha becomes the mask)'],
      ['vector', 'Vector × vector (not a colour)'],
    ])],
  },
  maprange: {
    category: 'converter', label: 'Map Range',
    inputs: [sock('value', 'Value', 'value')],
    outputs: [sock('value', 'Value', 'value')],
    params: [
      num('fromMin', 'From Min', 0, -1000, 1000), num('fromMax', 'From Max', 1, -1000, 1000),
      num('toMin', 'To Min', 0, -1000, 1000), num('toMax', 'To Max', 1, -1000, 1000),
      bool('clamp', 'Clamp', true),
    ],
  },
  clamp: {
    category: 'converter', label: 'Clamp',
    inputs: [sock('value', 'Value', 'value')],
    outputs: [sock('value', 'Value', 'value')],
    params: [num('min', 'Min', 0, -1000, 1000), num('max', 'Max', 1, -1000, 1000)],
  },
  formula: {
    category: 'converter', label: 'Formula',
    inputs: [sock('a', 'A', 'color'), sock('b', 'B', 'value'), sock('c', 'C', 'value')],
    outputs: [sock('value', 'Value', 'value'), sock('color', 'Color', 'color'), sock('alpha', 'Alpha', 'value')],
    params: [
      sel('dialect', 'Style', 'plain', [['plain', 'Plain (PEMDAS)'], ['latex', 'LaTeX']]),
      txt('latex', 'Expression', '(u + v) / 2'),
      txt('vars', 'Extra inputs', ''),
      bool('pixels', 'Pixels', false),
    ],
  },
  switch: {
    category: 'converter', label: 'Switch',
    inputs: [sock('fac', 'Switch', 'value'), sock('a', 'Off', 'color'), sock('b', 'On', 'color')],
    outputs: [sock('out', 'Output', 'color')],
    params: [num('fac', 'Switch', 0, 0, 1, 0.01)],
  },
  compare: {
    category: 'converter', label: 'Compare',
    inputs: [sock('a', 'A', 'value'), sock('b', 'B', 'value')],
    outputs: [sock('value', 'Value', 'value')],
    params: [
      sel('op', 'Operation', 'greater', [['less', 'Less Than'], ['greater', 'Greater Than'], ['equal', 'Equal'], ['notequal', 'Not Equal']]),
      num('epsilon', 'Epsilon', 0.001, 0, 1, 0.0001),
    ],
  },
  separatexyz: {
    category: 'converter', label: 'Separate XYZ',
    inputs: [sock('vector', 'Vector', 'vector')],
    outputs: [sock('x', 'X', 'value'), sock('y', 'Y', 'value'), sock('z', 'Z', 'value')],
    params: [],
  },
  combinexyz: {
    category: 'converter', label: 'Combine XYZ',
    inputs: [sock('x', 'X', 'value'), sock('y', 'Y', 'value'), sock('z', 'Z', 'value')],
    outputs: [sock('vector', 'Vector', 'vector')],
    params: [num('x', 'X', 0, -1000, 1000), num('y', 'Y', 0, -1000, 1000), num('z', 'Z', 0, -1000, 1000)],
  },
  vectormath: {
    category: 'converter', label: 'Vector Math',
    inputs: [sock('a', 'A', 'vector'), sock('b', 'B', 'vector'), sock('scale', 'Scale', 'value')],
    outputs: [sock('vector', 'Vector', 'vector'), sock('value', 'Value', 'value')],
    params: [sel('op', 'Operation', 'add', [
      ['add', 'Add'], ['subtract', 'Subtract'], ['multiply', 'Multiply'], ['divide', 'Divide'],
      ['cross', 'Cross Product'], ['dot', 'Dot Product'], ['normalize', 'Normalize'], ['length', 'Length'], ['scale', 'Scale'],
    ])],
  },
  noise: {
    category: 'texture', label: 'Noise',
    inputs: [sock('vector', 'Vector', 'vector'), sock('scale', 'Scale', 'value')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [num('scale', 'Scale', 5, 0.01, 200, 0.1), num('detail', 'Detail', 4, 1, 8, 1), num('seed', 'Seed', 0, 0, 999, 1), bool('tile', 'Repeat', true)],
  },
  voronoi: {
    category: 'texture', label: 'Voronoi',
    inputs: [sock('vector', 'Vector', 'vector')],
    outputs: [sock('distance', 'Distance', 'value'), sock('color', 'Color', 'color')],
    params: [num('scale', 'Scale', 5, 0.01, 200, 0.1), num('seed', 'Seed', 0, 0, 999, 1), bool('tile', 'Repeat', true)],
  },
  wave: {
    category: 'texture', label: 'Wave',
    inputs: [sock('vector', 'Vector', 'vector')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      sel('kind', 'Type', 'bands', [['bands', 'Bands'], ['rings', 'Rings']]),
      num('scale', 'Scale', 8, 0.01, 200, 0.1), num('phase', 'Phase', 0, -10, 10, 0.01),
      bool('tile', 'Repeat', true),
    ],
  },
  checker: {
    category: 'texture', label: 'Checker',
    inputs: [sock('vector', 'Vector', 'vector'), sock('color1', 'Color 1', 'color'), sock('color2', 'Color 2', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [num('scale', 'Scale', 8, 0.1, 200, 0.1), col('color1', 'Color 1', 0.05, 0.05, 0.05, 1), col('color2', 'Color 2', 0.85, 0.85, 0.88, 1), bool('tile', 'Repeat', true)],
  },
  gradient: {
    category: 'texture', label: 'Gradient',
    inputs: [
      sock('vector', 'Vector', 'vector'),
      sock('start', 'Start', 'vector'),
      sock('end', 'End', 'vector'),
      sock('color1', 'Color 1', 'color'),
      sock('color2', 'Color 2', 'color'),
    ],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      sel('kind', 'Type', 'linear', [['linear', 'Linear'], ['radial', 'Quadratic / Radial'], ['diagonal', 'Diagonal']]),
      col('color1', 'Color 1', 0, 0, 0, 1),
      col('color2', 'Color 2', 1, 1, 1, 1),
    ],
  },
  brick: {
    category: 'texture', label: 'Brick',
    inputs: [sock('vector', 'Vector', 'vector'), sock('color1', 'Brick', 'color'), sock('color2', 'Mortar', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('scale', 'Scale', 6, 0.5, 80, 0.1), num('mortar', 'Mortar', 0.08, 0, 0.4, 0.01),
      col('color1', 'Brick', 0.55, 0.18, 0.12, 1), col('color2', 'Mortar', 0.75, 0.75, 0.72, 1),
      bool('tile', 'Repeat', true),
    ],
  },
  grunge: {
    category: 'texture', label: 'Grunge',
    inputs: [sock('vector', 'Vector', 'vector')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('scale', 'Scale', 4, 0.5, 64, 0.1), num('detail', 'Detail', 5, 1, 8, 1),
      num('seed', 'Seed', 1, 0, 999, 1), bool('tile', 'Repeat', true),
    ],
  },
  water: {
    category: 'texture', label: 'Water',
    inputs: [sock('vector', 'Vector', 'vector')],
    outputs: [
      sock('color', 'Color', 'color'), sock('height', 'Height', 'value'),
      sock('normal', 'Normal', 'color'), sock('distort', 'Distort', 'color'),
    ],
    params: [
      num('scale', 'Scale', 3, 0.5, 32, 0.1), num('detail', 'Detail', 4, 1, 6, 1),
      num('ripples', 'Ripples', 6, 0, 24, 0.5), num('strength', 'Distort', 0.35, 0, 1, 0.01),
      num('seed', 'Seed', 2, 0, 999, 1), bool('tile', 'Repeat', true),
    ],
  },
  whitenoise: {
    category: 'texture', label: 'White Noise',
    inputs: [sock('vector', 'Vector', 'vector')],
    outputs: [sock('color', 'Color', 'color'), sock('value', 'Value', 'value')],
    params: [num('seed', 'Seed', 0, 0, 999, 1)],
  },
  stripes: {
    category: 'texture', label: 'Stripes',
    inputs: [sock('vector', 'Vector', 'vector'), sock('color1', 'Color 1', 'color'), sock('color2', 'Color 2', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      sel('axis', 'Axis', 'x', [['x', 'Vertical'], ['y', 'Horizontal']]),
      num('scale', 'Scale', 8, 0.1, 200, 0.1),
      col('color1', 'Color 1', 0.08, 0.08, 0.1, 1), col('color2', 'Color 2', 0.85, 0.82, 0.7, 1),
      bool('tile', 'Repeat', true),
    ],
  },
  dots: {
    category: 'texture', label: 'Dots',
    inputs: [sock('vector', 'Vector', 'vector'), sock('color1', 'Dot', 'color'), sock('color2', 'Ground', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('scale', 'Scale', 8, 0.5, 80, 0.1), num('radius', 'Radius', 0.32, 0.05, 0.7, 0.01),
      col('color1', 'Dot', 0.9, 0.85, 0.75, 1), col('color2', 'Ground', 0.12, 0.1, 0.1, 1),
      bool('tile', 'Repeat', true),
    ],
  },
  hexgrid: {
    category: 'texture', label: 'Hex Grid',
    inputs: [sock('vector', 'Vector', 'vector'), sock('color1', 'Color 1', 'color'), sock('color2', 'Color 2', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('scale', 'Scale', 8, 0.5, 64, 0.1),
      col('color1', 'Color 1', 0.15, 0.35, 0.28, 1), col('color2', 'Color 2', 0.75, 0.82, 0.7, 1),
      bool('tile', 'Repeat', true),
    ],
  },
  gencolor: {
    category: 'color', label: 'Generated Color',
    inputs: [],
    outputs: [sock('color', 'Color', 'color')],
    params: [num('seed', 'Seed', 1, 0, 999, 1), num('count', 'Colors', 5, 2, 16, 1)],
  },
  circle: {
    category: 'texture', label: 'Circle',
    inputs: [sock('fill', 'Fill', 'color'), sock('border', 'Border', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('x', 'X', 0.5, -1, 2, 0.01), num('y', 'Y', 0.5, -1, 2, 0.01), num('radius', 'Radius', 0.35, 0, 2, 0.01),
      col('fill', 'Fill', 0.9, 0.35, 0.15, 1), col('edge', 'Border', 0.08, 0.08, 0.1, 1), num('border', 'Outline', 0.02, 0, 0.5, 0.005),
    ],
  },
  oval: {
    category: 'texture', label: 'Oval',
    inputs: [sock('fill', 'Fill', 'color'), sock('border', 'Border', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('x', 'X', 0.5, -1, 2, 0.01), num('y', 'Y', 0.5, -1, 2, 0.01),
      num('rx', 'Radius X', 0.4, 0, 2, 0.01), num('ry', 'Radius Y', 0.25, 0, 2, 0.01),
      col('fill', 'Fill', 0.2, 0.55, 0.85, 1), col('edge', 'Border', 0.08, 0.08, 0.1, 1), num('border', 'Outline', 0.02, 0, 0.5, 0.005),
    ],
  },
  triangle: {
    category: 'texture', label: 'Triangle',
    inputs: [sock('fill', 'Fill', 'color'), sock('border', 'Border', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('x1', 'X1', 0.5, -1, 2, 0.01), num('y1', 'Y1', 0.16, -1, 2, 0.01),
      num('x2', 'X2', 0.16, -1, 2, 0.01), num('y2', 'Y2', 0.84, -1, 2, 0.01),
      num('x3', 'X3', 0.84, -1, 2, 0.01), num('y3', 'Y3', 0.84, -1, 2, 0.01),
      col('fill', 'Fill', 0.85, 0.75, 0.2, 1), col('edge', 'Border', 0.08, 0.08, 0.1, 1), num('border', 'Outline', 0.02, 0, 0.5, 0.005),
    ],
  },
  ngon: {
    category: 'texture', label: 'N-Gon',
    inputs: [sock('fill', 'Fill', 'color'), sock('border', 'Border', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('x', 'X', 0.5, -1, 2, 0.01), num('y', 'Y', 0.5, -1, 2, 0.01), num('radius', 'Radius', 0.34, 0, 2, 0.01),
      num('sides', 'Sides', 6, 3, 32, 1), num('angle', 'Angle', 0, -360, 360, 1),
      col('fill', 'Fill', 0.45, 0.75, 0.4, 1), col('edge', 'Border', 0.08, 0.08, 0.1, 1), num('border', 'Outline', 0.02, 0, 0.5, 0.005),
    ],
  },
  line: {
    category: 'texture', label: 'Line',
    inputs: [sock('fill', 'Fill', 'color'), sock('border', 'Border', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('x1', 'X1', 0.15, -1, 2, 0.01), num('y1', 'Y1', 0.5, -1, 2, 0.01),
      num('x2', 'X2', 0.85, -1, 2, 0.01), num('y2', 'Y2', 0.5, -1, 2, 0.01),
      num('width', 'Width', 0.04, 0, 0.5, 0.005),
      col('fill', 'Fill', 0.95, 0.95, 0.95, 1), col('edge', 'Border', 0.15, 0.15, 0.18, 1), num('border', 'Outline', 0.008, 0, 0.5, 0.005),
    ],
  },
  curve: {
    category: 'texture', label: 'Curve',
    inputs: [sock('fill', 'Fill', 'color'), sock('border', 'Border', 'color')],
    outputs: [sock('color', 'Color', 'color'), sock('fac', 'Fac', 'value')],
    params: [
      num('x1', 'X1', 0.12, -1, 2, 0.01), num('y1', 'Y1', 0.72, -1, 2, 0.01),
      num('cx', 'Control X', 0.5, -1, 2, 0.01), num('cy', 'Control Y', 0.12, -1, 2, 0.01),
      num('x2', 'X2', 0.88, -1, 2, 0.01), num('y2', 'Y2', 0.72, -1, 2, 0.01),
      num('width', 'Width', 0.035, 0, 0.5, 0.005),
      col('fill', 'Fill', 0.95, 0.55, 0.75, 1), col('edge', 'Border', 0.15, 0.08, 0.12, 1), num('border', 'Outline', 0.008, 0, 0.5, 0.005),
    ],
  },
  blur: {
    category: 'filter', label: 'Blur',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [num('radius', 'Size', 4, 0, 32, 0.5), bool('tile', 'Repeat', true)],
  },
  sharpen: {
    category: 'filter', label: 'Sharpen',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [num('amount', 'Amount', 0.5, 0, 4, 0.05), num('radius', 'Size', 1, 0, 8, 0.5)],
  },
  pixelate: {
    category: 'filter', label: 'Pixelate',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [num('cells', 'Cells', 16, 1, 256, 1)],
  },
  dither: {
    category: 'filter', label: 'Dither',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [
      sel('preset', 'Bits', 'rgb565', [['rgb565', 'RGB565'], ['rgb555', 'RGB555'], ['rgb444', 'RGB444'], ['rgb332', 'RGB332'], ['bw', '1-bit'], ['custom', 'Custom']]),
      num('rBits', 'R bits', 5, 1, 8, 1), num('gBits', 'G bits', 6, 1, 8, 1), num('bBits', 'B bits', 5, 1, 8, 1),
    ],
  },
  glitch: {
    category: 'filter', label: 'Glitch',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [
      num('amount', 'Slice', 0.2, 0, 1, 0.01), num('split', 'RGB split', 4, 0, 64, 1),
      num('seed', 'Seed', 1, 0, 999, 1),
    ],
  },
  bitdepth: {
    category: 'filter', label: 'Bit Depth',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [
      sel('preset', 'Pack', 'rgb565', [['rgb565', 'RGB565'], ['rgb555', 'RGB555'], ['rgb444', 'RGB444'], ['rgb332', 'RGB332'], ['rgb888', 'RGB888'], ['custom', 'Custom']]),
      num('rBits', 'R bits', 5, 1, 8, 1), num('gBits', 'G bits', 6, 1, 8, 1), num('bBits', 'B bits', 5, 1, 8, 1),
    ],
  },
  glare: {
    category: 'filter', label: 'Glare',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [num('threshold', 'Threshold', 0.7, 0, 1, 0.01), num('size', 'Size', 6, 0, 32, 0.5), num('mix', 'Mix', 0.6, 0, 2, 0.01)],
  },
  dilate: {
    category: 'filter', label: 'Dilate / Erode',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [sel('mode', 'Mode', 'dilate', [['dilate', 'Dilate'], ['erode', 'Erode']]), num('radius', 'Distance', 1, 0, 5, 1)],
  },
  transform: {
    category: 'transform', label: 'Transform',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [
      num('x', 'X', 0, -2, 2, 0.01), num('y', 'Y', 0, -2, 2, 0.01),
      num('angle', 'Angle', 0, -360, 360, 1), num('scale', 'Scale', 1, 0.01, 8, 0.01),
    ],
  },
  flip: {
    category: 'transform', label: 'Flip',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [bool('x', 'Flip X', true), bool('y', 'Flip Y', false)],
  },
  crop: {
    category: 'transform', label: 'Crop',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [num('x', 'X', 0, 0, 1, 0.01), num('y', 'Y', 0, 0, 1, 0.01), num('w', 'Width', 1, 0, 1, 0.01), num('h', 'Height', 1, 0, 1, 0.01)],
  },
  displace: {
    category: 'transform', label: 'Displace',
    inputs: [sock('image', 'Image', 'image'), sock('vector', 'Vector', 'vector')],
    outputs: [sock('image', 'Image', 'image')],
    params: [num('strength', 'Scale', 0.1, -2, 2, 0.01), bool('tile', 'Repeat', true)],
  },
  tile: {
    category: 'transform', label: 'Tile',
    inputs: [sock('vector', 'Vector', 'vector')],
    outputs: [sock('vector', 'Vector', 'vector')],
    params: [num('repeat', 'Repeat', 2, 1, 64, 1), num('offset', 'Row Offset', 0, 0, 1, 0.01)],
  },
  warp: {
    category: 'transform', label: 'Warp',
    inputs: [sock('vector', 'Vector', 'vector'), sock('offset', 'Offset', 'color')],
    outputs: [sock('vector', 'Vector', 'vector')],
    params: [num('strength', 'Strength', 0.08, -1, 1, 0.005)],
  },
  normal: {
    category: 'texture', label: 'Normal',
    inputs: [sock('height', 'Height', 'image')],
    outputs: [sock('normal', 'Normal', 'color')],
    params: [num('strength', 'Strength', 1, 0, 8, 0.05), bool('tile', 'Repeat', true)],
  },
  seamless: {
    category: 'filter', label: 'Make Seamless',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image')],
    params: [num('margin', 'Blend', 0.15, 0.02, 0.5, 0.01)],
  },
  boxmask: {
    category: 'matte', label: 'Box Mask',
    inputs: [], outputs: [sock('mask', 'Mask', 'value')],
    params: [num('x', 'X', 0.5, 0, 1, 0.01), num('y', 'Y', 0.5, 0, 1, 0.01), num('w', 'Width', 0.5, 0, 2, 0.01), num('h', 'Height', 0.5, 0, 2, 0.01), num('soft', 'Softness', 0, 0, 1, 0.01)],
  },
  ellipsemask: {
    category: 'matte', label: 'Ellipse Mask',
    inputs: [], outputs: [sock('mask', 'Mask', 'value')],
    params: [num('x', 'X', 0.5, 0, 1, 0.01), num('y', 'Y', 0.5, 0, 1, 0.01), num('w', 'Width', 0.6, 0, 2, 0.01), num('h', 'Height', 0.6, 0, 2, 0.01), num('soft', 'Softness', 0, 0, 1, 0.01)],
  },
  chromakey: {
    category: 'matte', label: 'Chroma Key',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image'), sock('matte', 'Matte', 'value')],
    params: [col('key', 'Key', 0, 1, 0, 1), num('threshold', 'Threshold', 0.25, 0, 2, 0.01), num('soft', 'Falloff', 0.1, 0, 1, 0.01)],
  },
  lumakey: {
    category: 'matte', label: 'Luminance Key',
    inputs: [sock('image', 'Image', 'image')],
    outputs: [sock('image', 'Image', 'image'), sock('matte', 'Matte', 'value')],
    params: [num('low', 'Low', 0.2, 0, 1, 0.01), num('high', 'High', 0.8, 0, 1, 0.01), num('soft', 'Falloff', 0.05, 0, 1, 0.01)],
  },
  frame: { category: 'layout', label: 'Frame', inputs: [], outputs: [], params: [num('w', 'Width', 280, 40, 4000, 1), num('h', 'Height', 180, 40, 4000, 1), txt('title', 'Title', 'Frame')] },
  reroute: { category: 'layout', label: 'Reroute', inputs: [sock('in', '', 'value')], outputs: [sock('out', '', 'value')], params: [] },
  group: { category: 'layout', label: 'Group', inputs: [], outputs: [], params: [txt('title', 'Title', 'Group')] },
  group_in: { category: 'layout', label: 'Group Input', inputs: [], outputs: [], params: [] },
  group_out: { category: 'layout', label: 'Group Output', inputs: [], outputs: [], params: [] },
};

export const ADDABLE = Object.entries(NODE_TYPES)
  .filter(([id]) => id !== 'group_in' && id !== 'group_out')
  .map(([id, t]) => ({ id, ...t }));

export function categoryColor(id) {
  return CATEGORIES.find((c) => c[0] === id)?.[2] || '#888';
}

export function defaultParams(type) {
  const params = {};
  for (const f of NODE_TYPES[type]?.params || []) {
    params[f.id] = f.type === 'color' && f.default ? { ...f.default } : f.default;
  }
  return params;
}

/** Sockets actually drawn and linked. Groups and reroutes derive theirs. */
export function socketsOf(node) {
  if (!node) return { inputs: [], outputs: [] };
  if (node.type === 'group') {
    const inner = node.params?.graph;
    const gin = inner?.nodes?.find((n) => n.type === 'group_in');
    const gout = inner?.nodes?.find((n) => n.type === 'group_out');
    return {
      inputs: (gin?.params?.sockets || []).map((s) => ({ ...s })),
      outputs: (gout?.params?.sockets || []).map((s) => ({ ...s })),
    };
  }
  if (node.type === 'group_in') return { inputs: [], outputs: (node.params?.sockets || []).map((s) => ({ ...s })) };
  if (node.type === 'group_out') return { inputs: (node.params?.sockets || []).map((s) => ({ ...s })), outputs: [] };
  if (node.type === 'reroute') {
    const kind = node.params?.kind || 'value';
    return { inputs: [sock('in', '', kind)], outputs: [sock('out', '', kind)] };
  }
  if (node.type === 'formula') {
    const t = NODE_TYPES.formula;
    const extra = formulaVarNames(node.params?.vars).map((name) => sock(name, name, 'value'));
    return { inputs: [...(t?.inputs || []), ...extra], outputs: t?.outputs || [] };
  }
  const t = NODE_TYPES[node.type];
  return { inputs: t?.inputs || [], outputs: t?.outputs || [] };
}

export function socketKind(node, dir, id) {
  const list = dir === 'in' ? socketsOf(node).inputs : socketsOf(node).outputs;
  return list.find((s) => s.id === id)?.kind || 'value';
}
