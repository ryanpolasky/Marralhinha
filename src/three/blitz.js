import * as THREE from 'three';
import { makeCanvas } from './textures';

export const BLITZ = { deck: '#9c4c12', grain: '#944810', side: '#5e2c0a', hole: '#1a0b03', white: '#fefefe' };
const BACKDROP = ['#0c221e', '#112b26'];
const TURN_IDLE = ['#e03a3e', '#2f7de1', '#f4b400', '#2e9e55'];
const PX = 16;
const BOARD_R = 0.05;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function deckCanvas(layout) {
  const S = Math.round(PX / BOARD_R), C = S / 2;
  const [canvas, ctx] = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  const holes = [...layout.RING, ...layout.HOME.flat(), ...layout.BASE.flat(), [0, 0]];
  const [deck, grain, white] = [BLITZ.deck, BLITZ.grain, BLITZ.white].map(rgb);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) img.data.set([...(y % 3 === 0 ? grain : deck), 255], (y * S + x) * 4);
  for (const [hr, hc] of holes) {
    const hx = C + hc * PX, hy = C + hr * PX;
    for (let y = Math.max(0, Math.floor(hy - 8)); y < Math.min(S, hy + 8); y++) for (let x = Math.max(0, Math.floor(hx - 8)); x < Math.min(S, hx + 8); x++) {
      const dx = x + 0.5 - hx, dy = y + 0.5 - hy, d = Math.hypot(dx, dy);
      if (d > 6.6 && d <= 7.8 && dx + dy > 2) img.data.set([...white, 255], (y * S + x) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function backdropCanvas([base, line]) {
  const [canvas, ctx] = makeCanvas(64, 64);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = line;
  for (let i = 0; i < 64; i++) {
    ctx.fillRect(i, i % 32, 1, 1);
    ctx.fillRect(i, 31 - (i % 32), 1, 1);
  }
  return canvas;
}

const TURN_RING = `{
  vec2 bq = (floor(vSkinPos.xz * ${PX.toFixed(1)}) + 0.5) / ${PX.toFixed(1)};
  float bd = length(bq);
  if (vSkinTop > 0.95 && bd > 0.62 && bd < 0.74) {
    float seg = mod(floor((atan(bq.y, bq.x) + 3.14159) / 6.28318 * 16.0) + floor(uSkinTime * 8.0), 4.0);
    diffuseColor.rgb = seg < 2.0 ? uBlitzTurn : vec3(0.996);
    totalEmissiveRadiance = diffuseColor.rgb * 0.35;
  }
}`;

export function blitzBoard(layout) {
  const deck = deckCanvas(layout);
  const turn = { value: new THREE.Color(TURN_IDLE[0]) };
  return {
    canvas: deck, repeat: BOARD_R, pixel: true, pixelSeats: true, nes: true,
    side: BLITZ.side, dish: BLITZ.deck, dishSide: BLITZ.side, cup: BLITZ.hole, core: '#000000',
    feltCanvas: backdropCanvas(BACKDROP),
    dishCanvas: deck, dishRepeat: BOARD_R,
    roughness: 0.85, clearcoat: 0, params: { specularIntensity: 0.2 },
    accent: { color: BLITZ.white, metalness: 0, roughness: 0.9 },
    shaderCommon: 'uniform vec3 uBlitzTurn;', uniforms: { uBlitzTurn: turn },
    shader: TURN_RING,
    animate: (materials, t, turnColor) => turn.value.set(turnColor || TURN_IDLE[Math.floor(t) % 4]),
  };
}

// The cart's 16px marble sprite, drawn flat in view space so the highlight stays put while it rolls; cells that would
// cross the sphere's edge are dropped so the silhouette steps in whole sprite pixels
export function blitzMarble(c) {
  const tone = (hex) => new THREE.Color(hex).toArray().map((v) => v.toFixed(4)).join(', ');
  return {
    color: c.main, roughness: 1, toneMapped: false,
    onBeforeCompile: (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `{
        vec3 n = normalize(normal);
        vec2 px = floor(vec2(8.0 + n.x * 7.4, 8.0 - n.y * 7.4)) + 0.5;
        vec2 d = px - 8.0;
        float r = length(d);
        vec3 ink = vec3(${tone(c.main)});
        if (distance(px, vec2(5.822)) <= 1.98 || (r > 4.4 && r <= 5.6 && d.x > 1.65 && d.y > 1.65)) ink = vec3(1.0);
        if (r > 6.7) discard;
        if (r > 5.6) ink = vec3(0.0);
        outgoingLight = ink;
      }
      #include <opaque_fragment>`);
    },
    customProgramCacheKey: () => `marble-blitz-${c.main}`,
  };
}

export const BLITZ_SPARKS = [
  ['...#....', '...#....', '...#....', '###+####', '...#....', '...#....', '...#....', '...#....'],
  ['#......#', '.#....#.', '..#..#..', '...++...', '...++...', '..#..#..', '.#....#.', '#......#'],
];

const GLYPHS = {
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
};

export function drawBlitzWord(g, word, size) {
  const w = size / (word.length * 6 + 3), h = w * 2;
  const x0 = -(word.length * 6 - 1) * w / 2, y0 = -3.5 * h;
  g.fillStyle = '#000000';
  g.fillRect(x0 - 2 * w, y0 - h, (word.length * 6 + 3) * w, 9 * h);
  g.fillStyle = '#ffffff';
  [...word].forEach((ch, i) => GLYPHS[ch].forEach((row, y) => [...row].forEach((ink, x) => {
    if (ink === '#') g.fillRect(x0 + (i * 6 + x) * w, y0 + y * h, w, h);
  })));
}
