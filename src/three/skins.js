import * as THREE from 'three';
import { SEAT_COLORS, rotate, layoutFor } from '../game/geometry';
import { skinKey } from '../game/catalog';
import { hexToOklch } from '../game/colors';
import { rainbowHue } from '../game/rainbow';
import { makeCanvas, seeded, finish, makeWoodCanvas, makeFeltTexture, makeSwirlCanvas, finishMarble } from './textures';
import { blockCanvas, oreBlockCanvases, firstNightCanvas, stumpCanvas, grassFieldCanvas, workbenchFace, workbenchPips } from './minecraft';
import { wellMarble, wellBoard, wellPips } from './wellspring';
import { blitzBoard, blitzMarble } from './blitz';
import pingBadge from '../assets/discord-ping.png';
import czMarkUrl from '../assets/cz-mark.png';

const cache = new Map();
const cached = (key, build) => {
  if (!cache.has(key)) cache.set(key, build());
  return cache.get(key);
};

export const mix = (a, b, t) => `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;
const TAU = Math.PI * 2;

function wavyLine(ctx, { y0, amp, k, phase, width, color, alpha = 1, w = 512 }) {
  ctx.beginPath();
  for (let x = 0; x <= w; x += 4) {
    const y = y0 + Math.sin((x / w) * TAU * k + phase) * amp;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function veins(ctx, rand, { count, color, width, alpha, w, h, steps = 40 }) {
  for (let i = 0; i < count; i++) {
    let x = rand() * w;
    let y = rand() * h;
    let angle = rand() * TAU;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < steps; s++) {
      angle += (rand() - 0.5) * 0.9;
      x += Math.cos(angle) * 14;
      y += Math.sin(angle) * 14;
      ctx.lineTo(x, y);
    }
    ctx.globalAlpha = alpha * (0.5 + rand() * 0.5);
    ctx.strokeStyle = color;
    ctx.lineWidth = width * (0.4 + rand());
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function stars(ctx, rand, { count, w, h, color = '#ffffff', wrapX = false, wrapY = false, y0 = 0, y1 = h }) {
  const dxs = wrapX ? [-w, 0, w] : [0];
  const dys = wrapY ? [-h, 0, h] : [0];
  for (let i = 0; i < count; i++) {
    ctx.globalAlpha = 0.3 + rand() * 0.7;
    ctx.fillStyle = color;
    const r = rand() < 0.08 ? 1.8 : 0.5 + rand() * 0.9;
    const x = rand() * w;
    const y = y0 + rand() * (y1 - y0);
    dxs.forEach((dx) => dys.forEach((dy) => {
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, r, 0, TAU);
      ctx.fill();
    }));
  }
  ctx.globalAlpha = 1;
}

function nebula(ctx, rand, { colors, count, w, h, alpha = 0.35, wrapX = false }) {
  ctx.globalCompositeOperation = 'lighter';
  const dxs = wrapX ? [-w, 0, w] : [0];
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const r = 30 + rand() * 90;
    dxs.forEach((dx) => {
      const g = ctx.createRadialGradient(x + dx, y, 0, x + dx, y, r);
      g.addColorStop(0, colors[i % colors.length]);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y - r, r * 2, r * 2);
    });
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

const crisp = (tex) => {
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 1;
  return tex;
};

// Hard texels up close, but mipmapped so a 16px block seen from the table camera averages instead of shimmering
const pixelMips = (tex) => {
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
};

// 8-bit post step: 2px ordered dither plus a 6-level-per-channel palette, run on the final pixel color
export const ARCADE_GLSL = `
float arcadeBayer(vec2 p) {
  p = mod(floor(p), 4.0);
  vec2 lo = mod(p, 2.0);
  vec2 hi = floor(p / 2.0);
  return (4.0 * mod(2.0 * lo.x + 3.0 * lo.y, 4.0) + mod(2.0 * hi.x + 3.0 * hi.y, 4.0)) / 16.0;
}
vec3 arcadeQuant(vec3 c) {
  float d = arcadeBayer(gl_FragCoord.xy * 0.5) - 0.5;
  return floor(clamp(c, 0.0, 1.0) * 5.0 + d * 0.85 + 0.5) / 5.0;
}`;
const ARCADE_POST = '#include <dithering_fragment>\ngl_FragColor.rgb = arcadeQuant(gl_FragColor.rgb);';

// NES post step: keeps each surface's own color and crunches its lighting into three flat shades, dithered on the deck's own pixel grid
const NES_GLSL = `
float nesBayer(vec2 p) {
  p = mod(floor(p), 4.0);
  vec2 lo = mod(p, 2.0);
  vec2 hi = floor(p / 2.0);
  return (4.0 * mod(2.0 * lo.x + 3.0 * lo.y, 4.0) + mod(2.0 * hi.x + 3.0 * hi.y, 4.0)) / 16.0;
}`;
const NES_SHADE = `{
  vec3 lum = vec3(0.299, 0.587, 0.114);
  float shade = dot(outgoingLight, lum) / max(dot(diffuseColor.rgb, lum), 0.004);
  vec3 cell = floor(vNesPos * 16.0);
  #ifdef NES_FLAT
    float step3 = floor(shade * 3.0 + 0.5) / 3.0;
  #else
    float step3 = floor(shade * 3.0 + nesBayer(cell.xz + cell.y * vec2(1.0, 2.0))) / 3.0;
  #endif
  outgoingLight = diffuseColor.rgb * clamp(step3, 1.0 / 3.0, 4.0 / 3.0);
}
#include <opaque_fragment>`;
const nesCompile = (shader, flat = false) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vNesPos;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 nesPos = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        nesPos = instanceMatrix * nesPos;
      #endif
      vNesPos = (modelMatrix * nesPos).xyz;`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${flat ? '#define NES_FLAT\n' : ''}varying vec3 vNesPos;\n${NES_GLSL}`).replace('#include <opaque_fragment>', NES_SHADE);
};
export const NES_PROPS = { onBeforeCompile: (shader) => nesCompile(shader), customProgramCacheKey: () => 'nes-shade' };
export function nesPatch(material, { flat = false } = {}) {
  const prev = material.onBeforeCompile;
  const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey') ? material.customProgramCacheKey : null;
  const key = own ? own.call(material) : String(prev);
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    nesCompile(shader, flat);
  };
  material.customProgramCacheKey = () => `${own ? own.call(material) : key}|nes-shade${flat ? '-flat' : ''}`;
  return material;
}

const HEART = ['0110110', '1111111', '1111111', '0111110', '0011100', '0001000'];
const STAR = ['0001000', '0001000', '1111111', '0111110', '0011100', '0110110', '1100011'];
const COIN = ['00111100', '01111110', '11110011', '11110011', '11110011', '11110011', '01111110', '00111100'];

function pixelRows(ctx, rows, x0, y0, color) {
  ctx.fillStyle = color;
  rows.forEach((row, y) => [...row].forEach((bit, x) => bit === '1' && ctx.fillRect(x0 + x, y0 + y, 1, 1)));
}

const INVADER = ['00100100', '00011000', '00111100', '01011010', '11111111', '10100101'];
const CROWN = ['1001001', '1101011', '1111111', '1111111', '0111110'];
const ARCADE_ICONS = [[HEART, STAR], [INVADER, COIN], [CROWN, HEART], [STAR, INVADER]];
// All integer-cycle and clamped-smooth: no vertical jumps anywhere, so the stripe never visibly "cuts"
const ARCADE_WAVES = [
  (p) => Math.sin(p * TAU * 2),
  (p) => Math.max(-1, Math.min(1, Math.sin(p * TAU * 2 + Math.PI / 4) * 2.2)),
  (p) => 1 - 4 * Math.abs(((p * 3) % 1) - 0.5),
  (p) => (Math.sin(p * TAU * 2) + 0.5 * Math.sin(p * TAU * 6 + 0.9)) / 1.5,
];

function arcadeMarbleCanvases(c, seat) {
  const [base, bctx] = makeCanvas(64, 32);
  const [glow, gctx] = makeCanvas(64, 32);
  const rand = seeded(88 + seat);
  const [bgA, bgB] = [mix(c.dark, '#000000', 0.78), mix(c.dark, '#000000', 0.6)];
  for (let y = 0; y < 32; y += 4) for (let x = 0; x < 64; x += 4) {
    bctx.fillStyle = (x + y) % 8 ? bgA : bgB;
    bctx.fillRect(x, y, 4, 4);
  }
  gctx.fillStyle = '#000';
  gctx.fillRect(0, 0, 64, 32);
  for (let x = 0; x < 64; x++) {
    const y = 14 + Math.round(ARCADE_WAVES[seat % 4](x / 64) * 5);
    [[-1, c.light], [0, c.main], [1, c.main], [2, c.dark]].forEach(([dy, color]) => {
      bctx.fillStyle = color;
      bctx.fillRect(x, y + dy, 1, 1);
    });
    gctx.fillStyle = c.light;
    gctx.fillRect(x, y - 1, 1, 1);
    gctx.fillStyle = c.main;
    gctx.fillRect(x, y, 1, 1);
  }
  [4, 36].forEach((x, i) => {
    [[bctx, bgA], [gctx, '#000']].forEach(([ctx, bg]) => {
      ctx.fillStyle = bg;
      ctx.fillRect(x - 1, 9 + i * 2, 10, 10);
      pixelRows(ctx, ARCADE_ICONS[seat % 4][i], x + 1, 10 + i * 2, i ? '#ffe94d' : '#ffffff');
    });
  });
  for (let i = 0; i < 40; i++) {
    const x = Math.floor(rand() * 64);
    const y = Math.floor(rand() * 32);
    [bctx, gctx].forEach((ctx) => {
      ctx.fillStyle = rand() > 0.5 ? '#ffffff' : '#2fe6ff';
      ctx.fillRect(x, y, 1, 1);
    });
  }
  return [base, glow];
}

function ghostFace(ctx, x, y, s, color) {
  ctx.fillStyle = color;
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.ellipse(x + side * 0.3 * s, y - 0.1 * s, 0.11 * s, 0.2 * s, 0, 0, TAU);
    ctx.fill();
  });
  ctx.beginPath();
  ctx.ellipse(x, y + 0.42 * s, 0.1 * s, 0.17 * s, 0, 0, TAU);
  ctx.fill();
}

// Seat order is Red, Blue, Yellow, Green; pockets stay a deep shade of the seat so no two phases read alike
const GEM_PHASES = [
  { deep: '#2a0006', mid: '#a5001a', bright: '#ff2a40', glint: '#ff9aa6' },
  { deep: '#030b33', mid: '#0a3cc0', bright: '#2f8dff', glint: '#a8d6ff' },
  { deep: '#2e1500', mid: '#c27400', bright: '#ffc61f', glint: '#fff1a6' },
  { deep: '#00221a', mid: '#008a4c', bright: '#1fe582', glint: '#a6ffd2' },
];

// Every seat gets its own sky: magenta nova, violet deep field, twin amber suns, emerald rift band
const GALAXY_PHASES = [
  { bg: '#160409', accent: '#ff4f9a', deep: '#70102f', star: '#ffd9e8', motif: 'nova' },
  { bg: '#050a1e', accent: '#6a3cff', deep: '#1a2380', star: '#d0e2ff' },
  { bg: '#150d02', accent: '#ff8a1f', deep: '#7c3f00', star: '#ffefc4', motif: 'binary' },
  { bg: '#02130c', accent: '#1fd491', deep: '#0a5c3d', star: '#c9ffe4', motif: 'band' },
];

function railMarble(c, seat, key, params, color, emissive) {
  const uniforms = { uTime: { value: 0 }, uMain: { value: new THREE.Color(c.main) }, uDark: { value: new THREE.Color(c.dark) }, uLight: { value: new THREE.Color(c.light) } };
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  return {
    ...params,
    customProgramCacheKey: () => key,
    onBeforeCompile: (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRailPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRailPos = normalize(position);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRailPos;\nuniform float uTime;\nuniform vec3 uMain;\nuniform vec3 uDark;\nuniform vec3 uLight;')
        .replace('#include <color_fragment>', `#include <color_fragment>\nvec3 p = vRailPos;\n${color}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${emissive}`);
    },
    animate: (m, t) => (uniforms.uTime.value = still?.matches ? 0 : t + seat * 0.9),
  };
}

function signalMarble(c, seat) {
  return railMarble(c, seat, 'train-signal-lamp', { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 }, `
    float hood = 1.0 - smoothstep(0.15, 0.165, abs(p.z));
    float r = acos(clamp(abs(p.z), 0.0, 1.0)) / 1.42;
    float ring = fract(r * 4.0);
    float lens = 1.0 - hood;
    vec3 glass = mix(uDark, uMain, 0.55 + 0.45 * smoothstep(0.0, 0.85, ring));
    glass = mix(glass, uLight, (1.0 - smoothstep(0.0, 0.3, r)) * 0.9);
    float a = atan(p.y, p.x);
    vec3 hoodCol = vec3(0.86, 0.88, 0.9);
    float rivet = (1.0 - smoothstep(0.035, 0.05, length(vec2(fract(a * 1.9099) - 0.5, p.z * 4.0)))) * hood;
    diffuseColor.rgb = mix(glass, hoodCol, hood);
    diffuseColor.rgb = mix(diffuseColor.rgb, hoodCol * 0.55, rivet);
    float railGlow = lens * (0.45 + 0.55 * smoothstep(0.0, 0.85, ring) + (1.0 - smoothstep(0.0, 0.3, r))) * (0.8 + 0.2 * sin(uTime * 1.6));
  `, `
    totalEmissiveRadiance += mix(uMain, uLight, 0.25) * railGlow * 0.8;
    metalnessFactor = mix(metalnessFactor, 1.0, hood);
    roughnessFactor = mix(roughnessFactor, 0.14, hood);
  `);
}

function knitStitches(ctx, { x0 = 0, y0 = 0, w, h, cols, rows, colorAt, fuzz = 0, seed = 1, hi = 0.22 }) {
  const rand = seeded(seed);
  const sw = w / cols;
  const sh = h / rows;
  for (let r = -1; r <= rows; r++) {
    for (let col = 0; col < cols; col++) {
      const color = colorAt(((col % cols) + cols) % cols, Math.min(rows - 1, Math.max(0, r)));
      const cx = x0 + (col + 0.5) * sw;
      const cy = y0 + (r + 0.5) * sh;
      [-1, 1].forEach((side) => {
        ctx.save();
        ctx.translate(cx + side * sw * 0.22, cy);
        ctx.rotate(side * -0.52);
        ctx.fillStyle = mix(color, '#000000', 0.42);
        ctx.beginPath();
        ctx.ellipse(0, sh * 0.04, sw * 0.27, sh * 0.66, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.ellipse(0, -sh * 0.02, sw * 0.23, sh * 0.6, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = mix(color, '#ffffff', hi);
        ctx.beginPath();
        ctx.ellipse(-side * sw * 0.03, -sh * 0.16, sw * 0.1, sh * 0.34, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = mix(color, '#000000', 0.25);
        ctx.lineWidth = Math.max(0.6, sw * 0.03);
        for (let f = -1; f <= 1; f += 2) {
          ctx.beginPath();
          ctx.moveTo(f * sw * 0.08, -sh * 0.5);
          ctx.quadraticCurveTo(f * sw * 0.14, 0, f * sw * 0.06, sh * 0.5);
          ctx.stroke();
        }
        ctx.restore();
      });
    }
  }
  for (let i = 0; i < fuzz; i++) {
    const x = x0 + rand() * w;
    const y = y0 + rand() * h;
    const a = rand() * TAU;
    const l = sw * (0.15 + rand() * 0.35);
    ctx.strokeStyle = `rgba(255,255,255,${0.05 + rand() * 0.12})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.stroke();
  }
}

const SNOWFLAKE = ['...#...', '.#.#.#.', '..###..', '#######', '..###..', '.#.#.#.', '...#...'];
const KNIT_TREE = ['...#...', '..###..', '..###..', '.#####.', '..###..', '#######', '...#...'];

function handKnit(c, seat, motif) {
  const W = 1024, H = 512, cols = 36, rows = 21;
  const { r, g, b } = new THREE.Color(c.main);
  const ink = r * 0.213 + g * 0.715 + b * 0.072 > 0.48 ? '#653237' : '#f6deaf';
  const isMotif = (col, row) => {
    const patch = Math.floor(col / 9);
    const x = col % 9 - 1;
    const y = row - 2 - (patch % 2) * 6;
    return motif[y]?.[x] === '#';
  };
  const [canvas, ctx] = makeCanvas(W, H);
  ctx.fillStyle = mix(c.main, '#000000', 0.22);
  ctx.fillRect(0, 0, W, H);
  knitStitches(ctx, { w: W, h: H, cols, rows, colorAt: (col, row) => isMotif(col, row) ? ink : c.main, fuzz: 400, seed: 31 + seat, hi: 0.08 });
  const [bump, bctx] = makeCanvas(W, H);
  bctx.fillStyle = '#777';
  bctx.fillRect(0, 0, W, H);
  knitStitches(bctx, { w: W, h: H, cols, rows, colorAt: () => '#aaa' });
  const [glow, gctx] = makeCanvas(W, H);
  gctx.fillStyle = '#000';
  gctx.fillRect(0, 0, W, H);
  knitStitches(gctx, { w: W, h: H, cols, rows, colorAt: (col, row) => isMotif(col, row) ? '#fff' : '#000', hi: 0 });
  const time = { value: 0 };
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  return {
    map: finishMarble(canvas), bumpMap: finishMarble(bump), bumpScale: 0.55, roughness: 0.94,
    sheen: 0.45, sheenColor: c.light, envMapIntensity: 0.62,
    emissiveMap: finishMarble(glow), emissive: ink,
    onBeforeCompile: (shader) => {
      shader.uniforms.uKnitTime = time;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uKnitTime;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float passingStitch = pow(0.5 + 0.5 * cos((vEmissiveMapUv.y * 2.0 - uKnitTime) * 6.283185), 8.0);
          totalEmissiveRadiance *= 0.1 + 0.85 * passingStitch;`);
    },
    customProgramCacheKey: () => 'marble-hand-knit',
    animate: (_, t) => { time.value = motion?.matches ? 0 : t * 0.48 + seat * 0.18; },
  };
}

const MARBLES = {
  wellspring: (c) => wellMarble(c),
  blitz: (c) => blitzMarble(c),
  // Each face of an invisible cube gets the 16px ore block, projected from object space so it rolls with the marble
  minecraft: (c, seat) => {
    const [base, glow] = oreBlockCanvases(seat, c !== SEAT_COLORS[seat] ? c : null);
    const pixelMap = (canvas) => {
      const map = pixelMips(finishMarble(canvas));
      map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
      return map;
    };
    const uniforms = { uOreGlow: { value: 0.35 } };
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    return {
      map: pixelMap(base), emissiveMap: pixelMap(glow), emissive: '#ffffff', emissiveIntensity: 1,
      roughness: 0.82, clearcoat: 0.25, clearcoatRoughness: 0.5,
      onBeforeCompile: (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vOrePos;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOrePos = position;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vOrePos;\nuniform float uOreGlow;')
          .replace('#include <map_fragment>', `
            vec3 oreN = normalize(vOrePos);
            vec3 oreA = abs(oreN);
            vec2 oreUv = oreA.x >= oreA.y && oreA.x >= oreA.z ? vec2(oreN.z * sign(oreN.x), oreN.y) / oreA.x
              : oreA.y >= oreA.z ? vec2(oreN.x, oreN.z * sign(oreN.y)) / oreA.y
              : vec2(-oreN.x * sign(oreN.z), oreN.y) / oreA.z;
            oreUv = clamp(oreUv * 0.5 + 0.5, 0.001, 0.999);
            float oreEdge = max(abs(oreUv.x - 0.5), abs(oreUv.y - 0.5));
            diffuseColor *= texture2D(map, oreUv);
            diffuseColor.rgb *= 0.8 - smoothstep(0.43, 0.5, oreEdge) * 0.3;`)
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = texture2D(emissiveMap, oreUv).rgb * uOreGlow;');
      },
      customProgramCacheKey: () => 'marble-minecraft-ore-block',
      animate: (m, t) => { uniforms.uOreGlow.value = 0.35 + 0.2 * Math.max(0, Math.sin((still?.matches ? 0 : t) * 1.4 + seat * 1.7)) ** 3; },
    };
  },
  arcade: (c, seat) => {
    const [base, glow] = arcadeMarbleCanvases(c, seat);
    const map = crisp(finishMarble(base));
    const emissiveMap = crisp(finishMarble(glow));
    const uniforms = { uTime: { value: 0 }, uRim: { value: new THREE.Color(c.light) } };
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform vec3 uRim;\n${ARCADE_GLSL}`)
        .replace('#include <emissivemap_fragment>', `{
          vec2 uv = vEmissiveMapUv;
          vec3 lit = texture2D(emissiveMap, uv).rgb;
          float tick = floor(uTime * 6.0);
          float blink = mod(tick + floor(uv.x * 8.0), 4.0) < 1.0 ? 0.3 : 1.0;
          float scan = step(0.5, fract(uv.y * 16.0 - tick / 16.0));
          float rim = pow(1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 3.0);
          totalEmissiveRadiance = lit * blink * (0.7 + 0.5 * scan) + uRim * floor(rim * 3.0) / 3.0 * 0.7;
        }`)
        .replace('#include <dithering_fragment>', ARCADE_POST);
    };
    return {
      map,
      emissiveMap,
      emissive: '#ffffff',
      emissiveIntensity: 1,
      roughness: 0.35,
      clearcoat: 0.6,
      clearcoatRoughness: 0.2,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-arcade-8bit',
      animate: (m, t) => (uniforms.uTime.value = reducedMotion?.matches ? 0 : t + seat * 0.7),
    };
  },
  // Defuse set: Doppler-style anodized gem, one phase per seat, painted in object space so it rolls with the marble
  defuse: (c, seat) => {
    const gem = c === SEAT_COLORS[seat]
      ? GEM_PHASES[seat]
      : { deep: mix(c.dark, '#000000', 0.68), mid: mix(c.main, c.dark, 0.3), bright: c.main, glint: c.light };
    const color = (hex) => ({ value: new THREE.Color(hex) });
    const uniforms = { uTime: { value: 0 }, uSeed: { value: seat * 7.31 + 2.0 }, uDeep: color(gem.deep), uMid: color(gem.mid), uBright: color(gem.bright), uGlint: color(gem.glint) };
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGemPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGemPos = normalize(position);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uSeed;\nuniform vec3 uDeep;\nuniform vec3 uMid;\nuniform vec3 uBright;\nuniform vec3 uGlint;\nvarying vec3 vGemPos;\n${SKIN_NOISE_GLSL}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 gp = vGemPos * 1.5 + uSeed;
          vec3 warp = vec3(skFbm3(gp), skFbm3(gp + 5.2), skFbm3(gp + 9.7));
          float flow = skFbm3(vGemPos * 2.1 + warp * 2.6 + uSeed * 0.5);
          float vein = pow(1.0 - abs(sin(flow * 15.0 + warp.x * 4.0)), 10.0);
          vec3 gemCol = mix(uDeep, uMid, smoothstep(0.32, 0.5, flow));
          gemCol = mix(gemCol, uBright, smoothstep(0.5, 0.66, flow));
          gemCol += uGlint * vein * smoothstep(0.42, 0.6, flow) * 0.35;
          diffuseColor.rgb = gemCol;`)
        .replace('#include <emissivemap_fragment>', `{
          vec3 n = normalize(normal);
          float ndv = max(dot(n, normalize(vViewPosition)), 0.0);
          float rim = pow(1.0 - ndv, 3.0);
          float sweep = pow(0.5 + 0.5 * sin(dot(n, normalize(vec3(0.6, 0.8, 0.2))) * 5.0 - uTime * 0.9), 10.0);
          totalEmissiveRadiance = uMid * 0.07 + uGlint * (rim * 0.4 + sweep * 0.14);
        }`);
    };
    return {
      metalness: 0.62,
      roughness: 0.17,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.5,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-defuse-gem',
      animate: (m, t) => (uniforms.uTime.value = reducedMotion?.matches ? 0 : t + seat * 1.1),
    };
  },
  classic: (c, seat) => ({ map: finishMarble(makeSwirlCanvas(c, 11 + seat * 7)), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.04 }),
  gloss: (c) => {
    const [canvas, ctx] = makeCanvas(256, 128);
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, c.dark);
    g.addColorStop(0.5, c.main);
    g.addColorStop(1, c.dark);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
    return { map: finishMarble(canvas), roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02 };
  },
  clay: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(40 + seat);
    ctx.fillStyle = mix(c.main, '#8a7f76', 0.25);
    ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${rand() * 0.25})` : `rgba(0,0,0,${rand() * 0.3})`;
      ctx.fillRect(rand() * 512, rand() * 256, 1 + rand() * 2.5, 1 + rand() * 2.5);
    }
    return { map: finishMarble(canvas), roughness: 0.85, clearcoat: 0 };
  },
  stripes: (c) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    ctx.fillStyle = '#fff5ec';
    ctx.fillRect(0, 0, 512, 256);
    for (let i = -2; i < 10; i++) wavyLine(ctx, { y0: i * 34, amp: 26, k: 1, phase: 0, width: 17, color: i % 2 ? c.main : c.dark });
    return { map: finishMarble(canvas), roughness: 0.12, clearcoat: 1 };
  },
  pearl: (c) => ({
    color: mix(c.main, '#ffffff', 0.5),
    roughness: 0.22,
    clearcoat: 1,
    iridescence: 1,
    iridescenceIOR: 1.6,
    iridescenceThicknessRange: [200, 650],
    sheen: 1,
    sheenColor: new THREE.Color(c.light),
  }),
  metal: (c) => ({ color: mix(c.main, '#ffffff', 0.15), metalness: 1, roughness: 0.14, envMapIntensity: 1.7 }),
  stone: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(70 + seat);
    ctx.fillStyle = mix(c.main, '#ffffff', 0.15);
    ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 18; i++) {
      const x = rand() * 512;
      const y = rand() * 256;
      const g = ctx.createRadialGradient(x, y, 0, x, y, 40 + rand() * 90);
      const tone = i % 3 === 0 ? c.dark : i % 3 === 1 ? c.light : c.main;
      g.addColorStop(0, tone);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 512, 256);
    }
    ctx.globalAlpha = 1;
    veins(ctx, rand, { count: 14, color: c.dark, width: 3, alpha: 0.85, w: 512, h: 256 });
    veins(ctx, rand, { count: 7, color: '#ffffff', width: 1.4, alpha: 0.45, w: 512, h: 256 });
    return { map: finishMarble(canvas), roughness: 0.25, clearcoat: 0.8 };
  },
  galaxy: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(90 + seat);
    const phase = c === SEAT_COLORS[seat]
      ? GALAXY_PHASES[seat]
      : { bg: mix(c.dark, '#03030a', 0.8), accent: c.main, deep: c.dark, star: mix(c.light, '#ffffff', 0.55), motif: GALAXY_PHASES[seat % 4].motif };
    ctx.fillStyle = phase.bg;
    ctx.fillRect(0, 0, 512, 256);
    nebula(ctx, rand, { colors: [c.main, c.light, phase.accent, phase.deep], count: 26, w: 512, h: 256, wrapX: true });
    ctx.globalCompositeOperation = 'lighter';
    const core = (x, y, r, color) => [-512, 0, 512].forEach((dx) => {
      const g = ctx.createRadialGradient(x + dx, y, 0, x + dx, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y - r, r * 2, r * 2);
    });
    if (phase.motif === 'nova') { core(150, 108, 110, phase.accent); core(150, 108, 44, '#ffffff'); }
    else if (phase.motif === 'binary') { core(150, 88, 76, phase.accent); core(150, 88, 26, '#fff3d8'); core(362, 168, 60, c.light); core(362, 168, 20, '#ffffff'); }
    else if (phase.motif === 'band') {
      const band = ctx.createLinearGradient(0, 74, 0, 182);
      band.addColorStop(0, 'rgba(0,0,0,0)');
      band.addColorStop(0.5, phase.accent);
      band.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = band;
      ctx.fillRect(0, 0, 512, 256);
      ctx.globalAlpha = 1;
      stars(ctx, rand, { count: 260, w: 512, h: 256, color: phase.star, y0: 96, y1: 160, wrapX: true });
    }
    ctx.globalCompositeOperation = 'source-over';
    stars(ctx, rand, { count: 420, w: 512, h: 256, color: phase.star, wrapX: true });
    const tex = finishMarble(canvas);
    return { map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.55, roughness: 0.08, clearcoat: 1 };
  },
  lava: (c, seat) => {
    const rand = seeded(110 + seat);
    const [rock, rctx] = makeCanvas(512, 256);
    rctx.fillStyle = '#1b110d';
    rctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 1800; i++) {
      rctx.fillStyle = `rgba(${rand() > 0.5 ? '70,50,40' : '0,0,0'},${rand() * 0.5})`;
      rctx.fillRect(rand() * 512, rand() * 256, 2 + rand() * 4, 2 + rand() * 4);
    }
    const [glow, gctx] = makeCanvas(512, 256);
    gctx.fillStyle = '#000';
    gctx.fillRect(0, 0, 512, 256);
    [rctx, gctx].forEach((ctx, i) => {
      const r = seeded(120 + seat);
      ctx.shadowColor = c.light;
      ctx.shadowBlur = i ? 8 : 4;
      veins(ctx, r, { count: 16, color: i ? '#ffffff' : c.main, width: 4, alpha: 1, w: 512, h: 256, steps: 30 });
      ctx.shadowBlur = 0;
    });
    return {
      map: finishMarble(rock),
      emissiveMap: finishMarble(glow),
      emissive: c.light,
      emissiveIntensity: 1.6,
      roughness: 0.7,
      animate: (m, t) => (m.emissiveIntensity = 1.3 + Math.sin(t * 2.2 + seat) * 0.6),
    };
  },
  frost: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(130 + seat);
    const ice = mix(c.main, '#9fdcff', 0.14);
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, mix(c.dark, '#0a2a44', 0.35));
    g.addColorStop(0.5, ice);
    g.addColorStop(1, mix(c.dark, '#0a2a44', 0.35));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 14; i++) {
      const x = rand() * 512;
      const y = 30 + rand() * 196;
      const r = 30 + rand() * 70;
      const color = i % 3 ? mix(c.dark, '#06243a', 0.3) : mix(c.main, '#bfe9ff', 0.45);
      [x - 512, x, x + 512].forEach((px) => {
        const blob = ctx.createRadialGradient(px, y, 0, px, y, r);
        blob.addColorStop(0, color);
        blob.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = blob;
        ctx.fillRect(px - r, y - r, r * 2, r * 2);
      });
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    const fern = (x, y, angle, len, depth) => {
      if (depth === 0 || len < 2) return;
      const x2 = x + Math.cos(angle) * len;
      const y2 = y + Math.sin(angle) * len;
      ctx.lineWidth = 0.6 + depth * 0.55;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      for (let i = 1; i <= 3; i++) {
        const bx = x + ((x2 - x) * i) / 4;
        const by = y + ((y2 - y) * i) / 4;
        fern(bx, by, angle + 1.05, len * 0.42, depth - 1);
        fern(bx, by, angle - 1.05, len * 0.42, depth - 1);
      }
      fern(x2, y2, angle + (rand() - 0.5) * 0.4, len * 0.62, depth - 1);
    };
    for (let i = 0; i < 14; i++) {
      ctx.strokeStyle = `rgba(232, 248, 255, ${0.35 + rand() * 0.35})`;
      fern(40 + rand() * 432, 30 + rand() * 196, rand() * TAU, 20 + rand() * 22, 3);
    }
    veins(ctx, rand, { count: 6, color: '#e8f8ff', width: 1, alpha: 0.45, w: 512, h: 256, steps: 16 });
    stars(ctx, rand, { count: 120, w: 512, h: 256, color: '#f2fbff', wrapX: true });
    return { map: finishMarble(canvas), roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.04, iridescence: 0.2, envMapIntensity: 1.2 };
  },
  gold: (c, seat) => {
    const rand = seeded(150 + seat);
    const [canvas, ctx] = makeCanvas(512, 256);
    const [mr, mctx] = makeCanvas(512, 256);
    ctx.fillStyle = c.dark;
    ctx.fillRect(0, 0, 512, 256);
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, c.dark);
    g.addColorStop(0.5, c.main);
    g.addColorStop(1, c.dark);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
    mctx.fillStyle = 'rgb(0,28,0)';
    mctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 90; i++) {
      const x = rand() * 512;
      const y = rand() * 256;
      const r = 4 + rand() * 14;
      const points = Array.from({ length: 5 + Math.floor(rand() * 3) }, (_, k) => {
        const a = (k / 6) * TAU + rand() * 0.6;
        const d = r * (0.5 + rand() * 0.6);
        return [x + Math.cos(a) * d, y + Math.sin(a) * d];
      });
      [
        [ctx, rand() > 0.5 ? '#f6cf5c' : '#e0a93a'],
        [mctx, 'rgb(0,70,255)'],
      ].forEach(([cx, fill]) => {
        cx.beginPath();
        points.forEach(([px, py], k) => (k ? cx.lineTo(px, py) : cx.moveTo(px, py)));
        cx.closePath();
        cx.fillStyle = fill;
        cx.fill();
      });
    }
    const metal = finishMarble(mr);
    metal.colorSpace = THREE.NoColorSpace;
    return { map: finishMarble(canvas), metalnessMap: metal, roughnessMap: metal, metalness: 1, roughness: 1, clearcoat: 1, envMapIntensity: 1.5 };
  },
  holo: (c) => ({
    color: mix(c.main, '#ffffff', 0.3),
    metalness: 0.55,
    roughness: 0.1,
    clearcoat: 1,
    iridescence: 1,
    iridescenceIOR: 2.1,
    iridescenceThicknessRange: [100, 900],
    envMapIntensity: 1.6,
  }),
  storm: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(170 + seat);
    ctx.fillStyle = mix(c.dark, '#000000', 0.45);
    ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 9; i++) {
      wavyLine(ctx, { y0: 20 + rand() * 216, amp: 20 + rand() * 50, k: 1 + Math.floor(rand() * 3), phase: rand() * TAU, width: 4 + rand() * 18, color: [c.main, c.light, '#ffffff'][i % 3], alpha: 0.35 + rand() * 0.5 });
    }
    const tex = finishMarble(canvas);
    return {
      map: tex,
      emissiveMap: tex,
      emissive: '#ffffff',
      emissiveIntensity: 0.6,
      roughness: 0.1,
      clearcoat: 1,
      animate: (m, t) => (tex.offset.x = (t * 0.07 + seat * 0.25) % 1),
    };
  },
  wild: (c) => {
    const time = { value: 0 };
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    return {
      roughness: 0.21, metalness: 0.22, clearcoat: 1, clearcoatRoughness: 0.09,
      customProgramCacheKey: () => 'wild-enamel-ball',
      onBeforeCompile: (shader) => {
        Object.assign(shader.uniforms, { uCaptureTime: time, uShellColor: { value: new THREE.Color(c.main) } });
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCapturePos;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCapturePos = normalize(position);');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCapturePos;\nuniform float uCaptureTime;\nuniform vec3 uShellColor;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec3 p = normalize(vCapturePos);
            float seam = 1.0 - smoothstep(0.047, 0.059, abs(p.y));
            float button = length(p.xy) + step(p.z, 0.0) * 2.0;
            float bezel = 1.0 - smoothstep(0.25, 0.265, button);
            float trim = (1.0 - smoothstep(0.015, 0.025, abs(abs(p.y) - 0.073))) * (1.0 - bezel);
            float rim = 1.0 - smoothstep(0.009, 0.018, abs(button - 0.214));
            float core = 1.0 - smoothstep(0.157, 0.169, button);
            float pulse = 0.5 + 0.5 * sin(uCaptureTime * 2.4);
            vec3 enamel = mix(vec3(0.82, 0.87, 0.84), uShellColor, smoothstep(-0.02, 0.02, p.y));
            diffuseColor.rgb = mix(enamel, vec3(0.013, 0.023, 0.03), max(seam, bezel));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.83, 0.61, 0.25), trim);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.97, 0.96), core);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.94, 0.69), rim);
          `)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            totalEmissiveRadiance += vec3(0.22, 1.0, 0.63) * rim * (0.4 + pulse * 0.9);
          `);
      },
      animate: (m, t) => { time.value = motion?.matches ? 0 : t; },
    };
  },
  train: signalMarble,
  dots: (c) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    ctx.fillStyle = c.main;
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#fff8ee';
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 8; col++) {
        ctx.beginPath();
        ctx.arc(col * 64 + (row % 2) * 32, 22 + row * 42, 13, 0, TAU);
        ctx.fill();
      }
    }
    return { map: finishMarble(canvas), roughness: 0.1, clearcoat: 1 };
  },
  camo: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(180 + seat);
    ctx.fillStyle = mix(c.main, '#6b6a3a', 0.35);
    ctx.fillRect(0, 0, 512, 256);
    const tones = [c.dark, mix(c.main, '#2d2a1a', 0.5), mix(c.light, '#8a8a5a', 0.4), '#2b2a20'];
    for (let i = 0; i < 46; i++) {
      const x = rand() * 512;
      const y = rand() * 256;
      ctx.fillStyle = tones[i % tones.length];
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU;
        const r = 18 + rand() * 34;
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.7);
      }
      ctx.closePath();
      [-512, 0, 512].forEach((dx) => {
        ctx.save();
        ctx.translate(dx, 0);
        ctx.fill();
        ctx.restore();
      });
    }
    return { map: finishMarble(canvas), roughness: 0.65, clearcoat: 0.2 };
  },
  honey: (c) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const amber = mix(c.main, '#f0a020', 0.45);
    ctx.fillStyle = amber;
    ctx.fillRect(0, 0, 512, 256);
    const R = 22;
    const w = Math.sqrt(3) * R;
    ctx.strokeStyle = mix(c.dark, '#7a4a05', 0.5);
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    for (let row = -1; row < 8; row++) {
      for (let col = -1; col < 14; col++) {
        const cx = col * w + (row % 2 ? w / 2 : 0);
        const cy = row * R * 1.5;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU + Math.PI / 6;
          ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(255,220,120,${((row * 7 + col * 3) % 5) * 0.05})`;
        ctx.fill();
        ctx.stroke();
      }
    }
    return { map: finishMarble(canvas), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08 };
  },
  tiger: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(190 + seat);
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, c.dark);
    g.addColorStop(0.5, mix(c.main, '#c98a2a', 0.35));
    g.addColorStop(1, c.dark);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 16; i++) {
      wavyLine(ctx, { y0: 10 + i * 16 + rand() * 8, amp: 6 + rand() * 12, k: 2 + Math.floor(rand() * 3), phase: rand() * TAU, width: 3 + rand() * 9, color: i % 3 === 0 ? '#1a0f05' : i % 3 === 1 ? mix(c.light, '#ffd27a', 0.6) : c.dark, alpha: 0.55 + rand() * 0.4 });
    }
    return { map: finishMarble(canvas), roughness: 0.18, clearcoat: 0.9, sheen: 0.6, sheenColor: new THREE.Color('#ffd27a') };
  },
  bubble: (c, seat) => {
    const uniforms = { uTime: { value: 0 }, uSeed: { value: seat * 5.17 + 1.3 }, uTint: { value: new THREE.Color(c.main) }, uGlow: { value: new THREE.Color(c.light) } };
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBubPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBubPos = normalize(position);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uSeed;\nuniform vec3 uTint;\nuniform vec3 uGlow;\nvarying vec3 vBubPos;\n${SKIN_NOISE_GLSL}`)
        .replace('#include <emissivemap_fragment>', `{
          vec3 n = normalize(normal);
          float ndv = clamp(dot(n, normalize(vViewPosition)), 0.0, 1.0);
          float rim = pow(1.0 - ndv, 2.0);
          float swirl = skFbm3(vBubPos * 1.4 + uSeed + vec3(0.0, uTime * 0.12, uTime * 0.05));
          float th = skFbm3(vBubPos * 2.2 + swirl * 2.4 + uSeed) - vBubPos.y * 0.18 + (1.0 - ndv) * 0.55;
          vec3 film = 0.5 + 0.5 * cos(6.2832 * (th * 2.4 + vec3(0.0, 0.33, 0.67)));
          film = mix(film, film * uTint * 1.8, 0.4);
          diffuseColor.rgb = mix(uTint, film, 0.5);
          diffuseColor.a = mix(opacity, 1.0, rim * 0.85);
          totalEmissiveRadiance = film * (0.12 + rim * 0.75) + uGlow * 0.06;
        }`);
    };
    return {
      transparent: true,
      opacity: 0.74,
      roughness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      iridescence: 0.6,
      iridescenceIOR: 1.33,
      iridescenceThicknessRange: [120, 720],
      envMapIntensity: 2,
      specularIntensity: 1,
      depthWrite: true,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-bubble-film',
      animate: (m, t) => (uniforms.uTime.value = reducedMotion?.matches ? 0 : t + seat * 0.9),
    };
  },
  aurora: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(210 + seat);
    ctx.fillStyle = '#060b1c';
    ctx.fillRect(0, 0, 512, 256);
    stars(ctx, rand, { count: 160, w: 512, h: 256, wrapX: true });
    ctx.globalCompositeOperation = 'lighter';
    const colors = ['#2fd2a0', c.main, '#6a3cff', '#2fe6ff', c.light];
    for (let i = 0; i < 12; i++) {
      wavyLine(ctx, { y0: 40 + rand() * 176, amp: 14 + rand() * 30, k: 1 + Math.floor(rand() * 2), phase: rand() * TAU, width: 22 + rand() * 40, color: colors[i % colors.length], alpha: 0.22 + rand() * 0.2 });
    }
    ctx.globalCompositeOperation = 'source-over';
    const tex = finishMarble(canvas);
    return { map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.75, roughness: 0.08, clearcoat: 1, animate: (m, t) => (tex.offset.x = (t * 0.035 + seat * 0.3) % 1) };
  },
  eye: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const [glow, gctx] = makeCanvas(512, 256);
    const rand = seeded(230 + seat);
    // Tinted sclera with seat-colored veins: even the "white" of the eye says whose marble it is
    ctx.fillStyle = mix(c.light, '#f3efe6', 0.55);
    ctx.fillRect(0, 0, 512, 256);
    gctx.fillStyle = '#000';
    gctx.fillRect(0, 0, 512, 256);
    veins(ctx, rand, { count: 22, color: c.dark, width: 1.6, alpha: 0.5, w: 512, h: 256, steps: 24 });
    veins(ctx, rand, { count: 10, color: '#c94a4a', width: 1.1, alpha: 0.3, w: 512, h: 256, steps: 20 });
    // Two eyes, front and back, so the marble never rolls to a blank side
    const iris = 78;
    const cy = 128;
    [128, 384].forEach((cx) => {
      [ctx, gctx].forEach((x, i) => {
        const g = x.createRadialGradient(cx, cy, 8, cx, cy, iris);
        g.addColorStop(0, i ? c.light : mix(c.light, '#ffffff', 0.2));
        g.addColorStop(0.55, c.main);
        g.addColorStop(1, i ? '#000000' : c.dark);
        x.fillStyle = g;
        x.beginPath();
        x.arc(cx, cy, iris, 0, TAU);
        x.fill();
      });
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, iris, 0, TAU);
      ctx.clip();
      for (let i = 0; i < 90; i++) {
        const a = rand() * TAU;
        ctx.strokeStyle = i % 4 ? mix(c.light, '#ffd27a', 0.5) : c.dark;
        ctx.globalAlpha = 0.25 + rand() * 0.5;
        ctx.lineWidth = 1 + rand() * 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 16, cy + Math.sin(a) * 16);
        ctx.lineTo(cx + Math.cos(a) * (iris - 6), cy + Math.sin(a) * (iris - 6));
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#15080a';
      ctx.beginPath();
      ctx.arc(cx, cy, iris - 2, 0, TAU);
      ctx.stroke();
      [ctx, gctx].forEach((x) => {
        x.fillStyle = '#05030a';
        x.beginPath();
        x.ellipse(cx, cy, 11, 54, 0, 0, TAU);
        x.fill();
      });
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.ellipse(cx - 29, cy - 34, 10, 17, -0.5, 0, TAU);
      ctx.fill();
    });
    return {
      map: finishMarble(canvas),
      emissiveMap: finishMarble(glow),
      emissive: '#ffffff',
      emissiveIntensity: 0.5,
      roughness: 0.05,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      animate: (m, t) => (m.emissiveIntensity = 0.45 + Math.max(0, Math.sin(t * 1.3 + seat)) ** 8 * 0.9),
    };
  },
  // The star takes the seat color, so yellow is literally the Sun and blue burns like a hot young star
  sol: (c, seat) => {
    const uniforms = {
      uTime: { value: 0 },
      uFlare: { value: 0 },
      uHot: { value: new THREE.Color(mix(c.light, '#fff6e0', 0.35)) },
      uMid: { value: new THREE.Color(c.main) },
      uCool: { value: new THREE.Color(mix(c.dark, '#000000', 0.4)) },
    };
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSolPosition;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSolPosition = normalize(position);');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uFlare;
          uniform vec3 uHot;
          uniform vec3 uMid;
          uniform vec3 uCool;
          varying vec3 vSolPosition;
          vec3 solHash3(vec3 p) { p = fract(p * vec3(0.1031, 0.103, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
          float solNoise(vec3 p) {
            vec3 i = floor(p);
            vec3 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(mix(solHash3(i).x, solHash3(i + vec3(1.0, 0.0, 0.0)).x, f.x), mix(solHash3(i + vec3(0.0, 1.0, 0.0)).x, solHash3(i + vec3(1.0, 1.0, 0.0)).x, f.x), f.y),
              mix(mix(solHash3(i + vec3(0.0, 0.0, 1.0)).x, solHash3(i + vec3(1.0, 0.0, 1.0)).x, f.x), mix(solHash3(i + vec3(0.0, 1.0, 1.0)).x, solHash3(i + vec3(1.0, 1.0, 1.0)).x, f.x), f.y),
              f.z);
          }
          float solFbm(vec3 p) {
            float v = 0.0;
            float a = 0.5;
            for (int i = 0; i < 4; i++) { v += a * solNoise(p); p = p * 2.07 + 13.7; a *= 0.5; }
            return v;
          }
          vec2 solCells(vec3 p, float t) {
            vec3 i = floor(p);
            vec3 f = fract(p);
            float f1 = 8.0;
            float f2 = 8.0;
            for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
              vec3 g = vec3(float(x), float(y), float(z));
              vec3 h = solHash3(i + g);
              float d = length(g + 0.5 + 0.38 * sin(t * (0.5 + h * 0.9) + h * 6.2831) - f);
              if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
            }
            return vec2(f1, f2);
          }`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `{
            vec3 p = normalize(vSolPosition);
            float spin = uTime * (0.14 - 0.05 * p.y * p.y);
            vec3 q = vec3(cos(spin) * p.x - sin(spin) * p.z, p.y, sin(spin) * p.x + cos(spin) * p.z);
            float convect = solFbm(q * 2.4 + vec3(0.0, uTime * 0.025, 0.0));
            vec3 warped = q * 15.0 + (vec3(solFbm(q * 4.0), solFbm(q * 4.0 + 5.2), solFbm(q * 4.0 + 9.7)) - 0.5) * 1.6;
            float far = smoothstep(0.2, 0.7, length(fwidth(warped)));
            vec2 cells = solCells(warped, uTime * 0.9);
            float gran = (1.0 - smoothstep(0.1, 0.95, cells.x)) * smoothstep(0.0, 0.4, cells.y - cells.x);
            float fine = mix(solNoise(q * 34.0 + uTime * 0.4), 0.5, smoothstep(0.3, 0.9, length(fwidth(q * 34.0))));
            gran = mix(gran, 0.62, far);
            gran = 0.5 + 0.5 * gran * (0.8 + 0.4 * fine);
            float belt = 1.0 - smoothstep(0.12, 0.3, abs(abs(p.y) - 0.32));
            float region = solFbm(q * 3.2 + 7.3);
            float umbra = smoothstep(0.64, 0.69, region) * belt;
            float penumbra = smoothstep(0.57, 0.64, region) * belt;
            float faculae = smoothstep(0.5, 0.57, region) * (1.0 - penumbra) * belt;
            vec3 flareAt = normalize(vec3(0.55, 0.33, 0.77));
            float flare = exp(-dot(q - flareAt, q - flareAt) / 0.012) * uFlare;
            float facing = max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
            float limb = mix(0.3 + 0.7 * pow(facing, 0.9), 0.12 + 0.88 * pow(facing, 0.7), far);
            float heat = gran * mix(0.55 + 0.75 * convect, 0.2 + 1.3 * convect, far);
            heat = heat * (1.0 - penumbra * 0.45 - umbra * 0.5) + faculae * 0.18 + flare * 0.9;
            heat *= limb;
            vec3 col = mix(uCool, uMid, smoothstep(0.1, 0.6, heat));
            col = mix(col, uHot, smoothstep(0.85, 1.2, heat));
            float rim = pow(1.0 - facing, 3.5) * (1.0 - 0.75 * far);
            float licks = mix(solFbm(vec3(p.x * 5.0, p.y * 5.0 - uTime * 0.5, p.z * 5.0)), 0.5, far);
            diffuseColor.rgb = col * 0.08;
            totalEmissiveRadiance = (col * (0.12 + heat * 0.95) + uHot * pow(facing, 5.0) * 0.18 + uMid * rim * (0.4 + licks * 1.2) * (1.0 + uFlare * 0.8)) * 0.82;
          }`
        );
    };
    return {
      color: '#ffffff',
      emissive: '#ffffff',
      emissiveIntensity: 1,
      roughness: 0.55,
      envMapIntensity: 0.15,
      specularIntensity: 0.3,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-sol-star',
      animate: (m, t) => {
        const frozen = reducedMotion?.matches;
        uniforms.uTime.value = frozen ? 0 : t + seat * 1.9;
        const phase = (t * 0.12 + seat * 0.3) % 1;
        uniforms.uFlare.value = frozen ? 0 : phase < 0.04 ? phase / 0.04 : Math.max(0, 1 - (phase - 0.04) / 0.35);
      },
    };
  },
  // Dev set: a pocket black hole. The view ray is bent through a Schwarzschild-style well in view space, so the
  // accretion disk wraps over and under the shadow the way it does in the films, tinted by the seat color
  dev: (c, seat) => {
    const uniforms = {
      uTime: { value: 0 },
      uHot: { value: new THREE.Color(mix(c.light, '#fff4d6', 0.55)) },
      uMid: { value: new THREE.Color(c.main) },
      uCool: { value: new THREE.Color(c.dark) },
    };
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vHoleCenter;\nvarying float vHoleRadius;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          vHoleCenter = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vHoleRadius = length(mvPosition.xyz - vHoleCenter);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uHot;\nuniform vec3 uMid;\nuniform vec3 uCool;\nvarying vec3 vHoleCenter;\nvarying float vHoleRadius;')
        .replace(
          '#include <emissivemap_fragment>',
          `{
            const float RIN = 2.7;
            const float ROUT = 6.0;
            vec3 onSphere = (-vViewPosition - vHoleCenter) / vHoleRadius;
            float footprint = length(fwidth(onSphere.xy));
            float steady = 1.0 - smoothstep(0.05, 0.13, footprint);
            vec3 dir = normalize(-vViewPosition);
            float wobble = 0.2 + 0.07 * sin(uTime * 0.45);
            vec3 n = normalize(vec3(0.22 * sin(uTime * 0.31), 1.0, wobble));
            vec3 pos = onSphere * 6.25;
            vec3 col = vec3(0.0);
            float seen = 1.0;
            bool escaped = false;
            for (int i = 0; i < 72; i++) {
              float r2 = dot(pos, pos);
              float r = sqrt(r2);
              if (r < 1.0) break;
              if (r > 6.4 && dot(pos, dir) > 0.0) { escaped = true; break; }
              float h = length(cross(pos, dir));
              float dt = clamp(0.16 * r, 0.06, 0.5);
              vec3 prev = pos;
              dir = normalize(dir - 1.5 * h * h * pos / (r2 * r2 * r) * dt);
              pos += dir * dt;
              float a = dot(prev, n);
              float b = dot(pos, n);
              if (a * b < 0.0) {
                vec3 hit = mix(prev, pos, a / (a - b));
                float rr = length(hit);
                if (rr > RIN && rr < ROUT) {
                  float heat = pow(RIN / rr, 1.4);
                  float ang = atan(hit.z, hit.x);
                  float swirl = 0.72 + 0.28 * steady * sin(ang * 3.0 - uTime * (2.4 / pow(rr, 0.75)) + rr * 1.6);
                  vec3 orbit = normalize(cross(n, hit));
                  float beam = clamp(0.62 + 0.55 * dot(orbit, -dir), 0.2, 1.5);
                  float edge = smoothstep(RIN, RIN + 0.5, rr) * (1.0 - smoothstep(ROUT - 1.3, ROUT, rr));
                  vec3 ramp = mix(uCool, uMid, smoothstep(0.1, 0.5, heat));
                  ramp = mix(ramp, uHot, smoothstep(0.55, 1.0, heat));
                  col += ramp * (0.5 + heat * 2.6) * swirl * beam * edge * seen;
                  seen *= 0.42;
                }
              }
            }
            float facing = max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
            float rim = pow(1.0 - facing, 3.0);
            vec3 sky = uCool * 0.14 * (0.4 + 0.6 * dot(dir, vec3(0.3, 0.8, 0.5)));
            col = escaped ? col + sky * seen : col;
            diffuseColor.rgb = vec3(0.004);
            totalEmissiveRadiance = col * 1.15 + uMid * rim * 0.55;
          }`
        );
    };
    return {
      color: '#000000',
      emissive: '#ffffff',
      emissiveIntensity: 1,
      roughness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-dev-blackhole',
      animate: (m, t) => {
        uniforms.uTime.value = t + seat * 1.9;
      },
    };
  },
  supporter: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const [glow, gctx] = makeCanvas(512, 256);
    const rand = seeded(313 + seat);
    const water = ctx.createLinearGradient(0, 0, 0, 256);
    const deep = seat === 1 ? '#082d3c' : mix(c.dark, '#02141c', 0.5);
    water.addColorStop(0, deep);
    water.addColorStop(0.5, mix(c.main, '#44b6ad', seat === 1 ? 0.55 : 0.12));
    water.addColorStop(1, deep);
    ctx.fillStyle = water;
    ctx.fillRect(0, 0, 512, 256);
    gctx.fillStyle = '#000';
    gctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 13; i++) {
      const line = { y0: i * 24 - 22, amp: 11 + rand() * 18, k: 1 + Math.floor(rand() * 2), phase: rand() * TAU, w: 512 };
      wavyLine(ctx, { ...line, width: 7 + rand() * 9, color: i % 3 ? c.light : '#e0fff5', alpha: 0.28 });
      wavyLine(gctx, { ...line, width: 2.5, color: i % 3 ? c.main : '#b9fff0', alpha: 0.65 });
    }
    for (let i = 0; i < 115; i++) {
      ctx.fillStyle = rand() > 0.6 ? 'rgba(241,255,246,0.6)' : 'rgba(152,236,215,0.35)';
      const x = rand() * 512;
      const y = rand() * 256;
      const radius = 0.4 + rand() * 1.5;
      for (const dx of [-512, 0, 512]) {
        ctx.beginPath();
        ctx.arc(x + dx, y, radius, 0, TAU);
        ctx.fill();
      }
    }
    const map = finishMarble(canvas);
    const emissiveMap = finishMarble(glow);
    const uniforms = { uTide: { value: 0 }, uTideColor: { value: new THREE.Color(c.light) } };
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTide;\nuniform vec3 uTideColor;')
        .replace('#include <emissivemap_fragment>', `{
          vec2 uv = vEmissiveMapUv;
          float tideU = uv.x * 6.28318530718;
          float ripple = sin(tideU * 2.0 - uTide);
          vec2 drift = vec2(uTide * 0.075, 0.018 * sin(tideU * 2.0 - uTide * 1.5));
          vec3 currents = texture2D(emissiveMap, uv + drift).rgb;
          float ribbon = pow(0.5 + 0.5 * sin(uv.y * 25.0 + ripple * 1.5 - uTide * 2.4), 12.0);
          float rim = pow(1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 2.7);
          float sparkle = pow(max(sin(tideU * 5.0 + uv.y * 31.0 - uTide * 4.0), 0.0), 30.0) * ribbon;
          vec2 cp = vec2(tideU * 2.0, uv.y * 12.0) + vec2(uTide * 0.5, -uTide * 0.35);
          float caustic = pow(1.0 - abs(sin(cp.x + sin(cp.y * 1.3 + uTide * 0.8)) * sin(cp.y - cos(cp.x * 0.9 - uTide * 0.6))), 10.0);
          totalEmissiveRadiance = currents * (0.5 + ribbon * 1.3) + uTideColor * (ribbon * 0.3 + rim * 0.5 + sparkle * 0.25) + vec3(0.55, 1.0, 0.9) * caustic * 0.35;
        }`);
    };
    return { map, emissiveMap, emissive: c.light, emissiveIntensity: 0.48, roughness: 0.09, clearcoat: 1, clearcoatRoughness: 0.04, iridescence: 0.36,
      onBeforeCompile, customProgramCacheKey: () => 'marble-supporter-tide',
      animate: (m, t) => { uniforms.uTide.value = reducedMotion?.matches ? 0 : t + seat * 1.7; } };
  },
  lucky: (c, seat) => {
    const W = 512;
    const H = 256;
    const [canvas, ctx] = makeCanvas(W, H);
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const glass = ctx.createLinearGradient(0, 0, 0, H);
    glass.addColorStop(0, mix(c.dark, '#000000', 0.3));
    glass.addColorStop(0.5, c.main);
    glass.addColorStop(1, mix(c.dark, '#000000', 0.3));
    ctx.fillStyle = glass;
    ctx.fillRect(0, 0, W, H);
    const uniforms = { uTime: { value: 0 } };
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\n${SKIN_NOISE_GLSL}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          float mgMask = 0.0;
          float mgShade = 0.0;
          {
            float a = vMapUv.x * 6.2831;
            float b = vMapUv.y * 3.14159;
            vec3 q = vec3(cos(a) * sin(b), sin(a) * sin(b), cos(b)) * 2.2;
            float n = skNoise3(q + vec3(0.0, 0.0, uTime * 0.25)) * 2.0 - 1.0 + (skNoise3(q * 2.3 - vec3(uTime * 0.2, 0.0, uTime * 0.1)) - 0.5);
            float band = min(abs(n), abs(abs(n) - 0.7));
            mgMask = 1.0 - smoothstep(0.05, 0.12, band);
            mgShade = 1.0 - smoothstep(0.0, 0.07, band);
          }
          vec3 mgGold = mix(vec3(0.45, 0.24, 0.03), vec3(1.0, 0.8, 0.3), mgShade);
          diffuseColor.rgb = mix(diffuseColor.rgb, mgGold, mgMask);`)
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.9, mgMask);')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.25, mgMask);')
        .replace('#include <emissivemap_fragment>', `{
          float sweep = pow(max(sin(vMapUv.x * 12.566 - uTime * 1.3), 0.0), 10.0);
          totalEmissiveRadiance = vec3(1.0, 0.72, 0.25) * mgMask * (0.12 + 0.35 * mgShade + sweep * 0.7);
        }`);
    };
    return { map: finishMarble(canvas), emissive: '#ffffff', emissiveIntensity: 1, roughness: 0.06, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03,
      onBeforeCompile, customProgramCacheKey: () => 'marble-lucky-molten',
      animate: (m, t) => { uniforms.uTime.value = reducedMotion?.matches ? 0 : t + seat * 2.1; } };
  },
  unlucky: (c, seat) => {
    const W = 1024;
    const H = 512;
    const [canvas, ctx] = makeCanvas(W, H);
    const rand = seeded(733 + seat * 13);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, c.light);
    g.addColorStop(0.35, c.main);
    g.addColorStop(1, mix(c.main, c.dark, 0.6));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
      ctx.beginPath();
      ctx.ellipse(rand() * W, rand() * H, 4 + rand() * 18, 2 + rand() * 6, rand() * 3, 0, TAU);
      ctx.fill();
    }
    const dark = mix(c.dark, '#000000', 0.55);
    const glint = mix(c.light, '#ffffff', 0.6);
    const crack = (x0, from, to, width, wander) => {
      const pts = [];
      let j = 0;
      for (let k = 0; k <= 40; k++) {
        const th = (from + (to - from) * (k / 40)) * Math.PI;
        j += (rand() - 0.5) * wander;
        const s = Math.max(0.1, Math.sin(th));
        pts.push([x0 + ((j / s) / TAU) * W, (th / Math.PI) * H, ((width / s) / TAU) * W]);
      }
      ctx.fillStyle = dark;
      ctx.beginPath();
      pts.forEach(([x, y, w], k) => (k ? ctx.lineTo(x - w, y) : ctx.moveTo(x - w, y)));
      [...pts].reverse().forEach(([x, y, w]) => ctx.lineTo(x + w * 0.4, y));
      ctx.fill();
      ctx.strokeStyle = glint;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      pts.forEach(([x, y, w], k) => (k ? ctx.lineTo(x + w * 1.2, y) : ctx.moveTo(x + w * 1.2, y)));
      ctx.stroke();
      ctx.globalAlpha = 1;
      return pts;
    };
    [0.25, 0.75].forEach((u) => {
      const pts = crack(u * W, 0.01, 0.46, 0.022, 0.07);
      [10, 19, 29].forEach((k) => {
        const [x, y] = pts[k];
        const th = (y / H) * Math.PI;
        crack(x, th / Math.PI, th / Math.PI + 0.06 + rand() * 0.06, 0.011, 0.12);
      });
      const [ex, ey] = pts[pts.length - 1];
      const wet = ctx.createRadialGradient(ex, ey + 20, 2, ex, ey + 20, 60);
      wet.addColorStop(0, 'rgba(0,0,0,0.22)');
      wet.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = wet;
      ctx.fillRect(ex - 60, ey - 40, 120, 120);
    });
    return { map: finishMarble(canvas), roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.05 };
  },
  // Halloween set: smoky seat-colored fog rolling inside a dark crystal ball, with a face that surfaces every so often
  halloween: (c, seat) => {
    const W = 512;
    const H = 256;
    const [canvas, ctx] = makeCanvas(W, H);
    const [glow, gctx] = makeCanvas(W, H);
    const rand = seeded(1031 + seat * 17);
    const depth = ctx.createLinearGradient(0, 0, 0, H);
    depth.addColorStop(0, '#12061f');
    depth.addColorStop(0.5, mix(c.dark, '#1c0a33', 0.7));
    depth.addColorStop(1, '#12061f');
    ctx.fillStyle = depth;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 26; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const color = i % 3 ? mix(c.main, '#4a1a7a', 0.65) : mix(c.light, '#ffb347', 0.5);
      [x - W, x, x + W].forEach((px) => softBlob(ctx, px, y, 30 + rand() * 70, color, i % 3 ? 0.14 : 0.08));
    }
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(255,214,150,${0.15 + rand() * 0.4})`;
      ctx.fillRect(rand() * W, rand() * H, 1 + rand(), 1 + rand());
    }
    gctx.fillStyle = '#000';
    gctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 9; i++) wavyLine(gctx, { y0: 20 + i * 26, amp: 8 + rand() * 14, k: 1 + Math.floor(rand() * 2), phase: rand() * TAU, width: 2.5, color: '#ff0000', alpha: 0.6, w: W });
    [128, 384].forEach((x, i) => ghostFace(gctx, x, 122 + i * 12, 58, '#00ff00'));
    const uniforms = { uTime: { value: 0 }, uPhase: { value: seat * 0.37 }, uFog: { value: new THREE.Color(c.light) }, uRim: { value: new THREE.Color('#ffb15c') } };
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uPhase;\nuniform vec3 uFog;\nuniform vec3 uRim;\n${SKIN_NOISE_GLSL}`)
        .replace('#include <emissivemap_fragment>', `{
          vec2 uv = vEmissiveMapUv;
          vec3 mk = texture2D(emissiveMap, uv).rgb;
          float ndv = max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
          float rim = pow(1.0 - ndv, 2.8);
          float spin = uv.x * 6.28318530718 + uTime * 0.2;
          float swirl = skFbm3(vec3(cos(spin) * 1.4, sin(spin) * 1.4, uv.y * 3.2 - uTime * 0.12 + uPhase * 9.0));
          float fog = smoothstep(0.42, 0.75, swirl);
          vec3 fogCol = mix(uFog, vec3(0.62, 0.38, 1.0), 0.45);
          float cycle = fract(uTime * 0.09 + uPhase);
          float seen = smoothstep(0.0, 0.05, cycle) * (1.0 - smoothstep(0.07, 0.17, cycle));
          float flick = 0.85 + 0.15 * sin(uTime * 9.0 + uPhase * 7.0) * sin(uTime * 4.3);
          totalEmissiveRadiance = fogCol * fog * (0.02 + 0.34 * ndv * ndv * ndv)
            + fogCol * mk.r * (0.1 + 0.08 * sin(uTime * 1.3 + uv.x * 12.0))
            + vec3(0.8, 1.0, 0.88) * mk.g * seen * 1.6 * flick
            + uRim * rim * 0.3;
        }`);
    };
    return {
      map: finishMarble(canvas),
      emissiveMap: finishMarble(glow),
      emissive: '#ffffff',
      emissiveIntensity: 1,
      roughness: 0.05,
      clearcoat: 0.7,
      clearcoatRoughness: 0.03,
      envMapIntensity: 0.6,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-halloween-orb',
      animate: (m, t) => (uniforms.uTime.value = reducedMotion?.matches ? 0 : t + seat * 1.9),
    };
  },
  // Beta set: a blueprint glass sphere drafted in wireframe, with a seat-colored scan ring sweeping it
  beta: (c, seat) => {
    const W = 1024;
    const H = 512;
    const [canvas, ctx] = makeCanvas(W, H);
    const [glow, gctx] = makeCanvas(W, H);
    const rand = seeded(270 + seat);
    ctx.fillStyle = mix(c.main, '#123a7a', 0.55);
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 26; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const r = 40 + rand() * 120;
      const color = rand() > 0.5 ? mix(c.light, '#3f7fd0', 0.6) : mix(c.dark, '#0b2a5e', 0.5);
      [x - W, x, x + W].forEach((px) => softBlob(ctx, px, y, r, color, 0.2));
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= W; i += 16) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, H);
      ctx.moveTo(0, i);
      ctx.lineTo(W, i);
      ctx.stroke();
    }
    gctx.fillStyle = '#000';
    gctx.fillRect(0, 0, W, H);
    [ctx, gctx].forEach((x, i) => {
      x.strokeStyle = i ? '#d6eeff' : 'rgba(225,242,255,0.6)';
      x.fillStyle = x.strokeStyle;
      for (let m = 0; m < 16; m++) {
        x.lineWidth = m % 4 ? 2 : 3.5;
        x.setLineDash(m % 4 ? [] : [26, 8, 4, 8]);
        x.beginPath();
        x.moveTo(m * 64 + 0.5, 0);
        x.lineTo(m * 64 + 0.5, H);
        x.stroke();
      }
      for (let p = 1; p < 8; p++) {
        x.lineWidth = p === 4 ? 4 : 2;
        x.setLineDash(p === 4 ? [26, 8, 4, 8] : []);
        x.beginPath();
        x.moveTo(0, p * 64);
        x.lineTo(W, p * 64);
        x.stroke();
      }
      x.setLineDash([]);
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(70, 220);
      x.lineTo(186, 220);
      [[70, 1], [186, -1]].forEach(([ax, d]) => {
        x.moveTo(ax + d * 14, 214);
        x.lineTo(ax, 220);
        x.lineTo(ax + d * 14, 226);
      });
      x.stroke();
      x.textAlign = 'center';
      x.font = '700 26px Consolas, "Courier New", monospace';
      x.fillText('Ø16', 128, 210);
      x.font = '700 30px Consolas, "Courier New", monospace';
      x.fillText('PROTOTYPE', 640, 300);
      x.font = '600 20px Consolas, "Courier New", monospace';
      x.fillText('REV B', 640, 372);
      x.fillText('v0.1-beta', 384, 300);
    });
    const uniforms = { uTime: { value: 0 }, uScan: { value: new THREE.Color(c.light) } };
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vProtoPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvProtoPos = normalize(position);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uScan;\nvarying vec3 vProtoPos;')
        .replace('#include <emissivemap_fragment>', `{
          vec3 lines = texture2D(emissiveMap, vEmissiveMapUv).rgb;
          float d = normalize(vProtoPos).y - sin(uTime * 0.9) * 1.02;
          float band = exp(-d * d / 0.0025);
          float wake = exp(-d * d / 0.08);
          float rim = pow(1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 2.6);
          totalEmissiveRadiance = lines * (0.28 + wake * 0.9 + band * 2.0) + uScan * band * 0.6 + vec3(0.5, 0.82, 1.0) * rim * 0.35;
        }`);
    };
    return {
      map: finishMarble(canvas),
      emissiveMap: finishMarble(glow),
      emissive: '#ffffff',
      emissiveIntensity: 1,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-beta-scan',
      animate: (m, t) => (uniforms.uTime.value = t + seat * 1.3),
    };
  },
  christmas: (c, seat) => handKnit(c, seat, KNIT_TREE),
  'christmas-flake': (c, seat) => handKnit(c, seat, SNOWFLAKE),
  'christmas-tree': (c, seat) => handKnit(c, seat, KNIT_TREE),
  chillzone: (c, seat) => {
    const [canvas, ctx] = makeCanvas(512, 256);
    const rand = seeded(2195 + seat * 19);
    const body = ctx.createLinearGradient(0, 0, 0, 256);
    body.addColorStop(0, mix(c.dark, '#2c1020', 0.32));
    body.addColorStop(0.28, mix(c.main, '#ff73ad', 0.22));
    body.addColorStop(0.5, mix(c.light, '#fffde6', 0.36));
    body.addColorStop(0.72, mix(c.main, '#ff73ad', 0.22));
    body.addColorStop(1, mix(c.dark, '#2c1020', 0.36));
    ctx.fillStyle = body;
    ctx.fillRect(0, 0, 512, 256);

    for (let i = 0; i < 11; i++) {
      const line = { y0: i * 26 - 14, amp: 10 + rand() * 16, k: 1 + Math.floor(rand() * 2), phase: rand() * TAU, w: 512 };
      const col = i % 3 === 0 ? '#fffde6' : i % 3 === 1 ? '#ff73ad' : c.light;
      wavyLine(ctx, { ...line, width: 6 + rand() * 9, color: col, alpha: i % 3 === 0 ? 0.34 : 0.24 });
    }
    for (let i = 0; i < 70; i++) {
      const x = rand() * 512;
      const y = rand() * 256;
      const radius = 0.6 + rand() * 2.1;
      ctx.fillStyle = rand() > 0.45 ? 'rgba(255, 253, 230, 0.55)' : 'rgba(255, 115, 173, 0.42)';
      for (const dx of [-512, 0, 512]) {
        ctx.beginPath();
        ctx.arc(x + dx, y, radius, 0, TAU);
        ctx.fill();
      }
    }

    const [czCanvas, czCtx] = makeCanvas(512, 512);
    czCtx.clearRect(0, 0, 512, 512);
    const czMap = new THREE.CanvasTexture(czCanvas);
    czMap.colorSpace = THREE.SRGBColorSpace;
    czMap.anisotropy = 4;
    if (typeof Image !== 'undefined') {
      const img = new Image();
      img.onload = () => {
        czCtx.clearRect(0, 0, 512, 512);
        const glow = czCtx.createRadialGradient(256, 256, 30, 256, 256, 224);
        glow.addColorStop(0, 'rgba(255, 253, 230, 0.96)');
        glow.addColorStop(0.68, 'rgba(255, 253, 230, 0.88)');
        glow.addColorStop(0.86, 'rgba(255, 253, 230, 0.36)');
        glow.addColorStop(1, 'rgba(255, 253, 230, 0)');
        czCtx.fillStyle = glow;
        czCtx.beginPath();
        czCtx.arc(256, 256, 224, 0, TAU);
        czCtx.fill();

        const pad = 42;
        czCtx.save();
        czCtx.shadowColor = 'rgba(61, 36, 36, 0.32)';
        czCtx.shadowBlur = 12;
        czCtx.shadowOffsetY = 6;
        czCtx.drawImage(img, pad, pad, 512 - pad * 2, 512 - pad * 2);
        czCtx.restore();
        czMap.needsUpdate = true;
      };
      img.src = czMarkUrl;
    }

    const uniforms = {
      uCzMap: { value: czMap },
      uCzTime: { value: 0 },
      uCzSeat: { value: new THREE.Color(c.main) },
      uCzRim: { value: new THREE.Color(mix(c.light, '#ff9ec7', 0.45)) },
      uCzDeep: { value: new THREE.Color(mix(c.dark, '#3a1426', 0.5)) },
    };
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uCzMap;\nuniform float uCzTime;\nuniform vec3 uCzSeat;\nuniform vec3 uCzRim;\nuniform vec3 uCzDeep;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            vec3 czN = normalize(normal);
            vec3 czV = normalize(vViewPosition);
            float czNdV = max(dot(czN, czV), 0.0);
            float czRim = pow(1.0 - czNdV, 2.1);
            vec3 czR = refract(-czV, czN, 0.68);
            vec2 czP = czN.xy - czR.xy * (czN.z / max(-czR.z, 0.25));
            vec2 czUv = czP * 0.56 + 0.5;
            vec2 czShUv = (czP + vec2(-0.07, 0.08)) * 0.56 + 0.5;
            float czMask = step(0.0, czUv.x) * step(czUv.x, 1.0) * step(0.0, czUv.y) * step(czUv.y, 1.0);
            float czShMask = step(0.0, czShUv.x) * step(czShUv.x, 1.0) * step(0.0, czShUv.y) * step(czShUv.y, 1.0);
            vec4 czSample = texture2D(uCzMap, clamp(czUv, 0.0, 1.0)) * czMask;
            float czShadow = texture2D(uCzMap, clamp(czShUv, 0.0, 1.0)).a * czShMask * 0.34;
            float czLens = smoothstep(0.16, 0.48, czNdV);
            vec3 glassTint = mix(diffuseColor.rgb, uCzSeat, 0.25);
            diffuseColor.rgb = mix(glassTint, uCzDeep, czRim * 0.42 + czShadow * czLens);
            diffuseColor.rgb = mix(diffuseColor.rgb, czSample.rgb, czSample.a * czLens * 0.96);
          }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          {
            vec3 czN = normalize(normal);
            vec3 czV = normalize(vViewPosition);
            float czNdV = max(dot(czN, czV), 0.0);
            float czRim = pow(1.0 - czNdV, 2.6);
            vec3 czR = refract(-czV, czN, 0.68);
            vec2 czP = czN.xy - czR.xy * (czN.z / max(-czR.z, 0.25));
            vec2 czUv = czP * 0.56 + 0.5;
            float czMask = step(0.0, czUv.x) * step(czUv.x, 1.0) * step(0.0, czUv.y) * step(czUv.y, 1.0);
            vec4 czSample = texture2D(uCzMap, clamp(czUv, 0.0, 1.0)) * czMask;
            float czLens = smoothstep(0.18, 0.52, czNdV);
            float czShimmer = 0.5 + 0.5 * sin(czP.x * 7.0 + czP.y * 5.0 - uCzTime * 1.4);
            vec3 czCaustic = mix(vec3(1.0, 0.99, 0.9), vec3(1.0, 0.45, 0.68), czShimmer);
            totalEmissiveRadiance += czSample.rgb * czSample.a * czLens * 0.48 + uCzRim * czRim * 0.42 + czCaustic * czRim * czShimmer * 0.18;
          }`);
    };
    return {
      map: finishMarble(canvas),
      roughness: 0.06,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      iridescence: 0.32,
      onBeforeCompile,
      customProgramCacheKey: () => 'marble-chillzone-v2',
      animate: (m, t) => { uniforms.uCzTime.value = reducedMotion?.matches ? 0 : t + seat * 1.3; },
    };
  },
};

const hueGlsl = (name, sat) => `
uniform float ${name};
${sat ? `uniform float ${name}Sat;` : ''}
vec3 ${name}Spin(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  vec3 spun = max(c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a)), 0.0);
  return ${sat ? `mix(vec3(dot(spun, vec3(0.299, 0.587, 0.114))), spun, ${name}Sat)` : 'spun'};
}
void main() {`;

// Spins the final lit color's hue on the GPU, so emissive shaders follow too
function hueSpin(material, uniform, name, tag, sat = null) {
  const prevCompile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(material, shader, renderer);
    shader.uniforms[name] = uniform;
    if (sat) shader.uniforms[`${name}Sat`] = sat;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', hueGlsl(name, !!sat))
      .replace('#include <opaque_fragment>', `outgoingLight = ${name}Spin(outgoingLight, ${name});\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `${baseKey}:${tag}`;
}

// Rainbow seats spin in step with the flat colors
function withHueShift(material, baseHue) {
  const uniform = { value: 0 };
  hueSpin(material, uniform, 'uHueShift', 'hue');
  return () => (uniform.value = ((rainbowHue() - baseHue) * Math.PI) / 180);
}

// The dev die and board are drawn in Dev red; they spin to whatever color the dev is actually playing
const _hsl = {};
const _tint = new THREE.Color();
const DEV_HUE = _tint.set('#ff4a5a').getHSL(_hsl).h;
export const devTintAngle = (color) => (color?.main ? (_tint.set(color.main).getHSL(_hsl).h - DEV_HUE) * TAU : 0);
const chroma = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (Math.max(...rgb) - Math.min(...rgb)) / 255;
};
export const devTintSat = (color) => (color?.main ? Math.min(1, chroma(color.main) / 0.35) : 1);
const setDevTint = ([angle, sat], color) => {
  angle.value = devTintAngle(color);
  sat.value = devTintSat(color);
};

export function marbleSkin(itemId, seat, color = null) {
  const key = MARBLES[skinKey(itemId)] ? skinKey(itemId) : 'classic';
  const c = color || SEAT_COLORS[seat] || SEAT_COLORS[0];
  const colorTag = c === SEAT_COLORS[seat] ? seat : `${seat}:${c.main}${c.rainbow ? ':rainbow' : ''}`;
  return cached(`marble:${key}:${colorTag}`, () => {
    const { animate, geometry, upright, ...params } = MARBLES[key](c, seat);
    const material = new THREE.MeshPhysicalMaterial({ metalness: 0, envMapIntensity: 1.3, ...params });
    const spin = c.rainbow ? withHueShift(material, hexToOklch(c.main).h) : null;
    const run = animate ? (t) => animate(material, key === 'dev' ? performance.now() / 1000 : t) : null;
    return { material, geometry, upright, aura: key === 'dev' ? 'singularity' : key === 'sol' ? 'corona' : key === 'unlucky' ? 'duct-tape' : null, animate: spin || run ? (t) => { run?.(t); spin?.(t); } : null };
  });
}

const PIPS = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.24], [0.73, 0.24], [0.27, 0.5], [0.73, 0.5], [0.27, 0.76], [0.73, 0.76]],
};

const DICE = {
  wellspring: { bg: '#07070a', pip: '#f4efe6', one: '#f0354b', roughness: 0.55, clearcoat: 0.2, extra: { specularIntensity: 0.3, clearcoatRoughness: 0.3 } },
  ivory: { bg: '#fbf4e4', pip: '#23160b', one: '#c62828', roughness: 0.32 },
  ebony: { bg: '#1d1a18', pip: '#f5efe3', one: '#ff4b3e', roughness: 0.25 },
  ruby: { bg: '#b8182a', pip: '#ffffff', one: '#ffffff', roughness: 0.14, clearcoat: 1 },
  sky: { bg: '#3d9be0', pip: '#ffffff', one: '#ffffff', roughness: 0.2, clearcoat: 0.6 },
  wood: { bg: 'wood', pip: '#2b1608', one: '#2b1608', roughness: 0.6 },
  jade: { bg: 'jade', pip: '#0d3320', one: '#0d3320', roughness: 0.1, clearcoat: 1 },
  obsidian: { bg: '#121014', pip: '#f3c24f', one: '#f3c24f', roughness: 0.06, clearcoat: 1 },
  glow: { bg: '#10141a', pip: '#5dff9d', one: '#ff5dcf', roughness: 0.3, glow: 1.6 },
  gold: { bg: 'gold', pip: '#3b2400', one: '#3b2400', roughness: 0.22, metalness: 0.95 },
  galaxy: { bg: 'galaxy', pip: '#ffffff', one: '#ffd166', roughness: 0.12, clearcoat: 1, glow: 1.1 },
  mint: { bg: '#8fe3c4', pip: '#0f4d3a', one: '#ff6b8a', roughness: 0.18, clearcoat: 0.8 },
  lilac: { bg: '#b79cff', pip: '#2d1a5e', one: '#ffffff', roughness: 0.18, clearcoat: 0.8 },
  marble: { bg: 'marble', pip: '#2a2a30', one: '#b8182a', roughness: 0.1, clearcoat: 1 },
  copper: { bg: 'copper', pip: '#2b1a10', one: '#2b1a10', roughness: 0.3, metalness: 0.9 },
  lava: { bg: 'lava', pip: '#ffd27a', one: '#ffffff', roughness: 0.45, glow: 1.4 },
  candy: { bg: 'candy', pip: '#b8182a', one: '#1e7a4f', roughness: 0.08, clearcoat: 1 },
  loaded: { bg: '#eef8fb', pip: '#1d2a33', one: '#c62828', roughness: 0.02, clearcoat: 1, extra: { transmission: 1, thickness: 0.4, ior: 1.45, attenuationColor: new THREE.Color('#bfe6f0'), attenuationDistance: 2 } },
  holo: { bg: '#151b40', pip: '#0b1020', one: '#0b1020', roughness: 0.16, clearcoat: 1, extra: { metalness: 0.2, iridescence: 0.8, iridescenceIOR: 1.4, iridescenceThicknessRange: [160, 500], envMapIntensity: 1.2 } },
  dev: { bg: 'dev', pip: '#ff4a5a', one: '#ffd166', roughness: 0.06, clearcoat: 1, glow: 1.8 },
  beta: { bg: 'beta', pip: '#ffffff', one: '#ffd166', roughness: 0.3, clearcoat: 0.5 },
  supporter: { bg: 'supporter', pip: '#125058', one: '#125058', roughness: 0.14, metalness: 0.36, clearcoat: 1, extra: { iridescence: 0.26, envMapIntensity: 1.4 } },
  arcade: { bg: 'arcade', pip: '#ffe94d', one: '#ff4fd8', roughness: 0.4, clearcoat: 0.3 },
  christmas: { bg: 'christmas', pip: '#f4efe4', one: '#f4efe4', roughness: 0.95, extra: { sheen: 1, sheenColor: new THREE.Color('#ffd6d6'), sheenRoughness: 0.6, envMapIntensity: 0.6 } },
  halloween: { bg: 'halloween', pip: '#ffcf80', one: '#ffe2a8', roughness: 0.16, metalness: 0.12, clearcoat: 1, extra: { iridescence: 0.2, envMapIntensity: 1.3 } },
  minecraft: { bg: 'minecraft', pip: '#2fd8e8', one: '#22d36a', roughness: 0.85 },
  defuse: { bg: 'defuse', pip: '#d9d3c1', one: '#cf2f28', roughness: 0.7 },
  lucky: { bg: 'lucky', pip: '#0e7a43', one: '#0e7a43', roughness: 0.32, metalness: 0.85, clearcoat: 1 },
  unlucky: { bg: 'clear', pip: '#ffffff', one: '#ffffff', roughness: 0.08, clearcoat: 1, extra: { transparent: true, opacity: 0.96, depthWrite: false } },
  sugar: { bg: 'sugar', pip: '#b8641c', one: '#b8641c', roughness: 0.6, clearcoat: 0.4 },
  fuzzy: { bg: 'fuzzy', pip: '#17131a', one: '#17131a', roughness: 1, extra: { sheen: 1, sheenColor: '#ffd3ea', sheenRoughness: 0.45 } },
  disco: { bg: 'disco', pip: '#ff4fd8', one: '#4fe3ff', roughness: 0.12, metalness: 0.9, glow: 1.3 },
  wild: { bg: 'scanner', pip: '#16201c', one: '#16201c', roughness: 0.35, clearcoat: 0.8 },
  train: { bg: 'crossing', pip: '#4a0c09', one: '#4a0c09', roughness: 0.35, clearcoat: 0.6 },
  blitz: { bg: 'blitz', pip: '#000000', one: '#000000', roughness: 0.9 },
  ping: { bg: 'ping', pip: '#7289da', one: '#ea4644', roughness: 0.72, clearcoat: 0.03, extra: { envMapIntensity: 0.25, specularIntensity: 0.25 } },
};

const SCANNER_LEDS = [['#7a1010', 85, 0.19], ['#7a6a10', 170, 0.25], ['#1a6a20', 255, 0.31]];
const ANIMATED_DICE = ['dev', 'holo', 'lucky', 'supporter', 'arcade', 'halloween', 'defuse', 'minecraft', 'wild', 'train', 'wellspring', 'blitz'];
const MOTION_SAFE_DICE = ['supporter', 'arcade', 'halloween', 'defuse', 'minecraft', 'wild', 'train', 'wellspring', 'blitz'];

const gemPips = (ctx, value, size, color) => workbenchPips(ctx, PIPS[value], size, color === '#fff' ? color : { dark: mix(color, '#000000', 0.85), main: color, light: mix(color, '#ffffff', 0.7) });

// Segments a-g, as [x, y, w, h] in a 1x2 cell
const SEG_RECTS = { a: [0.15, 0, 0.7, 0.14], b: [0.86, 0.1, 0.14, 0.8], c: [0.86, 1.1, 0.14, 0.8], d: [0.15, 1.86, 0.7, 0.14], e: [0, 1.1, 0.14, 0.8], f: [0, 0.1, 0.14, 0.8], g: [0.15, 0.93, 0.7, 0.14] };
const SEG_DIGITS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
const BOMB_CODE = '7355608';

function sevenSeg(ctx, digit, x, y, w, color) {
  ctx.fillStyle = color;
  [...(digit === null ? 'abcdefg' : SEG_DIGITS[digit])].forEach((s) => {
    const [sx, sy, sw, sh] = SEG_RECTS[s];
    ctx.fillRect(x + sx * w, y + sy * w, sw * w, sh * w);
  });
}

const BOMB_LCD = { x: 66, y: 7, w: 124, h: 24 };

function bombCode(ctx, data) {
  const { x, y, w, h } = BOMB_LCD;
  const cell = w / BOMB_CODE.length;
  const dw = cell * 0.62;
  [...BOMB_CODE].forEach((ch, i) => {
    const dx = x + i * cell + (cell - dw) / 2;
    const dy = y + (h - dw * 2) / 2;
    if (data) sevenSeg(ctx, +ch, dx, dy, dw, `rgb(255,${Math.round(((i + 0.5) / BOMB_CODE.length) * 255)},0)`);
    else sevenSeg(ctx, null, dx, dy, dw, '#3d0d09');
  });
}

function keypadPips(ctx, value, size, color) {
  const r = value === 1 ? 30 : 21;
  PIPS[value].forEach(([px, py]) => {
    const x = px * size - r;
    const y = py * size - r;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    roundRectPath(ctx, x + 1, y + 4, x + r * 2 + 1, y + r * 2 + 4, 7);
    ctx.fill();
    const g = ctx.createLinearGradient(0, y, 0, y + r * 2);
    g.addColorStop(0, mix(color, '#ffffff', 0.35));
    g.addColorStop(1, mix(color, '#000000', 0.25));
    ctx.fillStyle = g;
    roundRectPath(ctx, x, y, x + r * 2, y + r * 2, 7);
    ctx.fill();
    ctx.strokeStyle = mix(color, '#000000', 0.5);
    ctx.lineWidth = 2;
    ctx.stroke();
  });
}

function defuseDieData(size) {
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  bombCode(ctx, true);
  ctx.fillStyle = '#0000ff';
  ctx.beginPath();
  ctx.arc(214, 19, 6, 0, TAU);
  ctx.fill();
  return canvas;
}

function grid(ctx, size, step, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  for (let i = 0; i <= size; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }
}

function dieBackground(ctx, style, size, value) {
  const rand = seeded(200 + value);
  if (style === 'clear') ctx.clearRect(0, 0, size, size);
  else if (style === 'blitz') {
    ctx.fillStyle = '#fefefe';
    ctx.fillRect(0, 0, size, size);
  }
  else if (style === 'wood') ctx.drawImage(makeWoodCanvas({ base: '#b9824a', grain: '80,40,15', seed: 30 + value, size: 256 }), 0, 0);
  else if (style === 'jade') {
    ctx.fillStyle = '#2e7d54';
    ctx.fillRect(0, 0, size, size);
    nebula(ctx, rand, { colors: ['#7ccfa0', '#1b5c3a'], count: 14, w: size, h: size, alpha: 0.35 });
  } else if (style === 'marble') {
    ctx.fillStyle = '#efece6';
    ctx.fillRect(0, 0, size, size);
    veins(ctx, rand, { count: 7, color: '#8d8d95', width: 2.5, alpha: 0.6, w: size, h: size, steps: 30 });
    veins(ctx, rand, { count: 4, color: '#c8b98a', width: 1.5, alpha: 0.4, w: size, h: size, steps: 30 });
  } else if (style === 'copper') {
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, '#f0b48a');
    g.addColorStop(0.5, '#b8652f');
    g.addColorStop(1, '#6e3a1a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    nebula(ctx, rand, { colors: ['#3fa08a', '#1f6b60'], count: 5, w: size, h: size, alpha: 0.18 });
  } else if (style === 'lava') {
    ctx.fillStyle = '#1b110d';
    ctx.fillRect(0, 0, size, size);
    ctx.shadowColor = '#ff7a1a';
    ctx.shadowBlur = 10;
    veins(ctx, rand, { count: 9, color: '#ff8a3d', width: 3, alpha: 1, w: size, h: size, steps: 22 });
    ctx.shadowBlur = 0;
  } else if (style === 'candy') {
    ctx.fillStyle = '#fff6f0';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#e4283c';
    for (let i = -size; i < size * 2; i += 44) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 22, 0);
      ctx.lineTo(i + 22 + size, size);
      ctx.lineTo(i + size, size);
      ctx.closePath();
      ctx.fill();
    }
  } else if (style === 'minecraft') {
    workbenchFace(ctx, size, value);
    const p = size / 32;
    ctx.fillStyle = '#c99d5e';
    ctx.fillRect(p * 2, p * 2, size - p * 4, p * 0.6);
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      const x = (2 + col * 10) * p;
      const y = (2 + row * 10) * p;
      ctx.fillStyle = '#3e2810';
      ctx.fillRect(x, y, p * 8, p);
      ctx.fillRect(x, y, p, p * 8);
      ctx.fillStyle = '#dcb676';
      ctx.fillRect(x + p, y + p * 7, p * 7, p);
      ctx.fillRect(x + p * 7, y + p, p, p * 7);
    }
  } else if (style === 'arcade') {
    const px = size / 32;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const ring = Math.min(x, y, 31 - x, 31 - y);
      const corner = (x < 4 || x > 27) && (y < 4 || y > 27);
      ctx.fillStyle = ring === 2 || ring === 3 ? (corner ? '#ff4fd8' : '#2fe6ff') : ring < 2 ? '#0a0520' : (x + y) % 2 ? '#140a2e' : '#1b0f40';
      ctx.fillRect(x * px, y * px, px, px);
    }
  } else if (style === 'christmas') {
    ctx.fillStyle = '#4d151c';
    ctx.fillRect(0, 0, size, size);
    knitStitches(ctx, { w: size, h: size, cols: 9, rows: 11, seed: 90 + value, hi: 0.06, colorAt: (_col, row) => (row === 0 || row === 10 ? '#4b5340' : '#842832') });
  } else if (style === 'halloween') {
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, '#3a1658');
    g.addColorStop(0.55, '#1f0b33');
    g.addColorStop(1, '#10051c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    nebula(ctx, rand, { colors: ['#6a3cb0', '#2b1450'], count: 7, w: size, h: size, alpha: 0.28 });
    stars(ctx, rand, { count: 36, w: size, h: size, color: '#ffd89a' });
    ctx.strokeStyle = 'rgba(224,176,92,0.9)';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 10, size - 20, size - 20);
    ctx.strokeStyle = 'rgba(255,225,160,0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(19, 19, size - 38, size - 38);
    ctx.fillStyle = 'rgba(240,196,110,0.95)';
    [[30, 30], [size - 30, 30], [30, size - 30], [size - 30, size - 30]].forEach(([x, y]) => {
      ctx.beginPath();
      ctx.moveTo(x, y - 9);
      ctx.lineTo(x + 9, y);
      ctx.lineTo(x, y + 9);
      ctx.lineTo(x - 9, y);
      ctx.closePath();
      ctx.fill();
    });
  } else if (style === 'defuse') {
    ctx.fillStyle = '#bba97e';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 18; i++) softBlob(ctx, rand() * size, rand() * size, 30 + rand() * 60, i % 2 ? '#a8956a' : '#cdbd93', 0.35);
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = `rgba(${rand() > 0.5 ? '70,58,35' : '235,225,195'},${rand() * 0.18})`;
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
    }
    [[0, 36], [size - 34, 34]].forEach(([y, h]) => {
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#1f1f1e');
      g.addColorStop(0.45, '#3a3a38');
      g.addColorStop(1, '#232322');
      ctx.fillStyle = g;
      ctx.fillRect(0, y, size, h);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let x = 0; x < size; x += 9) ctx.fillRect(x, y + 2, 1, h - 4);
    });
    [['#c42a22', 226], ['#e0b81c', 240]].forEach(([color, y0]) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4, y0);
      ctx.bezierCurveTo(size * 0.35, y0 - 7, size * 0.6, y0 + 8, size + 4, y0 - 2);
      ctx.stroke();
    });
    const { x, y, w, h } = BOMB_LCD;
    ctx.fillStyle = '#0a0605';
    roundRectPath(ctx, x - 4, y - 3, x + w + 4, y + h + 3, 3);
    ctx.fill();
    ctx.fillStyle = '#1c0907';
    ctx.fillRect(x, y, w, h);
    bombCode(ctx, false);
    ctx.fillStyle = '#4a0b08';
    ctx.beginPath();
    ctx.arc(214, 19, 6, 0, TAU);
    ctx.fill();
  } else if (style === 'dev') {
    // Obsidian with a thin molten frame; the pips do the glowing
    ctx.fillStyle = '#0a0709';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = `rgba(255,74,90,${rand() * 0.05})`;
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 3, 1 + rand() * 3);
    }
    ctx.strokeStyle = 'rgba(255,74,90,0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(16, 16, size - 32, size - 32);
    ctx.strokeStyle = 'rgba(255,209,102,0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(24, 24, size - 48, size - 48);
  } else if (style === 'ping') {
    ctx.fillStyle = '#424549';
    ctx.fillRect(0, 0, size, size);
  } else if (style === 'beta') {
    ctx.fillStyle = '#1b4fa0';
    ctx.fillRect(0, 0, size, size);
    grid(ctx, size, 16, 'rgba(255,255,255,0.14)');
    grid(ctx, size, 64, 'rgba(255,255,255,0.32)');
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(20, 20, size - 40, size - 40);
    ctx.setLineDash([]);
  } else if (style === 'supporter') {
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, '#f6fff4');
    g.addColorStop(0.5, '#b7e5df');
    g.addColorStop(1, '#65979e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(9,58,67,0.62)';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, size - 16, size - 16);
    ctx.strokeStyle = 'rgba(247,255,242,0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(17, 17, size - 34, size - 34);
    for (let i = 0; i < 32; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.12 + rand() * 0.35})`;
      ctx.fillRect(rand() * size, rand() * size, 0.5 + rand() * 1.4, 0.5 + rand() * 1.4);
    }
  } else if (style === 'lucky') {
    // Warmer, deeper gold than Solid Gold, packed with glitter flecks and a champagne inset border
    const g = ctx.createRadialGradient(size * 0.35, size * 0.3, 10, size * 0.5, size * 0.5, size * 0.75);
    g.addColorStop(0, '#fff3b8');
    g.addColorStop(0.45, '#f0b93a');
    g.addColorStop(0.8, '#b07512');
    g.addColorStop(1, '#7a4d08');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2600; i++) {
      const bright = rand();
      ctx.fillStyle = bright > 0.7 ? `rgba(255,255,240,${0.4 + rand() * 0.6})` : `rgba(${bright > 0.35 ? '255,214,110' : '120,70,5'},${0.25 + rand() * 0.45})`;
      const s = 0.8 + rand() * 1.8;
      ctx.fillRect(rand() * size, rand() * size, s, s);
    }
    ctx.strokeStyle = 'rgba(255,246,208,0.85)';
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, size - 28, size - 28);
    ctx.strokeStyle = 'rgba(122,77,8,0.6)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(21, 21, size - 42, size - 42);
  } else if (style === 'gold') {
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, '#fff0b0');
    g.addColorStop(0.5, '#e0b24a');
    g.addColorStop(1, '#a8741c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else if (style === 'sugar') {
    ctx.fillStyle = '#f6f2ea';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 1400; i++) {
      const v = rand();
      ctx.fillStyle = v < 0.5 ? 'rgba(255,255,255,0.9)' : v < 0.85 ? 'rgba(214,204,188,0.55)' : 'rgba(160,150,136,0.35)';
      const w = 2 + rand() * 5;
      ctx.fillRect(rand() * size, rand() * size, w, w * (0.6 + rand() * 0.6));
    }
  } else if (style === 'fuzzy') {
    ctx.fillStyle = '#ff5aa8';
    ctx.fillRect(0, 0, size, size);
    fur(ctx, rand, size, ['#ff8cc4', '#e23f8e', '#ffb3d9']);
  } else if (style === 'disco') {
    const n = 12;
    const cell = size / n;
    ctx.fillStyle = '#2a2a32';
    ctx.fillRect(0, 0, size, size);
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) {
        const v = 120 + rand() * 135;
        const tint = rand() < 0.08 ? [255, 120, 230] : rand() < 0.08 ? [120, 220, 255] : [v, v, v + 8];
        ctx.fillStyle = `rgb(${tint.map((c) => Math.min(255, c | 0)).join(',')})`;
        ctx.fillRect(x * cell + 1.5, y * cell + 1.5, cell - 3, cell - 3);
      }
    }
  } else if (style === 'crossing') {
    ctx.fillStyle = '#17191b';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#ece8dc';
    ctx.lineWidth = 7;
    ctx.strokeRect(15, 15, size - 30, size - 30);
    ctx.strokeStyle = '#c8352c';
    ctx.setLineDash([18, 18]);
    ctx.lineWidth = 7;
    ctx.strokeRect(15, 15, size - 30, size - 30);
    ctx.setLineDash([]);
  } else if (style === 'scanner') {
    const shell = ctx.createLinearGradient(0, 0, size, size);
    shell.addColorStop(0, '#e8313f');
    shell.addColorStop(1, '#a01020');
    ctx.fillStyle = shell;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#ececea';
    ctx.fillRect(size * 0.15, size * 0.15, size * 0.72, size * 0.72);
    ctx.fillStyle = '#1b1b1d';
    ctx.fillRect(size * 0.16, size * 0.16, size * 0.7, size * 0.7);
    ctx.fillStyle = '#93b3a3';
    ctx.fillRect(size * 0.17, size * 0.17, size * 0.68, size * 0.68);
    ctx.fillStyle = '#f4f4f2';
    ctx.beginPath();
    ctx.arc(size * 0.075, size * 0.075, size * 0.055, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#2a7fd4';
    ctx.beginPath();
    ctx.arc(size * 0.075, size * 0.075, size * 0.04, 0, TAU);
    ctx.fill();
    SCANNER_LEDS.forEach(([c, , x]) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(size * x, size * 0.07, size * 0.018, 0, TAU);
      ctx.fill();
    });
  } else if (style === 'galaxy') {
    ctx.fillStyle = '#0b0820';
    ctx.fillRect(0, 0, size, size);
    nebula(ctx, rand, { colors: ['#6a3cff', '#ff4fd8', '#2fd2ff'], count: 10, w: size, h: size });
    stars(ctx, rand, { count: 90, w: size, h: size });
  } else {
    ctx.fillStyle = style;
    ctx.fillRect(0, 0, size, size);
  }
}

function fur(ctx, rand, size, colors, n = 2600) {
  ctx.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const a = rand() * TAU;
    const l = 4 + rand() * 7;
    ctx.strokeStyle = colors[(rand() * colors.length) | 0];
    ctx.lineWidth = 1.2 + rand();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.stroke();
  }
}


function sugarPips(ctx, value, size, color) {
  const r = value === 1 ? 30 : 21;
  PIPS[value].forEach(([x, y]) => {
    const cx = x * size;
    const cy = y * size;
    const g = ctx.createRadialGradient(cx + 5, cy + 6, 2, cx, cy, r);
    g.addColorStop(0, mix(color, '#ffffff', 0.15));
    g.addColorStop(0.7, color);
    g.addColorStop(1, mix(color, '#000000', 0.55));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();
  });
}

function fuzzyPips(ctx, value, size, color) {
  drawPips(ctx, value, size, color);
  const rand = seeded(700 + value);
  const r = value === 1 ? 30 : 21;
  PIPS[value].forEach(([x, y]) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x * size, y * size, r + 6, 0, TAU);
    ctx.clip();
    fur(ctx, rand, size, ['rgba(23,19,26,0.9)', 'rgba(255,140,196,0.7)'], 900);
    ctx.restore();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x * size, y * size, r - 6, 0, TAU);
    ctx.fill();
  });
}

function visorPips(ctx, value, size, color) {
  const r = value === 1 ? 26 : 18;
  PIPS[value].forEach(([x, y]) => {
    const cx = x * size;
    const cy = y * size;
    ctx.fillStyle = '#050506';
    ctx.beginPath();
    ctx.arc(cx, cy, r + 7, 0, TAU);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.arc(cx - r * 0.35, cy - r * 0.35, r * 0.25, 0, TAU);
    ctx.fill();
  });
}

function scannerMask(ctx, value, size) {
  ctx.fillStyle = 'rgb(255,0,0)';
  PIPS[value].forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x * size, y * size, value === 1 ? 30 : 21, 0, TAU);
    ctx.fill();
  });
  ctx.fillStyle = 'rgb(0,255,0)';
  ctx.beginPath();
  ctx.arc(size * 0.075, size * 0.075, size * 0.04, 0, TAU);
  ctx.fill();
  SCANNER_LEDS.forEach(([, b, x]) => {
    ctx.fillStyle = `rgb(0,0,${b})`;
    ctx.beginPath();
    ctx.arc(size * x, size * 0.07, size * 0.018, 0, TAU);
    ctx.fill();
  });
}

function drawPips(ctx, value, size, color) {
  const r = value === 1 ? 30 : 21;
  PIPS[value].forEach(([x, y]) => {
    const g = ctx.createRadialGradient(x * size - 4, y * size - 5, 2, x * size, y * size, r);
    g.addColorStop(0, mix(color, '#ffffff', 0.3));
    g.addColorStop(1, mix(color, '#000000', 0.35));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x * size, y * size, r, 0, TAU);
    ctx.fill();
  });
}

function pingPips(ctx, value, size, color) {
  if (value === 1) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 41, 0, TAU);
    ctx.fill();
    return;
  }
  ctx.fillStyle = color;
  PIPS[value].forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x * size, y * size, 21, 0, TAU);
    ctx.fill();
  });
}

function glassPips(ctx, value, size, color) {
  const r = value === 1 ? 30 : 21;
  PIPS[value].forEach(([x, y]) => {
    ctx.fillStyle = 'rgba(20,44,58,0.85)';
    ctx.beginPath();
    ctx.arc(x * size, y * size, r + 5, 0, TAU);
    ctx.fill();
  });
  drawPips(ctx, value, size, color);
}

function blockPips(ctx, value, size, color, lit = true) {
  const step = size / 32;
  const r = value === 1 ? 32 : 24;
  PIPS[value].forEach(([x, y]) => {
    const x0 = Math.round((x * size - r) / step) * step;
    const y0 = Math.round((y * size - r) / step) * step;
    const w = Math.round((r * 2) / step) * step;
    ctx.fillStyle = color;
    ctx.fillRect(x0, y0, w, w);
    if (!lit) return;
    ctx.fillStyle = mix(color, '#ffffff', 0.55);
    ctx.fillRect(x0, y0, w, step);
    ctx.fillRect(x0, y0, step, w);
    ctx.fillStyle = mix(color, '#000000', 0.4);
    ctx.fillRect(x0, y0 + w - step, w, step);
    ctx.fillRect(x0 + w - step, y0, step, w);
  });
}

const DIE_FACE_ORDER = [2, 5, 1, 6, 3, 4];
const POM_PIP_MATERIAL = new THREE.MeshPhysicalMaterial({
  color: '#f1dfb9', roughness: 1, sheen: 1, sheenColor: '#f5ead5', emissive: '#ffc982', emissiveIntensity: 0.08,
});
const pomMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)');
const POM_GEOMETRIES = new WeakMap();

export function diceGeometry(itemId, base) {
  if (skinKey(itemId) !== 'christmas') return base;
  if (POM_GEOMETRIES.has(base)) return POM_GEOMETRIES.get(base);
  const size = base.parameters.width;
  const puff = new THREE.SphereGeometry(1, 10, 8).toNonIndexed();
  const pieces = [base];
  DIE_FACE_ORDER.forEach((value, face) => {
    const n = new THREE.Vector3().setComponent(Math.floor(face / 2), face % 2 ? -1 : 1);
    const u = new THREE.Vector3(0, 1, 0).cross(n);
    if (u.lengthSq() === 0) u.set(1, 0, 0);
    const v = new THREE.Vector3().crossVectors(n, u);
    const axis = new THREE.Vector3(0, 0, 1);
    const q = new THREE.Quaternion().setFromUnitVectors(axis, n);
    for (const [x, y] of PIPS[value]) {
      const center = n.clone().multiplyScalar(size * 0.486).addScaledVector(u, (x - 0.5) * size * 0.87).addScaledVector(v, (0.5 - y) * size * 0.87);
      const r = size * (value === 1 ? 0.16 : 0.112);
      pieces.push(puff.clone().scale(r, r, r * 0.53).applyQuaternion(q).translate(...center));
    }
  });
  const geometry = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) {
    const array = new Float32Array(pieces.reduce((n, piece) => n + piece.attributes[name].array.length, 0));
    let offset = 0;
    for (const piece of pieces) {
      const { array: data } = piece.attributes[name];
      array.set(data, offset);
      offset += data.length;
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(array, attr.itemSize));
  }
  for (const { start, count, materialIndex } of base.groups) geometry.addGroup(start, count, materialIndex);
  const firstPip = base.attributes.position.count;
  geometry.addGroup(firstPip, geometry.attributes.position.count - firstPip, DIE_FACE_ORDER.length);
  pieces.slice(1).forEach((piece) => piece.dispose());
  puff.dispose();
  POM_GEOMETRIES.set(base, geometry);
  return geometry;
}

export function diceSkin(itemId) {
  const key = DICE[skinKey(itemId)] ? skinKey(itemId) : 'ivory';
  return cached(`dice:${key}`, () => {
    const spec = DICE[key];
    const time = { value: 0 };
    const tint = [{ value: 0 }, { value: 1 }];
    const materials = DIE_FACE_ORDER.map((value) => {
      const size = 256;
      const [canvas, ctx] = makeCanvas(size, size);
      dieBackground(ctx, spec.bg, size, value);
      if (key === 'wellspring') wellPips(ctx, value, size, PIPS[value]);
      else if (key !== 'christmas') ({ arcade: blockPips, blitz: (c, v, sz, col) => blockPips(c, v, sz, col, false), defuse: keypadPips, minecraft: gemPips, sugar: sugarPips, fuzzy: fuzzyPips, train: visorPips, unlucky: glassPips, ping: pingPips }[key] || drawPips)(ctx, value, size, value === 1 ? spec.one : spec.pip);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      if (key === 'ping' && value === 1 && typeof Image !== 'undefined') {
        const img = new Image();
        img.onload = () => {
          const badge = 82;
          ctx.drawImage(img, (size - badge) / 2, (size - badge) / 2, badge, badge);
          map.needsUpdate = true;
        };
        img.src = pingBadge;
      }
      if (key === 'arcade' || key === 'wellspring' || key === 'blitz') crisp(map);
      if (key === 'minecraft') pixelMips(map);
      const params = { map, roughness: spec.roughness, metalness: spec.metalness || 0, clearcoat: spec.clearcoat || 0, ...(spec.extra || {}) };
      if (spec.glow) {
        const [glow, gctx] = makeCanvas(size, size);
        gctx.fillStyle = '#000';
        gctx.fillRect(0, 0, size, size);
        drawPips(gctx, value, size, value === 1 ? spec.one : spec.pip);
        Object.assign(params, { emissiveMap: new THREE.CanvasTexture(glow), emissive: '#ffffff', emissiveIntensity: spec.glow });
        params.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      }
      if (ANIMATED_DICE.includes(key)) {
        const [mask, mctx] = makeCanvas(size, size);
        mctx.fillStyle = '#000';
        mctx.fillRect(0, 0, size, size);
        mctx.fillStyle = '#fff';
        if (key === 'wellspring') wellPips(mctx, value, size, PIPS[value]);
        else if (key === 'arcade' || key === 'blitz') blockPips(mctx, value, size, '#fff', false);
        else if (key === 'minecraft') gemPips(mctx, value, size, '#fff');
        else if (key === 'wild') scannerMask(mctx, value, size);
        else PIPS[value].forEach(([x, y]) => {
          mctx.beginPath();
          mctx.arc(x * size, y * size, value === 1 ? 30 : 21, 0, TAU);
          mctx.fill();
        });
        params.emissiveMap?.dispose();
        params.emissiveMap = new THREE.CanvasTexture(key === 'defuse' ? defuseDieData(size) : mask);
        params.emissive = '#ffffff';
        params.emissiveIntensity = 1;
        if (key === 'minecraft') pixelMips(params.emissiveMap);
      }
      const material = new THREE.MeshPhysicalMaterial(params);
      if (ANIMATED_DICE.includes(key)) {
        material.userData.skinTime = time;
        if (MOTION_SAFE_DICE.includes(key)) material.userData.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        material.customProgramCacheKey = () => `dice-${key}-animated`;
        material.onBeforeCompile = (shader) => {
          shader.uniforms.uSkinTime = time;
          shader.uniforms.uFacePhase = { value: value * 0.73 };
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\nuniform float uSkinTime;\nuniform float uFacePhase;${key === 'arcade' ? ARCADE_GLSL : key === 'halloween' ? SKIN_NOISE_GLSL : ''}`)
            .replace('#include <dithering_fragment>', key === 'arcade' ? ARCADE_POST : '#include <dithering_fragment>')
            .replace('#include <color_fragment>', '#include <color_fragment>')
            .replace('#include <emissivemap_fragment>', key === 'blitz' ? `{
              vec2 uv = vMapUv;
              float edge = min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y));
              float lap = uv.y < 0.0625 ? uv.x : uv.x > 0.9375 ? 1.0 + uv.y : uv.y > 0.9375 ? 3.0 - uv.x : 4.0 - uv.y;
              float lit = step(mod(floor(lap * 8.0 - uSkinTime * 6.0 + uFacePhase * 4.0), 4.0), 1.5);
              if (edge < 0.0625) diffuseColor.rgb = lit > 0.5 ? vec3(0.82, 0.08, 0.07) : vec3(0.35, 0.03, 0.03);
              totalEmissiveRadiance = edge < 0.0625 ? vec3(0.9, 0.1, 0.08) * lit * 0.6 : vec3(0.0);
            }` : key === 'wellspring' ? `{
              vec2 uv = floor(vMapUv * 64.0) / 64.0;
              vec3 ink = texture2D(map, vMapUv).rgb;
              float tick = floor(uSkinTime * 5.0 + uFacePhase);
              float sparkle = step(0.96, fract(sin(dot(floor(uv * 32.0), vec2(12.9898,78.233)) + tick) * 43758.5453));
              float pip = step(0.12, max(ink.r, max(ink.g, ink.b)));
              float phase = mod(floor(uSkinTime * 2.0 + uFacePhase), 4.0);
              vec3 hue = phase < 1.0 ? vec3(0.89,0.86,0.79) : phase < 2.0 ? vec3(0.87,0.035,0.07) : phase < 3.0 ? vec3(0.024,0.023,0.036) : vec3(0.002,0.002,0.003);
              float sweep = step(abs(fract(uv.x + uv.y - uSkinTime * 0.35) - 0.5), 0.13);
              float core = step(0.4, ink.g);
              diffuseColor.rgb = mix(diffuseColor.rgb, hue, pip * sweep * (1.0 - core));
              totalEmissiveRadiance = ink * pip * 0.18 + hue * pip * sweep * (0.3 + sparkle);
            }` : key === 'train' ? `{
              vec2 uv = vEmissiveMapUv;
              float pip = texture2D(emissiveMap, uv).r;
              float wag = smoothstep(0.3, 0.7, 0.5 + 0.5 * sin(uSkinTime * 5.0 + uFacePhase));
              float mid = 1.0 - step(0.12, abs(uv.x - 0.5));
              float lit = mix(mix(1.0 - wag, wag, step(0.5, uv.x)), wag, mid);
              float d = length(fract(uv * 4.0 + 0.5) - 0.5);
              totalEmissiveRadiance = vec3(1.0, 0.1, 0.04) * pip * (0.05 + lit * (2.4 - d * 2.0));
            }` : key === 'wild' ? `{
              vec2 uv = vEmissiveMapUv;
              vec3 mk = texture2D(emissiveMap, uv).rgb;
              vec2 c = vec2(uv.x, 1.0 - uv.y);
              vec2 q = abs(c - 0.51);
              float screen = step(max(q.x, q.y), 0.34);
              float roll = smoothstep(0.08, 0.0, abs(fract(c.y * 0.8 - uSkinTime * 0.35 + uFacePhase) - 0.5));
              float lines = 0.75 + 0.25 * step(0.5, fract(c.y * 64.0));
              float pulse = 0.5 + 0.5 * sin(uSkinTime * 2.6 + uFacePhase);
              float idx = floor(mk.b * 3.0 + 0.5);
              float on = step(abs(mod(floor(uSkinTime * 3.0 + uFacePhase * 2.0), 3.0) + 1.0 - idx), 0.1);
              vec3 ledc = idx < 1.5 ? vec3(1.0, 0.12, 0.08) : idx < 2.5 ? vec3(1.0, 0.8, 0.1) : vec3(0.2, 1.0, 0.3);
              totalEmissiveRadiance = vec3(0.55, 0.95, 0.8) * screen * (1.0 - mk.r) * lines * (0.1 + roll * 0.55)
                + vec3(0.25, 0.65, 1.0) * mk.g * (0.6 + pulse * 2.2) + ledc * step(0.1, mk.b) * on * 2.6;
            }` : key === 'minecraft' ? `{
              vec2 uv = vEmissiveMapUv;
              float gem = texture2D(emissiveMap, uv).r;
              float glint = pow(0.5 + 0.5 * sin((uv.x + uv.y) * 7.0 - uSkinTime * 2.2 + uFacePhase), 14.0);
              vec2 px = floor(vec2(uv.x, 1.0 - uv.y) * 32.0);
              vec2 slot = floor((px - 2.0) / 10.0);
              vec2 l = px - 2.0 - slot * 10.0;
              float has = texture2D(emissiveMap, vec2((slot.x * 10.0 + 6.0) / 32.0, 1.0 - (slot.y * 10.0 + 6.0) / 32.0)).r;
              float star = step(abs(l.x - 6.0) + abs(l.y - 1.0), 1.0);
              float h = fract(sin(dot(slot + uFacePhase, vec2(12.9898, 78.233))) * 43758.5453);
              float tw = pow(max(sin(uSkinTime * 1.7 + h * 6.283), 0.0), 10.0);
              vec2 g = floor(uv * 32.0) / 32.0;
              float s1 = fract((g.x * 0.5 + g.y) * 0.8 - uSkinTime * 0.3 + uFacePhase * 0.37);
              float s2 = fract((g.y * 0.5 - g.x) * 0.9 - uSkinTime * 0.22 + uFacePhase * 0.53);
              float band = smoothstep(0.0, 0.12, s1) * (1.0 - smoothstep(0.12, 0.38, s1)) + 0.6 * smoothstep(0.0, 0.1, s2) * (1.0 - smoothstep(0.1, 0.3, s2));
              totalEmissiveRadiance = vec3(0.55, 1.0, 0.95) * gem * (0.12 + glint * 0.9 + tw * 0.5) + vec3(1.0) * star * has * tw * 2.5 + vec3(0.5, 0.22, 1.0) * band * 0.45;
            }` : key === 'defuse' ? `{
              vec3 lcd = texture2D(emissiveMap, vEmissiveMapUv).rgb;
              float cyc = mod(uSkinTime + uFacePhase * 3.0, 6.0);
              float typed = step(lcd.g, cyc / 3.2);
              float hold = cyc > 3.2 ? step(0.5, fract(cyc * 2.0)) : 1.0;
              float led = fract(uSkinTime * 1.1 + uFacePhase) < 0.14 ? 1.0 : 0.06;
              totalEmissiveRadiance = vec3(1.0, 0.16, 0.08) * lcd.r * typed * hold * 1.8 + vec3(1.0, 0.12, 0.05) * lcd.b * led * 3.0;
            }` : key === 'arcade' ? `{
              vec2 uv = vEmissiveMapUv;
              float pip = texture2D(emissiveMap, uv).r;
              vec2 p = uv - 0.5;
              float edge = max(abs(p.x), abs(p.y));
              float rail = step(abs(edge - 0.406), 0.031);
              float seg = floor((atan(p.y, p.x) / 6.283185 + 0.5) * 16.0);
              float chase = mod(seg - floor(uSkinTime * 8.0), 16.0) < 4.0 ? 1.0 : 0.0;
              vec3 pipColor = mod(floor(uSkinTime * 2.0 + uFacePhase), 2.0) < 1.0 ? vec3(1.0, 0.91, 0.3) : vec3(1.0, 1.0, 0.85);
              totalEmissiveRadiance = (1.0 - pip) * rail * mix(vec3(1.0, 0.31, 0.85) * 0.25, vec3(0.18, 0.9, 1.0) * 2.2, chase)
                + pip * pipColor * 0.9;
            }` : key === 'halloween' ? `{
              vec2 uv = vEmissiveMapUv;
              float pip = texture2D(emissiveMap, uv).r;
              vec2 p = uv - 0.5;
              float edge = max(abs(p.x), abs(p.y));
              float rail = 1.0 - smoothstep(0.008, 0.026, abs(edge - 0.43));
              float angle = atan(p.y, p.x);
              float runner = pow(0.5 + 0.5 * sin(angle * 2.0 - uSkinTime * 1.3 + uFacePhase), 10.0);
              float flick = 0.8 + 0.2 * sin(uSkinTime * 8.0 + uFacePhase * 5.0) * sin(uSkinTime * 3.3 + uFacePhase);
              float face = 1.0 - smoothstep(0.26, 0.38, edge);
              float smoke = smoothstep(0.5, 0.88, skFbm3(vec3(uv * 3.2 + vec2(uSkinTime * 0.05, -uSkinTime * 0.09), uSkinTime * 0.14 + uFacePhase)));
              totalEmissiveRadiance = (1.0 - pip) * (vec3(1.0, 0.68, 0.24) * rail * (0.22 + runner * 1.5) + vec3(0.55, 0.4, 0.95) * smoke * face * 0.45)
                + pip * vec3(1.0, 0.76, 0.34) * 1.15 * flick;
            }` : key === 'supporter' ? `{
              vec2 uv = vEmissiveMapUv;
              float pip = texture2D(emissiveMap, uv).r;
              vec2 p = uv - 0.5;
              float edge = max(abs(p.x), abs(p.y));
              float rail = 1.0 - smoothstep(0.008, 0.03, abs(edge - 0.428));
              float angle = atan(p.y, p.x);
              float runner = pow(0.5 + 0.5 * sin(angle * 2.0 - uSkinTime * 2.0 + uFacePhase), 9.0);
              float caustic = pow(0.5 + 0.5 * sin(uv.y * 19.0 + sin(uv.x * 13.0 - uSkinTime) - uSkinTime * 1.65 + uFacePhase), 14.0);
              float face = 1.0 - smoothstep(0.24, 0.37, edge);
              vec3 seaGlass = vec3(0.27, 0.88, 0.73);
              totalEmissiveRadiance = (1.0 - pip) * (seaGlass * rail * (0.25 + runner * 1.8)
                + vec3(0.74, 1.0, 0.89) * rail * runner * 0.4 + seaGlass * caustic * face * 0.28);
            }` : key === 'lucky' ? `{
              vec2 uv = vEmissiveMapUv;
              float pip = texture2D(emissiveMap, uv).r;
              vec2 g = uv * 42.0;
              vec2 cell = floor(g);
              vec2 local = fract(g) - 0.5;
              float h = fract(sin(dot(cell + uFacePhase * 7.0, vec2(12.9898, 78.233))) * 43758.5453);
              float h2 = fract(h * 91.7);
              float twinkle = pow(max(sin(uSkinTime * (1.4 + h2 * 2.6) + h * 6.283185), 0.0), 16.0);
              float star = max(1.0 - smoothstep(0.0, 0.05, abs(local.x)) , 1.0 - smoothstep(0.0, 0.05, abs(local.y))) * (1.0 - smoothstep(0.1, 0.45, length(local)));
              float dotm = 1.0 - smoothstep(0.05, 0.2, length(local));
              float sparkle = step(0.86, h) * twinkle * max(star, dotm);
              float sweep = pow(0.5 + 0.5 * sin((uv.x + uv.y) * 3.0 - uSkinTime * 1.2 + uFacePhase), 24.0);
              totalEmissiveRadiance = (1.0 - pip) * (vec3(1.0, 0.9, 0.62) * sparkle * 2.4 + vec3(1.0, 0.78, 0.35) * sweep * 0.22)
                + pip * vec3(0.04, 0.5, 0.24) * (0.3 + 0.2 * sin(uSkinTime * 2.0 + uFacePhase));
            }` : key === 'dev' ? `{
              vec2 uv = vEmissiveMapUv;
              vec2 p = uv - 0.5;
              float pip = texture2D(emissiveMap, uv).r;
              float edge = max(abs(p.x), abs(p.y));
              float rail = 1.0 - smoothstep(0.006, 0.022, abs(edge - 0.423));
              float angle = atan(p.y, p.x);
              float runner = pow(0.5 + 0.5 * sin(angle * 2.0 - uSkinTime * 3.0 + uFacePhase), 6.0);
              float scan = pow(0.5 + 0.5 * sin(uv.y * 6.283185 - uSkinTime * 2.0 + uFacePhase), 18.0);
              vec2 cell = abs(fract(uv * 8.0) - 0.5);
              float circuit = (1.0 - smoothstep(0.025, 0.075, min(cell.x, cell.y))) * smoothstep(0.18, 0.32, edge);
              vec3 red = vec3(1.0, 0.028, 0.065);
              vec3 gold = vec3(1.0, 0.55, 0.13);
              diffuseColor.rgb = vec3(0.014, 0.004, 0.01);
              totalEmissiveRadiance = (1.0 - pip) * (red * rail * (0.4 + runner * 2.8)
                + gold * rail * runner * 1.5 + red * circuit * (0.07 + scan * 0.7))
                + pip * vec3(1.0, 0.72, 0.38) * 1.25;
            }` : `{
              vec2 uv = vEmissiveMapUv;
              float pip = texture2D(emissiveMap, uv).r;
              vec2 grid = uv * 3.0;
              vec2 cell = floor(grid);
              vec2 local = fract(grid);
              float triangle = step(local.x, local.y);
              float viewRim = 1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
              float hue = dot(cell, vec2(0.13, 0.19)) + triangle * 0.09 + uFacePhase * 0.11 + uSkinTime * 0.055 + viewRim * 0.2;
              vec3 spectrum = 0.5 + 0.5 * cos(6.283185 * (hue + vec3(0.0, 0.333333, 0.666667)));
              float facet = 0.55 + 0.3 * triangle + 0.15 * sin(uSkinTime + dot(cell, vec2(1.7, 2.3)));
              float seam = 1.0 - smoothstep(0.012, 0.04, abs(local.x - local.y));
              vec3 crystal = mix(spectrum, vec3(0.85, 0.92, 1.0), 0.12) * facet;
              diffuseColor.rgb = mix(crystal, vec3(0.006, 0.009, 0.018), pip);
              totalEmissiveRadiance = (1.0 - pip) * (crystal * 0.3 + spectrum * seam * 0.16);
            }`);
        };
      }
      if (key === 'dev') {
        hueSpin(material, tint[0], 'uDevTint', 'tint', tint[1]);
        material.userData.devTint = tint;
      }
      if (key === 'blitz') nesPatch(material, { flat: true });
      return material;
    });
    if (key === 'christmas') {
      POM_PIP_MATERIAL.userData.reducedMotion = pomMotion();
      return [...materials, POM_PIP_MATERIAL];
    }
    return materials;
  });
}

export function animateDiceSkin(materials, color = null) {
  if (materials.includes(POM_PIP_MATERIAL)) {
    const t = POM_PIP_MATERIAL.userData.reducedMotion?.matches ? 0 : performance.now() / 1000;
    POM_PIP_MATERIAL.emissiveIntensity = 0.08 + 0.46 * (0.5 - 0.5 * Math.cos(t * 2.7)) ** 3;
  }
  const time = materials[0]?.userData.skinTime;
  if (time) time.value = materials[0].userData.reducedMotion?.matches ? 0 : performance.now() / 1000;
  const tint = materials[0]?.userData.devTint;
  if (tint) setDevTint(tint, color);
}

const WOODS = {
  oak: { base: '#c9894a', grain: '96,52,20', dish: '#a86a35', felt: '#1c4d44' },
  pine: { base: '#e3b97c', grain: '150,95,40', dish: '#c9955a', felt: '#27553a' },
  walnut: { base: '#6e4428', grain: '35,18,8', dish: '#553219', felt: '#1d3f4f' },
  cherry: { base: '#a8522f', grain: '70,25,10', dish: '#8a3f22', felt: '#3f1d2b' },
  driftwood: { base: '#b8b2a6', grain: '85,88,95', dish: '#9d978b', felt: '#1f3b4d' },
  mahogany: { base: '#7a2e22', grain: '40,12,8', dish: '#5e2018', felt: '#1d3a2e' },
  ash: { base: '#d9cdb8', grain: '120,105,85', dish: '#bfb39e', felt: '#2b3d4a' },
};

function corkCanvas() {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  const rand = seeded(17);
  ctx.fillStyle = '#c9a26b';
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(120,80,35,${0.1 + rand() * 0.35})` : `rgba(240,215,160,${rand() * 0.3})`;
    ctx.beginPath();
    ctx.ellipse(rand() * 1024, rand() * 1024, 2 + rand() * 9, 1.5 + rand() * 5, rand() * TAU, 0, TAU);
    ctx.fill();
  }
  return canvas;
}

// Board-space helpers for the papercraft boards: draw in world units, with each arm's open strip between hole columns
function boardSpace(layout, S = 1024) {
  const [canvas, ctx] = makeCanvas(S, S);
  const k = BOARD_R * S;
  const { halfWidth: W, halfLength: L } = layout.spec;
  const from = 2.45;
  const to = L - 1.1;
  const toWorld = () => ctx.setTransform(k, 0, 0, k, S / 2, S / 2);
  const label = (text, x, z, { rot = 0, size = 0.5, max = 4, font = '700 100px sans-serif', color, align = 'center' }) => {
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(rot);
    ctx.font = font;
    const scale = Math.min(size / 100, max / (ctx.measureText(text).width || 1));
    ctx.scale(scale, scale);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  return { canvas, ctx, S, W, L, toWorld, label, mid: (from + to) / 2, room: to - from };
}

function waterDamageCanvas(layout) {
  const { canvas, ctx, S, W, L, toWorld } = boardSpace(layout);
  const rand = seeded(1457);
  ctx.fillStyle = '#a77a4b';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) softBlob(ctx, rand() * S, rand() * S, 80 + rand() * 200, i % 2 ? '#94683d' : '#b88a58', 0.3);
  for (let i = 0; i < 420; i++) {
    const y0 = rand() * S;
    const amp = 2 + rand() * 6;
    const freq = 0.004 + rand() * 0.01;
    const ph = rand() * TAU;
    ctx.strokeStyle = rand() > 0.45 ? `rgba(58,34,16,${0.08 + rand() * 0.16})` : `rgba(196,150,98,${0.06 + rand() * 0.1})`;
    ctx.lineWidth = 0.6 + rand() * 1.8;
    ctx.beginPath();
    for (let x = 0; x <= S; x += 16) {
      const y = y0 + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 3.1 + ph) * amp * 0.3;
      if (!x) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (let y = S / 8; y < S; y += S / 8) {
    ctx.fillStyle = 'rgba(40,22,10,0.45)';
    ctx.fillRect(0, y + (rand() - 0.5) * 6, S, 1.6);
  }
  toWorld();
  const blob = (x, z, r, jag) => {
    ctx.beginPath();
    for (let p = 0; p <= 64; p++) {
      const a = (p / 64) * TAU;
      const rr = r * (1 + Math.sin(a * 2 + jag) * 0.16 + Math.sin(a * 5 + jag * 1.7) * 0.08 + Math.sin(a * 11 + jag * 3.1) * 0.035);
      const px = x + Math.cos(a) * rr;
      const pz = z + Math.sin(a) * rr * 0.82;
      if (!p) ctx.moveTo(px, pz); else ctx.lineTo(px, pz);
    }
    ctx.closePath();
  };
  const stains = [[W * 0.56, L - 1.2, 2.3], [L - 1.2, -W * 0.56, 2.1], [-W * 0.56, -L + 1.2, 2.2], [-L + 1.6, W * 0.3, 1.5], [W * 0.3, -W * 0.5, 1.6], [-W * 0.6, L - 2.8, 1.2]];
  stains.forEach(([x, z, r]) => {
    const jag = rand() * TAU;
    for (let k = 0; k < 10; k++) {
      blob(x, z, r * (1.02 - k * 0.05), jag + k * 0.08);
      ctx.fillStyle = 'rgba(92,56,22,0.06)';
      ctx.fill();
    }
    blob(x, z, r, jag);
    ctx.strokeStyle = 'rgba(66,34,10,0.7)';
    ctx.lineWidth = 0.045;
    ctx.stroke();
    blob(x, z, r * 0.97, jag);
    ctx.strokeStyle = 'rgba(122,78,34,0.45)';
    ctx.lineWidth = 0.09;
    ctx.stroke();
    [0.62, 0.34].forEach((f, k) => {
      blob(x + (rand() - 0.5) * 0.3, z + (rand() - 0.5) * 0.3, r * f, jag + 1.3 + k);
      ctx.strokeStyle = `rgba(74,40,12,${0.35 - k * 0.1})`;
      ctx.lineWidth = 0.03;
      ctx.stroke();
    });
  });
  for (let i = 0; i < 7; i++) {
    const arm = i % 4;
    const along = W + 0.6 + rand() * (L - W - 1.4);
    const across = (rand() - 0.5) * W * 1.2;
    const [x, z] = [[along, across], [-along, across], [across, along], [across, -along]][arm];
    const r = 0.3 + rand() * 0.12;
    const start = rand() * TAU;
    ctx.strokeStyle = 'rgba(52,32,16,0.34)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.ellipse(x, z, r, r, 0, start, start + TAU * (0.7 + rand() * 0.3));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(52,32,16,0.16)';
    ctx.lineWidth = 0.02;
    ctx.beginPath();
    ctx.ellipse(x + 0.02, z - 0.01, r * 0.86, r * 0.86, 0, 0, TAU);
    ctx.stroke();
  }
  [[-W * 0.72, -L * 0.42], [W * 0.62, L * 0.18]].forEach(([x, z], i) => {
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(i * 0.9);
    ctx.fillStyle = 'rgba(30,16,6,0.5)';
    ctx.beginPath();
    ctx.ellipse(0.04, 0.05, 0.46, 0.26, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#b48a5c';
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.42, 0.22, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,34,14,0.8)';
    ctx.lineWidth = 0.018;
    ctx.beginPath();
    ctx.moveTo(-0.3, -0.02); ctx.lineTo(-0.05, 0.06); ctx.lineTo(0.12, -0.05); ctx.lineTo(0.32, 0.03);
    ctx.stroke();
    ctx.restore();
  });
  for (let i = 0; i < 900; i++) {
    const edge = rand() > 0.5;
    const x = edge ? (rand() > 0.5 ? 1 : -1) * (W - rand() * 0.6) : (rand() - 0.5) * 2 * W;
    const z = edge ? (rand() - 0.5) * 2 * L : (rand() > 0.5 ? 1 : -1) * (L - rand() * 0.6);
    ctx.fillStyle = `rgba(34,44,28,${0.08 + rand() * 0.2})`;
    ctx.beginPath();
    ctx.arc(x, z, 0.01 + rand() * 0.04, 0, TAU);
    ctx.fill();
  }
  return canvas;
}

function cardboardCanvas(layout) {
  const { canvas, ctx, S, W, L, toWorld, label, mid, room } = boardSpace(layout);
  const rand = seeded(41);
  ctx.fillStyle = '#c49b63';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 30; i++) softBlob(ctx, rand() * S, rand() * S, 60 + rand() * 160, i % 2 ? '#b38955' : '#d2ad76', 0.35);
  for (let x = 0; x < S; x += 11) {
    ctx.fillStyle = 'rgba(105,70,35,0.09)';
    ctx.fillRect(x, 0, 4, S);
    ctx.fillStyle = 'rgba(240,215,165,0.07)';
    ctx.fillRect(x + 5, 0, 2, S);
  }
  for (let i = 0; i < 4000; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(95,62,28,${rand() * 0.18})` : `rgba(238,212,160,${rand() * 0.16})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 3 + rand() * 9);
  }
  toWorld();
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = 'rgba(90,58,26,0.22)';
  ctx.beginPath();
  roundedCross(W, L, Math.min(0.65, W * 0.35)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  const tape = (turned) => {
    ctx.save();
    if (turned) ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(-0.55, -L + 0.25);
    for (let i = 1; i <= 10; i++) ctx.lineTo(-0.55 + i * 0.11, -L + 0.25 + (i % 2 ? 0.12 : 0));
    ctx.lineTo(0.55, L - 0.25);
    for (let i = 9; i >= 0; i--) ctx.lineTo(-0.55 + i * 0.11, L - 0.25 - (i % 2 ? 0.12 : 0));
    ctx.closePath();
    ctx.fillStyle = 'rgba(196,148,82,0.55)';
    ctx.fill();
    ctx.fillStyle = 'rgba(255,240,205,0.16)';
    ctx.fillRect(-0.42, -L + 0.45, 0.1, 2 * L - 0.9);
    ctx.restore();
  };
  tape(false);
  tape(true);
  const red = 'rgba(178,38,34,0.82)';
  ctx.save();
  ctx.translate(-1, mid);
  ctx.rotate(-Math.PI / 2 - 0.04);
  const w = Math.min(4.2, room);
  ctx.strokeStyle = red;
  ctx.lineWidth = 0.07;
  ctx.strokeRect(-w / 2, -0.42, w, 0.84);
  label('FRAGILE', 0, 0.03, { size: 0.62, max: w - 0.3, font: '900 100px Impact, "Arial Black", sans-serif', color: red });
  ctx.restore();
  const dark = 'rgba(38,28,20,0.72)';
  ctx.save();
  ctx.translate(mid, 1);
  ctx.fillStyle = dark;
  [-room / 2 + 0.3, -room / 2 + 0.75].forEach((x) => {
    ctx.beginPath();
    ctx.moveTo(x, -0.38);
    ctx.lineTo(x + 0.2, -0.12);
    ctx.lineTo(x + 0.07, -0.12);
    ctx.lineTo(x + 0.07, 0.3);
    ctx.lineTo(x - 0.07, 0.3);
    ctx.lineTo(x - 0.07, -0.12);
    ctx.lineTo(x - 0.2, -0.12);
    ctx.closePath();
    ctx.fill();
  });
  label('THIS SIDE UP', -room / 2 + 1.1, 0, { size: 0.36, max: room - 1.2, font: '800 100px "Arial Black", sans-serif', color: dark, align: 'left' });
  ctx.restore();
  label('MARBLES x20', 1, -mid, { rot: Math.PI / 2 + 0.06, size: 0.46, max: room, font: '700 100px "Segoe Print", "Comic Sans MS", cursive', color: 'rgba(25,22,20,0.8)' });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(200,160,105,${0.3 + rand() * 0.4})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1 + rand() * 2);
  }
  return canvas;
}

const GLASS_JEWELS = ['#1d3f8f', '#8e1b2c', '#1f6b4a', '#c98a1a', '#4b2a7a', '#16607a'];
const glassRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function leadedGlass(S, k, seeds, extent) {
  const [base, bctx] = makeCanvas(S, S);
  const [glow, gctx] = makeCanvas(S, S);
  const C = S / 2;
  const cells = new Map();
  const key = (i, j) => `${i},${j}`;
  seeds.forEach((s) => {
    const id = key(Math.floor(s.x), Math.floor(s.y));
    if (!cells.has(id)) cells.set(id, []);
    cells.get(id).push(s);
  });
  const near = (x, y) => {
    let a = null;
    let b = null;
    let da = Infinity;
    let db = Infinity;
    const ci = Math.floor(x);
    const cj = Math.floor(y);
    for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
      for (const s of cells.get(key(i, j)) || []) {
        const d = (s.x - x) ** 2 + (s.y - y) ** 2;
        if (d < da) [b, db, a, da] = [a, da, s, d];
        else if (d < db) [b, db] = [s, d];
      }
    }
    return [a, b, da, db];
  };
  const bimg = bctx.createImageData(S, S);
  const gimg = gctx.createImageData(S, S);
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    const x = (px + 0.5 - C) / k;
    const y = (py + 0.5 - C) / k;
    const o = (py * S + px) * 4;
    bimg.data[o + 3] = gimg.data[o + 3] = 255;
    if (Math.abs(x) > extent || Math.abs(y) > extent) continue;
    const [a, b, da, db] = near(x, y);
    if (!a) continue;
    const edge = b ? (db - da) / (2 * Math.hypot(b.x - a.x, b.y - a.y)) : 1;
    if (edge < 0.05) {
      const v = 34 + 34 * (1 - edge / 0.05);
      bimg.data.set([v, v, v + 6], o);
      continue;
    }
    const streak = 0.9 + 0.1 * Math.sin((x * Math.cos(a.a) + y * Math.sin(a.a)) * 11 + a.p);
    const shade = (0.72 + 0.28 * Math.min(1, (edge - 0.05) / 0.22)) * streak * a.tone;
    for (let c = 0; c < 3; c++) {
      bimg.data[o + c] = Math.min(255, a.rgb[c] * shade * 0.42);
      gimg.data[o + c] = Math.min(255, a.rgb[c] * shade * a.glow);
    }
  }
  bctx.putImageData(bimg, 0, 0);
  gctx.putImageData(gimg, 0, 0);
  return [base, bctx, glow, gctx];
}

function glassSeed(x, y, color, rand, glow = 0.8) {
  return { x, y, rgb: glassRgb(color), tone: 0.86 + rand() * 0.22, a: rand() * Math.PI, p: rand() * TAU, glow };
}

function leadRing(ctxs, x, y, r, width) {
  ctxs.forEach((ctx, i) => {
    ctx.strokeStyle = i ? '#000' : '#3a3a40';
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();
  });
}

function glassCanvases(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const rand = seeded(131);
  const { halfWidth: W, halfLength: L, arm } = layout.spec;
  const owner = (x, y) => (Math.abs(y) > Math.abs(x) ? (y > 0 ? 0 : 2) : x > 0 ? 1 : 3);
  const jewel = (x, y) => {
    const seat = SEAT_COLORS[owner(x, y)];
    const roll = rand();
    return roll < 0.3 ? seat.main : roll < 0.45 ? seat.dark : GLASS_JEWELS[Math.floor(rand() * GLASS_JEWELS.length)];
  };
  const holes = [
    ...layout.RING.map(([r, c], i) => glassSeed(c, r, i % 2 ? '#f2d58a' : '#e8c477', rand, 0.62)),
    ...layout.HOME.flatMap((rows, seat) => rows.map(([r, c]) => glassSeed(c, r, SEAT_COLORS[seat].main, rand, 0.95))),
  ];
  const rose = [glassSeed(0, 0, '#f0bd3c', rand, 1)];
  for (let i = 0; i < 8; i++) {
    const t = (i / 8) * TAU + TAU / 16;
    rose.push(glassSeed(Math.cos(t) * 0.95, Math.sin(t) * 0.95, i % 2 ? '#b0202e' : '#e09a1a', rand, 1));
  }
  for (let i = 0; i < 12; i++) {
    const t = (i / 12) * TAU;
    rose.push(glassSeed(Math.cos(t) * 1.75, Math.sin(t) * 1.75, i % 2 ? '#2450b8' : '#5a2f99', rand, 0.95));
  }
  const fixed = [...holes, ...rose];
  const filler = [];
  const step = 0.9;
  for (let y = -L - 1; y <= L + 1; y += step) for (let x = -L - 1; x <= L + 1; x += step) {
    const px = x + (rand() - 0.5) * step * 0.8;
    const py = y + (rand() - 0.5) * step * 0.8;
    if (fixed.some((s) => Math.hypot(s.x - px, s.y - py) < 0.66)) continue;
    filler.push(glassSeed(px, py, jewel(px, py), rand, 0.9));
  }
  const [base, bctx, glow, gctx] = leadedGlass(S, k, [...fixed, ...filler], L + 1);
  const ctxs = [bctx, gctx];
  ctxs.forEach((ctx) => ctx.setTransform(k, 0, 0, k, S / 2, S / 2));
  holes.forEach((s) => leadRing(ctxs, s.x, s.y, 0.42, 0.075));
  leadRing(ctxs, 0, 0, 1.35, 0.09);
  leadRing(ctxs, 0, 0, 2.15, 0.11);
  ctxs.forEach((ctx, i) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = i ? '#000' : '#3a3a40';
    ctx.lineWidth = 0.22 * k;
    ctx.lineJoin = 'round';
    tracePath(ctx, roundedCross(W - 0.11, L - 0.11, 0.55), S, BOARD_R);
    ctx.stroke();
  });
  return [base, glow, arm];
}

function glassDishes(layout) {
  const S = 512;
  const { dishR, baseOffsets } = layout.spec;
  const R = 0.5 / (dishR + 0.1);
  const k = R * S;
  return [0, 1, 2, 3].map((seat) => {
    const rand = seeded(151 + seat);
    const c = SEAT_COLORS[seat];
    const holes = baseOffsets.map(([a, b]) => glassSeed(a, b, '#f2d58a', rand, 0.62));
    const ring = [];
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * TAU;
      ring.push(glassSeed(Math.cos(t) * (dishR - 0.38), Math.sin(t) * (dishR - 0.38), i % 2 ? c.main : i % 4 ? '#c98a1a' : c.dark, rand, 0.95));
    }
    const filler = [];
    for (let y = -dishR; y <= dishR; y += 0.7) for (let x = -dishR; x <= dishR; x += 0.7) {
      const px = x + (rand() - 0.5) * 0.5;
      const py = y + (rand() - 0.5) * 0.5;
      if (Math.hypot(px, py) > dishR - 0.8 || [...holes, ...ring].some((s) => Math.hypot(s.x - px, s.y - py) < 0.55)) continue;
      filler.push(glassSeed(px, py, rand() < 0.5 ? c.dark : GLASS_JEWELS[Math.floor(rand() * GLASS_JEWELS.length)], rand, 0.9));
    }
    const [base, bctx, glow, gctx] = leadedGlass(S, k, [...holes, ...ring, ...filler], dishR + 0.1);
    const ctxs = [bctx, gctx];
    ctxs.forEach((ctx) => ctx.setTransform(k, 0, 0, k, S / 2, S / 2));
    holes.forEach((s) => leadRing(ctxs, s.x, s.y, 0.42, 0.075));
    leadRing(ctxs, 0, 0, dishR - 0.75, 0.09);
    leadRing(ctxs, 0, 0, dishR - 0.06, 0.16);
    return [base, glow, R];
  });
}

function terrazzoCanvas() {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  const rand = seeded(23);
  ctx.fillStyle = '#34373b';
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 6000; i++) {
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,255,255' : '0,0,0'},${rand() * 0.07})`;
    ctx.fillRect(rand() * 1024, rand() * 1024, 2 + rand() * 4, 2 + rand() * 4);
  }
  // Muted chips on dark concrete so no seat color, especially yellow, can hide in the floor
  const chips = ['#b9b4aa', '#b9b4aa', '#8e949a', '#8e949a', '#17191c', '#17191c', '#9a5a46', '#5d7a80', '#7f7392'];
  for (let i = 0; i < 1100; i++) {
    const x = rand() * 1024;
    const y = rand() * 1024;
    const r = 3 + rand() * rand() * 18;
    ctx.fillStyle = chips[Math.floor(rand() * chips.length)];
    ctx.globalAlpha = 0.55 + rand() * 0.35;
    ctx.beginPath();
    for (let k = 0; k < 5 + Math.floor(rand() * 3); k++) {
      const a = (k / 7) * TAU + rand() * 0.7;
      ctx.lineTo(x + Math.cos(a) * r * (0.5 + rand() * 0.6), y + Math.sin(a) * r * (0.5 + rand() * 0.6));
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return canvas;
}

function oceanCanvases() {
  const [base, bctx] = makeCanvas(1024, 1024);
  const [glow, gctx] = makeCanvas(1024, 1024);
  const rand = seeded(31);
  const g = bctx.createLinearGradient(0, 0, 1024, 1024);
  g.addColorStop(0, '#0b3d6b');
  g.addColorStop(0.5, '#0d5c8a');
  g.addColorStop(1, '#083152');
  bctx.fillStyle = g;
  bctx.fillRect(0, 0, 1024, 1024);
  gctx.fillStyle = '#000';
  gctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 40; i++) {
    const spec = { y0: rand() * 1024, amp: 20 + rand() * 60, k: 2 + Math.floor(rand() * 4), phase: rand() * TAU, width: 2 + rand() * 6, w: 1024 };
    wavyLine(bctx, { ...spec, color: '#8fe3ff', alpha: 0.18 + rand() * 0.25 });
    wavyLine(gctx, { ...spec, color: '#5fd0ff', alpha: 0.35 + rand() * 0.4 });
  }
  return [base, glow];
}

function poolBoard(layout) {
  const S = 2048;
  const k = BOARD_R * S;
  const C = S / 2;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(53);
  const { halfWidth: W, halfLength: L } = layout.spec;
  const cross = (inset, r) => {
    ctx.beginPath();
    roundedCross(W - inset, L - inset, r).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  };
  ctx.fillStyle = '#e4eef0';
  ctx.fillRect(0, 0, S, S);
  ctx.setTransform(k, 0, 0, k, C, C);
  ctx.strokeStyle = 'rgba(120,150,158,0.55)';
  ctx.lineWidth = 0.035;
  for (let v = -L; v <= L; v += 0.3) {
    ctx.beginPath();
    ctx.moveTo(v, -L);
    ctx.lineTo(v, L);
    ctx.moveTo(-L, v);
    ctx.lineTo(L, v);
    ctx.stroke();
  }
  cross(0.55, 0.45);
  ctx.strokeStyle = '#1d5f86';
  ctx.lineWidth = 0.16;
  ctx.stroke();
  ctx.save();
  cross(0.62, 0.4);
  ctx.clip();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const g = ctx.createRadialGradient(C, C, 0, C, C, L * k);
  g.addColorStop(0, '#3a9fc2');
  g.addColorStop(1, '#1f7ea3');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 90; i++) {
    wavyLine(ctx, { y0: rand() * S, amp: 10 + rand() * 30, k: 4 + Math.floor(rand() * 6), phase: rand() * TAU, width: 3 + rand() * 6, color: '#bdeef8', alpha: 0.12 + rand() * 0.16, w: S });
  }
  for (let i = 0; i < 40; i++) softBlob(ctx, rand() * S, rand() * S, (0.6 + rand() * 1.6) * k, i % 2 ? '#56b8d6' : '#15688c', 0.12);
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

function deckFeltCanvas() {
  const S = 512;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(71);
  const H = 64;
  for (let y = 0; y < S; y += H) {
    const shift = rand() * S;
    for (let x = -S; x < S * 2; x += 256) {
      const tone = ['#d3c4a8', '#cbbb9d', '#dacdb4', '#c6b596'][Math.floor(rand() * 4)];
      ctx.fillStyle = tone;
      ctx.fillRect(x + shift, y, 256, H);
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = `rgba(${rand() < 0.5 ? '255,250,238' : '120,100,72'},${0.06 + rand() * 0.1})`;
        ctx.fillRect(x + shift + rand() * 256, y + 4 + rand() * (H - 8), 40 + rand() * 120, 1 + rand() * 2);
      }
      ctx.fillStyle = 'rgba(70,55,38,0.55)';
      ctx.fillRect(x + shift, y, 2, H);
    }
    ctx.fillStyle = 'rgba(55,42,28,0.7)';
    ctx.fillRect(0, y, S, 4);
  }
  return canvas;
}

function goldRails(ctx, W, L, inset, radius) {
  [[inset, '#6e4a0c', 0.12], [inset, '#f2c14e', 0.065], [inset + 0.012, 'rgba(255,245,200,0.8)', 0.012], [inset + 0.26, '#d9a73a', 0.022]].forEach(([d, stroke, width]) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.beginPath();
    roundedCross(W - d, L - d, radius).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  });
}

function decoBoardCanvas(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const C = S / 2;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(1929);
  const lac = ctx.createRadialGradient(C, C, 40, C, C, S * 0.75);
  lac.addColorStop(0, '#0f6b3c');
  lac.addColorStop(0.55, '#07442a');
  lac.addColorStop(1, '#032216');
  ctx.fillStyle = lac;
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 40; i++) {
    ctx.strokeStyle = `rgba(120,230,170,${0.03 + rand() * 0.05})`;
    ctx.lineWidth = 1 + rand() * 3;
    ctx.beginPath();
    let x = rand() * S;
    let y = rand() * S;
    ctx.moveTo(x, y);
    for (let n = 0; n < 6; n++) {
      x += (rand() - 0.5) * 300;
      y += (rand() - 0.5) * 300;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const { halfWidth: W, halfLength: L } = layout.spec;
  ctx.setTransform(k, 0, 0, k, C, C);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  goldRails(ctx, W, L, 0.28, 0.45);
  ctx.strokeStyle = '#f2c14e';
  for (let q = 0; q < 4; q++) {
    const base = Math.PI / 4 + (q * Math.PI) / 2;
    for (let i = -3; i <= 3; i++) {
      const a = base + i * 0.075;
      const r1 = 0.75 + Math.abs(i) * 0.1;
      const r2 = 3.55 - Math.abs(i) * 0.5;
      ctx.lineWidth = i === 0 ? 0.05 : 0.025;
      ctx.globalAlpha = 1 - Math.abs(i) * 0.14;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.rotate(base);
    ctx.translate(3.65, 0);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#f2c14e';
    ctx.fillRect(-0.17, -0.17, 0.34, 0.34);
    ctx.fillStyle = '#073d22';
    ctx.fillRect(-0.08, -0.08, 0.16, 0.16);
    ctx.restore();
  }
  [0.62, 0.74].forEach((r, i) => {
    ctx.lineWidth = i ? 0.02 : 0.045;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
  });
  for (let q = 0; q < 4; q++) {
    ctx.save();
    ctx.rotate((q * Math.PI) / 2);
    [L - 1.0, L - 1.35, L - 1.7].forEach((x, i) => {
      ctx.lineWidth = 0.035 - i * 0.008;
      ctx.beginPath();
      ctx.moveTo(x - 0.55, -W + 0.55);
      ctx.lineTo(x, -W + 1.1);
      ctx.moveTo(x - 0.55, W - 0.55);
      ctx.lineTo(x, W - 1.1);
      ctx.stroke();
    });
    ctx.restore();
  }
  for (let i = 0; i < 500; i++) {
    const x = (rand() - 0.5) * 2 * L;
    const y = (rand() - 0.5) * 2 * L;
    ctx.fillStyle = `rgba(255,236,170,${0.2 + rand() * 0.6})`;
    ctx.fillRect(x, y, 0.015 + rand() * 0.025, 0.015 + rand() * 0.025);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

function decoSideCanvas() {
  const S = 1024;
  const H = 84;
  const [canvas, ctx] = makeCanvas(S, H);
  const lac = ctx.createLinearGradient(0, 0, 0, H);
  lac.addColorStop(0, '#0b4d2c');
  lac.addColorStop(1, '#042a18');
  ctx.fillStyle = lac;
  ctx.fillRect(0, 0, S, H);
  ctx.fillStyle = '#f2c14e';
  ctx.fillRect(0, 0, S, 5);
  ctx.fillRect(0, H - 6, S, 6);
  ctx.fillStyle = '#8a5f12';
  ctx.fillRect(0, 5, S, 2);
  ctx.fillRect(0, H - 8, S, 2);
  ctx.strokeStyle = '#f2c14e';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  for (let x = 0; x < S; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x + 8, H - 16);
    ctx.lineTo(x + 32, 18);
    ctx.lineTo(x + 56, H - 16);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 18, H - 16);
    ctx.lineTo(x + 32, 34);
    ctx.lineTo(x + 46, H - 16);
    ctx.stroke();
    ctx.fillStyle = '#f2c14e';
    ctx.fillRect(x - 3, H / 2 - 3, 6, 6);
  }
  return canvas;
}

function auroraCanvases() {
  const [base, bctx] = makeCanvas(1024, 1024);
  const [glow, gctx] = makeCanvas(1024, 1024);
  const rand = seeded(37);
  bctx.fillStyle = '#070a1e';
  bctx.fillRect(0, 0, 1024, 1024);
  gctx.fillStyle = '#000';
  gctx.fillRect(0, 0, 1024, 1024);
  stars(bctx, rand, { count: 900, w: 1024, h: 1024 });
  stars(gctx, seeded(37), { count: 900, w: 1024, h: 1024 });
  const colors = ['#2fd2a0', '#6a3cff', '#2fe6ff', '#b36bff', '#5dff9d'];
  [bctx, gctx].forEach((ctx, i) => {
    const r = seeded(41);
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 14; k++) {
      wavyLine(ctx, { y0: r() * 1024, amp: 40 + r() * 120, k: 1 + Math.floor(r() * 2), phase: r() * TAU, width: 60 + r() * 140, color: colors[k % colors.length], alpha: i ? 0.22 : 0.16, w: 1024 });
    }
    ctx.globalCompositeOperation = 'source-over';
  });
  return [base, glow];
}

// Both exclusive boards paint their art aligned to the board itself: canvas center is the center hole, one board unit is BOARD_R of the texture
const BOARD_R = 0.05;
const PLOT_CYCLE = 10;

function roundedCross(w, l, radius) {
  const corners = [[-w, -l], [w, -l], [w, -w], [l, -w], [l, w], [w, w], [w, l], [-w, l], [-w, w], [-l, w], [-l, -w], [-w, -w]];
  const pts = [];
  corners.forEach((p, i) => {
    const toward = (b) => {
      const len = Math.hypot(b[0] - p[0], b[1] - p[1]);
      return [p[0] + ((b[0] - p[0]) / len) * radius, p[1] + ((b[1] - p[1]) / len) * radius];
    };
    const a = toward(corners[(i + 11) % 12]);
    const b = toward(corners[(i + 1) % 12]);
    for (let s = 0; s <= 6; s++) {
      const u = s / 6;
      pts.push([(1 - u) ** 2 * a[0] + 2 * (1 - u) * u * p[0] + u * u * b[0], (1 - u) ** 2 * a[1] + 2 * (1 - u) * u * p[1] + u * u * b[1]]);
    }
  });
  return [...pts, pts[0]];
}

function circlePts(cx, cy, r, a0 = 0, a1 = TAU) {
  const n = Math.max(8, Math.ceil((Math.abs(a1 - a0) * r) / 0.04));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
}

function tracePath(ctx, pts, S, R) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(S / 2 + x * R * S, S / 2 + y * R * S) : ctx.moveTo(S / 2 + x * R * S, S / 2 + y * R * S)));
}

function softBlob(ctx, x, y, r, color, alpha) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

// Only the nebula lives in the canvas; the shader does the lensing, disk, stars and everything that moves
function horizonCanvas() {
  const S = 1024;
  const k = BOARD_R * S;
  const C = S / 2;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(61);
  ctx.fillStyle = '#060102';
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 46; i++) softBlob(ctx, rand() * S, rand() * S, (2 + rand() * 4) * k, ['#4e0c10', '#2a0608', '#5a1408', '#3a0a12'][i % 4], 0.35);
  [0, Math.PI].forEach((offset) => {
    for (let s = 0; s < 260; s++) {
      const u = s / 260;
      const rr = 0.8 + u * 10;
      const ang = offset + Math.log(rr / 0.8) * 2.1 + (rand() - 0.5) * 0.5;
      const spread = (rand() - 0.5) * rr * 0.18;
      const x = C + (Math.cos(ang) * rr - Math.sin(ang) * spread) * k;
      const y = C + (Math.sin(ang) * rr + Math.cos(ang) * spread) * k;
      const palette = u < 0.12 ? ['#ff9a4a', '#ff4a3a'] : u < 0.4 ? ['#e0302a', '#b8141e', '#ff6a3a'] : ['#c0202a', '#8a1018', '#d8402a', '#6a0a14'];
      softBlob(ctx, x, y, (0.35 + rand() * 0.9) * (0.6 + u) * k, palette[s % palette.length], 0.2 * (1 - u * 0.55));
    }
  });
  ctx.globalCompositeOperation = 'source-over';
  [0, Math.PI].forEach((offset) => {
    for (let s = 0; s < 140; s++) {
      const u = s / 140;
      const rr = 1 + u * 9;
      const ang = offset + 0.42 + Math.log(rr / 0.8) * 2.1 + (rand() - 0.5) * 0.25;
      softBlob(ctx, C + Math.cos(ang) * rr * k, C + Math.sin(ang) * rr * k, (0.2 + rand() * 0.5) * (0.5 + u) * k, '#020106', 0.55);
    }
  });
  ctx.globalCompositeOperation = 'lighter';
  softBlob(ctx, C, C, 3 * k, '#ff6a2a', 0.22);
  softBlob(ctx, C, C, 1.3 * k, '#ffc890', 0.3);
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(${rand() > 0.7 ? '255,200,170' : '170,190,255'},${rand() * 0.35})`;
    ctx.fillRect(rand() * S, rand() * S, 1, 1);
  }
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

// Data texture, read premultiplied: red is a halo around each track hole, green its place in the lap, blue the hull line and constellations
function horizonData(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const [canvas, ctx] = makeCanvas(S, S);
  const px = (x, y) => [S / 2 + x * k, S / 2 + y * k];
  layout.RING.forEach(([r, c], i) => {
    const [x, y] = px(c, r);
    const color = `255,${Math.round((i / layout.RING.length) * 255)},0`;
    const g = ctx.createRadialGradient(x, y, 0.36 * k, x, y, 0.52 * k);
    g.addColorStop(0, `rgba(${color},1)`);
    g.addColorStop(0.3, `rgba(${color},0.8)`);
    g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 0.52 * k, 0, TAU);
    ctx.fill();
  });
  const { halfWidth: W, halfLength: L, homeRows } = layout.spec;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  [[0.16, 0.22], [0.05, 0.9]].forEach(([width, alpha]) => {
    ctx.strokeStyle = `rgba(0,0,255,${alpha})`;
    ctx.lineWidth = width * k;
    tracePath(ctx, roundedCross(W - 0.15, L - 0.15, 0.5), S, BOARD_R);
    ctx.stroke();
  });
  const rand = seeded(83);
  const lo = Math.min(...homeRows) - 0.3;
  const hi = L - 1.25;
  for (let seat = 0; seat < 4; seat++) {
    [1, -1].forEach((side) => {
      const n = 4 + Math.floor(rand() * 3);
      const pts = Array.from({ length: n }, (_, i) => {
        const [r, c] = rotate([lo + ((i + 0.2 + rand() * 0.6) / n) * (hi - lo), side * (0.75 + rand() * 0.65)], seat);
        return px(c, r);
      });
      ctx.strokeStyle = 'rgba(0,0,255,0.45)';
      ctx.lineWidth = 0.025 * k;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,255,1)';
      pts.forEach(([x, y], i) => {
        ctx.beginPath();
        ctx.arc(x, y, (0.035 + (i % 3) * 0.015) * k, 0, TAU);
        ctx.fill();
      });
    });
  }
  return canvas;
}

function horizonDish(layout) {
  const S = 512;
  const { dishR, baseOffsets } = layout.spec;
  const R = 0.5 / (dishR + 0.1);
  const k = R * S;
  const C = S / 2;
  const [base, bctx] = makeCanvas(S, S);
  const [glow, gctx] = makeCanvas(S, S);
  const rand = seeded(97);
  bctx.fillStyle = '#080203';
  bctx.fillRect(0, 0, S, S);
  gctx.fillStyle = '#000';
  gctx.fillRect(0, 0, S, S);
  bctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 14; i++) softBlob(bctx, C + (rand() - 0.5) * 2 * dishR * k, C + (rand() - 0.5) * 2 * dishR * k, (0.5 + rand()) * k, ['#581418', '#3a0a0c', '#5a1a0a'][i % 3], 0.45);
  bctx.globalCompositeOperation = 'source-over';
  stars(bctx, seeded(98), { count: 260, w: S, h: S });
  stars(gctx, seeded(98), { count: 260, w: S, h: S });
  const orbit = Math.max(...baseOffsets.map(([a, b]) => Math.hypot(a, b)));
  const orbits = [[orbit, 0.5, [10, 7], 0.8, '#ffd08a'], [orbit * 0.5, 0.3, [3, 6], 3.4, '#ff8a6a'], [dishR - 0.35, 0.22, [10, 7], 5.1, '#8fd8ff']];
  orbits.forEach(([r, alpha, dash, a, color]) => {
    [bctx, gctx].forEach((ctx) => {
      ctx.strokeStyle = `rgba(255,120,100,${alpha})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.arc(C, C, r * k, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      softBlob(ctx, C + Math.cos(a) * r * k, C + Math.sin(a) * r * k, 0.14 * k, color, 1);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(C + Math.cos(a) * r * k, C + Math.sin(a) * r * k, 0.035 * k, 0, TAU);
      ctx.fill();
    });
  });
  return [base, glow, R];
}

function spaceFeltCanvas() {
  const S = 1024;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(73);
  ctx.fillStyle = '#070102';
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 22; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 80 + rand() * 220;
    const color = ['#3a0a0c', '#220406', '#3a1006'][i % 3];
    [-S, 0, S].forEach((dx) => [-S, 0, S].forEach((dy) => softBlob(ctx, x + dx, y + dy, r, color, 0.3)));
  }
  ctx.globalCompositeOperation = 'source-over';
  stars(ctx, rand, { count: 1600, w: S, h: S, wrapX: true, wrapY: true });
  return canvas;
}

const SKIN_NOISE_GLSL = `
float skHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 skHash2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float skHash3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float skNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(skHash3(i), skHash3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(skHash3(i + vec3(0.0, 1.0, 0.0)), skHash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(skHash3(i + vec3(0.0, 0.0, 1.0)), skHash3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(skHash3(i + vec3(0.0, 1.0, 1.0)), skHash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float skFbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * skNoise3(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}
vec2 skRot(vec2 p, float a) { float c = cos(a); float s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
vec3 skStars(vec2 p, float scale, float density, float t, float spikes) {
  vec2 g = p * scale;
  float px = fwidth(g.x) * 0.7;
  vec2 id = floor(g);
  float h = skHash(id + scale * 3.1);
  vec2 d = fract(g) - 0.5 - (skHash2(id + scale * 1.7) - 0.5) * 0.6;
  float h2 = fract(h * 113.7);
  float size = mix(0.03, 0.08, h2 * h2);
  float s = max(size, px);
  float core = exp(-dot(d, d) / (s * s)) * (size * size) / (s * s);
  float w = max(0.01, px);
  float spike = spikes * (exp(-abs(d.x) / w) + exp(-abs(d.y) / w)) * exp(-length(d) * 6.0) * h2;
  float tw = 0.6 + 0.4 * sin(t * (0.7 + h2 * 3.0) + h * 40.0);
  vec3 tint = mix(vec3(0.62, 0.74, 1.0), vec3(1.0, 0.82, 0.62), fract(h * 57.3));
  return tint * (core * 1.6 + spike * 0.45) * tw * step(h, density);
}
`;

// Nebula infall uses two crossfaded flow phases so the spiral never winds itself into noise
const HORIZON_SHADER = `{
  vec2 uvB = vEmissiveMapUv;
  vec2 q = (uvB - 0.5) / ${BOARD_R};
  float t = uSkinTime;
  float r = length(q);
  float ang = atan(q.y, q.x);
  float top = smoothstep(0.6, 0.95, vSkinTop);
  float gwT = mod(t, 11.0);
  float gw = exp(-pow((r - 0.55 - gwT * 2.6) / 0.45, 2.0)) * exp(-gwT * 0.3);
  float lens = 1.15 / max(r * r, 0.16) * (1.0 - smoothstep(5.0, 10.0, r));
  vec2 ql = q * (1.0 - lens) + q / max(r, 0.001) * gw * 0.07;
  float mag = clamp(1.0 / abs(1.0 - lens * lens), 1.0, 3.5);
  float inflow = 1.0 - smoothstep(1.0, 8.0, r);
  float f1 = fract(t / 9.0);
  float f2 = fract(t / 9.0 + 0.5);
  float w1 = 1.0 - abs(2.0 * f1 - 1.0);
  float spin = 1.1 * inflow / max(r * 0.35, 0.3);
  vec2 n1 = skRot(ql, -f1 * spin) * (1.0 + f1 * 0.22 * inflow);
  vec2 n2 = skRot(ql, -f2 * spin) * (1.0 + f2 * 0.22 * inflow);
  vec3 neb = mix(texture2D(map, 0.5 + n2 * ${BOARD_R}).rgb, texture2D(map, 0.5 + n1 * ${BOARD_R}).rgb, w1);
  vec3 stars = skStars(ql, 2.4, 0.6, t, 0.0) * 0.5 + skStars(ql + 13.7, 0.95, 0.4, t, 0.0) * 0.9 + skStars(ql + 41.3, 0.32, 0.3, t, 1.0) * 1.4;
  stars *= mag * (1.0 + gw * 1.5);
  vec3 disk = vec3(0.0);
  if (r < 3.0) {
    float d1 = fract(t / 5.0);
    float d2 = fract(t / 5.0 + 0.5);
    float dw = 1.0 - abs(2.0 * d1 - 1.0);
    float omega = 5.75 / pow(max(r, 0.55), 1.5);
    float a1 = ang - omega * d1;
    float a2 = ang - omega * d2;
    float s1 = skFbm3(vec3(cos(a1) * 2.2, sin(a1) * 2.2, r * 7.0));
    float s2 = skFbm3(vec3(cos(a2) * 2.2, sin(a2) * 2.2, r * 7.0 + 3.7));
    float n = pow(clamp((mix(s2, s1, dw) - 0.3) * 2.4, 0.0, 1.0), 2.0);
    float lanes = 0.85 + 0.15 * sin(r * 22.0 + n * 6.0);
    float heat = clamp(1.0 - (r - 0.6) / 2.1, 0.0, 1.0);
    vec3 col = mix(vec3(0.45, 0.02, 0.04), vec3(0.9, 0.08, 0.08), smoothstep(0.0, 0.45, heat));
    col = mix(col, vec3(1.0, 0.36, 0.06), smoothstep(0.4, 0.78, heat));
    col = mix(col, vec3(1.0, 0.86, 0.62), smoothstep(0.8, 1.0, heat));
    float body = smoothstep(0.56, 0.72, r) * (1.0 - smoothstep(1.2, 2.8, r));
    disk = col * body * (0.06 + n * 3.2) * lanes * (0.7 + 0.5 * sin(ang + 0.8));
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float rr = 0.78 + fi * 0.36;
      float da = mod(ang - t * 1.15 / pow(rr, 1.5) - fi * 2.1 + 3.14159265, 6.2831853) - 3.14159265;
      float spread = da < 0.0 ? 0.6 : 0.12;
      disk += vec3(1.0, 0.78, 0.5) * exp(-pow((r - rr) / 0.05, 2.0)) * exp(-pow(da * rr / spread, 2.0)) * 1.4;
    }
    disk += vec3(1.0, 0.9, 0.75) * exp(-pow((r - 0.62) / 0.025, 2.0)) * (1.3 + 0.4 * sin(t * 3.0 + ang * 2.0));
  }
  vec4 dat = texture2D(emissiveMap, uvB);
  vec3 dd = dat.rgb / max(dat.a, 0.001);
  float age = fract(t / 16.0 - dd.g);
  float trail = pow(1.0 - age, 10.0);
  float head = pow(1.0 - age, 90.0);
  vec3 halo = vec3(1.0, 0.22, 0.18) * 0.16 * (0.75 + 0.25 * sin(t * 1.7 + dd.g * 120.0))
    + mix(vec3(0.95, 0.16, 0.1), vec3(1.0, 0.62, 0.25), trail) * trail * 1.1
    + vec3(1.0, 0.92, 0.8) * head * 2.0;
  float sheen = pow(0.5 + 0.5 * sin(ang * 3.0 - t * 0.7 + r * 0.6), 6.0);
  vec3 hull = vec3(1.0, 0.35, 0.28) * (0.22 + 0.55 * sheen + gw * 0.9);
  vec3 meteors = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    float period = 7.0 + fi * 4.0;
    float tt = t + fi * 3.1;
    float cyc = floor(tt / period);
    float prog = (tt - cyc * period) / 1.4;
    if (prog < 1.0) {
      float a = skHash(vec2(cyc, fi * 7.13 + 1.0)) * 6.2831853;
      vec2 dirM = vec2(cos(a), sin(a));
      vec2 rel = ql - ((skHash2(vec2(fi + 3.7, cyc)) - 0.5) * 12.0 - dirM * 4.0 + dirM * prog * 10.0);
      float along = dot(rel, dirM);
      float across = dot(rel, vec2(-dirM.y, dirM.x));
      float streak = step(along, 0.0) * max(0.0, 1.0 + along / 2.2);
      meteors += vec3(0.85, 0.9, 1.0) * (streak * streak * exp(-pow(across / 0.03, 2.0)) + exp(-dot(rel, rel) / 0.004) * 1.5) * sin(prog * 3.14159265) * 1.4;
    }
  }
  float shadow = smoothstep(0.5, 0.6, r);
  vec3 em = (neb * (0.8 + gw * 0.6) + stars + meteors) * shadow + disk + vec3(1.0, 0.25, 0.2) * gw * 0.1
    + halo * dat.a * dd.r + hull * dat.a * dd.b;
  diffuseColor.rgb = mix(vec3(0.02, 0.004, 0.006), neb * 0.2 * shadow, top);
  totalEmissiveRadiance = mix(vec3(0.05, 0.01, 0.012), em, top);
}`;

// Each stroke stores when it gets inked (16 bits over green/blue, red is ink weight) so the shader can replay the plot
function makePlotter() {
  const items = [];
  return {
    items,
    path: (target, pts, opts = {}) => items.push({ target, pts, w: 0.016, level: 1, ...opts }),
    text: (target, str, at, opts = {}) => items.push({ target, str, at, size: 0.09, angle: 0, level: 1, ...opts }),
  };
}

const pathLength = (pts) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
const textEnd = ({ str, at, size, angle }) => [at[0] + Math.cos(angle) * str.length * size * 0.55, at[1] + Math.sin(angle) * str.length * size * 0.55];

function schedulePlot(items) {
  const traced = items.filter((item) => item.trace);
  let cost = 0;
  let prev = null;
  traced.forEach((item) => {
    const start = item.str ? item.at : item.pts[0];
    if (prev) cost += prev.target === item.target ? Math.hypot(start[0] - prev.end[0], start[1] - prev.end[1]) * 0.1 : 2;
    item.len = item.str ? item.str.length * 0.16 : pathLength(item.pts);
    item.t0 = cost;
    cost += item.len;
    prev = { target: item.target, end: item.str ? textEnd(item) : item.pts[item.pts.length - 1] };
  });
  const scale = 0.95 / cost;
  const keys = [];
  traced.forEach((item) => {
    item.t0 *= scale;
    item.span = item.len * scale;
    const pts = item.str ? [item.at, textEnd(item)] : item.pts;
    const total = item.str ? 1 : item.len || 1;
    let acc = 0;
    pts.forEach((p, i) => {
      if (i) acc += item.str ? 1 : Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      keys.push({ t: item.t0 + (acc / total) * item.span, x: p[0], y: p[1], target: item.target });
    });
  });
  return keys;
}

function penAt(keys, phase, pens) {
  Object.values(pens).forEach((pen) => (pen.value.z = 0));
  if (phase < keys[0].t || phase >= keys[keys.length - 1].t) return;
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].t <= phase) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  if (a.target !== b.target) return;
  const u = b.t > a.t ? (phase - a.t) / (b.t - a.t) : 0;
  pens[a.target].value.set(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, 1);
}

const plotColor = (level, t) => {
  const v = Math.min(65535, Math.max(0, Math.round(t * 65535)));
  return `rgb(${Math.round(level * 255)},${v >> 8},${v & 255})`;
};
const PLOT_FONT = 'Consolas, "Courier New", monospace';

function renderPlot(ctx, items, target, S, R) {
  const k = R * S;
  const px = ([x, y]) => [S / 2 + x * k, S / 2 + y * k];
  ctx.lineCap = 'round';
  items.filter((item) => item.target === target).forEach((item) => {
    if (item.str) {
      ctx.save();
      ctx.translate(...px(item.at));
      ctx.rotate(item.angle);
      ctx.font = `600 ${item.size * k}px ${PLOT_FONT}`;
      const width = ctx.measureText(item.str).width || 1;
      let off = 0;
      [...item.str].forEach((ch) => {
        ctx.fillStyle = plotColor(item.level, item.trace ? Math.max(item.t0 + (off / width) * item.span, 1e-4) : 0);
        ctx.fillText(ch, off, 0);
        off += ctx.measureText(ch).width;
      });
      ctx.restore();
      return;
    }
    ctx.lineWidth = item.w * k;
    const period = item.dash ? item.dash.reduce((a, b) => a + b, 0) : 0;
    let acc = 0;
    item.pts.forEach((p, i) => {
      if (!i) return;
      const q = item.pts[i - 1];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      const n = Math.max(1, Math.ceil(d / 0.05));
      for (let j = 0; j < n; j++) {
        const s = acc + (d * (j + 0.5)) / n;
        if (item.dash) {
          let m = s % period;
          let idx = 0;
          while (m > item.dash[idx]) m -= item.dash[idx++];
          if (idx % 2) continue;
        }
        const lerp = (f) => [q[0] + (p[0] - q[0]) * f, q[1] + (p[1] - q[1]) * f];
        ctx.strokeStyle = plotColor(item.level, item.trace ? Math.max(item.t0 + (s / (item.len || 1)) * item.span, 1e-4) : 0);
        ctx.beginPath();
        ctx.moveTo(...px(lerp(j / n)));
        ctx.lineTo(...px(lerp((j + 1) / n)));
        ctx.stroke();
      }
      acc += d;
    });
  });
}

const DASH_DOT = [0.4, 0.09, 0.04, 0.09];
const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]];
const arrowHead = (tip, dir, size = 0.07) => {
  const n = [-dir[1], dir[0]];
  return [-1, 0, 1].map((s) => (s ? [tip[0] - dir[0] * size + n[0] * size * 0.4 * s, tip[1] - dir[1] * size + n[1] * size * 0.4 * s] : tip));
};

function hatch(f, u0, v0, u1, v1, step) {
  for (let d = u0 - v1; d < u1 - v0; d += step) {
    const lo = Math.max(v0, u0 - d);
    const hi = Math.min(v1, u1 - d);
    if (hi > lo) f.path([[d + lo, lo], [d + hi, hi]], { w: 0.01, level: 0.55 });
  }
}

function dimension(f, u0, u1, v, label, ext = 0.1) {
  f.path([[u0, v - ext], [u0, v + ext]], { w: 0.01, level: 0.55 });
  f.path([[u1, v - ext], [u1, v + ext]], { w: 0.01, level: 0.55 });
  f.path([[u0, v], [u1, v]], { w: 0.01 });
  f.path(arrowHead([u0, v], [-1, 0]), { w: 0.012 });
  f.path(arrowHead([u1, v], [1, 0]), { w: 0.012 });
  if (label) f.text(label, (u0 + u1) / 2, v - 0.035, { size: 0.07, center: true });
}

// The free strips beside each home row; v runs across the strip, f.inward points toward the home row
const BLUEPRINT_BANDS = [
  {
    len: 2.8,
    draw: (f) => {
      f.path(rect(0, -0.36, 2.8, 0.36), { w: 0.024 });
      f.path([[0, -0.07], [2.8, -0.07]], { w: 0.012 });
      f.path([[0, 0.15], [2.8, 0.15]], { w: 0.012 });
      f.path([[1.75, -0.07], [1.75, 0.36]], { w: 0.012 });
      f.path([[2.3, 0.15], [2.3, 0.36]], { w: 0.012 });
      f.text('MARRALHINHA ONLINE', 0.12, -0.15, { size: 0.15 });
      f.text('BOARD ASSY.', 0.1, 0.08);
      f.text('DRN R.P.', 1.84, 0.08, { size: 0.08 });
      f.text('DWG MRL-001', 0.1, 0.3, { size: 0.08 });
      f.text('REV B', 1.84, 0.3, { size: 0.08 });
      f.text('1:1', 2.4, 0.3, { size: 0.08 });
    },
  },
  {
    len: 0,
    draw: (f) => {
      const us = f.spec.homeRows.map((r) => r - f.lo).sort((a, b) => a - b);
      for (let i = 1; i < us.length; i++) dimension(f, us[i - 1], us[i], f.inward * 0.26, '1.00', 0.07);
      dimension(f, us[0], us[us.length - 1], -f.inward * 0.12, (us.length - 1).toFixed(2), 0.07);
      f.text(`HOME ROW, ${us.length} PL.`, us[0], -f.inward * 0.3, { size: 0.075 });
    },
  },
  {
    len: 1.5,
    draw: (f) => {
      f.path(rect(0, -0.36, 1.5, 0.36), { w: 0.014, level: 0.55 });
      f.text('NOTES:', 0.08, -0.22, { size: 0.1 });
      ['1. HOLES Ø0.74 THRU', '2. BREAK SHARP EDGES', '3. DO NOT SCALE', '4. ROLL HIGH'].forEach((s, i) => f.text(s, 0.12, -0.07 + i * 0.12, { size: 0.075 }));
    },
  },
  {
    len: 2.5,
    draw: (f) => {
      const v0 = -0.14;
      const v1 = 0.1;
      const cu = 1.25;
      const cr = 0.2;
      [[0.25, cu - cr], [cu + cr, 2.25]].forEach(([a, b]) => {
        f.path(rect(a, v0, b, v1), { w: 0.016 });
        hatch(f, a, v0, b, v1, 0.06);
      });
      f.path(circlePts(cu, v0, cr, 0, Math.PI), { w: 0.016 });
      f.path([[cu - cr, v1], [cu + cr, v1]], { w: 0.016 });
      f.path(circlePts(cu, v0 + 0.02, 0.16), { w: 0.01, level: 0.55, dash: [0.05, 0.035] });
      [[0.08, 1], [2.42, -1]].forEach(([u, d]) => {
        f.path([[u, -0.3], [u, 0.24]], { w: 0.016, dash: [0.1, 0.05] });
        f.path([[u, -0.3], [u + d * 0.12, -0.3]], { w: 0.014 });
        f.path(arrowHead([u + d * 0.12, -0.3], [d, 0], 0.06), { w: 0.014 });
        f.text('A', u + (d > 0 ? 0.04 : -0.1), -0.17, { size: 0.09 });
      });
      f.text('SECTION A-A', cu, 0.3, { size: 0.085, center: true });
    },
  },
  {
    len: 2.7,
    draw: (f) => {
      const vs = [-0.36, -0.12, 0.12, 0.36];
      const us = [0, 0.38, 2.05, 2.7];
      vs.forEach((v, i) => f.path([[0, v], [2.7, v]], { w: i % 3 ? 0.012 : 0.02 }));
      us.forEach((u, i) => f.path([[u, -0.36], [u, 0.36]], { w: i % 3 ? 0.012 : 0.02 }));
      [['REV', 'DESCRIPTION', 'BY'], ['A', 'FIRST DRAFT', 'R.P.'], ['B', 'BETA BUILD', 'YOU']].forEach((row, r) =>
        row.forEach((s, c) => f.text(s, us[c] + 0.07, vs[r] + 0.165, { size: 0.08, level: r ? 1 : 0.7 }))
      );
    },
  },
  {
    len: 2.4,
    draw: (f) => {
      const cu = 0.42;
      const r = 0.27;
      f.path(circlePts(cu, 0, r), { w: 0.02 });
      f.path(circlePts(cu, 0, r * 0.62, 3.6, 5.2), { w: 0.012, level: 0.55 });
      f.path(Array.from({ length: 21 }, (_, i) => [cu + (i / 10 - 1) * r * 0.8, Math.sin((i / 10 - 1) * Math.PI) * 0.08]), { w: 0.012, level: 0.55 });
      f.path([[cu - 0.36, 0], [cu + 0.36, 0]], { w: 0.01, level: 0.55, dash: [0.12, 0.04, 0.03, 0.04] });
      f.path([[cu, -0.34], [cu, 0.34]], { w: 0.01, level: 0.55, dash: [0.12, 0.04, 0.03, 0.04] });
      const e = [cu + Math.cos(-0.8) * r, Math.sin(-0.8) * r];
      const lead = [0.95, -0.26];
      const len = Math.hypot(e[0] - lead[0], e[1] - lead[1]);
      f.path([e, lead, [1.6, -0.26]], { w: 0.01 });
      f.path(arrowHead(e, [(e[0] - lead[0]) / len, (e[1] - lead[1]) / len], 0.06), { w: 0.012 });
      f.text('Ø0.60', 1.0, -0.3, { size: 0.08 });
      f.text('MARBLE, GLASS', 0.9, 0.04, { size: 0.08 });
      f.text(`QTY ${f.spec.marbles * 4}`, 0.9, 0.18, { size: 0.08 });
    },
  },
  {
    len: 2.3,
    draw: (f) => {
      const c = 0.4;
      const h = 0.22;
      const top = -h + 0.04;
      const bottom = h + 0.04;
      f.path(rect(c - h, top, c + h, bottom), { w: 0.018 });
      f.path([[c - h, top], [c - h + 0.1, top - 0.1], [c + h + 0.1, top - 0.1], [c + h + 0.1, bottom - 0.1], [c + h, bottom]], { w: 0.014 });
      f.path([[c + h, top], [c + h + 0.1, top - 0.1]], { w: 0.014 });
      [[-0.11, -0.11], [0.11, -0.11], [0, 0], [-0.11, 0.11], [0.11, 0.11]].forEach(([du, dv]) => f.path(circlePts(c + du, 0.04 + dv, 0.035), { w: 0.012 }));
      dimension(f, c - h, c + h, 0.33, null, 0.04);
      f.text('0.44', c + h + 0.06, 0.355, { size: 0.07 });
      f.text('DIE, D6', 0.85, -0.04);
      f.text('FAIR. PROBABLY.', 0.85, 0.12, { size: 0.075 });
    },
  },
  {
    len: 2.2,
    draw: (f) => {
      const c = 0.36;
      f.path(circlePts(c, 0, 0.26), { w: 0.014 });
      f.path(circlePts(c, 0, 0.2), { w: 0.01, level: 0.55 });
      f.path([[c + 0.33, 0], [c + 0.05, 0.07], [c - 0.22, 0], [c + 0.05, -0.07], [c + 0.33, 0]], { w: 0.014 });
      f.path([[c, -0.3], [c, 0.3]], { w: 0.01, level: 0.55 });
      f.text('N', c + 0.36, 0.03);
      f.path(rect(1.05, -0.04, 2.05, 0.04), { w: 0.012 });
      [1.3, 1.55, 1.8].forEach((u) => f.path([[u, -0.04], [u, 0.04]], { w: 0.01 }));
      hatch(f, 1.05, -0.04, 1.3, 0.04, 0.03);
      hatch(f, 1.55, -0.04, 1.8, 0.04, 0.03);
      f.text('0', 1.03, 0.17, { size: 0.07 });
      f.text('1', 2.02, 0.17, { size: 0.07 });
      f.text('SCALE: 1 PITCH', 1.05, -0.12, { size: 0.075 });
    },
  },
];

function blueprintDraft(layout) {
  const { spec } = layout;
  const W = spec.halfWidth;
  const L = spec.halfLength;
  const plot = makePlotter();
  const board = (pts, opts) => plot.path('board', pts, opts);
  board(roundedCross(W - 0.16, L - 0.16, 0.5), { w: 0.034, trace: true });
  board(roundedCross(W - 0.27, L - 0.27, 0.4), { w: 0.012, level: 0.55 });
  board([[-(L - 0.4), 0], [L - 0.4, 0]], { w: 0.012, level: 0.55, dash: DASH_DOT });
  board([[0, -(L - 0.4)], [0, L - 0.4]], { w: 0.012, level: 0.55, dash: DASH_DOT });
  board(circlePts(0, 0, 0.62), { w: 0.03 });
  board(circlePts(0, 0, 0.95), { w: 0.012, level: 0.55, dash: [0.1, 0.07] });
  board(circlePts(0, 0, 1.3), { w: 0.02 });
  for (let d = 0; d < 360; d += 5) {
    const a = (d * Math.PI) / 180;
    const len = d % 45 === 0 ? 0.24 : d % 15 === 0 ? 0.15 : 0.07;
    board([[Math.cos(a) * 1.3, Math.sin(a) * 1.3], [Math.cos(a) * (1.3 + len), Math.sin(a) * (1.3 + len)]], { w: 0.012, level: d % 15 ? 0.55 : 1 });
  }
  [1, 3, 5, 7].forEach((o) => {
    const a = (o * Math.PI) / 4;
    board([[Math.cos(a) * 0.62, Math.sin(a) * 0.62], [Math.cos(a) * 2.3, Math.sin(a) * 2.3]], { w: 0.012, level: 0.55, dash: [0.12, 0.08] });
  });
  plot.text('board', 'R1.30', [0.62, -1.62]);
  // Every track hole in play order, with a chevron in each gap pointing the way marbles travel
  layout.RING.forEach(([r, c], i) => {
    board(circlePts(c, r, 0.44), { w: 0.012, level: 0.55 });
    const [nr, nc] = layout.RING[(i + 1) % layout.RING.length];
    const d = [nc - c, nr - r];
    const m = [(c + nc) / 2, (r + nr) / 2];
    board([[m[0] - d[0] * 0.035 - d[1] * 0.05, m[1] - d[1] * 0.035 + d[0] * 0.05], [m[0] + d[0] * 0.035, m[1] + d[1] * 0.035], [m[0] - d[0] * 0.035 + d[1] * 0.05, m[1] - d[1] * 0.035 - d[0] * 0.05]], { w: 0.014 });
  });
  const lo = Math.min(...spec.homeRows) - 0.45;
  const bandLen = L - 1.2 - lo;
  const P = (seat, a, b) => {
    const [r, c] = rotate([a, b], seat);
    return [c, r];
  };
  for (let seat = 0; seat < 4; seat++) {
    board([P(seat, lo + 0.45, 0.6), P(seat, Math.max(...spec.homeRows), 0.6)], { w: 0.012, level: 0.55 });
    spec.homeRows.forEach((row) => board([P(seat, row, 0.52), P(seat, row, 0.68)], { w: 0.012 }));
  }
  let stamp = null;
  BLUEPRINT_BANDS.forEach((content, idx) => {
    const seat = idx >> 1;
    const side = idx % 2 ? -1 : 1;
    const O = P(seat, lo, side * 1.11);
    const U = P(seat, 1, 0);
    const V = [-U[1], U[0]];
    const off = content.len ? Math.max(0, (bandLen - content.len) / 2) : 0;
    const at = (u, v) => [O[0] + (u + off) * U[0] + v * V[0], O[1] + (u + off) * U[1] + v * V[1]];
    const angle = Math.atan2(U[1], U[0]);
    content.draw({
      spec,
      lo,
      inward: side,
      path: (pts, opts) => board(pts.map(([u, v]) => at(u, v)), opts),
      text: (str, u, v, opts = {}) => {
        const size = opts.size ?? 0.09;
        plot.text('board', str, at(u - (opts.center ? (str.length * size * 0.55) / 2 : 0), v), { ...opts, size, angle });
      },
    });
    // The approval stamp lands on the revision table at the very end of every pass
    if (idx === 4) stamp = { at: at(content.len / 2 + 0.25, 0.02), angle: angle - 0.1 };
  });
  const D = spec.dishR;
  const dish = (pts, opts) => plot.path('dish', pts, opts);
  dish(circlePts(0, 0, D - 0.3), { w: 0.024 });
  for (let d = 0; d < 360; d += 10) {
    const a = (d * Math.PI) / 180;
    const len = d % 30 ? 0.07 : 0.14;
    dish([[Math.cos(a) * (D - 0.3), Math.sin(a) * (D - 0.3)], [Math.cos(a) * (D - 0.3 - len), Math.sin(a) * (D - 0.3 - len)]], { w: 0.012, level: d % 30 ? 0.55 : 1 });
  }
  dish([[-(D - 0.5), 0], [D - 0.5, 0]], { w: 0.012, level: 0.55, dash: DASH_DOT });
  dish([[0, -(D - 0.5)], [0, D - 0.5]], { w: 0.012, level: 0.55, dash: DASH_DOT });
  // One texture serves all four trays, so hole callouts only go on when the layout looks the same from every seat
  const offsets = spec.baseOffsets.map(([r, c]) => [c, r]);
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  if (offsets.every(([x, y]) => offsets.some(([x2, y2]) => near(x2, y) && near(y2, -x)))) {
    offsets.forEach(([x, y]) => dish(circlePts(x, y, 0.44), { w: 0.012, level: 0.55 }));
    const orbit = Math.max(...offsets.map(([x, y]) => Math.hypot(x, y)));
    if (orbit) dish(circlePts(0, 0, orbit), { w: 0.01, level: 0.55, dash: [0.1, 0.07] });
    plot.text('dish', 'DETAIL B', [-0.24, D - 0.6], { size: 0.1 });
  }
  return { items: plot.items, keys: schedulePlot(plot.items), stamp };
}

function drawStamp(ctx, { at, angle }, S) {
  const k = BOARD_R * S;
  const rand = seeded(29);
  const w = 1.9 * k;
  const h = 0.62 * k;
  ctx.save();
  ctx.translate(S / 2 + at[0] * k, S / 2 + at[1] * k);
  ctx.rotate(angle);
  const ink = plotColor(0.2, 0.955);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 0.05 * k;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, 0.08 * k);
  ctx.stroke();
  ctx.lineWidth = 0.02 * k;
  ctx.beginPath();
  ctx.roundRect(-w / 2 + 0.07 * k, -h / 2 + 0.07 * k, w - 0.14 * k, h - 0.14 * k, 0.05 * k);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = `800 ${0.24 * k}px ${PLOT_FONT}`;
  ctx.fillText('APPROVED', 0, 0.02 * k);
  ctx.font = `700 ${0.1 * k}px ${PLOT_FONT}`;
  ctx.fillText('BETA TESTED · THANK YOU', 0, 0.19 * k);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.3 + rand() * 0.7})`;
    ctx.beginPath();
    ctx.arc((rand() - 0.5) * w, (rand() - 0.5) * h, (0.004 + rand() * 0.016) * k, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function cyanotype(ctx, S, k, rand) {
  ctx.fillStyle = '#16407f';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 80; i++) softBlob(ctx, rand() * S, rand() * S, (1.5 + rand() * 4) * k, rand() > 0.5 ? '#2a62ad' : '#0c2a60', 0.16);
  ctx.lineWidth = 1;
  for (let i = 0; i < 5000; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const a = rand() * TAU;
    const len = 2 + rand() * 8;
    ctx.strokeStyle = `rgba(200,228,255,${0.02 + rand() * 0.06})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
}

function paperGrid(ctx, S, k, extent) {
  for (let n = -extent * 4; n <= extent * 4; n++) {
    const p = S / 2 + n * k * 0.25;
    ctx.strokeStyle = n % 4 ? 'rgba(175,215,255,0.07)' : 'rgba(175,215,255,0.17)';
    ctx.lineWidth = n % 4 ? 1 : 1.4;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, S);
    ctx.moveTo(0, p);
    ctx.lineTo(S, p);
    ctx.stroke();
  }
}

function blueprintPaper(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const { halfWidth: W, halfLength: L } = layout.spec;
  const [canvas, ctx] = makeCanvas(S, S);
  cyanotype(ctx, S, k, seeded(53));
  paperGrid(ctx, S, k, 10);
  [0, L / 2, -L / 2].forEach((at) => {
    const p = S / 2 + at * k;
    [[2.5, 'rgba(4,16,44,0.28)', 5], [-1, 'rgba(210,235,255,0.16)', 1.5]].forEach(([off, color, width]) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(p + off, 0);
      ctx.lineTo(p + off, S);
      ctx.moveTo(0, p + off);
      ctx.lineTo(S, p + off);
      ctx.stroke();
    });
  });
  ctx.lineJoin = 'round';
  [[1, 0.1], [0.6, 0.12], [0.3, 0.16]].forEach(([width, alpha]) => {
    ctx.strokeStyle = `rgba(6,18,48,${alpha})`;
    ctx.lineWidth = width * k;
    tracePath(ctx, roundedCross(W, L, 0.65), S, BOARD_R);
    ctx.stroke();
  });
  return canvas;
}

function blueprintCanvases(layout) {
  const draft = blueprintDraft(layout);
  const [lines, ctx] = makeCanvas(2048, 2048);
  drawStamp(ctx, draft.stamp, 2048);
  renderPlot(ctx, draft.items, 'board', 2048, BOARD_R);
  const dishRepeat = 0.5 / (layout.spec.dishR + 0.1);
  const [dishLines, dctx] = makeCanvas(1024, 1024);
  renderPlot(dctx, draft.items, 'dish', 1024, dishRepeat);
  const [dishPaper, pctx] = makeCanvas(512, 512);
  cyanotype(pctx, 512, dishRepeat * 512, seeded(59));
  paperGrid(pctx, 512, dishRepeat * 512, Math.ceil(layout.spec.dishR) + 1);
  [[0.5, 0.12], [0.25, 0.16]].forEach(([width, alpha]) => {
    pctx.strokeStyle = `rgba(6,18,48,${alpha})`;
    pctx.lineWidth = width * dishRepeat * 512;
    pctx.beginPath();
    pctx.arc(256, 256, layout.spec.dishR * dishRepeat * 512, 0, TAU);
    pctx.stroke();
  });
  return { paper: blueprintPaper(layout), lines, dishPaper, dishLines, dishRepeat, keys: draft.keys };
}

const blueprintShader = (R) => `{
  vec2 uvB = vEmissiveMapUv;
  float top = smoothstep(0.6, 0.95, vSkinTop);
  vec4 dat = texture2D(emissiveMap, uvB);
  vec3 dd = dat.rgb / max(dat.a, 0.001);
  float gb = floor(dd.g * 255.0 + 0.5) * 256.0 + floor(dd.b * 255.0 + 0.5);
  float when = gb / 65535.0;
  float traced = step(0.5, gb);
  float age = fract(uSkinTime / ${PLOT_CYCLE.toFixed(1)} - when);
  float isInk = step(0.35, dd.r);
  float line = dat.a * dd.r * isInk;
  float seal = dat.a * (1.0 - isInk);
  float ink = pow(1.0 - age, 6.0) * traced;
  float tip = pow(1.0 - age, 1800.0) * traced;
  vec2 q = (uvB - 0.5) / ${R.toFixed(5)};
  vec2 dp = q - uPen.xy;
  float pr2 = dot(dp, dp);
  float px = max(fwidth(q.x), 0.004);
  float hair = (exp(-abs(dp.x) / px) * step(abs(dp.y), 0.22) + exp(-abs(dp.y) / px) * step(abs(dp.x), 0.22)) * smoothstep(0.004, 0.012, pr2);
  vec3 chalk = vec3(0.8, 0.93, 1.0);
  vec3 em = chalk * line * (0.3 + ink * 1.25) + vec3(1.0) * line * tip * 2.2
    + uPen.z * (vec3(1.0) * exp(-pr2 / 0.0012) * 2.4 + vec3(0.45, 0.8, 1.0) * (exp(-pr2 / 0.45) * 0.2 + hair * 0.5))
    + vec3(1.0, 0.25, 0.3) * seal * pow(1.0 - age, 30.0) * 1.5;
  diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(0.86, 0.2, 0.24), seal * 0.85 * top), chalk, line * 0.45 * top);
  totalEmissiveRadiance = em * top;
}`;

// Sits on a green self-healing cutting mat instead of more blue felt
function cuttingMatCanvas() {
  const S = 1024;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(19);
  ctx.fillStyle = '#1e5944';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${rand() * 0.04})` : `rgba(0,0,0,${rand() * 0.08})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1 + rand() * 2);
  }
  for (let i = 0; i <= 16; i++) {
    const p = i * 64;
    ctx.strokeStyle = i % 4 ? 'rgba(214,240,226,0.2)' : 'rgba(240,226,150,0.42)';
    ctx.lineWidth = i % 4 ? 1.5 : 2.5;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, S);
    ctx.moveTo(0, p);
    ctx.lineTo(S, p);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(214,240,226,0.16)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(S, S);
  ctx.moveTo(S, 0);
  ctx.lineTo(0, S);
  ctx.stroke();
  return canvas;
}

const TRACK_HOLE_R = 0.37;

function roundRectPath(ctx, x0, y0, x1, y1, r) {
  ctx.beginPath();
  ctx.moveTo(x0 + r, y0);
  ctx.arcTo(x1, y0, x1, y1, r);
  ctx.arcTo(x1, y1, x0, y1, r);
  ctx.arcTo(x0, y1, x0, y0, r);
  ctx.arcTo(x0, y0, x1, y0, r);
  ctx.closePath();
}

function moonLitPath(ctx, r, f) {
  ctx.beginPath();
  if (f > 0.97) ctx.arc(0, 0, r, 0, TAU);
  else {
    ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
    if (f < 0.5) ctx.ellipse(0, 0, Math.max(r * (1 - 2 * f), 0.001), r, 0, Math.PI / 2, -Math.PI / 2, true);
    else ctx.ellipse(0, 0, Math.max(r * (2 * f - 1), 0.001), r, 0, Math.PI / 2, Math.PI * 1.5, false);
  }
  ctx.closePath();
}

function drawMoonPhase(ctx, data, x, y, r, f, rand) {
  ctx.save();
  ctx.translate(x, y);
  if (!data) {
    softBlob(ctx, 0, 0, r * 2.8, '#8fe0d6', 0.1 + f * 0.2);
    ctx.fillStyle = '#071d2c';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
  }
  if (f > 0.03) {
    moonLitPath(ctx, r, f);
    if (data) {
      ctx.fillStyle = 'rgba(0,0,255,0.85)';
      ctx.fill();
    } else {
      const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 0, 0, 0, r * 1.1);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(1, '#9fd8da');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.save();
      moonLitPath(ctx, r, f);
      ctx.clip();
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = 'rgba(70,130,150,0.3)';
        ctx.beginPath();
        ctx.arc((rand() - 0.5) * r * 1.5, (rand() - 0.5) * r * 1.5, r * (0.07 + rand() * 0.13), 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }
  ctx.strokeStyle = data ? 'rgba(0,0,255,0.6)' : 'rgba(205,244,238,0.75)';
  ctx.lineWidth = 0.022;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function resampleLoop(pts, step) {
  const out = [];
  let need = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) continue;
    const tx = (bx - ax) / len;
    const ty = (by - ay) / len;
    let d = need;
    for (; d < len; d += step) out.push({ x: ax + tx * d, y: ay + ty * d, tx, ty });
    need = d - len;
  }
  return out;
}

function scallopEdge(ctx, pts, step, radius) {
  resampleLoop(pts, step).forEach(({ x, y, tx, ty }) => {
    let nx = -ty;
    let ny = tx;
    if (-nx * x - ny * y < 0) {
      nx = -nx;
      ny = -ny;
    }
    const a = Math.atan2(ny, nx);
    ctx.beginPath();
    ctx.arc(x, y, radius, a - Math.PI / 2, a + Math.PI / 2);
    ctx.stroke();
  });
}

// Overlapping concentric circles drawn top to bottom leave only the upper arcs showing, which is the classic wave scale
function seigaiha(ctx, data, x0, x1, y0, y1, r) {
  const rows = Math.ceil((y1 - y0) / (r / 2)) + 3;
  for (let j = -1; j < rows; j++) {
    const cy = y0 + (j * r) / 2;
    const off = j % 2 ? r : 0;
    for (let cx = x0 - 2 * r + off; cx < x1 + 2 * r; cx += 2 * r) {
      [1, 0.68, 0.36].forEach((s, i) => {
        ctx.beginPath();
        ctx.arc(cx, cy, r * s, 0, TAU);
        if (data) {
          ctx.globalCompositeOperation = 'destination-out';
          ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
        } else {
          ctx.fillStyle = i % 2 ? '#0d4457' : '#08293a';
          ctx.fill();
        }
        ctx.strokeStyle = data ? 'rgba(0,0,255,0.5)' : 'rgba(190,236,229,0.32)';
        ctx.lineWidth = 0.014;
        ctx.stroke();
      });
    }
  }
}

function paintMoonInlay(ctx, data, layout, rand) {
  const S = 1024;
  const k = BOARD_R * S;
  const silver = (a) => (data ? `rgba(0,0,255,${a})` : `rgba(208,245,239,${a})`);
  const { halfWidth: W, halfLength: L, homeRows } = layout.spec;
  ctx.save();
  ctx.setTransform(k, 0, 0, k, S / 2, S / 2);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const hull = roundedCross(W - 0.1, L - 0.1, 0.5);
  ctx.strokeStyle = silver(0.9);
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  hull.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  ctx.strokeStyle = silver(data ? 0.5 : 0.6);
  ctx.lineWidth = 0.018;
  scallopEdge(ctx, hull, 0.24, 0.12);

  [[0.82, [0.07, 0.05]], [1.42, []]].forEach(([rad, dash]) => {
    ctx.setLineDash(dash);
    ctx.strokeStyle = silver(0.55);
    ctx.lineWidth = dash.length ? 0.016 : 0.022;
    ctx.beginPath();
    ctx.arc(0, 0, rad, 0, TAU);
    ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.strokeStyle = silver(0.6);
  ctx.lineWidth = 0.012;
  for (let i = 0; i < 96; i++) {
    const a = (i * TAU) / 96;
    const out = 1.42 + (i % 12 === 0 ? 0.17 : i % 4 === 0 ? 0.1 : 0.05);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 1.42, Math.sin(a) * 1.42);
    ctx.lineTo(Math.cos(a) * out, Math.sin(a) * out);
    ctx.stroke();
  }
  [false, true].forEach((major) => {
    for (let i = major ? 0 : 1; i < 8; i += 2) {
      const a = (i * Math.PI) / 4;
      const len = major ? 2.05 : 1.2;
      const rb = major ? 0.62 : 0.5;
      const spread = major ? 0.3 : 0.26;
      const tip = [Math.cos(a) * len, Math.sin(a) * len];
      [[a + spread, '#c6ece7', 0.55], [a - spread, '#0c4556', 0.9]].forEach(([b, fill, alpha], side) => {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(tip[0], tip[1]);
        ctx.lineTo(Math.cos(b) * rb, Math.sin(b) * rb);
        ctx.closePath();
        if (!data || !side) {
          ctx.fillStyle = data ? 'rgba(0,0,255,0.45)' : fill;
          ctx.globalAlpha = data ? 1 : alpha;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = silver(0.55);
        ctx.lineWidth = 0.012;
        ctx.stroke();
      });
    }
  });

  const uLo = Math.min(...homeRows) - 0.35;
  const uHi = L - 1.4;
  for (let seat = 0; seat < 4; seat++) {
    ctx.save();
    ctx.rotate((-seat * Math.PI) / 2);
    [1, -1].forEach((side) => {
      const x0 = side > 0 ? 0.68 : -1.38;
      const x1 = side > 0 ? 1.38 : -0.68;
      ctx.save();
      roundRectPath(ctx, x0, uLo, x1, uHi, 0.12);
      ctx.clip();
      if (!data) {
        ctx.fillStyle = '#06222f';
        ctx.fillRect(x0, uLo, x1 - x0, uHi - uLo);
      }
      seigaiha(ctx, data, x0, x1, uLo, uHi, 0.14);
      ctx.restore();
      roundRectPath(ctx, x0, uLo, x1, uHi, 0.12);
      ctx.strokeStyle = silver(0.75);
      ctx.lineWidth = 0.022;
      ctx.stroke();
      homeRows.forEach((row, i) => {
        drawMoonPhase(ctx, data, side * 1.03, row, 0.24, i / (homeRows.length - 1), rand);
        if (i < homeRows.length - 1) {
          const y = row - 0.5;
          const x = side * 1.03;
          ctx.fillStyle = silver(0.85);
          ctx.beginPath();
          ctx.moveTo(x, y - 0.075);
          ctx.lineTo(x + 0.028, y);
          ctx.lineTo(x, y + 0.075);
          ctx.lineTo(x - 0.028, y);
          ctx.closePath();
          ctx.fill();
        }
      });
    });
    ctx.restore();
  }
  ctx.restore();
}

// Data texture: red is a halo around each hole (green its id), blue is anything the shader should make shimmer
function moonwakeBoard(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const C = S / 2;
  const [base, b] = makeCanvas(S, S);
  const [data, d] = makeCanvas(S, S);
  const rand = seeded(359);
  const sea = b.createRadialGradient(C, C, 0, C, C, 9.5 * k);
  sea.addColorStop(0, '#11586a');
  sea.addColorStop(0.35, '#0a3a4e');
  sea.addColorStop(0.75, '#072638');
  sea.addColorStop(1, '#04141f');
  b.fillStyle = sea;
  b.fillRect(0, 0, S, S);
  for (let i = 0; i < 50; i++) softBlob(b, rand() * S, rand() * S, (1.5 + rand() * 3.5) * k, i % 3 ? '#0b3447' : '#03101d', 0.3);
  for (let i = 0; i < 26; i++) wavyLine(b, { y0: rand() * S, amp: 14 + rand() * 34, k: 1 + Math.floor(rand() * 3), phase: rand() * TAU, width: 1.4 + rand() * 2, color: '#8fd8d0', alpha: 0.05 + rand() * 0.07, w: S });
  softBlob(b, C, C, 2.6 * k, '#6fc9c4', 0.22);

  const holes = [...layout.RING, ...layout.HOME.flat()];
  b.save();
  b.setTransform(k, 0, 0, k, C, C);
  holes.forEach(([r, c]) => {
    b.strokeStyle = 'rgba(150,235,220,0.34)';
    b.lineWidth = 0.028;
    b.beginPath();
    b.arc(c, r, TRACK_HOLE_R + 0.07, 0, TAU);
    b.stroke();
    b.strokeStyle = 'rgba(150,235,220,0.26)';
    b.lineWidth = 0.012;
    b.beginPath();
    b.arc(c, r, TRACK_HOLE_R + 0.15, 0, TAU);
    b.stroke();
  });
  b.restore();

  holes.forEach(([r, c], i) => {
    const x = C + c * k;
    const y = C + r * k;
    const color = `255,${(i * 37) % 256},0`;
    const g = d.createRadialGradient(x, y, 0.36 * k, x, y, 0.58 * k);
    g.addColorStop(0, `rgba(${color},1)`);
    g.addColorStop(0.3, `rgba(${color},0.8)`);
    g.addColorStop(1, `rgba(${color},0)`);
    d.fillStyle = g;
    d.beginPath();
    d.arc(x, y, 0.58 * k, 0, TAU);
    d.fill();
  });
  paintMoonInlay(b, false, layout, rand);
  paintMoonInlay(d, true, layout, rand);
  return [base, data];
}

function moonDish(layout) {
  const S = 512;
  const { dishR } = layout.spec;
  const R = 0.5 / (dishR + 0.1);
  const k = R * S;
  const C = S / 2;
  const [base, b] = makeCanvas(S, S);
  const [glow, g] = makeCanvas(S, S);
  const rand = seeded(113);
  const bowl = b.createRadialGradient(C, C, 0, C, C, (dishR + 0.1) * k);
  bowl.addColorStop(0, '#1d6c78');
  bowl.addColorStop(0.6, '#0e4455');
  bowl.addColorStop(1, '#07242f');
  b.fillStyle = bowl;
  b.fillRect(0, 0, S, S);
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 10; i++) softBlob(b, C + (rand() - 0.5) * 2 * dishR * k, C + (rand() - 0.5) * 2 * dishR * k, (0.5 + rand() * 0.8) * k, '#0a2f3d', 0.4);
  [[b, 0.16], [g, 0.55]].forEach(([ctx, strength]) => {
    const r2 = seeded(114);
    ctx.save();
    ctx.setTransform(k, 0, 0, k, C, C);
    ctx.lineCap = 'round';
    for (let i = 0; i < 10; i++) {
      const rr = 0.3 + i * 0.18;
      for (let s = 0; s < 2 + Math.floor(r2() * 3); s++) {
        const a0 = r2() * TAU;
        ctx.strokeStyle = `rgba(165,238,226,${strength * (1 - i * 0.05)})`;
        ctx.lineWidth = 0.018 + r2() * 0.012;
        ctx.beginPath();
        ctx.arc(0, 0, rr, a0, a0 + 0.7 + r2() * 1.4);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = `rgba(208,245,239,${strength * 2})`;
    ctx.lineWidth = 0.02;
    ctx.beginPath();
    ctx.arc(0, 0, dishR - 0.28, 0, TAU);
    ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const x = (r2() - 0.5) * 2 * dishR;
      const y = (r2() - 0.5) * 2 * dishR;
      if (Math.hypot(x, y) > dishR - 0.4) continue;
      ctx.fillStyle = `rgba(225,255,250,${strength * 3})`;
      ctx.beginPath();
      ctx.moveTo(x, y - 0.06);
      ctx.lineTo(x + 0.02, y);
      ctx.lineTo(x, y + 0.06);
      ctx.lineTo(x - 0.02, y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  });
  return [base, glow, R];
}

function moonFeltCanvas() {
  const S = 1024;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(367);
  ctx.fillStyle = '#04111d';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 90 + rand() * 230;
    const color = ['#0a2c3b', '#06202e', '#0b3a46'][i % 3];
    [-S, 0, S].forEach((dx) => [-S, 0, S].forEach((dy) => softBlob(ctx, x + dx, y + dy, r, color, 0.32)));
  }
  for (let i = 0; i < 22; i++) {
    const line = { y0: rand() * S, amp: 10 + rand() * 26, k: 1 + Math.floor(rand() * 3), phase: rand() * TAU, width: 1.2 + rand() * 1.6, color: '#7fd0cc', alpha: 0.05 + rand() * 0.07, w: S };
    [-S, 0, S].forEach((dy) => wavyLine(ctx, { ...line, y0: line.y0 + dy }));
  }
  for (let i = 0; i < 520; i++) {
    ctx.fillStyle = `rgba(205,245,238,${rand() * 0.5})`;
    ctx.fillRect(rand() * S, rand() * S, rand() > 0.9 ? 2 : 1, rand() > 0.9 ? 2 : 1);
  }
  return canvas;
}

// The board edge drawn as a cross-section of the sea: scallops under a moonlit waterline, sinking to black.
// Canvas top is the board's top edge; 1024px wraps 8 world units around the wall
function moonwakeSideCanvas() {
  const S = 1024;
  const H = 84;
  const [canvas, ctx] = makeCanvas(S, H);
  const rand = seeded(913);
  const wrapX = (fn) => [-S, 0, S].forEach((dx) => {
    ctx.save();
    ctx.translate(dx, 0);
    fn();
    ctx.restore();
  });
  const sea = ctx.createLinearGradient(0, 0, 0, H);
  sea.addColorStop(0, '#0e3d4e');
  sea.addColorStop(0.3, '#082636');
  sea.addColorStop(0.7, '#04141f');
  sea.addColorStop(1, '#010609');
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, S, H);

  const line = ctx.createLinearGradient(0, 0, 0, 18);
  line.addColorStop(0, 'rgba(175,246,232,0.55)');
  line.addColorStop(1, 'rgba(175,246,232,0)');
  ctx.fillStyle = line;
  ctx.fillRect(0, 0, S, 18);
  ctx.fillStyle = 'rgba(205,250,240,0.45)';
  ctx.fillRect(0, 0, S, 1.5);

  const R = 19;
  ctx.lineWidth = 1.3;
  for (let row = 0; row < 4; row++) {
    const cy = 4 + row * 9;
    const off = row % 2 ? R : 0;
    [1, 0.68, 0.36].forEach((s, i) => {
      ctx.strokeStyle = `rgba(190,236,229,${0.32 - row * 0.06 - i * 0.05})`;
      for (let cx = -R + off; cx < S + R; cx += R * 2) {
        wrapX(() => {
          ctx.beginPath();
          ctx.arc(cx, cy, R * s, 0.06 * Math.PI, 0.94 * Math.PI);
          ctx.stroke();
        });
      }
    });
  }

  for (let i = 0; i < 12; i++) {
    const x = rand() * S;
    const w = 5 + rand() * 15;
    const len = 34 + rand() * 46;
    const lean = (rand() - 0.5) * 36;
    const beam = ctx.createLinearGradient(x, 2, x + lean, len);
    beam.addColorStop(0, 'rgba(140,225,215,0.08)');
    beam.addColorStop(1, 'rgba(140,225,215,0)');
    ctx.fillStyle = beam;
    wrapX(() => {
      ctx.beginPath();
      ctx.moveTo(x, 1);
      ctx.lineTo(x + w, 1);
      ctx.lineTo(x + w + lean, len);
      ctx.lineTo(x + lean, len);
      ctx.closePath();
      ctx.fill();
    });
  }

  for (let i = 0; i < 9; i++) {
    wavyLine(ctx, { y0: H * 0.52 + rand() * H * 0.42, amp: 2 + rand() * 4, k: 2 + Math.floor(rand() * 4), phase: rand() * TAU, width: 0.7 + rand() * 0.8, color: '#7fd0cc', alpha: 0.05 + rand() * 0.05, w: S });
  }

  for (let i = 0; i < 220; i++) {
    const x = rand() * S;
    const y = rand() * H;
    ctx.fillStyle = `rgba(160,240,225,${(0.1 + rand() * 0.3) * (0.35 + 0.65 * (1 - y / H))})`;
    ctx.fillRect(x, y, rand() > 0.85 ? 2 : 1, rand() > 0.85 ? 2 : 1);
  }
  return canvas;
}

// A lighthouse beam sweeps from the center, lighting the tide lines, glints and hole collars as it passes
const MOONWAKE_SHADER = `{
  vec2 uvB = vEmissiveMapUv;
  vec2 q = (uvB - 0.5) / ${BOARD_R};
  float t = uSkinTime;
  float r = length(q);
  float ang = atan(q.y, q.x);
  float top = smoothstep(0.6, 0.95, vSkinTop);
  vec4 dat = texture2D(emissiveMap, uvB);
  vec3 dd = dat.rgb / max(dat.a, 0.001);
  float inlay = dat.a * dd.b;
  float collar = dat.a * dd.r;
  float moon = exp(-r * r / 7.0) * 0.6 + exp(-r * r / 45.0) * 0.3;
  float sweep = t * 0.42;
  float d1 = abs(mod(ang - sweep + 3.14159265, 6.2831853) - 3.14159265);
  float d2 = abs(mod(ang - sweep, 6.2831853) - 3.14159265);
  float beam = exp(-d1 * d1 / 0.02) + 0.45 * exp(-d2 * d2 / 0.02);
  float reach = smoothstep(0.8, 2.6, r) * (1.0 - smoothstep(8.5, 12.0, r));
  float haze = 0.7 + 0.3 * skFbm3(vec3(q * 0.7, t * 0.15));
  float lit = beam * reach * haze;
  float hgt = dot(q, vec2(0.34, 0.94)) * 0.62 + (skNoise3(vec3(q * 0.17 + 3.1, t * 0.03)) - 0.5) * 3.6 + (skNoise3(vec3(q * 0.36, t * 0.05)) - 0.5) * 0.9 - t * 0.12;
  float dl = abs(fract(hgt + 0.5) - 0.5);
  float tide = 1.0 - smoothstep(0.0, max(fwidth(hgt) * 1.3, 0.05), dl);
  float band = 1.0 - smoothstep(0.0, 0.24, dl);
  float glints = (skStars(q + vec2(t * 0.1, t * 0.04), 2.6, 0.55, t * 2.2, 0.0).g * 2.0 + skStars(q + 31.7, 1.15, 0.35, t * 1.6, 1.0).g * 1.7) * (0.25 + moon * 1.4 + lit * 1.8) * (0.3 + 0.7 * band);
  float pk = skStars(q + vec2(77.0, -t * 0.09), 1.7, 0.4, t * 1.3, 0.0).g;
  vec3 plankton = vec3(0.1, 0.95, 0.78) * pk * 1.7 * smoothstep(2.0, 6.5, r) * (0.55 + lit * 2.2);
  vec3 water = vec3(0.6, 0.92, 0.92) * tide * (0.07 + moon * 0.26 + lit * 0.6) + vec3(0.85, 1.0, 0.97) * glints + plankton + vec3(0.3, 0.75, 0.8) * (moon * 0.12 + lit * 0.08);
  float sheen = pow(0.5 + 0.5 * sin(dot(q, vec2(0.7, 0.55)) * 1.3 - t * 0.9), 5.0);
  vec3 silver = mix(vec3(0.8, 0.97, 0.95), diffuseColor.rgb * 1.7, 0.5);
  float age = fract(t / 7.0 + dd.g * 3.0);
  float ripple = exp(-pow((dat.a - (1.0 - age)) / 0.1, 2.0)) * (1.0 - age) * step(0.2, dd.r);
  vec3 halo = vec3(0.3, 0.95, 0.82) * collar * (0.07 + 0.05 * sin(t * 1.2 + dd.g * 40.0)) + vec3(0.8, 1.0, 0.96) * collar * lit * 1.1 + vec3(0.5, 1.0, 0.9) * ripple * 0.4;
  vec3 em = water * (1.0 - 0.65 * inlay) + silver * inlay * (0.2 + 0.4 * sheen + lit * 1.5 + moon * 0.5) + halo;
  // Walls get their own painted strip: smeared top art would land here otherwise
  vec3 side = texture2D(uSide, vec2((vSkinPos.x + vSkinPos.z) / 8.0, 1.0 + vSkinPos.y / 0.66)).rgb;
  diffuseColor.rgb = mix(side, diffuseColor.rgb, top);
  totalEmissiveRadiance = em * top + side * (1.0 - top) * (0.3 + 0.12 * sin(t * 0.7 + (vSkinPos.x + vSkinPos.z) * 1.6));
}`;

const moonDishShader = (R, dishR) => `{
  vec2 uvB = vEmissiveMapUv;
  vec2 q = (uvB - 0.5) / ${R.toFixed(5)};
  float t = uSkinTime;
  float r = length(q);
  float top = smoothstep(0.6, 0.95, vSkinTop);
  vec3 etched = texture2D(emissiveMap, uvB).rgb;
  float rip = pow(0.5 + 0.5 * sin(r * 11.0 - t * 1.5), 8.0) * (1.0 - smoothstep(0.3, 2.3, r));
  float gl = skStars(q + vec2(t * 0.05, 0.0), 2.6, 0.5, t * 2.0, 0.0).g * 2.0;
  vec3 em = etched * (0.5 + 0.4 * sin(t * 0.7 + r * 2.5)) + vec3(0.3, 0.8, 0.82) * rip * 0.2 + vec3(0.85, 1.0, 0.96) * gl * (0.3 + 0.7 * rip);
  vec3 side = texture2D(uSide, vec2(atan(vSkinPos.z, vSkinPos.x) * ${dishR.toFixed(4)} / 8.0, 1.0 + vSkinPos.y / 0.66)).rgb;
  diffuseColor.rgb = mix(side, diffuseColor.rgb, top);
  totalEmissiveRadiance = em * top + side * (1.0 - top) * 0.3;
}`;

function bambooCanvas() {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  const rand = seeded(5);
  for (let x = 0; x < 1024; x += 64) {
    const g = ctx.createLinearGradient(x, 0, x + 64, 0);
    g.addColorStop(0, '#b9a95a');
    g.addColorStop(0.5, '#e4d58c');
    g.addColorStop(1, '#a8984c');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 64, 1024);
    for (let n = 0; n < 4; n++) {
      const y = (rand() * 1024) | 0;
      ctx.fillStyle = 'rgba(90,70,20,0.45)';
      ctx.fillRect(x, y, 64, 5);
    }
  }
  return canvas;
}

function azulejoCanvas() {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  const T = 128;
  for (let ty = 0; ty < 8; ty++) {
    for (let tx = 0; tx < 8; tx++) {
      const x = tx * T;
      const y = ty * T;
      ctx.fillStyle = '#d7d0bd';
      ctx.fillRect(x, y, T, T);
      ctx.strokeStyle = '#1f4f9a';
      ctx.fillStyle = '#2a63b8';
      ctx.lineWidth = 5;
      ctx.strokeRect(x + 6, y + 6, T - 12, T - 12);
      ctx.save();
      ctx.translate(x + T / 2, y + T / 2);
      for (let k = 0; k < 4; k++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.ellipse(0, -26, 11, 24, 0, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(-44, -44, 16, 0, Math.PI / 2);
        ctx.lineTo(-44, -44);
        ctx.fill();
      }
      ctx.fillStyle = '#e5b63c';
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, TAU);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(x, y, T, 2);
      ctx.fillRect(x, y, 2, T);
    }
  }
  return canvas;
}

function stoneCanvas({ base, vein, count, seed, dots = 0 }) {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  const rand = seeded(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,255,255' : '0,0,0'},${rand() * 0.06})`;
    ctx.fillRect(rand() * 1024, rand() * 1024, 2 + rand() * 5, 2 + rand() * 5);
  }
  for (let i = 0; i < dots; i++) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.arc(rand() * 1024, rand() * 1024, 1 + rand() * 4, 0, TAU);
    ctx.fill();
  }
  veins(ctx, rand, { count, color: vein, width: 3, alpha: 0.55, w: 1024, h: 1024, steps: 70 });
  return canvas;
}

function neonCanvases() {
  const [base, bctx] = makeCanvas(1024, 1024);
  const [glow, gctx] = makeCanvas(1024, 1024);
  bctx.fillStyle = '#120a24';
  bctx.fillRect(0, 0, 1024, 1024);
  gctx.fillStyle = '#000';
  gctx.fillRect(0, 0, 1024, 1024);
  [bctx, gctx].forEach((ctx) => {
    for (let i = 0; i <= 1024; i += 64) {
      ctx.fillStyle = i % 128 ? '#ff3fd2' : '#2fe6ff';
      ctx.globalAlpha = ctx === bctx ? 0.35 : 1;
      ctx.fillRect(i - 1, 0, 3, 1024);
      ctx.fillRect(0, i - 1, 1024, 3);
    }
    ctx.globalAlpha = 1;
  });
  return [base, glow];
}

const ARCADE_SHAPES = [
  ['11111', '10001', '10001', '10001', '11111'],
  ['00100', '01110', '11111'],
  ['1000001', '0100010', '0010100', '0001000'],
  ['00100', '00100', '11111', '00100', '00100'],
  ['00100', '01110', '11111', '01110', '00100'],
  ['11', '11'],
  STAR,
  COIN,
];

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16);
const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function pixelCanvas(S, paint) {
  const [canvas, ctx] = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    img.data.set([...paint(x, y), 255], i);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const ditherBand = (bands, v, x, y) => bands[Math.max(0, Math.min(bands.length - 1, Math.floor(v + BAYER4[(y & 3) * 4 + (x & 3)] - 0.5)))];

// 8 texels per board unit so every hole sits in its own 8x8 tile. Data: red = track tile, green = track order, blue = tile frame
function arcadeBoard(layout) {
  const S = 160;
  const C = S / 2;
  const k = BOARD_R * S;
  const ring = new Map(layout.RING.map(([r, c], i) => [`${r},${c}`, i]));
  const bands = ['#2a1160', '#1f0c4a', '#170838', '#10052a', '#0a031d'].map(hexRgb);
  const [line, dot, fill, frame] = ['#160a3a', '#22125a', '#140a36', '#1f6f8a'].map(hexRgb);
  const at = (x, y) => {
    const c = (x + 0.5 - C) / k;
    const r = (y + 0.5 - C) / k;
    const i = ring.get(`${Math.round(r)},${Math.round(c)}`);
    return { c, r, i, edge: Math.max(Math.abs(c - Math.round(c)), Math.abs(r - Math.round(r))) > 0.375 };
  };
  const base = pixelCanvas(S, (x, y) => {
    const { c, r, i, edge } = at(x, y);
    if (i !== undefined) return edge ? frame : fill;
    const gx = (((x - C) % 8) + 8) % 8 === 4;
    const gy = (((y - C) % 8) + 8) % 8 === 4;
    if (gx && gy) return dot;
    if (gx || gy) return line;
    return ditherBand(bands, Math.hypot(c, r) / 2.2, x, y);
  });
  const data = pixelCanvas(S, (x, y) => {
    const { i, edge } = at(x, y);
    return i === undefined ? [0, 0, 0] : [255, Math.round((i / layout.RING.length) * 255), edge ? 255 : 0];
  });
  return [base, data];
}

function arcadeDish(layout) {
  const { dishR } = layout.spec;
  const S = Math.ceil(16 * (dishR + 0.1));
  const C = S / 2;
  const bands = ['#3a1470', '#2a0f5c', '#1d0a45', '#140733', '#0d0526'].map(hexRgb);
  const base = pixelCanvas(S, (x, y) => ditherBand(bands, (Math.hypot(x + 0.5 - C, y + 0.5 - C) / 8 / dishR) * 4, x, y));
  const [glow, g] = makeCanvas(4, 4);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 4, 4);
  return [base, glow, 8 / S];
}

function arcadeCarpetCanvas() {
  const S = 256;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(404);
  ctx.fillStyle = '#0a0520';
  ctx.fillRect(0, 0, S, S);
  const colors = ['#2fe6ff', '#ff4fd8', '#ffe94d', '#ff8a3d', '#8a6bff'];
  for (let i = 0; i < 24; i++) {
    const shape = ARCADE_SHAPES[Math.floor(rand() * ARCADE_SHAPES.length)];
    ctx.setTransform(2, 0, 0, 2, Math.floor(rand() * (S - 20)), Math.floor(rand() * (S - 20)));
    pixelRows(ctx, shape, 0, 0, mix(colors[Math.floor(rand() * colors.length)], '#0a0520', 0.7));
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

const ARCADE_PAL_GLSL = `
vec3 arcadePal(float i) {
  i = mod(floor(i), 4.0);
  return i < 1.0 ? vec3(0.18, 0.9, 1.0) : i < 2.0 ? vec3(1.0, 0.31, 0.85) : i < 3.0 ? vec3(1.0, 0.91, 0.3) : vec3(0.55, 0.42, 1.0);
}`;

const ARCADE_BOARD_SHADER = `{
  vec2 uvB = vEmissiveMapUv;
  vec2 q = (uvB - 0.5) / ${BOARD_R};
  q.y = -q.y;
  vec2 px = (floor(q * 8.0) + 0.5) / 8.0;
  float t = uSkinTime;
  float tick = floor(t * 12.0) / 12.0;
  float top = smoothstep(0.6, 0.95, vSkinTop);
  vec4 dat = texture2D(emissiveMap, uvB);
  float tile = step(0.5, dat.r);
  float frame = step(0.5, dat.b);
  float run = dat.g * 4.0 - tick * 0.35;
  float tail = floor(pow(1.0 - fract(run), 3.0) * 4.0) / 4.0;
  vec3 lane = vec3(0.1, 0.55, 0.75) * (0.02 + frame * 0.14) + arcadePal(floor(run)) * tail * tail * (0.1 + frame * 0.5);
  float sunR = 1.45;
  float d = length(px);
  float cut = px.y > 0.0 ? step(0.25 + px.y * 0.25, fract(px.y * 2.5 - tick * 0.6)) : 1.0;
  float sy = smoothstep(-sunR, sunR, px.y);
  vec3 sun = step(d, sunR) * cut * mix(mix(vec3(1.0, 0.75, 0.05), vec3(1.0, 0.1, 0.4), smoothstep(0.0, 0.6, sy)), vec3(0.45, 0.05, 0.6), smoothstep(0.6, 1.0, sy));
  float cheb = max(abs(px.x), abs(px.y));
  float w = fract(t * 0.16);
  float pulse = step(abs(cheb - (sunR + 0.4 + w * 8.0)), 0.07) * (1.0 - w);
  vec3 field = sun * 0.4 + arcadePal(floor(t * 0.16) + 1.0) * pulse * 0.35;
  totalEmissiveRadiance = mix(vec3(1.0, 0.31, 0.85) * 0.4, mix(field, lane, tile), top);
}`;

const arcadeDishShader = (R, dishR) => `{
  vec2 q = (vEmissiveMapUv - 0.5) / ${R.toFixed(5)};
  vec2 px = (floor(q * 8.0) + 0.5) / 8.0;
  float t = uSkinTime;
  float top = smoothstep(0.6, 0.95, vSkinTop);
  float slot = floor((atan(px.y, px.x) / 6.2831853 + 0.5) * 16.0);
  float sa = (slot + 0.5) / 16.0 * 6.2831853 - 3.14159265;
  float bulb = step(length(px - vec2(cos(sa), sin(sa)) * ${(dishR - 0.3).toFixed(3)}), 0.12);
  float lit = mod(slot - floor(t * 8.0), 4.0) < 1.0 ? 1.0 : 0.12;
  totalEmissiveRadiance = (arcadePal(slot) * bulb * lit * 1.6) * top;
}`;

const GOLD = (a) => `rgba(222,176,92,${a})`;
const OUIJA_ARCS = ['ABCDEFG', 'HIJKLM', 'NOPQRST', 'UVWXYZ'];

// Data texture: alpha is the glow mask around each hole and its cord, green the position along the track, blue flags home holes
function velvetBoard(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const C = S / 2;
  const [base, b] = makeCanvas(S, S);
  const [data, d] = makeCanvas(S, S);
  const rand = seeded(1307);
  const { halfWidth: W, halfLength: L } = layout.spec;
  const velvet = b.createRadialGradient(C, C, 0, C, C, 9.5 * k);
  velvet.addColorStop(0, '#4a1a66');
  velvet.addColorStop(0.4, '#2c1042');
  velvet.addColorStop(0.8, '#190a29');
  velvet.addColorStop(1, '#0c0516');
  b.fillStyle = velvet;
  b.fillRect(0, 0, S, S);
  for (let i = 0; i < 70; i++) softBlob(b, rand() * S, rand() * S, (1.5 + rand() * 3) * k, i % 2 ? '#5c2680' : '#0a0412', 0.22);
  for (let i = 0; i < 26000; i++) {
    b.fillStyle = rand() > 0.5 ? `rgba(190,130,255,${rand() * 0.07})` : `rgba(0,0,0,${rand() * 0.16})`;
    b.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1);
  }

  b.save();
  b.setTransform(k, 0, 0, k, C, C);
  b.lineCap = 'round';
  b.lineJoin = 'round';
  b.strokeStyle = GOLD(0.07);
  b.lineWidth = 0.012;
  for (let i = -14; i <= 14; i++) {
    b.beginPath();
    b.moveTo(i * 0.9 - 14, -14);
    b.lineTo(i * 0.9 + 14, 14);
    b.moveTo(i * 0.9 - 14, 14);
    b.lineTo(i * 0.9 + 14, -14);
    b.stroke();
  }
  b.fillStyle = GOLD(0.12);
  for (let x = -30; x <= 30; x++) for (let y = -30; y <= 30; y++) {
    if (Math.abs(x + y) % 2 !== 1) continue;
    b.beginPath();
    b.moveTo(x * 0.45, y * 0.45 - 0.07);
    b.lineTo(x * 0.45 + 0.04, y * 0.45);
    b.lineTo(x * 0.45, y * 0.45 + 0.07);
    b.lineTo(x * 0.45 - 0.04, y * 0.45);
    b.closePath();
    b.fill();
  }

  const hull = roundedCross(W - 0.1, L - 0.1, 0.5);
  const inner = roundedCross(W - 0.3, L - 0.3, 0.4);
  [[hull, 0.055, 0.92], [inner, 0.016, 0.6]].forEach(([pts, width, alpha]) => {
    b.strokeStyle = GOLD(alpha);
    b.lineWidth = width;
    b.beginPath();
    pts.forEach(([x, y], i) => (i ? b.lineTo(x, y) : b.moveTo(x, y)));
    b.stroke();
  });
  b.fillStyle = GOLD(0.85);
  resampleLoop(inner, 0.3).forEach(({ x, y }) => {
    b.beginPath();
    b.arc(x, y, 0.028, 0, TAU);
    b.fill();
  });

  const ring = layout.RING;
  b.strokeStyle = GOLD(0.2);
  b.lineWidth = 0.07;
  b.beginPath();
  ring.forEach(([r, c], i) => (i ? b.lineTo(c, r) : b.moveTo(c, r)));
  b.closePath();
  b.stroke();
  [...ring.map((p) => [p, false]), ...layout.HOME.flat().map((p) => [p, true])].forEach(([[r, c], home]) => {
    b.strokeStyle = home ? 'rgba(190,140,255,0.45)' : GOLD(0.6);
    b.lineWidth = 0.03;
    b.beginPath();
    b.arc(c, r, TRACK_HOLE_R + 0.07, 0, TAU);
    b.stroke();
    b.strokeStyle = home ? 'rgba(190,140,255,0.28)' : GOLD(0.34);
    b.lineWidth = 0.012;
    b.beginPath();
    b.arc(c, r, TRACK_HOLE_R + 0.15, 0, TAU);
    b.stroke();
  });
  b.fillStyle = GOLD(0.8);
  layout.HOME.forEach((col) => {
    for (let i = 0; i < col.length - 1; i++) {
      const x = (col[i][1] + col[i + 1][1]) / 2;
      const y = (col[i][0] + col[i + 1][0]) / 2;
      b.beginPath();
      b.moveTo(x, y - 0.1);
      b.lineTo(x + 0.04, y);
      b.lineTo(x, y + 0.1);
      b.lineTo(x - 0.04, y);
      b.closePath();
      b.fill();
    }
  });
  b.restore();

  const place = ([r, c]) => [C + c * k, C + r * k];
  const order = (i) => Math.round((i / ring.length) * 255);
  d.lineCap = 'round';
  ring.forEach((p, i) => {
    const [x, y] = place(p);
    const [nx, ny] = place(ring[(i + 1) % ring.length]);
    const line = d.createLinearGradient(x, y, nx, ny);
    line.addColorStop(0, `rgba(255,${order(i)},0,0.55)`);
    line.addColorStop(1, `rgba(255,${i === ring.length - 1 ? 255 : order(i + 1)},0,0.55)`);
    d.strokeStyle = line;
    d.lineWidth = 0.06 * k;
    d.beginPath();
    d.moveTo(x, y);
    d.lineTo(nx, ny);
    d.stroke();
  });
  [...ring.map((p, i) => [p, `255,${order(i)},0`]), ...layout.HOME.flat().map((p) => [p, '255,0,255'])].forEach(([p, color]) => {
    const [x, y] = place(p);
    const g = d.createRadialGradient(x, y, 0.36 * k, x, y, 0.58 * k);
    g.addColorStop(0, `rgba(${color},1)`);
    g.addColorStop(0.3, `rgba(${color},0.8)`);
    g.addColorStop(1, `rgba(${color},0)`);
    d.fillStyle = g;
    d.beginPath();
    d.arc(x, y, 0.58 * k, 0, TAU);
    d.fill();
  });
  return [base, data];
}

function ouijaDish(layout) {
  const S = 512;
  const { dishR, baseOffsets } = layout.spec;
  const R = 0.5 / (dishR + 0.1);
  const k = R * S;
  const C = S / 2;
  const u = dishR / 2.2;
  const [base, b] = makeCanvas(S, S);
  const [glow, g] = makeCanvas(S, S);
  const rand = seeded(1409);
  const diagonal = baseOffsets.some(([r, c]) => r && c);
  const lane = (diagonal ? 0.68 : 0.56) * dishR;
  const step = (((diagonal ? 56 : 44) / 6) * Math.PI) / 180;
  const size = Math.min(0.01 * u, step * lane * 0.04);
  const glyphs = OUIJA_ARCS.flatMap((letters, n) => [...letters].map((ch, i) => {
    const a = (diagonal ? -Math.PI / 2 : (-3 * Math.PI) / 4) + (n * Math.PI) / 2 + (i - (letters.length - 1) / 2) * step;
    return { ch, x: Math.cos(a) * lane, y: Math.sin(a) * lane, rot: a + Math.PI / 2 };
  }));
  const bowl = b.createRadialGradient(C, C, 0, C, C, (dishR + 0.1) * k);
  bowl.addColorStop(0, '#3a1658');
  bowl.addColorStop(0.6, '#241040');
  bowl.addColorStop(1, '#150826');
  b.fillStyle = bowl;
  b.fillRect(0, 0, S, S);
  for (let i = 0; i < 9; i++) softBlob(b, C + (rand() - 0.5) * 2 * dishR * k, C + (rand() - 0.5) * 2 * dishR * k, (0.5 + rand() * 0.8) * k, '#5c2680', 0.25);
  [[b, false], [g, true]].forEach(([ctx, data]) => {
    ctx.save();
    ctx.setTransform(k, 0, 0, k, C, C);
    ctx.lineCap = 'round';
    const line = (a) => (data ? `rgba(0,0,255,${a})` : GOLD(a));
    [[dishR - 0.18, 0.03, 0.9], [dishR - 0.3, 0.012, 0.6]].forEach(([rad, width, alpha]) => {
      ctx.strokeStyle = line(alpha);
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, TAU);
      ctx.stroke();
    });
    ctx.strokeStyle = line(0.7);
    ctx.lineWidth = 0.01;
    for (let i = 0; i < 72; i++) {
      const a = (i * TAU) / 72;
      const r0 = dishR - 0.3;
      const r1 = r0 - (i % 6 === 0 ? 0.13 : 0.06);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.strokeStyle = line(0.85);
    ctx.lineWidth = 0.014;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const len = (i % 2 ? 0.3 : 0.6) * u;
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 0.13 * u, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 0.72 * u, 0, TAU);
    ctx.stroke();
    ctx.restore();
    glyphs.forEach(({ ch, x, y, rot }, i) => {
      ctx.save();
      ctx.setTransform(k, 0, 0, k, C, C);
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(size, size);
      ctx.font = '600 26px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = data ? `rgba(255,${Math.round((i / glyphs.length) * 255)},0,1)` : GOLD(0.92);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
  });
  return [base, glow, R];
}

function velvetFeltCanvas() {
  const S = 512;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(1511);
  ctx.fillStyle = '#12081c';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 20; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 60 + rand() * 160;
    [-S, 0, S].forEach((dx) => [-S, 0, S].forEach((dy) => softBlob(ctx, x + dx, y + dy, r, i % 2 ? '#1d0e2c' : '#0e0617', 0.35)));
  }
  ctx.strokeStyle = GOLD(0.06);
  ctx.lineWidth = 1.2;
  for (let n = -4; n <= 8; n++) {
    ctx.beginPath();
    ctx.moveTo(n * 128 - S, -S);
    ctx.lineTo(n * 128 + S, S);
    ctx.moveTo(n * 128 - S, S);
    ctx.lineTo(n * 128 + S, -S);
    ctx.stroke();
  }
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(190,130,255,${rand() * 0.08})` : `rgba(0,0,0,${rand() * 0.25})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand(), 1 + rand());
  }
  return canvas;
}

// A spirit circles the track leaving a fading trail, candlelight breathes over the velvet, and dust drifts through the glow
const VELVET_SHADER = `{
  vec2 uvB = vEmissiveMapUv;
  vec2 q = (uvB - 0.5) / ${BOARD_R};
  float t = uSkinTime;
  float r = length(q);
  float top = smoothstep(0.6, 0.95, vSkinTop);
  vec4 dat = texture2D(emissiveMap, uvB);
  vec3 dd = dat.rgb / max(dat.a, 0.001);
  float cord = dat.a;
  float home = dd.b;
  float flick = 0.72 + 0.28 * skNoise3(vec3(q * 0.35, t * 6.0));
  float spirit = exp(-fract(t * 0.05 - dd.g) * 40.0) * (1.0 - home);
  float echo = exp(-fract(t * 0.05 + 0.5 - dd.g) * 40.0) * 0.4 * (1.0 - home);
  vec3 candle = vec3(1.0, 0.62, 0.24);
  vec3 ecto = vec3(0.55, 1.0, 0.8);
  vec3 ring = candle * cord * (1.0 - home) * (0.1 + 0.05 * sin(t * 1.6 + dd.g * 60.0)) * flick + ecto * cord * (spirit + echo) * 1.7;
  vec3 homeGlow = vec3(0.72, 0.4, 1.0) * cord * home * (0.12 + 0.08 * sin(t * 1.2 + dd.g * 30.0 + r));
  float pool = exp(-r * r / 70.0) * flick;
  float haze = smoothstep(0.55, 0.9, skFbm3(vec3(q * 0.3 + vec2(t * 0.04, -t * 0.07), t * 0.09)));
  float dust = skStars(q + vec2(t * 0.05, -t * 0.03), 2.2, 0.42, t * 1.7, 0.0).g * 1.8;
  vec3 air = candle * pool * 0.09 + ecto * haze * 0.05 * smoothstep(1.5, 5.0, r) + vec3(1.0, 0.85, 0.55) * dust * (0.3 + pool * 1.4);
  totalEmissiveRadiance = (ring + homeGlow + air) * top;
}`;

// The planchette spells through the alphabet one glyph at a time
const ouijaDishShader = (R) => `{
  vec2 uvB = vEmissiveMapUv;
  vec2 q = (uvB - 0.5) / ${R.toFixed(5)};
  float t = uSkinTime;
  float r = length(q);
  float top = smoothstep(0.6, 0.95, vSkinTop);
  vec4 dat = texture2D(emissiveMap, uvB);
  vec3 dd = dat.rgb / max(dat.a, 0.001);
  float art = dat.a * dd.b;
  float ink = dat.a * (1.0 - dd.b);
  float reading = fract(t * 0.06) * 1.2 - 0.1;
  float lit = exp(-pow((dd.g - reading) / 0.07, 2.0));
  float flick = 0.8 + 0.2 * skNoise3(vec3(q * 0.9, t * 5.0));
  float haze = smoothstep(0.5, 0.9, skFbm3(vec3(q * 0.8 + vec2(t * 0.06, -t * 0.05), t * 0.1)));
  vec3 em = vec3(1.0, 0.7, 0.3) * art * (0.2 + 0.18 * sin(t * 1.1 - r * 3.0)) * flick
    + vec3(1.0, 0.72, 0.34) * ink * (0.18 + 0.08 * flick) + vec3(0.6, 1.0, 0.82) * ink * lit * 1.8
    + vec3(0.6, 0.4, 1.0) * haze * 0.07;
  totalEmissiveRadiance = em * top;
}`;

const SAND = '#c8ab7c';
const SITE_PAINT = '#b8231c';
// Seat 0's tray is A, seat 2's is B; the two in between straddle the split and act as spawns
const DEFUSE_DISHES = ['A', 'spawn', 'B', 'spawn'];

// Draws in the current transform, so h and maxW are in board units
function sprayText(ctx, text, x, y, h, color, rand, { blur = 0, maxW = Infinity, alpha = 0.92, drips = 0 } = {}) {
  ctx.save();
  ctx.translate(x, y);
  const s = h / 100;
  ctx.scale(s, s);
  ctx.font = '900 100px Impact, "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text)?.width || 60 * text.length;
  if (w * s > maxW) ctx.scale(maxW / (w * s), 1);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.fillText(text, 0, 4);
  ctx.shadowBlur = 0;
  for (let i = 0; i < drips; i++) {
    const dx = (rand() - 0.5) * Math.min(w, 70);
    const len = 12 + rand() * 28;
    ctx.fillRect(dx - 1.5, 30, 3, len);
    ctx.beginPath();
    ctx.arc(dx, 30 + len, 2.6, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function sprayArrow(ctx, x, y, angle, len, color, blur) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.fillRect(-len / 2, -len * 0.07, len * 0.62, len * 0.14);
  ctx.beginPath();
  ctx.moveTo(len / 2, 0);
  ctx.lineTo(len * 0.1, -len * 0.26);
  ctx.lineTo(len * 0.1, len * 0.26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Arm rects in board units for one seat, as [x0, y0, x1, y1] with x = column and y = row
const armRect = (seat, W, L) => [[-W, W, W, L], [W, -W, L, W], [-W, -L, W, -W], [-L, -W, -W, W]][seat];

function clipRect(ctx, [x0, y0, x1, y1]) {
  ctx.beginPath();
  ctx.rect(x0, y0, x1 - x0, y1 - y0);
  ctx.clip();
}

// Big pale flagstones, one per hole so the track reads as laid into the floor
function paintSlabs(ctx, rand, rect) {
  ctx.save();
  clipRect(ctx, rect);
  ctx.fillStyle = '#d3bc90';
  ctx.fillRect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]);
  for (let gy = -10; gy < 10; gy++) {
    for (let gx = -10; gx < 10; gx++) {
      const v = rand();
      ctx.fillStyle = v > 0.5 ? `rgba(255,244,218,${(v - 0.5) * 0.3})` : `rgba(110,80,45,${(0.5 - v) * 0.24})`;
      ctx.fillRect(gx + 0.5, gy + 0.5, 1, 1);
    }
  }
  [['rgba(92,68,40,0.55)', 0.035, 0], ['rgba(255,248,226,0.3)', 0.014, 0.032]].forEach(([color, width, o]) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let n = -10; n <= 10; n++) {
      ctx.moveTo(n + 0.5 + o, -10);
      ctx.lineTo(n + 0.5 + o, 10);
      ctx.moveTo(-10, n + 0.5 + o);
      ctx.lineTo(10, n + 0.5 + o);
    }
    ctx.stroke();
  });
  ctx.restore();
}

// Running-bond brick pavers, long side across the arm
function paintBricks(ctx, rand, rect, across) {
  ctx.save();
  clipRect(ctx, rect);
  ctx.fillStyle = '#7e5c3c';
  ctx.fillRect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]);
  const [bw, bh] = [0.5, 0.25];
  const colors = ['#b97d4c', '#a96d40', '#c68c58', '#b3784a', '#9c653d', '#cf9a66'];
  for (let row = -44; row < 44; row++) {
    for (let col = -24; col < 24; col++) {
      const u = col * bw + (row % 2 ? bw / 2 : 0);
      const v = row * bh;
      const [x, y, w, h] = across ? [u, v, bw, bh] : [v, u, bh, bw];
      ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
      ctx.fillRect(x + 0.02, y + 0.02, w - 0.04, h - 0.04);
      ctx.fillStyle = `rgba(255,235,200,${rand() * 0.12})`;
      ctx.fillRect(x + 0.02, y + 0.02, w - 0.04, 0.03);
    }
  }
  ctx.restore();
}

// Rounded cobbles packed tight with dark grit between them
function paintCobbles(ctx, rand, rect) {
  ctx.save();
  clipRect(ctx, rect);
  ctx.fillStyle = '#6f604b';
  ctx.fillRect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]);
  const step = 0.3;
  for (let y = rect[1] - step; y < rect[3] + step; y += step * 0.87) {
    for (let x = rect[0] - step; x < rect[2] + step; x += step) {
      const cx = x + (Math.round(y / (step * 0.87)) % 2 ? step / 2 : 0) + (rand() - 0.5) * 0.06;
      const cy = y + (rand() - 0.5) * 0.06;
      const r = step * (0.4 + rand() * 0.08);
      const tone = 150 + Math.floor(rand() * 50);
      ctx.fillStyle = `rgb(${tone + 22},${tone + 8},${tone - 18})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * (0.85 + rand() * 0.2), rand() * TAU, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,250,235,0.18)';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.25, cy - r * 0.3, r * 0.45, r * 0.3, 0, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

function scorch(ctx, rand, x, y, r) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, 'rgba(20,14,8,0.75)');
  g.addColorStop(0.5, 'rgba(30,20,10,0.4)');
  g.addColorStop(1, 'rgba(30,20,10,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(25,16,8,0.45)';
  ctx.lineWidth = 0.025;
  for (let i = 0; i < 14; i++) {
    const a = rand() * TAU;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 0.3, y + Math.sin(a) * r * 0.3);
    ctx.lineTo(x + Math.cos(a) * r * (0.9 + rand() * 0.6), y + Math.sin(a) * r * (0.9 + rand() * 0.6));
    ctx.stroke();
  }
}

function bulletHoles(ctx, rand, x, y, spread, n) {
  for (let i = 0; i < n; i++) {
    const hx = x + (rand() - 0.5) * spread;
    const hy = y + (rand() - 0.5) * spread;
    ctx.fillStyle = 'rgba(255,245,225,0.45)';
    ctx.beginPath();
    ctx.arc(hx, hy, 0.055, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(25,18,10,0.9)';
    ctx.beginPath();
    ctx.arc(hx, hy, 0.03, 0, TAU);
    ctx.fill();
  }
}

// Reads like a map overview: cobbled mid, slab-paved A arms, brick B arms, a curb wall around the whole thing, sand piled in the corners and the scars of a few rounds
function defuseBoard(layout) {
  const S = 2048;
  const k = BOARD_R * S;
  const C = S / 2;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(7355);
  const { halfWidth: W, halfLength: L, baseCenter } = layout.spec;
  ctx.fillStyle = SAND;
  ctx.fillRect(0, 0, S, S);

  ctx.setTransform(k, 0, 0, k, C, C);
  paintCobbles(ctx, rand, [-W, -W, W, W]);
  [0, 1].forEach((seat) => paintSlabs(ctx, rand, armRect(seat, W, L)));
  [2, 3].forEach((seat) => paintBricks(ctx, rand, armRect(seat, W, L), seat === 2));

  ctx.strokeStyle = 'rgba(60,44,26,0.6)';
  ctx.lineWidth = 0.1;
  [[-W, W, W, W], [W, -W, W, W], [-W, -W, W, -W], [-W, -W, -W, W]].forEach(([x0, y0, x1, y1]) => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  });

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 40; i++) {
    const [cx, cy] = [[W, W], [W, -W], [-W, W], [-W, -W]][i % 4];
    softBlob(ctx, C + (cx + (rand() - 0.5) * 1.4) * k, C + (cy + (rand() - 0.5) * 1.4) * k, (0.4 + rand() * 0.6) * k, '#e3cea0', 0.5);
  }
  for (let i = 0; i < 50; i++) softBlob(ctx, rand() * S, rand() * S, (0.6 + rand() * 1.8) * k, i % 2 ? '#e0c99a' : '#5a4630', i % 2 ? 0.18 : 0.08);
  ctx.setTransform(k, 0, 0, k, C, C);

  ctx.beginPath();
  roundedCross(W - 0.14, L - 0.14, 0.5).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = '#e6d6b2';
  ctx.lineWidth = 0.24;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,250,236,0.45)';
  ctx.lineWidth = 0.05;
  ctx.stroke();
  ctx.beginPath();
  roundedCross(W - 0.3, L - 0.3, 0.45).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = 'rgba(55,38,20,0.4)';
  ctx.lineWidth = 0.07;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(60,42,24,0.32)';
  ctx.lineWidth = 0.09;
  layout.RING.forEach(([r, c]) => {
    ctx.beginPath();
    ctx.arc(c, r, TRACK_HOLE_R + 0.09, 0, TAU);
    ctx.stroke();
  });

  scorch(ctx, rand, 1.15, L * 0.62, 0.5);
  scorch(ctx, rand, -L * 0.55, -1.2, 0.42);
  scorch(ctx, rand, 0.9, -0.95, 0.38);
  for (let seat = 0; seat < 4; seat++) {
    ctx.save();
    ctx.rotate((-seat * Math.PI) / 2);
    bulletHoles(ctx, rand, W - 0.32, L * 0.5 + seat * 0.3, 0.5, 6);
    bulletHoles(ctx, rand, -(W - 0.32), 3 + seat * 0.2, 0.4, 4);
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.translate((rand() < 0.5 ? -1 : 1) * (0.75 + rand() * 0.75), 2.6 + rand() * (L - 3.4));
      ctx.rotate(rand() * TAU);
      ctx.fillStyle = '#d6aa4a';
      ctx.fillRect(-0.06, -0.022, 0.12, 0.044);
      ctx.fillStyle = '#7a5418';
      ctx.fillRect(0.045, -0.022, 0.018, 0.044);
      ctx.restore();
    }
    ctx.restore();
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 30000; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,248,230,${rand() * 0.16})` : `rgba(70,50,28,${rand() * 0.16})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1 + rand() * 2);
  }
  ctx.setTransform(k, 0, 0, k, C, C);

  const lo = 2.55;
  const hi = L - 1.2;
  const len = hi - lo;
  const mid = (lo + hi) / 2;
  const blur = 0.025 * k;
  for (let seat = 0; seat < 4; seat++) {
    [1, -1].forEach((side) => {
      const kind = DEFUSE_DISHES[side > 0 ? seat : (seat + 3) % 4];
      if (kind === 'spawn') return;
      const x = side * 1.05;
      const ly = mid - Math.min(0.7, len * 0.21);
      const ay = mid + Math.min(0.6, len * 0.28);
      ctx.save();
      ctx.rotate((-seat * Math.PI) / 2);
      sprayText(ctx, kind, x, ly, len > 3 ? 1.0 : 0.9, SITE_PAINT, rand, { blur, maxW: 0.95 });
      sprayArrow(ctx, x, ay, Math.atan2(baseCenter[0] - ay, side * baseCenter[1] - x), 0.8, SITE_PAINT, blur);
      ctx.restore();
    });
  }
  return canvas;
}

function plantedBomb(ctx, glow, x, y, scale) {
  [ctx, glow].forEach((g, i) => {
    g.save();
    g.translate(x, y);
    g.rotate(0.25);
    g.scale(scale, scale);
    if (i) {
      const halo = g.createRadialGradient(0.18, -0.03, 0, 0.18, -0.03, 0.12);
      halo.addColorStop(0, 'rgba(255,0,0,1)');
      halo.addColorStop(0.35, 'rgba(255,0,0,0.6)');
      halo.addColorStop(1, 'rgba(255,0,0,0)');
      g.fillStyle = halo;
      g.fillRect(0.04, -0.17, 0.28, 0.28);
      g.restore();
      return;
    }
    g.fillStyle = 'rgba(30,20,10,0.4)';
    roundRectPath(g, -0.3, -0.17, 0.34, 0.25, 0.05);
    g.fill();
    [-0.13, 0, 0.13].forEach((sy) => {
      g.fillStyle = '#c2b184';
      roundRectPath(g, -0.32, sy - 0.065, 0.32, sy + 0.065, 0.05);
      g.fill();
      g.strokeStyle = '#6e6140';
      g.lineWidth = 0.012;
      g.stroke();
    });
    g.fillStyle = '#262624';
    [-0.2, 0.22].forEach((tx) => g.fillRect(tx - 0.035, -0.21, 0.07, 0.42));
    g.fillStyle = '#1b1c1a';
    roundRectPath(g, -0.13, -0.12, 0.12, 0.08, 0.02);
    g.fill();
    g.fillStyle = '#2a0b08';
    g.fillRect(-0.1, -0.09, 0.19, 0.05);
    g.fillStyle = '#8a8676';
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) g.fillRect(-0.1 + c * 0.05, -0.02 + r * 0.045, 0.035, 0.03);
    g.fillStyle = '#5a0c08';
    g.beginPath();
    g.arc(0.18, -0.03, 0.035, 0, TAU);
    g.fill();
    g.strokeStyle = '#c42a22';
    g.lineWidth = 0.02;
    g.beginPath();
    g.moveTo(-0.32, 0.08);
    g.bezierCurveTo(-0.5, 0.24, -0.2, 0.42, -0.02, 0.19);
    g.stroke();
    g.restore();
  });
}

// One canvas per seat tray, drawn in seat 0's frame and turned to match how that seat's base holes are rotated
function defuseDishes(layout) {
  const S = 512;
  const { dishR } = layout.spec;
  const R = 0.5 / (dishR + 0.1);
  const k = R * S;
  const C = S / 2;
  const trays = DEFUSE_DISHES.map((kind, seat) => {
    const [base, b] = makeCanvas(S, S);
    const [glow, g] = makeCanvas(S, S);
    const rand = seeded(91 + seat * 13);
    const spawn = kind === 'spawn';
    b.fillStyle = spawn ? '#a99a7c' : '#c9b38a';
    b.fillRect(0, 0, S, S);
    for (let i = 0; i < 14; i++) softBlob(b, rand() * S, rand() * S, (0.4 + rand() * 0.9) * k, i % 2 ? '#b49f78' : '#d8c59d', 0.35);
    for (let i = 0; i < 2500; i++) {
      b.fillStyle = rand() > 0.5 ? `rgba(255,248,230,${rand() * 0.14})` : `rgba(70,50,28,${rand() * 0.14})`;
      b.fillRect(rand() * S, rand() * S, 1 + rand(), 1 + rand());
    }
    g.fillStyle = '#000';
    g.fillRect(0, 0, S, S);
    [b, g].forEach((ctx) => {
      ctx.setTransform(k, 0, 0, k, C, C);
      ctx.rotate((-seat * Math.PI) / 2);
    });
    b.strokeStyle = 'rgba(84,62,36,0.4)';
    b.lineWidth = 0.025;
    b.beginPath();
    b.arc(0, 0, dishR * 0.55, 0, TAU);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      b.moveTo(Math.cos(a) * dishR * 0.55, Math.sin(a) * dishR * 0.55);
      b.lineTo(Math.cos(a) * dishR, Math.sin(a) * dishR);
    }
    b.stroke();
    if (spawn) {
      b.save();
      b.beginPath();
      b.arc(0, 0, dishR - 0.32, 0, TAU);
      b.arc(0, 0, dishR - 0.6, 0, TAU, true);
      b.clip();
      b.rotate(Math.PI / 4);
      b.fillStyle = '#e1b326';
      b.fillRect(-dishR, -dishR, dishR * 2, dishR * 2);
      b.fillStyle = '#1d1a16';
      for (let x = -dishR * 1.5; x < dishR * 1.5; x += 0.3) b.fillRect(x, -dishR, 0.14, dishR * 2);
      b.restore();
    } else {
      b.save();
      b.globalAlpha = 0.75;
      b.strokeStyle = SITE_PAINT;
      b.lineWidth = 0.06;
      b.setLineDash([0.22, 0.12]);
      b.beginPath();
      b.arc(0, 0, dishR - 0.45, 0, TAU);
      b.stroke();
      b.restore();
      if (kind === 'A') plantedBomb(b, g, dishR * 0.6, 0.02, dishR / 2.2);
    }
    return [base, glow];
  });
  return [trays.map((t) => t[0]), trays.map((t) => t[1]), R];
}

function sandFeltCanvas() {
  const S = 512;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(608);
  ctx.fillStyle = '#7b6546';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 24; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 40 + rand() * 120;
    const color = ['#88714f', '#6c573c', '#937e5b'][i % 3];
    [-S, 0, S].forEach((dx) => [-S, 0, S].forEach((dy) => softBlob(ctx, x + dx, y + dy, r, color, 0.35)));
  }
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(220,200,160,${rand() * 0.3})` : `rgba(40,28,15,${rand() * 0.3})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1 + rand() * 2);
  }
  for (let i = 0; i < 12; i++) {
    ctx.save();
    ctx.translate(20 + rand() * (S - 40), 20 + rand() * (S - 40));
    ctx.rotate(rand() * TAU);
    const g = ctx.createLinearGradient(0, -1.5, 0, 1.5);
    g.addColorStop(0, '#f2d27a');
    g.addColorStop(1, '#8a6420');
    ctx.fillStyle = g;
    ctx.fillRect(-4, -1.5, 8, 3);
    ctx.fillStyle = '#5a4214';
    ctx.fillRect(3, -1.5, 1.2, 3);
    ctx.restore();
  }
  return canvas;
}

const DEFUSE_SHADER = `{
  // side walls land on the A/B paint band, so shift them onto the clean centerline
  if (vSkinTop < 0.99) diffuseColor.rgb = diffuse * texture2D(map, vMapUv - vec2(0.0, 0.8 * ${BOARD_R})).rgb;
}`;

// The planted charge on A beeps faster and faster, then starts over
const DEFUSE_DISH_SHADER = `{
  float led = texture2D(emissiveMap, vEmissiveMapUv).r;
  float s = mod(uSkinTime, 10.0);
  float on = step(fract(s + 0.2 * s * s), 0.16);
  float top = smoothstep(0.6, 0.95, vSkinTop);
  totalEmissiveRadiance = vec3(1.0, 0.1, 0.05) * led * (0.08 + on * 3.0) * top;
}`;

// Red gingham that tiles clean: crossed bands go near-solid like the real weave
export function ginghamCanvas() {
  const S = 512;
  const band = 64;
  const [canvas, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#fbf5ea';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = 'rgba(204,30,42,0.56)';
  for (let i = 0; i < S; i += band * 2) {
    ctx.fillRect(i, 0, band, S);
    ctx.fillRect(0, i, S, band);
  }
  for (let i = 0; i < S; i += 4) {
    ctx.fillStyle = 'rgba(70,10,10,0.05)';
    ctx.fillRect(i, 0, 1, S);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, i + 2, S, 1);
  }
  const rand = seeded(88);
  for (let i = 0; i < 7000; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${rand() * 0.12})` : `rgba(110,20,20,${rand() * 0.08})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1);
  }
  return canvas;
}

function grassCanvas() {
  const S = 512;
  const [canvas, ctx] = makeCanvas(S, S);
  const rand = seeded(733);
  ctx.fillStyle = '#4a7a33';
  ctx.fillRect(0, 0, S, S);
  const wrapped = (fn) => [-S, 0, S].forEach((dx) => [-S, 0, S].forEach((dy) => fn(dx, dy)));
  for (let i = 0; i < 26; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 40 + rand() * 110;
    wrapped((dx, dy) => softBlob(ctx, x + dx, y + dy, r, i % 2 ? '#5c9140' : '#3a632a', 0.45));
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 5200; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const len = 3 + rand() * 7;
    const lean = (rand() - 0.5) * 4;
    ctx.strokeStyle = rand() > 0.45 ? `rgba(160,215,110,${0.15 + rand() * 0.3})` : `rgba(20,45,12,${0.15 + rand() * 0.3})`;
    ctx.lineWidth = 0.8 + rand();
    wrapped((dx, dy) => {
      ctx.beginPath();
      ctx.moveTo(x + dx, y + dy);
      ctx.lineTo(x + dx + lean, y + dy - len);
      ctx.stroke();
    });
  }
  for (let i = 0; i < 18; i++) {
    const x = rand() * S;
    const y = rand() * S;
    wrapped((dx, dy) => {
      ctx.fillStyle = 'rgba(255,255,250,0.9)';
      for (let p = 0; p < 6; p++) {
        ctx.beginPath();
        ctx.arc(x + dx + Math.cos((p * TAU) / 6) * 2.6, y + dy + Math.sin((p * TAU) / 6) * 2.6, 1.8, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = '#f2c230';
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, 1.7, 0, TAU);
      ctx.fill();
    });
  }
  return canvas;
}

// Wicker weave for the base trays and the hamper: little picnic baskets
export function basketCanvas(cell = 32) {
  const S = 512;
  const [canvas, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#7a5226';
  ctx.fillRect(0, 0, S, S);
  const step = cell / 5;
  for (let r = 0; r < S / cell; r++) {
    for (let c = 0; c < S / cell; c++) {
      const over = (r + c) % 2 === 0;
      const x = c * cell;
      const y = r * cell;
      const g = over ? ctx.createLinearGradient(x, y, x, y + cell) : ctx.createLinearGradient(x, y, x + cell, y);
      g.addColorStop(0, '#9a6a34');
      g.addColorStop(0.5, '#d9b06e');
      g.addColorStop(1, '#86592a');
      ctx.fillStyle = g;
      ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      ctx.strokeStyle = 'rgba(50,30,10,0.6)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
      ctx.strokeStyle = 'rgba(90,55,20,0.25)';
      ctx.lineWidth = 1;
      for (let k = 1; k < 5; k++) {
        ctx.beginPath();
        if (over) {
          ctx.moveTo(x + 2, y + k * step);
          ctx.lineTo(x + cell - 2, y + k * step);
        } else {
          ctx.moveTo(x + k * step, y + 2);
          ctx.lineTo(x + k * step, y + cell - 2);
        }
        ctx.stroke();
      }
    }
  }
  return canvas;
}

// The serving board everyone actually used: knife scars, wine rings, crumbs, and a sign the ants ignored
function routeBoardCanvas(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const C = S / 2;
  const [canvas, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#6ca65b';
  ctx.fillRect(0, 0, S, S);
  const rand = seeded(151);
  for (let y = 0; y < S; y += 32) for (let x = 0; x < S; x += 32) {
    ctx.fillStyle = (x + y) % 64 ? '#70ad60' : '#78b567';
    ctx.fillRect(x + 1, y + 1, 30, 30);
  }
  for (let i = 0; i < 7000; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(31,88,53,0.15)' : 'rgba(221,242,158,0.18)';
    ctx.fillRect(rand() * S, rand() * S, 2, 2 + rand() * 4);
  }
  const { halfWidth: W, halfLength: L } = layout.spec;
  ctx.setTransform(k, 0, 0, k, C, C);
  ctx.lineJoin = 'round';
  [['#355c40', 0.16], ['#c9d889', 0.055]].forEach(([color, width]) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    roundedCross(W - 0.55, L - 0.55, 0.5).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  });
  ctx.lineCap = 'round';
  [['#4e7045', 1.48], ['#b59760', 1.3], ['#e9d49c', 1.12]].forEach(([color, width]) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    layout.RING.forEach(([r, c], i) => i ? ctx.lineTo(c, r) : ctx.moveTo(c, r));
    ctx.closePath();
    ctx.stroke();
  });
  for (let i = 0; i < 450; i++) {
    const [r, c] = layout.RING[(rand() * layout.RING.length) | 0];
    ctx.fillStyle = rand() > 0.5 ? '#c9b681' : '#f5e4b3';
    ctx.fillRect(c + (rand() - 0.5) * 1.05, r + (rand() - 0.5) * 1.05, 0.035, 0.025);
  }
  for (let i = 0; i < 260; i++) {
    const t = rand();
    const long = rand() < 0.5;
    const x = (rand() - 0.5) * 2 * (long ? W * 0.55 : L);
    const y = (rand() - 0.5) * 2 * (long ? L : W * 0.55);
    const [px, py] = t < 0.5 ? [x, y] : [y, x];
    const blades = 4 + ((rand() * 4) | 0);
    for (let b = 0; b < blades; b++) {
      const bx = px + (b - blades / 2) * 0.05;
      if (layout.RING.some(([r, c]) => Math.hypot(px - c, py - r) < 0.78)) continue;
      ctx.fillStyle = b % 2 ? '#3a774a' : '#4d8c4b';
      ctx.beginPath();
      ctx.moveTo(bx - 0.03, py + 0.1);
      ctx.quadraticCurveTo(bx + 0.02, py - 0.05, bx + (rand() - 0.5) * 0.12, py - 0.2);
      ctx.quadraticCurveTo(bx + 0.02, py, bx + 0.03, py + 0.1);
      ctx.fill();
    }
    if (i % 4 === 0) {
      ctx.fillStyle = ['#fff3ba', '#f4ced4', '#d9e99d'][i % 3];
      ctx.beginPath();
      ctx.arc(px, py - 0.15, 0.055, 0, TAU);
      ctx.fill();
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

function routeTrayCanvas(seat) {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#ede5cd';
  ctx.fillRect(0, 0, 512, 512);
  ctx.translate(256, 256);
  ctx.rotate((-seat * Math.PI) / 2);
  ctx.translate(-256, -256);
  ctx.fillStyle = mix(SEAT_COLORS[seat].main, '#ede5cd', 0.22);
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = '#253c35';
  ctx.fillRect(0, 244, 512, 24);
  ctx.strokeStyle = '#d2b274';
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(256, 256, 238, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = '#253c35';
  ctx.beginPath();
  ctx.arc(256, 256, 70, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#f8f1da';
  ctx.beginPath();
  ctx.arc(256, 256, 48, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#b7c88c';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(256, 256, 35, 0, TAU);
  ctx.stroke();
  return canvas;
}

const ROUTE_SHADER = `{
  float grass = smoothstep(0.04, 0.14, diffuseColor.g - diffuseColor.r) * step(0.5, vSkinTop);
  float wind = sin(vSkinPos.x * 0.9 + vSkinPos.z * 0.6 - uSkinTime * 1.7) * sin(vSkinPos.x * 0.37 - vSkinPos.z * 0.51 - uSkinTime * 0.6);
  diffuseColor.rgb *= 1.0 + grass * (0.14 * wind + 0.04);
  totalEmissiveRadiance += diffuseColor.rgb * grass * max(wind, 0.0) * 0.035;
}`;

function picnicBoardCanvas(layout) {
  const S = 1024;
  const k = BOARD_R * S;
  const C = S / 2;
  const [canvas, ctx] = makeCanvas(S, S);
  ctx.drawImage(makeWoodCanvas({ base: '#d8ac6c', grain: '120,70,25', seed: 311, size: S }), 0, 0);
  const { halfWidth: W, halfLength: L } = layout.spec;
  ctx.setTransform(k, 0, 0, k, C, C);
  ctx.lineCap = 'round';
  [[W - 0.34, L - 0.34, 'rgba(96,58,22,0.55)', 0.09], [W - 0.44, L - 0.44, 'rgba(255,220,160,0.22)', 0.03]].forEach(([w, l, stroke, width]) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.beginPath();
    roundedCross(w, l, 0.42).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  });
  const rand = seeded(97);
  for (let n = 0; n < 16; n++) {
    const cx = (rand() - 0.5) * 2 * L * 0.8;
    const cy = (rand() - 0.5) * 2 * W;
    const [x0, y0] = n % 2 ? [cy, cx] : [cx, cy];
    const a = rand() * Math.PI;
    for (let i = 0; i < 3 + rand() * 4; i++) {
      const len = 0.5 + rand() * 1.4;
      const ox = x0 + (rand() - 0.5) * 0.5;
      const oy = y0 + (rand() - 0.5) * 0.5;
      const aa = a + (rand() - 0.5) * 0.25;
      const [dx, dy] = [Math.cos(aa) * len, Math.sin(aa) * len];
      ctx.lineWidth = 0.018;
      ctx.strokeStyle = 'rgba(95,55,20,0.4)';
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + dx, oy + dy);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,235,195,0.35)';
      ctx.beginPath();
      ctx.moveTo(ox + 0.02, oy + 0.02);
      ctx.lineTo(ox + dx + 0.02, oy + dy + 0.02);
      ctx.stroke();
    }
  }
  [[1.05, 3.15 - L, 0.42], [3.35 - L, 1.05, 0.4], [-1.05, 1.7 - L, 0.36]].forEach(([x, y, r]) => {
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = `rgba(110,20,45,${0.32 - i * 0.08})`;
      ctx.lineWidth = 0.05 - i * 0.012;
      ctx.beginPath();
      const a0 = rand() * TAU;
      ctx.arc(x + i * 0.03, y - i * 0.02, r - i * 0.015, a0, a0 + TAU * (0.65 + rand() * 0.3));
      ctx.stroke();
    }
    softBlob(ctx, x + r * 0.7, y + r * 0.5, 0.12, 'rgb(110,20,45)', 0.25);
  });
  ctx.save();
  ctx.translate(-1.05, (L + 0.65) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.scale(0.01, 0.01);
  ctx.font = `700 ${Math.min(62, (L - 3.35) * 20)}px Fredoka, "Arial Rounded MT Bold", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,230,190,0.35)';
  ctx.fillText('NO ANTS', 2.5, 3);
  ctx.fillStyle = 'rgba(90,48,16,0.72)';
  ctx.fillText('NO ANTS', 0, 0);
  ctx.restore();
  for (let i = 0; i < 260; i++) {
    const x = (rand() - 0.5) * 2 * L;
    const y = (rand() - 0.5) * 2 * L;
    ctx.fillStyle = rand() > 0.5 ? `rgba(130,80,30,${0.4 + rand() * 0.4})` : `rgba(240,212,150,${0.5 + rand() * 0.4})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.015 + rand() * 0.035, 0, TAU);
    ctx.fill();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

// Red hem with white stitching, and the creases from living folded in a hamper all winter
const PICNIC_BLANKET_SHADER = `{
  vec2 p = vSkinPos.xz;
  float r = uExtent * 0.22;
  vec2 q = abs(p) - vec2(uExtent - r);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.06, 0.08), smoothstep(-0.66, -0.62, d));
  vec2 a = abs(p);
  float along = a.x > a.y ? p.y : p.x;
  float stitch = (1.0 - smoothstep(0.02, 0.04, abs(d + 0.82))) * step(0.45, fract(along * 2.6));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.98, 0.95, 0.88), stitch * 0.95);
  float crease = 0.0;
  float shine = 0.0;
  for (int i = -1; i <= 1; i++) {
    float c = float(i) * uExtent * 0.5;
    crease += exp(-abs(p.x - c) * 6.0) + exp(-abs(p.y - c) * 6.0);
    shine += exp(-abs(p.x - c - 0.22) * 10.0) + exp(-abs(p.y - c - 0.22) * 10.0);
  }
  diffuseColor.rgb *= 1.0 - 0.12 * min(crease, 1.5) + 0.05 * min(shine, 1.0);
}`;

const LUCKY_SHADER = `{
  vec2 p = vSkinPos.xz;
  float t = uSkinTime;
  float top = smoothstep(0.6, 0.95, vSkinTop);
  if (vSkinTop < 0.95) diffuseColor.rgb = texture2D(uSide, vec2((vSkinPos.x + vSkinPos.z) / 16.0, 1.0 + vSkinPos.y / 0.66)).rgb;
  float gold = smoothstep(0.06, 0.22, diffuseColor.r - diffuseColor.g) * step(0.3, diffuseColor.r);
  float r = length(p);
  float ang = atan(p.y, p.x);
  float h = fract(sin(dot(floor(p * 9.0), vec2(127.1, 311.7))) * 43758.5);
  float twinkle = pow(max(sin(t * 2.5 + h * 6.2831), 0.0), 18.0) * step(0.9, h);
  float a = pow(max(sin(r * 2.2 - t * 2.4), 0.0), 8.0) * 0.9 + pow(max(cos(ang - t * 0.7), 0.0), 20.0) * 0.7;
  float sideGlint = (1.0 - top) * pow(max(sin((vSkinPos.x + vSkinPos.z) * 0.8 - t * 1.5), 0.0), 10.0);
  vec3 goldC = vec3(1.0, 0.78, 0.3);
  totalEmissiveRadiance += goldC * (top * (gold * (a + twinkle) * 0.9 + twinkle * 0.3) + gold * sideGlint * 0.6);
}`;

const WATER_DAMAGE_SHADER = `{
  vec2 p = vSkinPos.xz;
  for (int i = 0; i < 4; i++) {
    vec2 d = p - uLeakPoints[i];
    float dist = length(d);
    float puddle = 1.0 - smoothstep(0.36, 0.72, dist);
    float edge = 1.0 - smoothstep(0.012, 0.045, abs(dist - 0.43));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.07, 0.05), puddle * 0.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.13, 0.08), edge * 0.45);
    roughnessFactor = mix(roughnessFactor, 0.14, puddle * 0.92);
  }
}`;

const SWEATER_DEER = ['....#.#....', '.....###...', '....####N..', '.######....', '#######....', '.#...#.....', '.#...#.....'];
const SWEATER_STAG = ['..#...#..', '.###.###.', '...#.#...', '...###...', '..#####..', '...#N#...', '....#....'];

function sweaterBoard(layout, { body, motif, trim, deer, ribs }) {
  const { canvas, ctx, S, W, L } = boardSpace(layout, 2048);
  const k = BOARD_R * S;
  const cols = Math.round(S / (k * 0.22));
  const rows = Math.round(S / (k * 0.32));
  const inCross = (x, z, w, l) => (Math.abs(x) <= w && Math.abs(z) <= l) || (Math.abs(z) <= w && Math.abs(x) <= l);
  const colorAt = (col, row) => {
    const x = ((col + 0.5) * S / cols - S / 2) / k;
    const z = ((row + 0.5) * S / rows - S / 2) / k;
    if (inCross(x, z, W, L) && !inCross(x, z, W - 0.28, L - 0.28)) return trim;
    return ribs[col % ribs.length];
  };
  ctx.fillStyle = mix(body, '#000000', 0.35);
  ctx.fillRect(0, 0, S, S);
  knitStitches(ctx, { w: S, h: S, cols, rows, colorAt, fuzz: 1500, seed: 1225, hi: 0.075 });
  const [glow, g] = makeCanvas(S, S);
  g.fillStyle = '#000000';
  g.fillRect(0, 0, S, S);
  const cell = k * 0.18;
  for (let side = 0; side < 4; side++) {
    for (const target of [ctx, g]) {
      target.save();
      target.translate(S / 2, S / 2);
      target.rotate(side * Math.PI / 2);
      target.translate(-deer[0].length * cell / 2, k * 0.92);
    }
    deer.forEach((line, row) => [...line].forEach((mark, col) => {
      const x = (col + 0.5) * cell, y = (row + 0.5) * cell;
      if (mark === '#') {
        ctx.strokeStyle = motif;
        ctx.lineWidth = cell * 0.36;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x - cell * 0.35, y - cell * 0.28);
        ctx.lineTo(x, y + cell * 0.27);
        ctx.lineTo(x + cell * 0.35, y - cell * 0.28);
        ctx.stroke();
      } else if (mark === 'N') {
        for (const [target, color] of [[ctx, '#b92925'], [g, '#ff0000']]) {
          target.fillStyle = color;
          target.beginPath();
          target.arc(x, y, cell * 0.56, 0, TAU);
          target.fill();
        }
      }
    }));
    ctx.restore();
    g.restore();

    const arm = [[W, W], [W, L], [-W, L], [-W, W]].map(([x, z]) => [(x - Math.sign(x) * 0.2) * k, (z - 0.2) * k]);
    for (const target of [ctx, g]) {
      target.save();
      target.translate(S / 2, S / 2);
      target.rotate(side * Math.PI / 2);
    }
    ctx.strokeStyle = '#26372a';
    ctx.lineWidth = k * 0.032;
    ctx.beginPath();
    arm.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
    for (let i = 1; i < arm.length; i++) {
      const [x0, y0] = arm[i - 1], [x1, y1] = arm[i];
      const count = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / (k * 0.62)));
      for (let j = 0; j < count; j++) {
        const p = (j + 0.5) / count;
        const x = THREE.MathUtils.lerp(x0, x1, p), y = THREE.MathUtils.lerp(y0, y1, p);
        const phase = Math.round(((side + (i - 1 + p) / 3) / 4) * 255);
        for (const [target, color] of [[ctx, '#9d6240'], [g, `rgb(0,255,${phase})`]]) {
          target.fillStyle = color;
          target.beginPath();
          target.ellipse(x, y, k * 0.074, k * 0.096, i % 2 ? Math.PI / 2 : 0, 0, TAU);
          target.fill();
        }
      }
    }
    ctx.restore();
    g.restore();
  }
  return [canvas, glow];
}

function sweaterDish(layout, { trim, dish }) {
  const S = 1024;
  const { dishR } = layout.spec;
  const R = 0.5 / (dishR + 0.1);
  const k = R * S;
  const cols = Math.round(S / (k * 0.22));
  const [canvas, ctx] = makeCanvas(S, S);
  const recess = mix(dish, '#000000', 0.25);
  ctx.fillStyle = mix(dish, '#000000', 0.5);
  ctx.fillRect(0, 0, S, S);
  knitStitches(ctx, { w: S, h: S, cols, rows: cols, seed: 77, fuzz: 2500, hi: 0.1, colorAt: (col, row) => {
    const d = Math.hypot(((col + 0.5) * S) / cols - S / 2, ((row + 0.5) * S) / cols - S / 2) / k;
    if (d > dishR - 0.3) return trim;
    return col % 3 === 2 ? recess : dish;
  } });
  return [canvas, R];
}

function uglySweater(layout, body, dish, trim, motif, deer, dark) {
  const [canvas, glowCanvas] = sweaterBoard(layout, { body, trim, motif, deer, ribs: [body, body, dark] });
  const [dishCanvas, dishRepeat] = sweaterDish(layout, { trim, dish });
  return {
    canvas, glowCanvas, glowData: true, repeat: BOARD_R, roughness: 0.96,
    params: { sheen: 0.45, sheenRoughness: 0.8, sheenColor: new THREE.Color('#ddb3a5') },
    dishCanvas, dishRepeat, dish, felt: '#3b2a22', cup: '#311916', side: dark, core: '#672831',
    accent: { color: trim, metalness: 0, roughness: 0.96 },
    shader: `{
      vec3 stitch = texture2D(emissiveMap, vEmissiveMapUv).rgb;
      float phase = stitch.b / max(stitch.g, 0.001);
      float chase = pow(0.5 + 0.5 * cos((phase * 4.0 - uSkinTime * 0.64) * 6.283185), 6.0);
      float blink = smoothstep(0.27, 0.62, cos(uSkinTime * 2.6 + atan(vSkinPos.z, vSkinPos.x)));
      vec3 bulb = mix(vec3(1.0, 0.27, 0.045), vec3(0.12, 0.64, 0.27), step(0.0, sin(phase * 113.0)));
      totalEmissiveRadiance = stitch.r * vec3(1.0, 0.045, 0.02) * (0.08 + blink * 1.2)
        + stitch.g * bulb * (0.14 + chase * 1.75);
    }`,
  };
}

const SPECIAL_BOARDS = {
  wellspring: wellBoard,
  blitz: blitzBoard,
  // An oak deck with a log rim, stump trays with bark sides, and a crafting table in the middle.
  // Outer walls get bark; hole walls carry the planks down into the divots
  minecraft: (layout) => {
    const [stump, dishRepeat] = stumpCanvas(layout.spec.dishR);
    const woods = { uBark: { value: pixelMips(finish(blockCanvas('logSide', 811))) }, uPlank: { value: pixelMips(finish(blockCanvas('planks', 702))) } };
    const cupMap = pixelMips(finish(blockCanvas('planks', 705)));
    const { halfWidth: W, halfLength: L, dishR } = layout.spec;
    const walls = (rim) => `{
      if (vSkinTop < 0.95) {
        float along = vSkinPos.x + vSkinPos.z;
        diffuseColor.rgb = ${rim} > -0.33
          ? texture2D(uBark, vec2(vSkinPos.y * 1.4, along)).rgb
          : texture2D(uPlank, vec2(along, vSkinPos.y)).rgb * mix(0.62, 0.9, clamp(1.0 + vSkinPos.y / 0.2, 0.0, 1.0));
      }
    }`;
    return {
      canvas: firstNightCanvas(layout), repeat: BOARD_R, pixel: true, roughness: 0.94,
      dishCanvas: stump, dishRepeat,
      dish: '#9c7742', feltCanvas: grassFieldCanvas(), cup: '#ffffff', cupMap,
      accent: { color: '#85877f', metalness: 0, roughness: 0.95 },
      shaderCommon: 'uniform sampler2D uBark;\nuniform sampler2D uPlank;',
      uniforms: woods,
      dishUniforms: woods,
      shader: walls(`min(max(abs(vSkinPos.x) - ${W.toFixed(2)}, abs(vSkinPos.z) - ${L.toFixed(2)}), max(abs(vSkinPos.x) - ${L.toFixed(2)}, abs(vSkinPos.z) - ${W.toFixed(2)}))`),
      dishShader: walls(`(length(vSkinPos.xz) - ${dishR.toFixed(2)})`),
    };
  },
  defuse: (layout) => {
    const [dishCanvases, dishGlowCanvases, dishRepeat] = defuseDishes(layout);
    return {
      canvas: defuseBoard(layout), repeat: BOARD_R, roughness: 0.82,
      dishCanvases, dishGlowCanvases, dishRepeat,
      dish: '#c9b38a', feltCanvas: sandFeltCanvas(), cup: '#3a2c1c',
      accent: { color: '#c99a45', metalness: 0.9, roughness: 0.35 },
      shaderCommon: SKIN_NOISE_GLSL,
      shader: DEFUSE_SHADER,
      dishShader: DEFUSE_DISH_SHADER,
    };
  },
  christmas: (layout) => uglySweater(layout, '#962c38', '#354b38', '#b9655e', '#f6d8a3', SWEATER_DEER, '#671e2d'),
  'christmas-fir': (layout) => uglySweater(layout, '#2b5d50', '#344442', '#527e68', '#f6d5a5', SWEATER_STAG, '#193d38'),
  halloween: (layout) => {
    const [base, data] = velvetBoard(layout);
    const [dishBase, dishGlow, dishRepeat] = ouijaDish(layout);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const emberDim = new THREE.Color('#7a3410');
    const emberBright = new THREE.Color('#ffb347');
    return {
      canvas: base, glowCanvas: data, glowData: true, repeat: BOARD_R, roughness: 0.9, params: { sheen: 1, sheenRoughness: 0.45, sheenColor: new THREE.Color('#a766e0') },
      dishCanvas: dishBase, dishGlowCanvas: dishGlow, dishGlowData: true, dishRepeat,
      dish: '#1b0b2c', feltCanvas: velvetFeltCanvas(), cup: '#0b0414', core: '#7a3410',
      accent: { color: '#d6a84e', metalness: 0.9, roughness: 0.3, emissive: '#ff9a3c', emissiveIntensity: 0.1 },
      shaderCommon: SKIN_NOISE_GLSL,
      shader: VELVET_SHADER,
      dishShader: ouijaDishShader(dishRepeat),
      animate: (mats, t) => {
        const time = still?.matches ? 0 : t;
        const flame = 0.5 + 0.5 * Math.sin(time * 7.3) * Math.sin(time * 2.9);
        mats.core.color.lerpColors(emberDim, emberBright, flame);
        mats.brass.emissiveIntensity = 0.1 + 0.08 * flame;
      },
    };
  },
  arcade: (layout) => {
    const [base, data] = arcadeBoard(layout);
    const [dishBase, dishGlow, dishRepeat] = arcadeDish(layout);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const cores = ['#2fe6ff', '#ff4fd8', '#ffe94d', '#8a6bff'].map((c) => new THREE.Color(c));
    return {
      canvas: base, glowCanvas: data, glowData: true, repeat: BOARD_R, pixel: true, roughness: 0.55, clearcoat: 0.35,
      dishCanvas: dishBase, dishGlowCanvas: dishGlow, dishRepeat,
      dish: '#1d0a45', feltCanvas: arcadeCarpetCanvas(), cup: '#07021a', core: '#2fe6ff',
      accent: { color: '#2fe6ff', emissive: '#2fe6ff', emissiveIntensity: 0.9, metalness: 0.3, roughness: 0.4 },
      shaderCommon: ARCADE_GLSL + ARCADE_PAL_GLSL,
      shader: ARCADE_BOARD_SHADER,
      dishShader: arcadeDishShader(dishRepeat, layout.spec.dishR),
      post: true,
      animate: (mats, t) => mats.core.color.copy(cores[Math.floor((still?.matches ? 0 : t) * 2) % 4]),
    };
  },
  bamboo: () => ({ canvas: bambooCanvas(), repeat: 0.07, roughness: 0.45, dish: '#a8984c', felt: '#23443a', cup: '#3d3212' }),
  azulejo: () => ({ canvas: azulejoCanvas(), repeat: 1 / 8, offset: 9 / 16, roughness: 0.38, clearcoat: 0.35, dish: '#2a63b8', felt: '#102a4a', cup: '#0e2046' }),
  basalt: () => ({ canvas: stoneCanvas({ base: '#2c2b2d', vein: '#4a4648', count: 6, seed: 9, dots: 900 }), repeat: 0.06, roughness: 0.92, dish: '#3a3638', felt: '#2b1d17', cup: '#0e0d0e' }),
  stone: () => ({ canvas: stoneCanvas({ base: '#c6bfb1', vein: '#7d7c86', count: 26, seed: 21 }), repeat: 0.05, roughness: 0.38, clearcoat: 0.26, dish: '#ada697', felt: '#233139', cup: '#45454b' }),
  lacquer: () => ({ color: '#121014', roughness: 0.12, clearcoat: 1, dish: '#1b1719', felt: '#4a0f16', cup: '#050405', accent: { color: '#ffcf5a', metalness: 1, roughness: 0.18 } }),
  neon: () => {
    const [base, glow] = neonCanvases();
    return { canvas: base, glowCanvas: glow, repeat: 0.06, roughness: 0.35, dish: '#1a0f33', felt: '#07061a', cup: '#05030c', accent: { color: '#2fe6ff', emissive: '#2fe6ff', emissiveIntensity: 1.4, roughness: 0.3 } };
  },
  cardboard: (layout) => ({ canvas: cardboardCanvas(layout), repeat: BOARD_R, roughness: 0.92, dish: '#b38a55', felt: '#5b4128', cup: '#4a3320', side: '#a37b48', accent: { color: '#d4b07a', metalness: 0, roughness: 0.85 } }),
  glass: (layout) => {
    const [base, glow] = glassCanvases(layout);
    const dishes = glassDishes(layout);
    return {
      canvas: base, glowCanvas: glow, glowIntensity: 0.9, repeat: BOARD_R, roughness: 0.22, clearcoat: 0.4, params: { specularIntensity: 0.25, clearcoatRoughness: 0.3 },
      dishCanvases: dishes.map((d) => d[0]), dishGlowCanvases: dishes.map((d) => d[1]), dishRepeat: dishes[0][2],
      dish: '#2a2a30', felt: '#20242c', cup: '#141418', side: '#2a2a30',
      accent: { color: '#8a8d93', metalness: 0.9, roughness: 0.35 },
    };
  },
  cork: () => ({ canvas: corkCanvas(), repeat: 0.08, roughness: 0.85, dish: '#a8834f', felt: '#2b4a3a', cup: '#4a3418' }),
  slate: () => ({ canvas: stoneCanvas({ base: '#3a3f47', vein: '#7d8794', count: 12, seed: 33, dots: 300 }), repeat: 0.06, roughness: 0.9, dish: '#2e333a', felt: '#1f2a24', cup: '#15181c', accent: { color: '#e8edf2', metalness: 0.2, roughness: 0.6 } }),
  terrazzo: () => ({ canvas: terrazzoCanvas(), repeat: 0.07, roughness: 0.48, clearcoat: 0.16, dish: '#2b2e32', felt: '#2b3a44', cup: '#141618', accent: { color: '#d9d4ca', metalness: 0.3, roughness: 0.4 } }),
  ocean: () => {
    const [base, glow] = oceanCanvases();
    return { canvas: base, glowCanvas: glow, glowIntensity: 0.55, repeat: 0.05, roughness: 0.08, clearcoat: 1, dish: '#0b3d6b', felt: '#061c33', cup: '#031424', accent: { color: '#8fe3ff', emissive: '#3fc1b0', emissiveIntensity: 0.6, metalness: 0.4, roughness: 0.25 } };
  },
  aurora: () => {
    const [base, glow] = auroraCanvases();
    return { canvas: base, glowCanvas: glow, glowIntensity: 1, repeat: 0.05, roughness: 0.25, clearcoat: 0.8, dish: '#0e1233', felt: '#04061a', cup: '#03040f', accent: { color: '#8cf2e2', emissive: '#2fd2a0', emissiveIntensity: 1.1, roughness: 0.3 } };
  },
  pool: (layout) => ({ canvas: poolBoard(layout), repeat: BOARD_R, roughness: 0.3, clearcoat: 0.5, side: '#e4eef0', dish: '#d9e7ea', feltCanvas: deckFeltCanvas(), cup: '#1d5f86', accent: { color: '#dfe6ec', metalness: 1, roughness: 0.2 } }),
  lucky: (layout) => ({
    canvas: decoBoardCanvas(layout), repeat: BOARD_R, roughness: 0.42, clearcoat: 0.6, params: { specularIntensity: 0.35, clearcoatRoughness: 0.35 },
    dish: '#07442a', felt: '#04301a', cup: '#021a0e', core: '#f0b93a',
    accent: { color: '#f0b93a', metalness: 1, roughness: 0.2, emissive: '#c48a1c', emissiveIntensity: 0.2 },
    shaderCommon: 'uniform sampler2D uSide;',
    uniforms: { uSide: { value: finish(decoSideCanvas()) } },
    shader: LUCKY_SHADER,
  }),
  unlucky: (layout) => {
    const { halfWidth: w, halfLength: l } = layout.spec;
    return {
      canvas: waterDamageCanvas(layout), repeat: BOARD_R, roughness: 0.55, clearcoat: 0.5,
      params: { specularIntensity: 0.3, clearcoatRoughness: 0.3 },
      dish: '#6e4b2e', felt: '#37332e', cup: '#22160c', side: '#6a4a2e',
      accent: { color: '#a4a9aa', metalness: 0.82, roughness: 0.36 },
      shaderCommon: 'uniform vec2 uLeakPoints[4];',
      uniforms: { uLeakPoints: { value: [new THREE.Vector2(w * 0.56, l - 1.2), new THREE.Vector2(l - 1.2, -w * 0.56), new THREE.Vector2(-w * 0.56, -l + 1.2), new THREE.Vector2(l + 0.5, w + 0.5)] } },
      shader: WATER_DAMAGE_SHADER,
    };
  },
  dev: (layout) => {
    const [dishCanvas, dishGlowCanvas, dishRepeat] = horizonDish(layout);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    return {
      canvas: horizonCanvas(), glowCanvas: horizonData(layout), glowData: true, repeat: BOARD_R, roughness: 0.45, clearcoat: 0.35,
      dishCanvas, dishGlowCanvas, dishRepeat,
      dish: '#0d0405', feltCanvas: spaceFeltCanvas(), cup: '#0a0203', cupGlow: '#260806', core: '#000000',
      accent: { color: '#d9a55a', emissive: '#ff7a20', emissiveIntensity: 0.3, metalness: 1, roughness: 0.25 },
      shaderCommon: SKIN_NOISE_GLSL,
      shader: HORIZON_SHADER,
      animate: (mats, t) => {
        const time = still?.matches ? 0 : t;
        mats.dish.map.rotation = mats.dish.emissiveMap.rotation = time * 0.035;
        // The photon ring flashes as each gravitational wave leaves the hole
        mats.brass.emissiveIntensity = 0.25 + 1.2 * Math.exp(-(time % 11) * 1.8);
      },
    };
  },
  beta: (layout) => {
    const draft = blueprintCanvases(layout);
    const boardPen = { value: new THREE.Vector3() };
    const dishPen = { value: new THREE.Vector3() };
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    return {
      canvas: draft.paper, glowCanvas: draft.lines, glowData: true, repeat: BOARD_R, roughness: 0.62,
      dishCanvas: draft.dishPaper, dishGlowCanvas: draft.dishLines, dishGlowData: true, dishRepeat: draft.dishRepeat,
      dish: '#16407f', feltCanvas: cuttingMatCanvas(), cup: '#0b1d3f',
      accent: { color: '#aebccb', metalness: 0.85, roughness: 0.38 },
      shaderCommon: 'uniform vec3 uPen;',
      shader: blueprintShader(BOARD_R),
      uniforms: { uPen: boardPen },
      dishShader: blueprintShader(draft.dishRepeat),
      dishUniforms: { uPen: dishPen },
      animate: (mats, t) => penAt(draft.keys, still?.matches ? -1 : (t / PLOT_CYCLE) % 1, { board: boardPen, dish: dishPen }),
    };
  },
  supporter: (layout) => {
    const [base, data] = moonwakeBoard(layout);
    const [dishBase, dishGlow, dishRepeat] = moonDish(layout);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const coreDim = new THREE.Color('#0c3b46');
    const coreBright = new THREE.Color('#bff3e6');
    const side = { value: finish(moonwakeSideCanvas()) };
    return {
      canvas: base, glowCanvas: data, glowData: true, repeat: BOARD_R, roughness: 0.5, params: { specularIntensity: 0.22 },
      dishCanvas: dishBase, dishGlowCanvas: dishGlow, dishRepeat,
      dish: '#174b56', feltCanvas: moonFeltCanvas(), cup: '#061b26', core: '#0c3b46',
      accent: { color: '#6fa89f', metalness: 0.4, roughness: 0.5, emissive: '#5fa89b', emissiveIntensity: 0.12 },
      shaderCommon: `${SKIN_NOISE_GLSL}\nuniform sampler2D uSide;`,
      uniforms: { uSide: side },
      dishUniforms: { uSide: side },
      shader: MOONWAKE_SHADER,
      dishShader: moonDishShader(dishRepeat, layout.spec.dishR),
      animate: (mats, t) => {
        const time = still?.matches ? 0 : t;
        mats.core.color.lerpColors(coreDim, coreBright, 0.5 + 0.5 * Math.sin(time * 0.6));
        mats.brass.emissiveIntensity = 0.14 + 0.08 * Math.sin(time * 0.45);
      },
    };
  },
  wild: (layout) => ({
    canvas: routeBoardCanvas(layout), repeat: BOARD_R, roughness: 0.78,
    dishCanvases: [0, 1, 2, 3].map((seat) => routeTrayCanvas(seat)),
    dishRepeat: 0.5 / (layout.spec.dishR + 0.1),
    dish: '#6b9a60', dishSide: '#e3dac0', feltCanvas: grassCanvas(), cup: '#263c32', core: '#e7bd6a', side: '#506044',
    accent: { color: '#e5c985', metalness: 0.65, roughness: 0.35 },
    shader: ROUTE_SHADER,
  }),
  train: () => ({
    canvas: makeWoodCanvas({ base: '#8c6a48', grain: '60,38,22', seed: 53 }), repeat: 0.055, roughness: 0.7,
    dish: '#6e5136', felt: '#3a3631', cup: '#2a1d12', noTable: true,
    accent: { color: '#9aa0a6', metalness: 0.9, roughness: 0.35 },
  }),
  picnic: (layout) => ({
    canvas: picnicBoardCanvas(layout), repeat: BOARD_R, roughness: 0.5, clearcoat: 0.3,
    dishCanvas: basketCanvas(), dishRepeat: 0.5 / (layout.spec.dishR + 0.1),
    dish: '#8a5f2e', feltCanvas: grassCanvas(), cup: '#33200f', core: '#f0a020',
    accent: { color: '#f1e6c8', metalness: 0.15, roughness: 0.5 },
    blanket: { canvas: ginghamCanvas(), extent: layout.spec.halfLength * 1.72 },
  }),
};

const LAYOUT_BOARDS = new Set(['dev', 'beta', 'supporter', 'arcade', 'halloween', 'christmas', 'christmas-fir', 'defuse', 'picnic', 'minecraft', 'lucky', 'unlucky', 'wild', 'cardboard', 'glass', 'wellspring', 'blitz']);

function patchSkinShader(material, { body, common = '', uniforms = {}, key, post = false }) {
  const time = { value: 0 };
  material.userData.skinTime = time;
  material.userData.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uSkinTime: time });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vSkinTop;\nvarying vec3 vSkinPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinTop = normal.y;\nvSkinPos = transformed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uSkinTime;\nvarying float vSkinTop;\nvarying vec3 vSkinPos;\n${common}`)
      .replace('#include <emissivemap_fragment>', body)
      .replace('#include <dithering_fragment>', post ? ARCADE_POST : '#include <dithering_fragment>');
  };
}

function glowTexture(canvas, repeat, data, pixel) {
  const tex = finish(canvas);
  if (pixel) crisp(tex);
  tex.repeat.set(repeat, repeat);
  tex.offset.set(0.5, 0.5);
  if (data) {
    tex.colorSpace = THREE.NoColorSpace;
    tex.premultiplyAlpha = true;
  }
  return tex;
}

export function boardSkin(itemId, layout = layoutFor('classic')) {
  const key = skinKey(itemId);
  const resolved = WOODS[key] || SPECIAL_BOARDS[key] ? key : 'oak';
  const variant = LAYOUT_BOARDS.has(resolved) ? `-${layout.spec.id}` : '';
  return cached(`board:${resolved}${variant}`, () => {
    const wood = WOODS[resolved];
    const spec = wood ? { canvas: makeWoodCanvas(wood), repeat: 0.055, roughness: 0.48, dish: wood.dish, felt: wood.felt, cup: '#3a220f' } : SPECIAL_BOARDS[resolved](layout);
    const boardParams = { roughness: spec.roughness, clearcoat: spec.clearcoat || 0, metalness: 0.02, ...spec.params };
    if (spec.canvas) {
      const map = finish(spec.canvas);
      if (spec.pixel) crisp(map);
      map.repeat.set(spec.repeat, spec.repeat);
      map.offset.set(spec.offset ?? 0.5, spec.offset ?? 0.5);
      boardParams.map = map;
    } else boardParams.color = spec.color;
    if (spec.glowCanvas) Object.assign(boardParams, { emissiveMap: glowTexture(spec.glowCanvas, spec.repeat, spec.glowData, spec.pixel), emissive: '#ffffff', emissiveIntensity: spec.glowIntensity ?? 0.9 });
    const makeDish = (canvas, glowCanvas) => {
      const dishParams = { color: spec.dish, roughness: 0.5, clearcoat: spec.clearcoat || 0 };
      if (wood) {
        const dishMap = finish(makeWoodCanvas({ base: spec.dish, grain: '40,25,15', seed: 21 }));
        dishMap.repeat.set(0.2, 0.2);
        dishMap.offset.set(0.5, 0.5);
        Object.assign(dishParams, { map: dishMap, color: '#ffffff' });
      } else if (canvas) {
        Object.assign(dishParams, { map: glowTexture(canvas, spec.dishRepeat, false, spec.pixel), color: '#ffffff' });
        if (glowCanvas) Object.assign(dishParams, { emissiveMap: glowTexture(glowCanvas, spec.dishRepeat, spec.dishGlowData), emissive: '#ffffff', emissiveIntensity: 1 });
      }
      const material = new THREE.MeshPhysicalMaterial(dishParams);
      if (spec.dishShader) patchSkinShader(material, { body: spec.dishShader, common: spec.shaderCommon, uniforms: spec.dishUniforms, post: spec.post, key: `dish-${resolved}${variant}-animated` });
      return material;
    };
    const board = new THREE.MeshPhysicalMaterial(boardParams);
    if (spec.shader) patchSkinShader(board, { body: spec.shader, common: spec.shaderCommon, uniforms: spec.uniforms, post: spec.post, key: `board-${resolved}${variant}-animated` });
    const dishes = spec.dishCanvases?.map((canvas, i) => makeDish(canvas, spec.dishGlowCanvases?.[i]));
    const dish = dishes ? dishes[0] : makeDish(spec.dishCanvas, spec.dishGlowCanvas);
    const mats = {
      board,
      dish,
      dishes: dishes || [dish, dish, dish, dish],
      side: spec.side ? new THREE.MeshPhysicalMaterial({ color: spec.side, roughness: spec.roughness, clearcoat: spec.clearcoat || 0 }) : null,
      dishSide: spec.dishSide ? new THREE.MeshPhysicalMaterial({ color: spec.dishSide, roughness: 0.5, clearcoat: spec.clearcoat || 0 }) : null,
      surfaces: [board, ...(dishes || [dish])],
      cup: new THREE.MeshStandardMaterial({ color: spec.cup, roughness: 0.95, side: THREE.DoubleSide, ...(spec.cupGlow ? { emissive: spec.cupGlow } : {}), ...(spec.cupMap ? { map: spec.cupMap } : {}) }),
      brass: new THREE.MeshStandardMaterial({ color: '#e0b05a', metalness: 0.85, roughness: 0.28, polygonOffset: true, polygonOffsetFactor: -2, ...(spec.accent || {}) }),
      felt: spec.feltCanvas ? finish(spec.feltCanvas, 10) : makeFeltTexture(spec.felt),
      noTable: !!spec.noTable,
      pixelSeats: !!spec.pixelSeats,
    };
    // Cups take the planks straight down in board space, so the deck runs on into each divot and darkens with depth
    if (spec.cupMap) {
      mats.cup.customProgramCacheKey = () => 'cup-planar-planks';
      mats.cup.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCupPos;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec4 cupPos = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
              cupPos = instanceMatrix * cupPos;
            #endif
            vCupPos = vec3(cupPos.x, transformed.y, cupPos.z);`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCupPos;')
          .replace('#include <map_fragment>', `diffuseColor *= texture2D(map, vCupPos.xz);
            diffuseColor.rgb *= mix(0.22, 0.62, clamp(1.0 + vCupPos.y / 0.29, 0.0, 1.0));`);
      };
    }
    if (resolved === 'minecraft') {
      [board.map, dish.map, mats.felt].forEach(pixelMips);
      mats.felt.userData.tileSize = 4;
    }
    if (spec.blanket) {
      const blanket = new THREE.MeshStandardMaterial({ map: finish(spec.blanket.canvas, 1 / 6), roughness: 0.94 });
      patchSkinShader(blanket, {
        body: PICNIC_BLANKET_SHADER,
        common: 'uniform float uExtent;',
        uniforms: { uExtent: { value: spec.blanket.extent } },
        key: `blanket-${resolved}${variant}`,
      });
      mats.blanket = blanket;
      mats.surfaces.push(blanket);
    }
    if (spec.core) mats.core = new THREE.MeshBasicMaterial({ color: spec.core });
    if (spec.nes) {
      [...new Set([...mats.surfaces, mats.side, mats.dishSide, mats.cup, mats.brass])].filter(Boolean).forEach(nesPatch);
      mats.nesProps = NES_PROPS;
    }
    if (spec.animate) mats.animate = spec.animate;
    if (resolved === 'dev') {
      mats.devTint = [{ value: 0 }, { value: 1 }];
      [...new Set([...mats.surfaces, mats.cup, mats.brass])].forEach((m) => hueSpin(m, mats.devTint[0], 'uDevTint', 'tint', mats.devTint[1]));
    }
    return mats;
  });
}

export function tintTable(material, materials) {
  if (materials.devTint) hueSpin(material, materials.devTint[0], 'uDevTint', 'tint', materials.devTint[1]);
  return material;
}

// tint is the owner's seat color for skins that follow it; null keeps the skin's own colors
export function animateBoardSkin(materials, t, tint = null, turnColor = null) {
  materials.surfaces.forEach((m) => {
    const time = m.userData.skinTime;
    if (time) time.value = m.userData.reducedMotion?.matches ? 0 : t;
  });
  materials.animate?.(materials, t, turnColor);
  if (materials.devTint) setDevTint(materials.devTint, tint);
}
