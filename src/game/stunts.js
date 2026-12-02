import * as THREE from 'three';
import shared from '../shared/stunts';
import { positionIn } from './geometry';
import { clamp01, sinceClock } from './hits';
import { FLASH, UFO, VAR, ROCKY_JUMPS, boardCrossSDF, dishSDF, rockyTiming } from './stuntTiming';

export * from './stuntTiming';

const REST_Y = 0.07;
// Marble center when it's up on its legs (hip drop plus leg length)
export const LEG_Y = 0.7;
const STRIDE = 0.8;
const JUMP_S = 1.15;
const easeOut = (t) => 1 - (1 - t) ** 3;
const backOut = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
const xz = ([r, c]) => new THREE.Vector3(c, 0, r);

const geos = new Map();
export function rockyGeo(stunt, layout) {
  if (!geos.has(stunt.id)) {
    const at = (cell) => xz(positionIn(stunt.seat, cell, stunt.marble, layout));
    const curve = new THREE.CatmullRomCurve3([at(stunt.at), ...stunt.path.map(at)], false, 'centripetal');
    curve.arcLengthDivisions = (stunt.path.length + 1) * 10;
    geos.set(stunt.id, { curve, length: curve.getLength(), timing: rockyTiming(stunt.path.length) });
  }
  return geos.get(stunt.id);
}

// Eases in off the line and coasts into the home row, flat out in between
const ACCEL = 0.08;
const runAlong = (u) => {
  const v = 1 / (1 - ACCEL);
  if (u < ACCEL) return (0.5 * v * u * u) / ACCEL;
  if (u > 1 - ACCEL) return 1 - (0.5 * v * (1 - u) ** 2) / ACCEL;
  return v * (u - ACCEL / 2);
};
const runBack = (f) => {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (runAlong(mid) < f) lo = mid;
    else hi = mid;
  }
  return lo;
};

export const cutClock = (stunt, now) => (stunt.cut ? sinceClock(`${stunt.id}:cut`, stunt.cutAge, now) : null);
const SHRINK_S = 0.6;
export const CUT_HOLD = SHRINK_S + 0.4;

// Rounds of jumps with an arms-up breather between them, forever; null during the breather
const CYCLE = shared.ROCKY_CELEBRATE;
export function celebrateJump(timing, t) {
  const c = t - timing.celebrate;
  if (c < 0) return null;
  const k = (c % CYCLE) / JUMP_S;
  return k < ROCKY_JUMPS ? { n: Math.floor(c / CYCLE) * ROCKY_JUMPS + Math.floor(k), phase: k % 1 } : null;
}

// Where the Rocky marble is at t, in board space, with its limbs; once cut it shrinks its limbs where it stands, then null sends it home
export function rockyPose(stunt, layout, t) {
  if (t < 0) return null;
  const cut = cutClock(stunt);
  if (cut === null) return livePose(stunt, layout, t);
  if (cut >= SHRINK_S) return null;
  const pose = livePose(stunt, layout, t - cut);
  const left = 1 - cut / SHRINK_S;
  pose.legs *= left;
  pose.y = REST_Y + (pose.y - REST_Y) * left;
  return pose;
}

function livePose(stunt, layout, t) {
  const { curve, length, timing } = rockyGeo(stunt, layout);
  const pose = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), y: LEG_Y, spin: 0, shot: 'face', legs: 1, stride: 0, arms: 'run', clock: t };
  if (t < timing.intro) {
    curve.getPointAt(0, pose.pos);
    curve.getTangentAt(0, pose.dir);
    // Sprouts legs, pops up out of the hole, then bounces on its toes throwing jabs
    const grow = clamp01((t - 0.4) / 0.7);
    pose.legs = Math.max(0, backOut(grow));
    pose.y = REST_Y + (LEG_Y - REST_Y) * easeOut(grow) + Math.abs(Math.sin(t * 9)) * 0.06 * grow;
    pose.arms = t > 1.4 ? 'jab' : 'run';
    const sway = Math.sin(t * 4.5) * 0.06 * grow;
    pose.pos.x += pose.dir.z * sway;
    pose.pos.z -= pose.dir.x * sway;
    pose.shot = t < timing.intro - 3 ? (t < timing.intro * 0.4 ? 'face' : 'side') : 'chase';
    return pose;
  }
  if (t < timing.celebrate) {
    const u = (t - timing.intro) / timing.run;
    const f = clamp01(runAlong(u));
    curve.getPointAt(f, pose.pos);
    curve.getTangentAt(f, pose.dir);
    pose.stride = ((f * length) / STRIDE) * Math.PI;
    pose.y = LEG_Y + Math.abs(Math.sin(pose.stride)) * 0.07;
    pose.shot = u < 0.38 ? 'chase' : u < 0.72 ? 'side' : 'lead';
    return pose;
  }
  curve.getPointAt(1, pose.pos);
  curve.getTangentAt(1, pose.dir);
  pose.shot = 'steps';
  pose.arms = 'up';
  const jump = celebrateJump(timing, t);
  const rounds = Math.floor((t - timing.celebrate) / CYCLE);
  if (jump) {
    pose.y = LEG_Y + Math.sin(Math.PI * jump.phase) * 1.3;
    pose.spin = (jump.n + easeOut(jump.phase)) * Math.PI * 2;
  } else {
    pose.spin = (rounds + 1) * ROCKY_JUMPS * Math.PI * 2;
    pose.y = LEG_Y + Math.abs(Math.sin(t * 6)) * 0.08;
  }
  return pose;
}

// Every marble sitting on the route gets blasted off the board as the runner reaches it, then drops back in near the end
const knockLists = new Map();
export function rockyKnocks(stunt, layout, marbles) {
  if (!knockLists.has(stunt.id)) {
    const { curve, length, timing } = rockyGeo(stunt, layout);
    const n = Math.ceil(length * 12);
    const pts = curve.getSpacedPoints(n);
    const list = [];
    marbles.forEach((row, seat) =>
      row.forEach((pos, marble) => {
        if ((seat === stunt.seat && marble === stunt.marble) || pos.zone === 'base') return;
        const [r, c] = positionIn(seat, pos, marble, layout);
        let best = null;
        pts.forEach((p, j) => {
          const d = Math.hypot(p.x - c, p.z - r);
          if (j > 6 && (!best || d < best.d)) best = { d, j };
        });
        if (!best || best.d > 0.4) return;
        const f = best.j / n;
        const tan = curve.getTangentAt(f);
        const side = (seat * 5 + marble) % 2 ? 1 : -1;
        const dx = tan.z * side + tan.x * 0.5;
        const dz = -tan.x * side + tan.z * 0.5;
        const len = Math.hypot(dx, dz);
        list.push({ seat, marble, from: pos, at: [c, r], dir: [dx / len, dz / len], t: timing.intro + timing.run * runBack(f) - 0.04 });
      })
    );
    list.sort((a, b) => a.t - b.t).forEach((k, i) => (k.back = timing.settle - 0.9 + i * 0.12));
    knockLists.set(stunt.id, list);
  }
  return knockLists.get(stunt.id);
}

export const KNOCK_FLY = 0.9;
export const KNOCK_DROP = 0.45;
// Off flying, gone, then falling back into its hole with a little bounce
export function knockOffset(knock, t) {
  const k = (t - knock.t) / KNOCK_FLY;
  if (k < 0 || t >= knock.back + KNOCK_DROP + 0.2) return null;
  if (k < 1) return { x: knock.dir[0] * 7 * k, y: 7 * k - 3 * k * k, z: knock.dir[1] * 7 * k, visible: true, tumble: true };
  if (t < knock.back) return { x: 0, y: 0, z: 0, visible: false };
  const r = (t - knock.back) / KNOCK_DROP;
  const y = r < 1 ? 6 * (1 - r * r) : Math.sin(Math.PI * clamp01((t - knock.back - KNOCK_DROP) / 0.2)) * 0.22;
  return { x: 0, y, z: 0, visible: true };
}

// Where the can goes: a few steps toward the middle of the board
const flashes = new Map();
export function flashGeo(stunt, layout) {
  if (!flashes.has(stunt.id)) {
    const [r, c] = positionIn(stunt.seat, stunt.at, stunt.marble, layout);
    const d = Math.hypot(r, c);
    const dir = d > 0.5 ? [-c / d, -r / d] : [1, 0];
    const reach = d > 0.5 ? Math.min(3.5, d * 0.55) : 2.5;
    flashes.set(stunt.id, { from: [c, r], to: [c + dir[0] * reach, r + dir[1] * reach], dir });
  }
  return flashes.get(stunt.id);
}

// The thrower hops as it lets go; after the bang every marble on the table wobbles, dazed
export function flashSway(t, star, seed) {
  const hop = star ? Math.sin(Math.PI * clamp01((t - (FLASH.toss - 0.15)) / 0.4)) * 0.45 : 0;
  const daze = t > FLASH.bang ? 0.07 * Math.max(0, 1 - (t - FLASH.bang) / 4) : 0;
  return { y: hop, x: Math.sin(t * 7 + seed) * daze, z: Math.cos(t * 5.3 + seed * 1.7) * daze };
}

export function ufoSpot(stunt, layout) {
  const [r, c] = positionIn(stunt.seat, stunt.at, stunt.marble, layout);
  return [c, r];
}

// Saucer hovers with its hatch this high over the marble
export const UFO_HOVER_Y = 3.4;
const HATCH_Y = UFO_HOVER_Y - 0.45;

export const ufoPhase = (t) => (t < UFO.toLab ? 'board' : t < UFO.kitchen ? 'lab' : t < UFO.lab2 ? 'kitchen' : t < UFO.board2 ? 'lab' : 'board');

// The star rattles under the beam, spirals up into the hatch, is gone, then gets spat back out and lands dazed.
// Everyone else shivers while the saucer hangs over the table and flinches when the star hits the board
export function ufoSway(t, star, seed) {
  if (!star) {
    const dread = t > UFO.lock - 0.4 && t < UFO.aboard ? 0.025 * clamp01((t - UFO.lock + 0.4) / 0.6) : 0;
    const flinch = t > UFO.land + seed * 0.02 ? Math.sin(Math.PI * clamp01((t - UFO.land - seed * 0.02) / 0.3)) * 0.16 : 0;
    return { x: Math.sin(t * 19 + seed) * dread, y: flinch, z: Math.cos(t * 16 + seed * 1.3) * dread, visible: true, spin: false };
  }
  if (t < UFO.lift) {
    const buzz = t >= UFO.beam ? 0.045 * clamp01((t - UFO.beam) / (UFO.lift - UFO.beam)) : 0;
    return { x: Math.sin(t * 30 + seed) * buzz, y: Math.abs(Math.sin(t * 24)) * buzz * 1.5, z: Math.cos(t * 26 + seed) * buzz, visible: true, spin: false };
  }
  if (t < UFO.aboard) {
    const u = clamp01((t - UFO.lift) / (UFO.aboard - UFO.lift));
    const ease = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    const spiral = Math.sin(Math.PI * u) * 0.22;
    return { x: Math.cos(t * 7 + seed) * spiral, y: ease * HATCH_Y, z: Math.sin(t * 7 + seed) * spiral, visible: true, spin: true };
  }
  if (t < UFO.eject) return { x: 0, y: HATCH_Y, z: 0, visible: false, spin: false };
  if (t < UFO.land) {
    const u = clamp01((t - UFO.eject) / (UFO.land - UFO.eject));
    return { x: 0, y: HATCH_Y * (1 - u * u), z: 0, visible: true, spin: true };
  }
  const since = t - UFO.land;
  const bounce = since < 0.32 ? Math.sin(Math.PI * (since / 0.32)) * 0.42 : since < 0.52 ? Math.sin(Math.PI * ((since - 0.32) / 0.2)) * 0.12 : 0;
  const daze = 0.05 * Math.max(0, 1 - since / 1.8);
  return { x: Math.sin(t * 11 + seed) * daze, y: bounce, z: Math.cos(t * 9 + seed) * daze, visible: true, spin: false };
}

// VAR review: where the ghosts run, and a clear patch of table beside the capture for the ref and his monitor
const VAR_CONTACT = 0.7;
const varGeos = new Map();
export function varGeo(stunt, layout) {
  const key = `${stunt.id}:${layout.spec.id}`;
  if (varGeos.has(key)) return varGeos.get(key);
  const { seat, marble, move } = stunt;
  const cap = move.capture;
  const cell = (s, pos, m) => {
    const [r, c] = positionIn(s, pos, m, layout);
    return [c, r];
  };
  const pts = [move.from, ...(move.path || [])].map((p) => cell(seat, p, marble)).filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
  const hit = cell(seat, move.to, marble);
  if (pts.length < 2) pts.unshift([hit[0] - 1, hit[1]]);
  const home = cell(cap.seat, { zone: 'base' }, cap.marble);
  const spec = layout.spec;
  const box = spec.halfLength + 2.6;
  const len = Math.hypot(hit[0], hit[1]) || 1;
  const out = [hit[0] / len, hit[1] / len];
  const open = (x, z, gap) => Math.abs(x) <= box && Math.abs(z) <= box && boardCrossSDF(x, z, spec) >= gap && dishSDF(x, z, spec) >= gap;
  // The ref waits in front of the screen, a little off to one side so the camera sees both
  const refAt = ([x, z]) => {
    const d = Math.hypot(hit[0] - x, hit[1] - z) || 1;
    const face = [(hit[0] - x) / d, (hit[1] - z) / d];
    return { face, ref: [x + face[0] * 0.95 - face[1] * 0.35, z + face[1] * 0.95 + face[0] * 0.35] };
  };
  let best = null;
  for (let r = 1.6; r <= 10 && !best; r += 0.2)
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const spot = [hit[0] + Math.cos(a) * r, hit[1] + Math.sin(a) * r];
      if (!open(spot[0], spot[1], 1.5) || !open(...refAt(spot).ref, 0.6)) continue;
      const lean = Math.cos(a) * out[0] + Math.sin(a) * out[1];
      if (!best || lean > best.lean) best = { spot, lean };
    }
  const monitor = best ? best.spot : [hit[0] + out[0] * 4, hit[1] + out[1] * 4];
  const { face, ref } = refAt(monitor);
  const geo = { pts, hit, home, monitor, ref, face, enter: [-face[0] * 5, -face[1] * 5], victim: cap };
  varGeos.set(key, geo);
  return geo;
}

// How far through the capture the ghost footage is: a slow pass, a rewind, a crawl frame by frame to the contact, then it freezes there for the long look
export function varReplay(t) {
  if (t < VAR.replay || t >= VAR.verdict + 1) return null;
  const fade = t > VAR.verdict ? 1 - clamp01(t - VAR.verdict) : clamp01((t - VAR.replay) / 0.4);
  if (t < VAR.pass1) return { u: clamp01((t - VAR.replay) / (VAR.pass1 - VAR.replay - 0.6)), pass: 1, fade };
  if (t < VAR.pass2) return { u: 1 - (1 - 0.4) * clamp01((t - VAR.pass1) / (VAR.pass2 - VAR.pass1 - 0.2)), pass: 'rewind', fade };
  const freeze = VAR_CONTACT + 0.03;
  if (t < VAR.frozen) {
    const crawl = Math.floor(clamp01((t - VAR.pass2) / (VAR.frozen - VAR.pass2 - 0.6)) * 20) / 20;
    return { u: 0.4 + (freeze - 0.4) * crawl, pass: 2, fade };
  }
  return { u: freeze, pass: 'freeze', fade };
}

// The broadcast camera on the monitor: side-on to the last leg from outside the board, opening wide enough for the whole approach (0) and pushing in tight on the contact (1)
export const VAR_FEED_FOV = 34;
export const VAR_FEED_ASPECT = 1.6;
export function varFeedShot(geo, k) {
  const { pts, hit } = geo;
  const [px, pz] = pts[pts.length - 2];
  const len = Math.hypot(hit[0] - px, hit[1] - pz) || 1;
  const d = [(hit[0] - px) / len, (hit[1] - pz) / len];
  const out = (side) => Math.hypot(hit[0] - d[1] * side, hit[1] + d[0] * side);
  const side = out(1) >= out(-1) ? 1 : -1;
  const n = [-d[1] * side, d[0] * side];
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  const mid = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const reach = Math.max(...pts.map(([x, z]) => Math.hypot(x - mid[0], z - mid[1]))) + 0.8;
  const half = Math.tan(((VAR_FEED_FOV / 2) * Math.PI) / 180);
  const fit = Math.max(1, reach / (half * 1.4) / Math.hypot(2.2, 3.6, 2.6));
  const scale = fit + (1 - fit) * k;
  const back = (2.2 - 1.1 * k) * scale;
  const wide = (3.6 - 1.7 * k) * scale;
  const look = [mid[0] + (hit[0] - mid[0]) * k, 0.35, mid[1] + (hit[1] - mid[1]) * k];
  return {
    eye: [look[0] - d[0] * back + n[0] * wide, 0.35 + (2.25 - 1.2 * k) * scale, look[2] - d[1] * back + n[1] * wide],
    look,
  };
}

export function varGhosts(geo, u) {
  const { pts, hit, home } = geo;
  const legs = pts.length - 1;
  const s = clamp01(u / VAR_CONTACT) * legs;
  const i = Math.min(legs - 1, Math.floor(s));
  const f = s - i;
  const [ax, az] = pts[i];
  const [bx, bz] = pts[i + 1];
  const attacker = [ax + (bx - ax) * f, Math.sin(Math.PI * f) * 0.4, az + (bz - az) * f];
  const w = clamp01((u - VAR_CONTACT) / (1 - VAR_CONTACT));
  const fly = w < 1 ? Math.sin(Math.PI * w) * 2.2 : 0;
  const victim = [hit[0] + (home[0] - hit[0]) * w, fly, hit[1] + (home[1] - hit[1]) * w];
  return { attacker, victim, contact: u >= VAR_CONTACT };
}
