// The chip cake: thousands of instanced poker chips, drawn with plain WebGL2 and no library.
// Everything is a function of a few numbers (intro, grow, cut, camera), so nothing runs while nothing changes.
const TAU = Math.PI * 2;
export const FULL_RADIUS = 1.42;
const TIER_RADII = [FULL_RADIUS, 1.0, 0.58];
const LAYERS_PER_TIER = 9;
export const HEIGHT = 1.38;
export const GROW_STEPS = 12;
const SMALLEST = 0.52;
/** The cake's size at a growth step, against its full size. */
export const scaleAt = (grow) => SMALLEST + (1 - SMALLEST) * grow / GROW_STEPS;
// Slices in degrees, seen from above: 0 is right, 90 faces the viewer. The sizes are 64, 16 and 20 percent.
export const SLICES = [
  { id: 'organizer', from: 154.6, to: 385 },
  { id: 'creator', from: 97, to: 154.6 },
  { id: 'platform', from: 25, to: 97 },
];

const COMMON = `#version 300 es
precision highp float;
uniform mat4 uView, uLight; uniform vec3 uEye; uniform float uIntro, uGrow, uCut, uMirror, uChip, uThick, uSweep;
`;
const CHIP_VERTEX = `${COMMON}
layout(location=0) in vec3 aVertex; layout(location=1) in vec3 aNormal;
layout(location=2) in vec4 aSeat; layout(location=3) in vec4 aRandom; layout(location=4) in vec2 aSlice;
uniform bool uShadowPass;
out vec3 vWorld, vNormal, vLocal, vOut; flat out float vKind; out float vLanded;
mat3 spin(vec3 k, float a) { float c = cos(a), s = sin(a); vec3 t = (1. - c) * k;
  return mat3(t.x*k.x+c, t.x*k.y+s*k.z, t.x*k.z-s*k.y, t.x*k.y-s*k.z, t.y*k.y+c, t.y*k.z+s*k.x, t.x*k.z+s*k.y, t.y*k.z-s*k.x, t.z*k.z+c); }
float ease(float x) { x = clamp(x, 0., 1.); return 1. - pow(1. - x, 3.2); }
void main() {
  // The opening: a turning galaxy of chips settles from the bottom layer up.
  float wait = aSeat.z / ${HEIGHT.toFixed(2)} * .42 + aRandom.x * .2;
  float home = ease((uIntro - wait) / (1. - .62));
  // Growing: each step drops one more shell of chips onto the cake.
  float local = uGrow - (aSeat.w - 1.);
  float grown = aSeat.w < .5 ? 1. : ease((local - aRandom.y * .5) / .5);
  float far = 1. - home, up = 1. - grown;
  float angle = aSeat.y + far * (2.6 + aRandom.z * 1.6);
  float radius = mix(1.9 + aRandom.x * 4.2, aSeat.x, home) + up * (.5 + aRandom.z);
  vec3 seat = vec3(cos(angle) * radius, mix(-.1 + aRandom.y * 3.4, aSeat.z, home) + up * (1.6 + aRandom.x * 1.6), sin(angle) * radius);
  seat.xz += vec2(cos(aSlice.y), sin(aSlice.y)) * uCut * home;
  mat3 turn = spin(normalize(aRandom.yzw - .5), (far * 9. + up * 7.) * (aRandom.w - .5) * 2.) * spin(vec3(0., 1., 0.), aRandom.w * 6.283);
  float size = grown <= .001 ? 0. : 1.;
  vec3 world = seat + turn * (aVertex * vec3(uChip, uThick, uChip)) * size;
  vNormal = turn * aNormal; vLocal = aVertex; vKind = aSlice.x; vLanded = home * grown;
  vOut = normalize(vec3(cos(angle), 0., sin(angle)));
  vWorld = world; vec3 drawn = world; if (uMirror > .5) drawn.y = -drawn.y;
  gl_Position = uShadowPass ? uLight * vec4(world, 1.) : uView * vec4(drawn, 1.);
}`;
const SHADOW = `
uniform highp sampler2DShadow uShadow;
float lit(vec3 p, float bias) { vec4 s = uLight * vec4(p, 1.); vec3 c = s.xyz / s.w * .5 + .5; if (c.x < 0. || c.x > 1. || c.y < 0. || c.y > 1.) return 1.;
  float sum = 0.; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) sum += texture(uShadow, vec3(c.xy + vec2(x, y) * .0016, c.z - bias)); return sum / 9.; }
`;
const CHIP_FRAGMENT = `${COMMON}${SHADOW}
in vec3 vWorld, vNormal, vLocal, vOut; flat in float vKind; in float vLanded; out vec4 color;
const vec3 KEY = normalize(vec3(.55, .95, .62));
void main() {
  if (uMirror > .5 && vWorld.y < 0.) discard;
  vec3 body = vKind < .5 ? vec3(.74, .63, .45) : vKind < 1.5 ? vec3(.74, .33, .025) : vec3(.006, .15, .062);
  vec3 mark = vKind < .5 ? vec3(.42, .20, .03) : vKind < 1.5 ? vec3(.10, .035, .008) : vec3(.72, .60, .40);
  float ring = length(vLocal.xz), turn = atan(vLocal.z, vLocal.x) / 6.28318 * 6.;
  float spot = 1. - smoothstep(.15, .18, abs(fract(turn) - .5));
  float rim = smoothstep(.70, .73, ring);
  vec3 base = mix(body, mark, spot * rim);
  base = mix(base, mark, (1. - smoothstep(.018, .034, abs(ring - .62))) * .85);
  base = mix(base, body * 1.12, 1. - smoothstep(.56, .60, ring));
  vec3 n = normalize(vNormal), eye = normalize(uEye - vWorld);
  float shade = lit(vWorld + n * .012, .0022);
  float crease = mix(1., .34 + .66 * smoothstep(-.35, .85, max(dot(n, vOut), max(n.y, abs(dot(n, cross(vOut, vec3(0., 1., 0.)))) * min(uCut * 4., 1.)))), vLanded);
  float ground = mix(1., .62 + .38 * smoothstep(0., .5, vWorld.y), vLanded);
  float key = max(dot(n, KEY), 0.) * shade;
  float fill = max(dot(n, normalize(vec3(-.9, .35, .4))), 0.);
  float back = pow(max(1. - max(dot(n, eye), 0.), 0.), 3.);
  vec3 h = normalize(KEY + eye);
  float gloss = pow(max(dot(n, h), 0.), 70.) * shade;
  vec3 light = base * (vec3(1.75, 1.42, 1.0) * key + vec3(.16, .20, .30) * fill + vec3(.115, .098, .09)) * crease * ground;
  light += vec3(1., .86, .62) * gloss * (vKind > .5 && vKind < 1.5 ? 1.1 : .5);
  light += vec3(1., .66, .26) * back * .32 * crease;
  // One pass of light crosses the finished cake.
  float band = dot(vWorld, normalize(vec3(1., .45, .2))) - uSweep;
  light += (base * 1.3 + vec3(.16, .10, .03)) * exp(-band * band * 30.) * vLanded;
  light = light * (2.51 * light + .03) / (light * (2.43 * light + .59) + .14);
  color = vec4(pow(light, vec3(1. / 2.2)), 1.);
}`;
const FLOOR_VERTEX = `${COMMON}
layout(location=0) in vec2 aCorner; out vec3 vWorld;
void main() { vWorld = vec3(aCorner.x * 16., 0., aCorner.y * 16.); gl_Position = uView * vec4(vWorld, 1.); }`;
const FLOOR_FRAGMENT = `${COMMON}${SHADOW}
in vec3 vWorld; out vec4 color;
void main() {
  float d = length(vWorld.xz), shade = lit(vWorld, .001);
  vec3 pool = vec3(.36, .235, .085) * exp(-d * d * .16) * (.22 + .78 * shade);
  float trim = (1. - smoothstep(.006, .016, abs(d - 2.12))) * .55 + (1. - smoothstep(.003, .010, abs(d - 2.2))) * .35;
  vec3 ink = vec3(.043, .039, .047);
  color = vec4(ink + pool * .62 + vec3(.91, .71, .32) * trim * (.35 + .65 * shade) * smoothstep(0., .6, uIntro), mix(1., .74, exp(-d * d * .10)));
}`;

const SPADE_VERTEX = `${COMMON}
layout(location=0) in vec3 aVertex; layout(location=1) in vec3 aNormal; uniform vec4 uSpade; uniform bool uShadowPass; out vec3 vWorld, vNormal;
void main() { float c = cos(uSpade.y), s = sin(uSpade.y); mat3 turn = mat3(c, 0., -s, 0., 1., 0., s, 0., c);
  vWorld = turn * aVertex * uSpade.z + vec3(0., uSpade.x, 0.); vNormal = turn * normalize(aNormal + vec3(aVertex.xy * vec2(.55, .4), 0.) * step(.9, abs(aNormal.z))); gl_Position = (uShadowPass ? uLight : uView) * vec4(vWorld, 1.); }`;
const SPADE_FRAGMENT = `${COMMON}
in vec3 vWorld, vNormal; out vec4 color;
void main() { vec3 n = normalize(vNormal), eye = normalize(uEye - vWorld); if (dot(n, eye) < 0.) n = -n;
  vec3 r = reflect(-eye, n);
  // A small studio to reflect: a bright bar above, a warm wall on one side, darkness below.
  float sky = smoothstep(-.25, .75, r.y), bar = smoothstep(.10, .0, abs(r.y - .42)) + smoothstep(.16, .0, abs(r.x - .55)) * .8;
  vec3 metal = vec3(1., .52, .10) * (.05 + sky * .42 + bar * 1.1 + max(dot(n, normalize(vec3(.55, .95, .62))), 0.) * .35);
  metal += vec3(1., .85, .55) * pow(1. - max(dot(n, eye), 0.), 4.) * .5;
  float band = dot(vWorld, normalize(vec3(1., .45, .2))) - uSweep; metal += vec3(1., .8, .45) * exp(-band * band * 30.) * .8;
  metal = metal * (2.51 * metal + .03) / (metal * (2.43 * metal + .59) + .14); color = vec4(pow(metal, vec3(1. / 2.2)), 1.); }`;

function program(gl, vertex, fragment) {
  const built = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'The chip cake could not be prepared.');
    gl.attachShader(built, shader);
  }
  gl.linkProgram(built);
  if (!gl.getProgramParameter(built, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(built) || 'The chip cake could not be linked.');
  const locations = {};
  const count = gl.getProgramParameter(built, gl.ACTIVE_UNIFORMS);
  for (let index = 0; index < count; index += 1) { const { name } = gl.getActiveUniform(built, index); locations[name] = gl.getUniformLocation(built, name); }
  return { built, locations };
}

// A chip turned on a lathe: flat faces, a small bevel, a straight edge.
function chipMesh(sides) {
  const profile = [[0, .5], [.9, .5], [1, .36], [1, -.36], [.9, -.5], [0, -.5]];
  const normals = [[0, 1], [.72, .69], [1, 0], [.72, -.69], [0, -1]];
  const data = [];
  for (let strip = 0; strip < normals.length; strip += 1) for (let side = 0; side < sides; side += 1) {
    const corner = (point, step) => { const a = (side + step) / sides * TAU, [r, y] = profile[strip + point], [nr, ny] = normals[strip]; return [Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(a) * nr, ny, Math.sin(a) * nr]; };
    data.push(...corner(0, 0), ...corner(0, 1), ...corner(1, 1), ...corner(0, 0), ...corner(1, 1), ...corner(1, 0));
  }
  return new Float32Array(data);
}

// A solid gold spade: the outline is bevelled front and back, then given its thickness.
function spadeMesh() {
  const curves = [[[0, 1], [.16, .66], [.82, .34], [.82, -.16]], [[.82, -.16], [.82, -.62], [.30, -.70], [.12, -.36]], [[.12, -.36], [.14, -.72], [.24, -.90], [.42, -1]]];
  const half = curves.flatMap((c) => Array.from({ length: 14 }, (_, i) => { const t = i / 14, u = 1 - t; return [0, 1].map((k) => u ** 3 * c[0][k] + 3 * u * u * t * c[1][k] + 3 * u * t * t * c[2][k] + t ** 3 * c[3][k]); })).concat([[.42, -1]]);
  const outline = [...half, ...half.slice(1).reverse().map(([x, y]) => [-x, y])];
  const loop = (scale, z) => outline.map(([x, y]) => [x * scale, (y + .1) * scale - .1, z]);
  const loops = [loop(.84, .17), loop(1, .08), loop(1, -.08), loop(.84, -.17)], data = [];
  const triangle = (a, b, c) => {
    const u = b.map((n, i) => n - a[i]), v = c.map((n, i) => n - a[i]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...n) || 1;
    for (const point of [a, b, c]) data.push(...point, ...n.map((value) => value / length));
  };
  outline.forEach((_, i) => {
    const j = (i + 1) % outline.length;
    for (let k = 0; k < 3; k += 1) { triangle(loops[k][i], loops[k][j], loops[k + 1][j]); triangle(loops[k][i], loops[k + 1][j], loops[k + 1][i]); }
    triangle([0, -.1, .17], loops[0][j], loops[0][i]); triangle([0, -.1, -.17], loops[3][i], loops[3][j]);
  });
  return new Float32Array(data);
}

const cakeRadius = (height) => (height < 0 || height >= 1 ? -1 : TIER_RADII[Math.floor(height * TIER_RADII.length)]);
// The first growth step at which the cake, scaled up from its smallest size, contains this chip.
function stepFor(radius, height) {
  for (let step = 0; step <= GROW_STEPS; step += 1) {
    const scale = scaleAt(step);
    if (radius <= cakeRadius(height / scale) * scale) return step;
  }
  return -1;
}

export function chips(chip, layers = TIER_RADII.length * LAYERS_PER_TIER) {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const data = [], gap = chip * 2.03, rings = Math.floor((TIER_RADII[0] - chip) / gap);
  // Each slice fills its own arc of every ring, so the cake is round and the cuts are straight.
  for (let layer = 0; layer < layers; layer += 1) for (let ring = 0; ring <= rings; ring += 1) SLICES.forEach(({ from, to }, kind) => {
    const radius = (ring + .62) * gap, step = stepFor(radius + chip * .7, (layer + .5) / layers);
    if (step < 0) return;
    const start = from / 360 * TAU, arc = (to - from) / 360 * TAU, seats = Math.floor(arc * radius / gap + .12);
    for (let seat = 0; seat < seats; seat += 1) data.push(radius, start + arc * (seat + .5) / seats, (layer + .5) / layers * HEIGHT, step, random(), random(), random(), random(), kind, start + arc / 2);
  });
  return new Float32Array(data);
}

const multiply = (a, b) => a.map((_, i) => { const c = i >> 2, r = i & 3; return a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3]; });
function lookAt(eye, target) {
  const unit = (v) => { const l = Math.hypot(...v); return v.map((n) => n / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = unit(eye.map((n, i) => n - target[i])), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}
function perspective(fov, aspect, near, far, shiftX, shiftY) {
  const f = 1 / Math.tan(fov / 2);
  // The shift moves the picture on the canvas without bending the view.
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, -shiftX, -shiftY, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
}

/** Returns { draw(state), project(point), count }, or throws when this device cannot draw the cake well. */
export function createStage(canvas, { small = false } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, failIfMajorPerformanceCaveat: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 is not available.');
  const chip = small ? .088 : .068, layers = TIER_RADII.length * LAYERS_PER_TIER, shadowSize = small ? 1024 : 2048;
  const drawChips = program(gl, CHIP_VERTEX, CHIP_FRAGMENT), drawFloor = program(gl, FLOOR_VERTEX, FLOOR_FRAGMENT), drawSpade = program(gl, SPADE_VERTEX, SPADE_FRAGMENT);
  const mesh = chipMesh(small ? 16 : 24), spade = spadeMesh(), instances = chips(chip, layers), count = instances.length / 10;

  const buffer = (data) => { const made = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, made); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); };
  const attribute = (index, size, stride, offset, divisor) => { gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride * 4, offset * 4); gl.vertexAttribDivisor(index, divisor); };
  const chipArray = gl.createVertexArray(); gl.bindVertexArray(chipArray);
  buffer(mesh); attribute(0, 3, 6, 0, 0); attribute(1, 3, 6, 3, 0);
  buffer(instances); attribute(2, 4, 10, 0, 1); attribute(3, 4, 10, 4, 1); attribute(4, 2, 10, 8, 1);
  const spadeArray = gl.createVertexArray(); gl.bindVertexArray(spadeArray); buffer(spade); attribute(0, 3, 6, 0, 0); attribute(1, 3, 6, 3, 0);
  const floorArray = gl.createVertexArray(); gl.bindVertexArray(floorArray);
  buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])); attribute(0, 2, 2, 0, 0);

  const shadow = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadow);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, shadowSize, shadowSize);
  for (const [name, value] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
  const shadowTarget = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0);
  const reach = 3.4;
  const light = multiply([1 / reach, 0, 0, 0, 0, 1 / reach, 0, 0, 0, 0, -2 / 14, 0, 0, 0, -1, 1], lookAt([3.3, 5.7, 3.72], [0, .3, 0]));
  gl.enable(gl.DEPTH_TEST); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  let view = light;

  function uniforms({ built, locations }, state, eye, mirror, shadowPass) {
    gl.useProgram(built);
    const set = (name, method, ...value) => { if (locations[name]) gl[method](locations[name], ...value); };
    set('uView', 'uniformMatrix4fv', false, view); set('uLight', 'uniformMatrix4fv', false, light); set('uEye', 'uniform3fv', eye);
    for (const [name, value] of [['uIntro', state.intro], ['uGrow', state.grow], ['uCut', state.cut], ['uSweep', state.sweep], ['uMirror', mirror ? 1 : 0], ['uChip', chip], ['uThick', HEIGHT / layers * .97]]) set(name, 'uniform1f', value);
    set('uShadowPass', 'uniform1i', shadowPass ? 1 : 0); set('uShadow', 'uniform1i', 0);
  }
  const chipsPass = () => { gl.bindVertexArray(chipArray); gl.drawArraysInstanced(gl.TRIANGLES, 0, mesh.length / 6, count); };

  function spadePass(state, eye, shadowPass) {
    // It arrives last, stands on the top tier, and lifts clear when the cake is cut.
    const arrive = 1 - (1 - Math.min(1, Math.max(0, (state.intro - .8) / .2))) ** 3, scale = scaleAt(state.grow);
    const size = .30 * (.55 + .45 * scale) * arrive;
    if (size < .001) return;
    uniforms(drawSpade, state, eye, false, shadowPass);
    gl.uniform4f(drawSpade.locations.uSpade, HEIGHT * scale + size * 1.02 + (1 - arrive) * 1.4 + state.cut * .55, state.spin + (1 - arrive) * 6, size, 0);
    gl.bindVertexArray(spadeArray); gl.drawArrays(gl.TRIANGLES, 0, spade.length / 6);
  }

  function draw(state) {
    const ratio = Math.min(devicePixelRatio || 1, small ? 2 : 1.75), width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
    if (!width || !height || gl.isContextLost()) return;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const eye = [Math.sin(state.yaw) * Math.cos(state.pitch) * state.distance, Math.sin(state.pitch) * state.distance + state.aim, Math.cos(state.yaw) * Math.cos(state.pitch) * state.distance];
    view = multiply(perspective(.6, width / height, .5, 40, state.x, state.y), lookAt(eye, [0, state.aim, 0]));

    // The texture is the shadow target here, so it must not also be bound for reading.
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget); gl.viewport(0, 0, shadowSize, shadowSize); gl.clear(gl.DEPTH_BUFFER_BIT);
    uniforms(drawChips, state, eye, false, true); chipsPass(); spadePass(state, eye, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, shadow);
    gl.viewport(0, 0, width, height); gl.clearColor(.043, .039, .047, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    uniforms(drawChips, state, eye, true, false); chipsPass();
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.BLEND);
    uniforms(drawFloor, state, eye, false, false); gl.bindVertexArray(floorArray); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
    uniforms(drawChips, state, eye, false, false); chipsPass(); spadePass(state, eye, false);
  }
  /** Where a point of the scene sits on the canvas, as fractions of its width and height. */
  function project([x, y, z]) {
    const at = (r) => view[r] * x + view[r + 4] * y + view[r + 8] * z + view[r + 12];
    return [at(0) / at(3) * .5 + .5, .5 - at(1) / at(3) * .5];
  }
  return { draw, project, count };
}
