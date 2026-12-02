import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { fx } from './fx';
import { MARBLE_GEO, MARBLE_R } from './marbleGeometry';
import { TABLE_Y } from './Board';
import { makeCanvas } from './textures';
import { screenTarget } from './ufoWarm';
import { SEAT_COLORS } from '../game/geometry';
import { clamp01 } from '../game/hits';
import { VAR, VAR_FEED_ASPECT, VAR_FEED_FOV, stuntClock, varFeedShot, varGeo, varGhosts, varReplay } from '../game/stunts';

const easeOut = (t) => 1 - (1 - t) ** 3;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const TRAIL = [0, 0.018, 0.036, 0.054];
const GHOST_GEO = new THREE.SphereGeometry(0.335, 24, 16);
const WHEEL_GEO = new THREE.CylinderGeometry(0.09, 0.09, 0.06, 12);
const POLE_GEO = new THREE.CylinderGeometry(0.045, 0.045, 1.1, 10);
const CART = new THREE.MeshStandardMaterial({ color: '#2b2f36', roughness: 0.55, metalness: 0.4 });
const RUBBER = new THREE.MeshStandardMaterial({ color: '#111214', roughness: 0.9 });
const BEZEL = new THREE.MeshStandardMaterial({ color: '#15171b', roughness: 0.4, metalness: 0.2 });
const SCREEN_W = 1.5;
const SCREEN_H = 0.94;
const SCREEN_Y = 1.45;
const FOOTAGE_S = 2.4;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

function ghostMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { tint: { value: new THREE.Color(color) }, opacity: { value: 0 }, time: { value: 0 } },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float opacity;
      uniform float time;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 1.6);
        float line = 0.45 + 0.55 * step(0.5, fract(gl_FragCoord.y / 4.0));
        float roll = 0.75 + 0.5 * smoothstep(0.0, 0.08, fract(gl_FragCoord.y / 260.0 - time * 0.35)) * (1.0 - smoothstep(0.08, 0.2, fract(gl_FragCoord.y / 260.0 - time * 0.35)));
        vec3 col = mix(tint, vec3(0.72, 0.95, 1.0), 0.55);
        gl_FragColor = vec4(col * line * roll, opacity * (0.35 + 0.65 * rim) * line);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

function refTexture() {
  const [canvas, ctx] = makeCanvas(256, 128);
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i % 2 ? '#141414' : '#f2f2f2';
    ctx.fillRect(i * 16, 0, 16, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Broadcast furniture over the live feed: scanlines, the VAR bug and timecode, a ring on the contact, and the verdict card
function drawOverlay(ctx, state, t, ring) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (state !== 'play') {
    ctx.fillStyle = '#04121a';
    ctx.fillRect(0, 0, W, H);
  }
  if (state === 'verdict') {
    ctx.fillStyle = '#e9f6ff';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CAPTURE', W / 2, H / 2 - 6);
    ctx.fillText('STANDS', W / 2, H / 2 + 30);
  }
  if (state === 'play') {
    const glow = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.7);
    glow.addColorStop(0, 'rgba(40, 120, 150, 0.08)');
    glow.addColorStop(1, 'rgba(0, 10, 20, 0.6)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    if (ring) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(ring[0] * W, ring[1] * H, H * 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 2);
  ctx.fillStyle = 'rgba(4, 18, 26, 0.75)';
  ctx.fillRect(0, 0, W, 30);
  ctx.fillStyle = '#e9f6ff';
  ctx.font = 'bold 16px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('VAR', 10, 21);
  ctx.textAlign = 'right';
  const frames = Math.floor(t * 25) % 25;
  ctx.fillText(state === 'verdict' ? 'FINAL' : `00:${String(Math.floor(t) % 60).padStart(2, '0')}:${String(frames).padStart(2, '0')}`, W - 10, 21);
}

export function VarFx({ stunt, layout, colors = SEAT_COLORS }) {
  const root = useRef();
  const ref = useRef();
  const refBall = useRef();
  const monitor = useRef();
  const ghosts = useRef([]);
  const fired = useRef(new Set());
  const held = useRef(false);
  const rolled = useRef({ dist: 0, last: null });
  const geo = useMemo(() => varGeo(stunt, layout), [stunt, layout]);
  const tint = colors[stunt.seat]?.main || '#7fd8ff';
  const victimTint = colors[stunt.move.capture.seat]?.main || '#7fd8ff';
  const mats = useMemo(() => TRAIL.flatMap(() => [ghostMaterial(tint), ghostMaterial(victimTint)]), [tint, victimTint]);
  const stripes = useMemo(() => new THREE.MeshStandardMaterial({ map: refTexture(), roughness: 0.35 }), []);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const screen = useMemo(() => {
    const [canvas, ctx] = makeCanvas(400, 250);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const feed = screenTarget(400, 250);
    return {
      ctx,
      tex,
      feed,
      cam: new THREE.PerspectiveCamera(VAR_FEED_FOV, VAR_FEED_ASPECT, 0.1, 120),
      mat: new THREE.MeshBasicMaterial({ map: feed.texture, toneMapped: false }),
      over: new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }),
      key: null,
      last: -Infinity,
    };
  }, []);
  useEffect(() => () => {
    mats.forEach((m) => m.dispose());
    stripes.map.dispose();
    stripes.dispose();
    screen.tex.dispose();
    screen.feed.dispose();
    screen.mat.dispose();
    screen.over.dispose();
  }, [mats, stripes, screen]);
  useEffect(() => () => {
    if (held.current) fx.emit('unfocus');
  }, []);

  const angle = Math.atan2(geo.face[0], geo.face[1]);

  useFrame(({ clock }) => {
    const t = stuntClock(stunt);
    const on = !stunt.cut && t < VAR.end;
    root.current.visible = on;
    if (!on) {
      if (held.current) {
        held.current = false;
        fx.emit('unfocus');
      }
      return;
    }
    const once = (key, at, fn) => {
      if (t < at || fired.current.has(key)) return;
      fired.current.add(key);
      fn();
    };
    const world = (x, z, y = 0) => root.current.localToWorld(_a.set(x, y, z)).toArray();
    const [mx, mz] = geo.monitor;
    const [hx, hz] = geo.hit;
    const [rx, rz] = geo.ref;
    const wide = Math.hypot(mx - hx, mz - hz);
    once('frame', VAR.chyron, () => {
      held.current = true;
      fx.emit('orbit', { at: world((mx + hx) / 2, (mz + hz) / 2), y: 0.2, radius: Math.max(6.5, wide * 1.3 + 4.5), phi: 1.02, speed: 0.05, ease: true, cinematic: true });
    });
    once('look', VAR.ponder, () => {
      // Square on to the screen from over the ref's shoulder, so the whole monitor and the ref stay in frame
      const [ox, , oz] = world(0, 0);
      const [fwx, , fwz] = world(geo.face[0], geo.face[1]);
      const theta = Math.atan2(fwx - ox, fwz - oz) + 0.3;
      fx.emit('orbit', { at: world((mx + rx) / 2, (mz + rz) / 2), y: SCREEN_Y * 0.6 + TABLE_Y, radius: 4.6, phi: 1.25, theta, speed: 0.01, ease: true, cinematic: true });
    });
    once('home', VAR.refOut + 0.6, () => {
      held.current = false;
      fx.emit('unfocus');
    });

    // The ref and his cart roll in together, stop square to the capture, and leave the same way
    const inK = easeOut(clamp01((t - VAR.refIn) / (VAR.refStop - VAR.refIn)));
    const outK = easeInOut(clamp01((t - VAR.refOut) / (VAR.lightsUp - VAR.refOut)));
    const away = 1 - inK + outK;
    const [ex, ez] = geo.enter;
    const pondering = clamp01((t - VAR.ponder) / (VAR.verdict - VAR.ponder));
    const creep = t < VAR.verdict ? easeInOut(pondering) * 0.28 : 0.28 * (1 - clamp01((t - VAR.verdict) / 0.5));
    const fx0 = geo.face[0];
    const fz0 = geo.face[1];
    const hop = t > VAR.verdict && t < VAR.verdict + 0.55 ? Math.sin((Math.PI * (t - VAR.verdict)) / 0.55) * 0.55 : 0;
    const bob = t > VAR.refStop && t < VAR.refOut ? Math.abs(Math.sin(t * 2.2)) * 0.03 * (1 - pondering) : 0;
    const refX = rx + ex * away - fx0 * creep;
    const refZ = rz + ez * away - fz0 * creep;
    monitor.current.position.set(mx + ex * away, TABLE_Y, mz + ez * away);
    monitor.current.rotation.z = (inK < 1 || outK > 0) && away > 0.01 ? Math.sin(t * 23) * 0.012 : 0;
    ref.current.position.set(refX, TABLE_Y + MARBLE_R + hop + bob, refZ);
    const r = rolled.current;
    _b.set(refX, 0, refZ);
    if (r.last) {
      const step = _b.distanceTo(r.last);
      if (step > 1e-5) {
        _a.subVectors(_b, r.last).normalize();
        refBall.current.rotateOnWorldAxis(_a.set(_a.z, 0, -_a.x), step / MARBLE_R);
      }
      r.last.copy(_b);
    } else r.last = _b.clone();
    ref.current.rotation.set(-0.35 * easeInOut(pondering) * (t < VAR.verdict ? 1 : 0), 0, 0);

    // Ghost footage: real marbles never move, these do
    const rp = varReplay(t);
    ghosts.current.forEach((g, i) => {
      if (!g) return;
      const who = i % 2;
      const k = Math.floor(i / 2);
      const live = !!rp && rp.fade > 0 && (k === 0 || rp.pass === 1 || rp.pass === 2);
      g.visible = live;
      if (!live) return;
      const p = varGhosts(geo, Math.max(0, rp.u - TRAIL[k]));
      const at = who ? p.victim : p.attacker;
      g.position.set(at[0], 0.07 + MARBLE_R + at[1], at[2]);
      g.scale.setScalar(1 - k * 0.04);
      mats[i].uniforms.opacity.value = rp.fade * (k ? 0.32 / k : 0.9) * (0.85 + 0.15 * Math.sin(clock.elapsedTime * 40 + i));
    });
    mats.forEach((m) => {
      m.uniforms.time.value = clock.elapsedTime;
    });

    const state = t < VAR.replay - 0.3 ? 'off' : t >= VAR.verdict ? 'verdict' : 'play';
    const clip = rp ? rp.u * FOOTAGE_S : 0;
    let ring = null;
    // About 30fps while the footage moves; once it freezes on the contact the feed barely changes, so 5fps
    const fresh = state === 'play' && clock.elapsedTime - screen.last >= (t >= VAR.frozen ? 0.2 : 1 / 31);
    if (fresh) {
      screen.last = clock.elapsedTime;
      // Film the ghosts from the broadcast camera, with the ref and his cart kept out of shot
      const shot = varFeedShot(geo, easeInOut(clamp01((t - VAR.pass2) / (VAR.frozen - VAR.pass2))));
      const { cam } = screen;
      root.current.localToWorld(cam.position.set(shot.eye[0], shot.eye[1], shot.eye[2]));
      cam.lookAt(root.current.localToWorld(_c.set(shot.look[0], shot.look[1], shot.look[2])));
      cam.updateMatrixWorld();
      // The real attacker and victim sit where the capture left them, so keep them out of the footage the ghosts are re-enacting
      const actors = [`marble-${stunt.seat}-${stunt.marble}`, `marble-${stunt.move.capture.seat}-${stunt.move.capture.marble}`].map((n) => scene.getObjectByName(n)).filter((o) => o?.visible);
      actors.forEach((o) => (o.visible = false));
      monitor.current.visible = false;
      ref.current.visible = false;
      const previous = gl.getRenderTarget();
      const shadows = gl.shadowMap.autoUpdate;
      gl.shadowMap.autoUpdate = false;
      try {
        gl.setRenderTarget(screen.feed);
        gl.render(scene, cam);
      } finally {
        gl.setRenderTarget(previous);
        gl.shadowMap.autoUpdate = shadows;
        monitor.current.visible = true;
        ref.current.visible = true;
        actors.forEach((o) => (o.visible = true));
      }
      if (rp && varGhosts(geo, rp.u).contact) {
        root.current.localToWorld(_c.set(geo.hit[0], 0.07 + MARBLE_R, geo.hit[1])).project(cam);
        ring = [(_c.x + 1) / 2, (1 - _c.y) / 2];
      }
    }
    const key = `${state}:${Math.floor(t * 12)}:${ring ? 'ring' : ''}`;
    if (key !== screen.key && (state !== 'play' || fresh)) {
      screen.key = key;
      drawOverlay(screen.ctx, state, clip, ring);
      screen.tex.needsUpdate = true;
    }
  });

  return (
    <group ref={root} visible={false}>
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <mesh key={i} ref={(m) => (ghosts.current[i] = m)} geometry={GHOST_GEO} material={mats[i]} renderOrder={5} visible={false} />
      ))}
      <group ref={monitor} rotation-y={angle}>
        <mesh material={CART} position={[0, 0.16, 0]} castShadow>
          <boxGeometry args={[0.9, 0.08, 0.6]} />
        </mesh>
        {[[-0.36, -0.24], [0.36, -0.24], [-0.36, 0.24], [0.36, 0.24]].map(([x, z]) => (
          <mesh key={`${x}${z}`} geometry={WHEEL_GEO} material={RUBBER} position={[x, 0.09, z]} rotation-z={Math.PI / 2} />
        ))}
        <mesh geometry={POLE_GEO} material={CART} position={[0, 0.72, -0.22]} castShadow />
        <mesh material={BEZEL} position={[0, SCREEN_Y, -0.12]} castShadow>
          <boxGeometry args={[SCREEN_W + 0.14, SCREEN_H + 0.14, 0.1]} />
        </mesh>
        <mesh material={screen.mat} position={[0, SCREEN_Y, -0.065]}>
          <planeGeometry args={[SCREEN_W, SCREEN_H]} />
        </mesh>
        <mesh material={screen.over} position={[0, SCREEN_Y, -0.062]} renderOrder={6}>
          <planeGeometry args={[SCREEN_W, SCREEN_H]} />
        </mesh>
      </group>
      <group ref={ref}>
        <mesh ref={refBall} geometry={MARBLE_GEO} material={stripes} castShadow />
      </group>
    </group>
  );
}
