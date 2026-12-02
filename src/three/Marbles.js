import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { SEAT_COLORS, positionIn, layoutFor } from '../game/geometry';
import { movesForMarble } from '../game/moves';
import { sfx } from '../game/sound';
import { marbleSkin } from './skins';
import { SHADOW_ONLY, SingularityAura } from './Gravity';
import { SolCorona, coronaProbe } from './Corona';
import { TapeX, Seep } from './DuctTape';
import { useWarmed } from './warm';
import { useRainbow } from '../game/rainbow';
import { fx } from './fx';
import { playKillFx, WELL_STOMP } from './killfx';
import { GIFT_WRAP } from './GiftWrap';
import { ANVIL, BALL, TRAIN, MOP, ballRock, mopDir } from './Props';
import { skinKey } from '../game/catalog';
import { playTrail } from './trails';
import { makeLabelTexture } from './textures';
import { clamp01, downAmount, hitGeo, samePos } from '../game/hits';
import { touchActive, touchClaimed, useTouchTarget } from './touchPick';
import { CUT_HOLD, cutClock, flashSway, knockOffset, rockyKnocks, rockyPose, starOf, stuntClock, stuntLive, ufoSway } from '../game/stunts';
import { MARBLE_R, MARBLE_GEO } from './marbleGeometry';

export { MARBLE_R, MARBLE_GEO } from './marbleGeometry';
const REST_Y = 0.07;
const STACKED_Y = REST_Y + MARBLE_R * 1.95;

// One copy of each buffer on the GPU instead of one per marble, ghost and halo
const HIT_GEO = new THREE.SphereGeometry(0.5, 12, 8);
const HALO_GEO = new THREE.RingGeometry(0.4, 0.5, 40);
const GHOST_GEO = new THREE.SphereGeometry(MARBLE_R, 24, 16);
const GHOST_RING_GEO = new THREE.RingGeometry(0.42, 0.56, 40);
const CAPTURE_RING_GEO = new THREE.RingGeometry(0.6, 0.68, 40);
const PATH_DOT_GEO = new THREE.SphereGeometry(0.07, 10, 8);

const FLING_HEIGHT = 3.2;
// A dark skin just over a downed marble, so its cosmetic still shows through, only dimmed
const SHADE_GEO = new THREE.SphereGeometry(MARBLE_R * 1.015, 32, 20);
const UP = new THREE.Vector3(0, 1, 0);
const _sway = new THREE.Vector3();
const _right = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _cam = new THREE.Vector3();
const _side = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const UPRIGHT_S = 0.3;
const KEEL = 1.2;
const _up = new THREE.Vector3();
const _keel = new THREE.Vector3();
const _fix = new THREE.Quaternion();

const CLASSIC_LAYOUT = layoutFor('classic');
export const worldOf = (seat, pos, marble, layout = CLASSIC_LAYOUT) => {
  const [r, c] = positionIn(seat, pos, marble, layout);
  return new THREE.Vector3(c, REST_Y, r);
};

const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export function hopPosition(from, seg, t, out = new THREE.Vector3()) {
  const k = Math.max(0, Math.min(1, t)), e = easeInOut(k);
  if (k === 1) return out.copy(seg.to);
  out.lerpVectors(from, seg.to, e);
  out.y += Math.sin(Math.PI * k) * seg.height;
  return out;
}

export const wellContact = (spot) => spot.clone().setY(spot.y + MARBLE_R * 2);
export const wellRebound = (spot) => [
  { to: wellContact(spot).add(new THREE.Vector3(0, WELL_STOMP.height, 0)), dur: WELL_STOMP.dur * 0.4, height: 0, quiet: true },
  { to: spot.clone(), dur: WELL_STOMP.dur * 0.6, height: 0, quiet: true, final: true },
];

function hopTiming(dist) {
  if (dist < 1.6) return { dur: 0.19, height: 0.45 };
  return { dur: 0.3 + dist * 0.05, height: 0.5 + dist * 0.22 };
}

export function planMove(lastMove, board, layout = CLASSIC_LAYOUT, killFx = []) {
  const plans = {};
  if (!lastMove) return plans;
  const { seat, marble, capture } = lastMove;
  const stomp = capture && skinKey(killFx[seat]) === 'wellspring' ? {} : null;
  const others = board.active.flatMap((s) => board.marbles[s].flatMap((pos, m) => (pos.zone === 'base' || (s === seat && m === marble) ? [] : [worldOf(s, pos, m, layout)])));
  const occupied = (spot) => others.some((o) => Math.abs(o.x - spot.x) < 0.05 && Math.abs(o.z - spot.z) < 0.05);
  const path = lastMove.path || [lastMove.to];
  let prev = worldOf(seat, lastMove.from, marble, layout);
  let total = 0;
  const hops = path.map((cell, i) => {
    const to = worldOf(seat, cell, marble, layout);
    const timing = hopTiming(prev.distanceTo(to));
    prev = to;
    const contact = stomp && i === path.length - 1;
    const tap = contact || (i < path.length - 1 && occupied(to));
    if (tap) {
      to.y = contact ? wellContact(to).y : STACKED_Y;
      timing.dur += 0.04;
    }
    total += timing.dur;
    return { to, tap, ...timing };
  });
  const last = hops[hops.length - 1];
  last.final = !stomp;
  if (lastMove.to.zone === 'home' && lastMove.from.zone !== 'home') last.burst = { colors: ['#ffd166', '#fff3b0', SEAT_COLORS[seat].light], count: 40, up: 4, speed: 2.5 };
  if (lastMove.kind === 'enter') last.burst = { colors: [SEAT_COLORS[seat].light, '#ffffff'], count: 18, up: 2, speed: 2, size: 0.07 };
  plans[`${seat}-${marble}`] = hops;
  if (capture && skinKey(killFx[seat]) === 'wild') hops.push({ to: last.to.clone(), dur: BALL.pop, height: 0, quiet: true, rock: true });
  if (stomp) {
    last.stomp = stomp;
    hops.push(...wellRebound(last.to.clone().setY(REST_Y)));
  }
  if (capture) {
    plans[`${capture.seat}-${capture.marble}`] = victimPlan(skinKey(killFx[seat]), last.to.clone().setY(REST_Y), worldOf(capture.seat, { zone: 'base' }, capture.marble, layout), { ...(stomp ? { contactSignal: stomp } : { delay: total - 0.04 }), impact: { by: seat, victim: capture.seat } });
  }
  return plans;
}

export function victimPlan(kind, spot, home, start, across = new THREE.Vector3(spot.x >= 0 ? 1 : -1, 0, 0)) {
  if (kind === 'christmas') return [
    { to: spot.clone().setY(spot.y + GIFT_WRAP.lift), dur: GIFT_WRAP.wrap, height: 0, quiet: true, scale: [0, 0, 0], ...start },
    { to: spot.clone().setY(spot.y + GIFT_WRAP.lift), dur: GIFT_WRAP.pop - GIFT_WRAP.wrap, height: 0, quiet: true },
    { to: home.clone(), dur: 0.01, height: 0, quiet: true, scale: [0, 0, 0] },
    { to: home, dur: GIFT_WRAP.home, height: 0, quiet: true, scale: [1, 1, 1], final: true },
  ];
  if (kind === 'wellspring') return [
    { to: spot.clone(), dur: 0.8, height: 0, quiet: true, vanish: true, scale: [0, 0, 0], ...start },
    { to: home.clone(), dur: 0.01, height: 0, quiet: true, scale: [0, 0, 0] },
    { to: home, dur: 0.18, height: 0, quiet: true, scale: [1, 1, 1], final: true },
  ];
  if (kind === 'deflate') {
    const zips = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ to: new THREE.Vector3(spot.x + Math.sin(i * 2.3 + spot.z) * 1.1, 0.7 + i * 0.32, spot.z + Math.cos(i * 1.7 + spot.x) * 1.1), dur: 0.15, height: 0.12, puff: true }));
    return [{ ...zips[0], ...start }, ...zips.slice(1), { to: home, dur: 0.8, height: 1.2, final: true }];
  }
  if (kind === 'stage') {
    return [
      { to: spot.clone(), dur: 0.44, height: 0, ...start },
      { to: spot.clone().addScaledVector(across, 9).setY(spot.y + 0.15), dur: 0.32, height: 0.1 },
      { to: home, dur: 0.9, height: 2.6, final: true },
    ];
  }
  if (kind === 'anvil') {
    const flat = spot.clone().setY(0.1);
    const squash = [1.45, 0.22, 1.45];
    return [
      { to: spot.clone(), dur: ANVIL.drop, height: 0, quiet: true, ...start },
      { to: flat, dur: 0.06, height: 0, scale: squash, quiet: true },
      { to: flat.clone(), dur: ANVIL.hold + ANVIL.lift - 0.06, height: 0, scale: squash, quiet: true },
      { to: spot.clone(), dur: 0.22, height: 0.6, scale: [1, 1, 1], quiet: true },
      { to: home, dur: 0.9, height: 3.4, final: true },
    ];
  }
  if (kind === 'train') {
    const flat = spot.clone().setY(0.1);
    const squash = [1.5, 0.2, 1.5];
    return [
      { to: spot.clone(), dur: TRAIN.wait + TRAIN.run / 2, height: 0, quiet: true, ...start },
      { to: flat, dur: 0.05, height: 0, scale: squash, quiet: true },
      { to: flat.clone(), dur: 0.6, height: 0, scale: squash, quiet: true },
      { to: home, dur: 0.9, height: 3.4, scale: [1, 1, 1], final: true },
    ];
  }
  if (kind === 'claw') {
    const up = (y, dx = 0) => spot.clone().add(new THREE.Vector3(dx, y, 0));
    return [
      { to: spot.clone(), dur: 0.65, height: 0, quiet: true, ...start },
      { to: up(2.2), dur: 0.5, height: 0, quiet: true },
      { to: up(2.2, 0.15), dur: 0.15, height: 0, quiet: true },
      { to: up(2.2, -0.15), dur: 0.15, height: 0, quiet: true },
      { to: up(2.2), dur: 0.1, height: 0, quiet: true },
      { to: spot.clone(), dur: 0.3, height: 0, quiet: true },
      { to: spot.clone(), dur: 0.7, height: 0, quiet: true },
      { to: up(6.5), dur: 0.6, height: 0, quiet: true },
      { to: home, dur: 0.9, height: 1.2, final: true },
    ];
  }
  if (kind === 'unlucky') {
    const [dx, , dz] = mopDir([spot.x, 0, spot.z]);
    const tiny = [0.05, 0.05, 0.05];
    return [
      { to: spot.clone(), dur: MOP.hit, height: 0, quiet: true, ...start },
      { to: spot.clone().add(new THREE.Vector3(dx * MOP.drag, -0.12, dz * MOP.drag)), dur: 0.26, height: 0, scale: tiny, quiet: true },
      { to: home.clone(), dur: 0.02, height: 0, scale: tiny, quiet: true },
      { to: home, dur: 0.35, height: 0.35, scale: [1, 1, 1], final: true },
    ];
  }
  if (kind === 'wild') {
    const tiny = [0.05, 0.05, 0.05];
    return [
      { to: spot.clone().setY(0.25), dur: BALL.absorb, height: 0, scale: tiny, quiet: true, ...start },
      { to: spot.clone(), dur: BALL.pop - BALL.absorb, height: 0, scale: tiny, quiet: true },
      { to: home.clone(), dur: 0.02, height: 0, scale: tiny, quiet: true },
      { to: home, dur: 0.35, height: 0.35, scale: [1, 1, 1], final: true },
    ];
  }
  return [{ to: home, dur: 0.9, height: 3.4, ...start, final: true }];
}

function setCursor(pointer) {
  document.body.style.cursor = pointer ? 'pointer' : '';
}

const TRAIL_GAP = 0.34;

const limb = (r, len) => new THREE.CylinderGeometry(r, r * 0.85, len, 10).translate(0, -len / 2, 0);
const THIGH_GEO = limb(0.045, 0.2);
const SHIN_GEO = limb(0.04, 0.2);
const UPPER_ARM_GEO = limb(0.034, 0.15);
const FOREARM_GEO = limb(0.03, 0.13);
const SHOE_GEO = new THREE.BoxGeometry(0.1, 0.05, 0.17);
const GLOVE_GEO = new THREE.SphereGeometry(0.065, 14, 10);
const SWEATS = new THREE.MeshStandardMaterial({ color: '#8b8e95', roughness: 0.95 });
const SHOE = new THREE.MeshStandardMaterial({ color: '#f1f1ee', roughness: 0.6 });
const GLOVE = new THREE.MeshStandardMaterial({ color: '#c8102e', roughness: 0.35, metalness: 0.05 });

// Gray sweats, sneakers and red gloves; the joints are pivots that poseLimbs swings each frame
function Limbs({ rig }) {
  const set = (key, i) => (el) => {
    rig.current[key] ??= [];
    rig.current[key][i] = el;
  };
  return (
    <group ref={(el) => (rig.current.root = el)} visible={false}>
      {[-1, 1].map((side, i) => (
        <group key={side}>
          <group ref={set('hips', i)} position={[side * 0.12, -0.26, 0]}>
            <mesh geometry={THIGH_GEO} material={SWEATS} castShadow />
            <group ref={set('knees', i)} position-y={-0.2}>
              <mesh geometry={SHIN_GEO} material={SWEATS} castShadow />
              <mesh geometry={SHOE_GEO} material={SHOE} position={[0, -0.215, 0.035]} castShadow />
            </group>
          </group>
          <group ref={set('shoulders', i)} position={[side * 0.31, 0.04, 0]}>
            <mesh geometry={UPPER_ARM_GEO} material={SWEATS} castShadow />
            <group ref={set('elbows', i)} position-y={-0.15}>
              <mesh geometry={FOREARM_GEO} material={SWEATS} castShadow />
              <mesh geometry={GLOVE_GEO} material={GLOVE} position-y={-0.16} castShadow />
            </group>
          </group>
        </group>
      ))}
    </group>
  );
}

function poseLimbs(r, pose) {
  if (!r.root) return;
  r.root.visible = !!pose && pose.legs > 0.01;
  if (!r.root.visible) return;
  r.root.scale.setScalar(pose.legs);
  r.root.rotation.y = Math.atan2(pose.dir.x, pose.dir.z) + pose.spin;
  const running = pose.arms === 'run' && pose.stride > 0;
  [-1, 1].forEach((side, i) => {
    const phase = pose.stride + i * Math.PI;
    const swing = running ? Math.sin(phase) : 0;
    r.hips[i].rotation.x = -swing * 0.9;
    r.knees[i].rotation.x = running ? Math.max(0, Math.cos(phase)) * 1.4 : 0.05;
    if (pose.arms === 'up') {
      r.shoulders[i].rotation.set(0, 0, side * (Math.PI - 0.35 + Math.sin(pose.clock * 7 + i) * 0.12));
      r.elbows[i].rotation.x = -0.15;
    } else if (pose.arms === 'jab') {
      const punch = Math.max(0, Math.sin(pose.clock * 6 + i * Math.PI)) ** 2;
      r.shoulders[i].rotation.set(-0.7 - punch * 0.85, 0, side * 0.3 * (1 - punch));
      r.elbows[i].rotation.x = -(1.7 - punch * 1.6);
    } else {
      r.shoulders[i].rotation.set(swing * 0.8, 0, side * 0.18);
      r.elbows[i].rotation.x = -1.3;
    }
  });
}

function Marble({ name, seat, color = SEAT_COLORS[seat], target, plan, planKey, material, geometry = MARBLE_GEO, upright, aura: skinAura, movable, selected, hovered, onClick, onHover, mySeat, killFx, trail, palette, tint, down, pickable, onPick, stunt, star, knock, seed, layout, keel }) {
  const group = useRef();
  const body = useRef();
  const halo = useRef();
  const anim = useRef(null);
  const pickHover = useRef(false);
  const shade = useRef();
  const rig = useRef({});
  const energy = useRef(0.3);
  const rocky = star && stunt?.kind === 'rocky';
  const aura = skinAura === 'singularity' && !rocky;
  const corona = skinAura === 'corona' && !rocky;
  const taped = skinAura === 'duct-tape';
  if (!anim.current) anim.current = { pos: target.clone(), segs: [], lift: 0, seen: planKey, trailAt: null, off: new THREE.Vector3() };

  useLayoutEffect(() => {
    const a = anim.current;
    if (plan && planKey !== a.seen && (!a.seen || planKey > a.seen)) {
      a.seen = planKey;
      a.segs = plan.map((s) => ({ ...s, start: null }));
      if (skinKey(trail) === 'christmas') a.trailAt = null;
      a.stomping = plan.some((s) => s.stomp || s.contactSignal);
      a.bumps = plan.filter((s) => s.tap).map((s) => [s.to.x, s.to.z]);
    } else if (planKey == null && a.seen != null) {
      a.seen = undefined;
      a.segs = [];
    }
  }, [plan, planKey, trail]);

  const prev = useMemo(() => new THREE.Vector3(), []);
  const axis = useMemo(() => new THREE.Vector3(), []);
  const spin = useMemo(() => new THREE.Quaternion(), []);

  useFrame((state, dt) => {
    const a = anim.current;
    const stomping = a.stomping && a.segs.length > 0;
    const now = state.clock.elapsedTime;
    prev.copy(a.pos);
    const dropTrail = (drop = 0.08, finish = false) => {
      if (!a.trailAt) a.trailAt = a.pos.clone();
      else if (a.pos.distanceTo(a.trailAt) > (finish ? 0.02 : TRAIL_GAP)) {
        playTrail(trail, [a.pos.x, a.pos.y - drop, a.pos.z], { by: seat, color: tint, prev: [a.trailAt.x, a.trailAt.y - drop, a.trailAt.z], bumps: a.bumps });
        a.trailAt.copy(a.pos);
      }
    };
    const st = stunt && stuntClock(stunt);
    if (stunt?.kind === 'dice' && stunt.cut && a.pos.distanceToSquared(target) > 0.02) {
      a.segs.length = 0;
      a.returning = true;
    }
    const pose = rocky ? rockyPose(stunt, layout, st) : null;
    const sway = stunt?.kind === 'flash' && !stunt.cut ? flashSway(st, star, seed) : null;
    const ufo = stunt?.kind === 'ufo' && !stunt.cut ? ufoSway(st, star, seed) : null;
    const knocked = knock && !stunt?.cut ? knockOffset(knock, st) : null;
    poseLimbs(rig.current, pose);
    if (pose) {
      a.pos.set(pose.pos.x, pose.y, pose.pos.z);
      a.returning = true;
      if (pose.shot === 'face' || pose.shot === 'steps') a.trailAt = null;
      else dropTrail(pose.y - 0.08);
      body.current.quaternion.premultiply(spin.setFromAxisAngle(UP, pose.spin - (a.spin || 0)));
      a.spin = pose.spin;
    } else if (a.segs.length) {
      const seg = a.segs[0];
      if (seg.contactSignal?.hit && seg.start === Infinity) seg.start = null;
      if (seg.start === null) {
        seg.start = seg.contactSignal && !seg.contactSignal.hit ? Infinity : now + (seg.delay || 0);
        seg.from = a.pos.clone();
        seg.fromScale = body.current.scale.toArray();
        if (seg.rock) {
          group.current.parent.worldToLocal(_cam.copy(state.camera.position)).sub(a.pos).setY(0).normalize();
          _side.crossVectors(UP, _cam);
          seg.tilt = body.current.quaternion.clone();
          seg.upright = new THREE.Quaternion().setFromRotationMatrix(_basis.makeBasis(_side, UP, _cam));
        }
      }
      const t = (now - seg.start) / seg.dur;
      if (t >= 0 && !seg.begun) {
        seg.begun = true;
        if (seg.vanish) { body.current.scale.setScalar(0); seg.fromScale = [0, 0, 0]; }
        if (seg.impact) {
          sfx.capture(seg.impact.by === mySeat ? 'mine' : seg.impact.victim === mySeat ? 'victim' : 'other');
          playKillFx(killFx[seg.impact.by], { at: [seg.from.x, seg.contactSignal ? seg.from.y + MARBLE_R : 0.4, seg.from.z], by: seg.impact.by, victim: seg.impact.victim, color: tint, victimColor: palette?.[seg.impact.victim] }, { sfx: (name, ...args) => sfx[name]?.(...args) });
        }
      }
      if (t >= 1) {
        a.pos.copy(seg.to);
        if (seg.final && !seg.quiet && skinKey(trail) === 'christmas') dropTrail(0.08, true);
        if (seg.stomp) seg.stomp.hit = true;
        a.segs.shift();
        if (seg.scale) body.current.scale.fromArray(seg.scale);
        if (seg.final) sfx.land();
        else if (seg.tap) sfx.clack();
        else if (!seg.quiet) sfx.hop();
        if (seg.burst) fx.emit('burst', { position: [seg.to.x, 0.3, seg.to.z], ...seg.burst });
      } else if (t >= 0) {
        const e = easeInOut(t);
        hopPosition(seg.from, seg, t, a.pos);
        if (seg.rock) {
          body.current.quaternion.slerpQuaternions(seg.tilt, seg.upright, easeInOut(Math.min(1, (t * seg.dur) / UPRIGHT_S)));
          group.current.parent.getWorldQuaternion(_turn).invert();
          _right.setFromMatrixColumn(state.camera.matrixWorld, 0).applyQuaternion(_turn).setY(0).normalize();
          a.pos.addScaledVector(_right, ballRock(t * seg.dur));
        }
        if (seg.puff) fx.emit('spr', { position: [a.pos.x, a.pos.y, a.pos.z], tile: 1, c: ['#f2f4f5', '#dfe5e8'], add: false, speed: 0.3, size: 0.18, size2: 0.5, life: 0.45, a: 0.55, drag: 2 });
        else if (!seg.impact && !seg.quiet) dropTrail();
        if (seg.scale) body.current.scale.fromArray(seg.fromScale.map((v, j) => v + (seg.scale[j] - v) * e));
      }
    } else if (a.pos.distanceToSquared(target) > 1e-6) {
      body.current.scale.set(1, 1, 1);
      a.trailAt = null;
      a.spin = 0;
      // Coming back from a bit can be clear across the board, so take it slower than a sync nudge
      a.pos.lerp(target, 1 - Math.exp(-dt * (a.returning ? 3 : 8)));
      if (a.returning && a.pos.distanceToSquared(target) < 0.01) a.returning = false;
    } else a.trailAt = null;

    const bob = (Math.sin(now * 5) * 0.5 + 0.5) * 0.14;
    const arc = a.returning && !pose ? Math.min(1.6, a.pos.distanceTo(target) * 0.35) : 0;
    const liftTarget = pose ? 0 : arc + (pickable ? (pickHover.current ? 0.55 : 0.1 + bob) : selected ? 0.5 : hovered ? 0.28 : movable ? 0.1 + bob : 0);
    if (stomping) a.lift = 0;
    else a.lift += (liftTarget - a.lift) * (1 - Math.exp(-dt * 12));
    const k = down ? downAmount(down.hit) : 0;
    const fly = easeInOut(k);
    const prevOffX = a.off.x;
    const prevOffZ = a.off.z;
    a.off.set(down ? down.shift[0] * fly : 0, Math.sin(Math.PI * k) * FLING_HEIGHT, down ? down.shift[1] * fly : 0);
    if (sway) a.off.add(_sway.set(sway.x, sway.y, sway.z));
    if (ufo) a.off.add(_sway.set(ufo.x, ufo.y, ufo.z));
    if (knocked) a.off.add(_sway.set(knocked.x, knocked.y, knocked.z));
    group.current.visible = knocked ? knocked.visible : ufo ? ufo.visible : true;
    if (knocked?.tumble) body.current.rotation.x += dt * 14;
    if (ufo?.spin) {
      body.current.rotation.y += dt * 7;
      body.current.rotation.x += dt * 4;
    }
    if (shade.current) {
      shade.current.material.opacity = 0.72 * clamp01((k - 0.15) / 0.85);
      shade.current.visible = shade.current.material.opacity > 0.01;
    }
    group.current.position.set(a.pos.x + a.off.x, a.pos.y + a.lift + a.off.y, a.pos.z + a.off.z);

    const dx = a.pos.x - prev.x + a.off.x - prevOffX;
    const dz = a.pos.z - prev.z + a.off.z - prevOffZ;
    const dist = Math.hypot(dx, dz);
    // Up on its legs it runs, it doesn't roll
    if (dist > 1e-5 && !pose && !knocked && !upright) {
      axis.set(dz, 0, -dx).normalize();
      body.current.quaternion.premultiply(spin.setFromAxisAngle(axis, dist / MARBLE_R));
    }
    if (upright && !pose && !knocked && !ufo) body.current.quaternion.identity();
    // Gotcha Ball keeps its seat-colored top half up: free to wobble, never flipped
    if (keel && !knocked?.tumble && !ufo?.spin) {
      _up.copy(UP).applyQuaternion(body.current.quaternion);
      if (_up.y < Math.cos(KEEL)) {
        _keel.set(_up.x, 0, _up.z);
        if (_keel.lengthSq() < 1e-8) _keel.set(1, 0, 0);
        _keel.normalize().multiplyScalar(Math.sin(KEEL)).setY(Math.cos(KEEL));
        body.current.quaternion.premultiply(_fix.setFromUnitVectors(_up, _keel));
      }
    }
    if (aura) {
      const travelling = !down && (a.segs.length > 0 || a.returning);
      const goal = down ? 0.1 : travelling ? 1 : selected ? 0.85 : hovered ? 0.7 : movable ? 0.5 : 0.3;
      energy.current += (goal - energy.current) * (1 - Math.exp(-dt * 4));
    }
    if (halo.current) {
      const pulse = Math.sin(now * 5) * 0.5 + 0.5;
      halo.current.scale.setScalar(1 + pulse * 0.25);
      halo.current.material.opacity = selected ? 0.95 : 0.35 + pulse * 0.45;
    }
  }, plan?.some((seg) => seg.stomp || seg.contactSignal) ? -1 : 0);

  const pick = () => {
    setCursor(false);
    pickHover.current = false;
    onPick();
  };
  useTouchTarget(group, pickable ? pick : movable ? onClick : null);

  const handlers = pickable
    ? {
        onClick: (e) => {
          e.stopPropagation();
          if (!touchActive()) pick();
        },
        onPointerOver: (e) => {
          e.stopPropagation();
          setCursor(true);
          pickHover.current = true;
        },
        onPointerOut: () => {
          setCursor(false);
          pickHover.current = false;
        },
      }
    : movable
    ? {
        onClick: (e) => {
          e.stopPropagation();
          if (!touchActive()) onClick();
        },
        onPointerOver: (e) => {
          e.stopPropagation();
          setCursor(true);
          onHover(true);
        },
        onPointerOut: () => {
          setCursor(false);
          onHover(false);
        },
      }
    : {};

  return (
    <>
      <group ref={group} name={name}>
        <mesh ref={body} geometry={geometry} material={aura ? SHADOW_ONLY : material} castShadow>
          {taped && <TapeX size={MARBLE_R} />}
          {taped && <Seep size={MARBLE_R} seed={seed} />}
        </mesh>
        {aura && <SingularityAura size={MARBLE_R} color={color} energy={energy} seed={seed} />}
        {corona && <SolCorona size={MARBLE_R} color={color} seed={seed} />}
        {rocky && <Limbs rig={rig} />}
        {down && (
          <mesh ref={shade} geometry={upright ? geometry : SHADE_GEO} scale={upright ? 1.015 : 1} visible={false} renderOrder={1}>
            <meshBasicMaterial color="#050607" transparent opacity={0} depthWrite={false} />
          </mesh>
        )}
        {(movable || pickable) && (
          <mesh geometry={HIT_GEO} {...handlers}>
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
        )}
      </group>
      {movable && (
        <mesh ref={halo} geometry={HALO_GEO} position={[target.x, 0.02, target.z]} rotation-x={-Math.PI / 2}>
          <meshBasicMaterial color={selected ? '#ffe066' : color.light} transparent toneMapped={false} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}

function GhostLabel({ text, color }) {
  const texture = useMemo(() => makeLabelTexture(text, color), [text, color]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position-y={1.25} scale={[2.4, 0.6, 1]} renderOrder={12}>
      <spriteMaterial map={texture} transparent depthTest={false} depthWrite={false} toneMapped={false} />
    </sprite>
  );
}

const moveLabel = (move) => (move.kind === 'enterCenter' ? 'Shortcut' : move.capture ? 'Capture!' : move.kind === 'exitCenter' ? 'Out of center' : `Move ${move.path.length}`);

function Ghost({ move, color = SEAT_COLORS[move.seat], strong, label, onMove, layout }) {
  const ref = useRef();
  const ring = useRef();
  const target = worldOf(move.seat, move.to, move.marble, layout);
  useTouchTarget(ref, () => {
    setCursor(false);
    onMove(move.id);
  });
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    ref.current.position.y = REST_Y + 0.25 + Math.sin(t * 4) * 0.07;
    ring.current.scale.setScalar(1 + (Math.sin(t * 6) * 0.5 + 0.5) * 0.2);
  });
  return (
    <group position={[target.x, 0, target.z]}>
      <mesh
        ref={ref}
        geometry={GHOST_GEO}
        onClick={(e) => {
          e.stopPropagation();
          if (touchActive()) return;
          setCursor(false);
          onMove(move.id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setCursor(true);
        }}
        onPointerOut={() => setCursor(false)}
      >
        <meshStandardMaterial color={color.light} emissive={color.main} emissiveIntensity={0.7} transparent opacity={strong ? 0.6 : 0.35} depthWrite={false} />
      </mesh>
      <mesh ref={ring} geometry={GHOST_RING_GEO} position-y={0.03} rotation-x={-Math.PI / 2}>
        <meshBasicMaterial color={move.capture ? '#ff4040' : '#ffffff'} transparent opacity={strong ? 0.9 : 0.5} toneMapped={false} depthWrite={false} />
      </mesh>
      {move.capture && (
        <mesh geometry={CAPTURE_RING_GEO} position-y={0.03} rotation-x={-Math.PI / 2}>
          <meshBasicMaterial color="#ff4040" transparent opacity={0.7} toneMapped={false} depthWrite={false} />
        </mesh>
      )}
      {label && <GhostLabel text={label} color={move.capture ? '#ff4040' : color.rainbow ? '#ffffff' : color.light} />}
    </group>
  );
}

// Bringing a marble out of base: the whole dish is the hit target, not just one marble
function BaseDish({ seat, layout, onEnter, onHover }) {
  const [r, c] = layout.BASE_TRAY[seat];
  const geo = useMemo(() => new THREE.CircleGeometry(layout.spec.dishR, 40), [layout]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh
      geometry={geo}
      position={[c, REST_Y + 0.02, r]}
      rotation-x={-Math.PI / 2}
      onClick={(e) => {
        e.stopPropagation();
        if (touchClaimed()) return;
        setCursor(false);
        onEnter();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setCursor(true);
        onHover(true);
      }}
      onPointerOut={() => {
        setCursor(false);
        onHover(false);
      }}
    >
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

function PathDots({ move, color = SEAT_COLORS[move.seat], layout }) {
  if (!move.path || move.path.length < 2) return null;
  return move.path.slice(0, -1).map((cell, i) => {
    const p = worldOf(move.seat, cell, move.marble, layout);
    return (
      <mesh key={i} geometry={PATH_DOT_GEO} position={[p.x, 0.06, p.z]}>
        <meshBasicMaterial color={color.light} toneMapped={false} />
      </mesh>
    );
  });
}

function skinProbes(list) {
  const probes = new THREE.Group();
  list.forEach((skin) => {
    if (!skin) return;
    const body = new THREE.Mesh(skin.geometry || MARBLE_GEO, skin.aura === 'singularity' ? SHADOW_ONLY : skin.material);
    body.castShadow = true;
    probes.add(body);
    if (skin.aura === 'corona') probes.add(coronaProbe());
  });
  return probes;
}

export default function Marbles({ board, skins = [], colors, killFx = [], trails = [], moves, selected, setSelected, hovered, setHovered, onMove, keyMove = null, mySeat = -1, devSeat = -1, layout = CLASSIC_LAYOUT, onSkinSwap }) {
  const basePalette = colors || board.colors || SEAT_COLORS;
  const palette = useRainbow(basePalette);
  const tint = devSeat >= 0 ? palette?.[devSeat] || null : null;
  const seated = (s) => board.active.includes(s);
  const skinKeys = [0, 1, 2, 3].map((s) => (seated(s) ? `${skins[s] || ''}/${basePalette[s]?.main}/${basePalette[s]?.rainbow ? 1 : 0}` : ''));
  // A seat's marbles keep their old skin until the new one is ready; a newly filled seat shows up once its skin is
  const materials = useWarmed(skinKeys.join('|'), () => [0, 1, 2, 3].map((s) => (seated(s) ? marbleSkin(skins[s], s, basePalette[s]) : null)), skinProbes, onSkinSwap);
  useFrame(({ clock }) => materials.forEach((m) => m?.animate?.(clock.elapsedTime)));
  const plans = useMemo(() => planMove(board.lastMove, board, layout, killFx), [board.lastMove, layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const planKey = board.lastMove?.t;
  const focus = selected || hovered;
  const focusMoves = focus ? movesForMarble(moves, focus.seat, focus.marble, board.marbles[focus.seat][focus.marble]) : [];
  // Dev bits ask for marbles straight off the board: every eligible marble becomes clickable and answers on the fx bus
  const [picking, setPicking] = useState(null);
  useEffect(() => fx.on((type, data) => type === 'pickmode' && setPicking(data)), []);
  useEffect(() => setCursor(false), [picking]);
  const hits = board.hits || [];
  const downOf = (seat, marble) => {
    const hit = [...hits].reverse().find((h) => h.victim === seat && h.victimMarble === marble);
    // Once the game actually moves the marble the bit lets go of it, so real moves never look broken
    if (!hit || !samePos(hit.victimAt, board.marbles[seat][marble])) return null;
    const { to, rest } = hitGeo(hit, board);
    return { hit, shift: [rest[0] - to[0], rest[1] - to[1]] };
  };
  // A cut Rocky stays on a moment longer so its limbs can shrink away before it heads home
  const stunt = (board.stunts || []).find((s) => stuntLive(s) || ((s.kind === 'rocky' || s.kind === 'dice') && s.cut && cutClock(s) < CUT_HOLD)) || null;
  const starring = starOf(stunt, board);
  const knocks = stunt?.kind === 'rocky' && starring ? rockyKnocks(stunt, layout, board.marbles) : [];

  const clickMarble = (seat, marble, pos) => {
    const options = movesForMarble(moves, seat, marble, pos);
    if (options.length === 1) {
      setCursor(false);
      setSelected(null);
      onMove(options[0].id);
    } else if (options.length > 1) {
      setSelected(selected && selected.seat === seat && selected.marble === marble ? null : { seat, marble });
    }
  };

  const enterFrom = (seat) => board.marbles[seat].findIndex((pos) => pos.zone === 'base' && moves.some((m) => m.seat === seat && m.kind === 'enter'));

  return (
    <group>
      {board.active.map((seat) => {
        const marble = enterFrom(seat);
        if (marble < 0) return null;
        const pos = board.marbles[seat][marble];
        return <BaseDish key={`dish-${seat}`} seat={seat} layout={layout} onEnter={() => clickMarble(seat, marble, pos)} onHover={(on) => setHovered(on ? { seat, marble } : null)} />;
      })}
      {board.active.map((seat) =>
        materials[seat] && board.marbles[seat].map((pos, marble) => {
          const key = `${seat}-${marble}`;
          const movable = movesForMarble(moves, seat, marble, pos).length > 0;
          return (
            <Marble
              key={key}
              name={`marble-${key}`}
              seat={seat}
              color={palette[seat] || SEAT_COLORS[seat]}
              target={worldOf(seat, pos, marble, layout)}
              plan={plans[key]}
              planKey={planKey}
              material={materials[seat].material}
              geometry={materials[seat].geometry}
              upright={materials[seat].upright}
              aura={materials[seat].aura}
              keel={['wild', 'unlucky'].includes(skinKey(skins[seat]))}
              movable={movable}
              selected={!!selected && selected.seat === seat && selected.marble === marble}
              hovered={!!hovered && hovered.seat === seat && hovered.marble === marble}
              onClick={() => clickMarble(seat, marble, pos)}
              onHover={(on) => setHovered(on ? { seat, marble } : null)}
              mySeat={mySeat}
              killFx={killFx}
              trail={trails[seat]}
              palette={palette}
              tint={tint}
              down={downOf(seat, marble)}
              pickable={!!picking && seat !== picking.notSeat && !picking.skip?.includes(`${seat}:${marble}`)}
              onPick={() => fx.emit('picked', { seat, marble })}
              stunt={stunt}
              star={starring && stunt.seat === seat && stunt.marble === marble}
              knock={knocks.find((k) => k.seat === seat && k.marble === marble && samePos(k.from, pos))}
              seed={seat * 5 + marble}
              layout={layout}
            />
          );
        })
      )}
      {focusMoves.map((mv) => (
        <group key={`g-${mv.id}`}>
          <Ghost
            move={mv}
            color={palette[mv.seat] || SEAT_COLORS[mv.seat]}
            strong={!!selected && (!keyMove || keyMove === mv.id)}
            label={keyMove === mv.id ? `${moveLabel(mv)} · Enter` : focusMoves.length > 1 ? moveLabel(mv) : null}
            onMove={onMove}
            layout={layout}
          />
          <PathDots move={mv} color={palette[mv.seat] || SEAT_COLORS[mv.seat]} layout={layout} />
        </group>
      ))}
    </group>
  );
}
