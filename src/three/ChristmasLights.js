import React, { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';

const WIRE_R = 0.035;
const WIRE_Y = 0.035;
const PITCH = 1.22;
const SPLAY = 1.25;
const BULB_OUT = 0.34;
const BULB_R = 0.14;
const BULB_LEN = 0.38;
export const BULB_REACH = BULB_OUT + BULB_LEN / 2;
const DIE_FOOT = 0.6;
const JITTER = 0.4 * Math.SQRT2;
const COLORS = ['#ff3b30', '#ffc94a', '#2ecc5a', '#3d8bff'];

const spot = ([r, c]) => ({ x: c, z: r });

export function keepOut(layout) {
  const { halfWidth: W, halfLength: L, dishR } = layout.spec;
  const corners = [[-W, -L], [W, -L], [W, -W], [L, -W], [L, W], [W, W], [W, L], [-W, L], [-W, W], [-L, W], [-L, -W], [-W, -W]];
  return [
    ...corners.map(([x, z]) => ({ x, z, r: 0.09 })),
    ...layout.BASE_TRAY.map((p) => ({ ...spot(p), r: dishR + 0.12 })),
    ...layout.DIE_SPOT.map((p) => ({ ...spot(p), r: DIE_FOOT + JITTER })),
  ];
}

// Rounded square around the board and dishes with gentle slack, like a real cord laid by hand
export function lightLayout(layout) {
  const { spec } = layout;
  const half = Math.max(spec.halfLength + 1.5, Math.abs(spec.dieSpot[0]) + 2.25);
  const maxDiag = Math.hypot(...spec.baseCenter) + spec.dishR + 1.85;
  const hull = [];
  for (let i = 0; i < 160; i++) {
    const a = (i / 160) * Math.PI * 2;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const k = 1 / (Math.abs(dx) ** 8 + Math.abs(dz) ** 8) ** (1 / 8);
    const rad = Math.min(k * half, maxDiag) + 0.35 * Math.sin(a * 9) + 0.12 * Math.sin(a * 23 + 1);
    hull.push(new THREE.Vector3(dx * rad, WIRE_Y, dz * rad));
  }
  const curve = new THREE.CatmullRomCurve3(hull, true);
  curve.arcLengthDivisions = 4000;
  const count = Math.round(curve.getLength() / PITCH);
  const bulbs = Array.from({ length: count }, (_, i) => {
    const t = i / count;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const yaw = Math.atan2(tan.x, tan.z) + (i % 2 ? SPLAY : -SPLAY);
    return { x: p.x, z: p.z, yaw, dx: Math.sin(yaw), dz: Math.cos(yaw), color: COLORS[i % COLORS.length] };
  });
  const wire = Array.from({ length: 600 }, (_, i) => {
    const p = curve.getPointAt(i / 600);
    return [p.x, p.y, p.z];
  });
  return { curve, wire, bulbs, obstacles: keepOut(layout) };
}

const BULB_GEO = new THREE.SphereGeometry(1, 18, 12);
const SOCKET_GEO = new THREE.CylinderGeometry(0.06, 0.07, 0.14, 10).rotateX(Math.PI / 2);
const GLOW_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const ONE = new THREE.Vector3(1, 1, 1);
const BULB_SCALE = new THREE.Vector3(BULB_R, BULB_R, BULB_LEN / 2);
const GLOW_SCALE = new THREE.Vector3(2.4, 1, 2.4);
const UP = new THREE.Vector3(0, 1, 0);

let glowTexture;
function glowMap() {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

export default function ChristmasLights({ layout, y = 0 }) {
  const { curve, bulbs } = useMemo(() => lightLayout(layout), [layout]);
  const wireGeo = useMemo(() => new THREE.TubeGeometry(curve, 600, WIRE_R, 6, true), [curve]);
  const materials = useMemo(() => ({
    wire: new THREE.MeshStandardMaterial({ color: '#163a22', roughness: 0.6 }),
    socket: new THREE.MeshStandardMaterial({ color: '#1d4a2b', roughness: 0.5 }),
    bulb: new THREE.MeshBasicMaterial({ toneMapped: false }),
    glow: new THREE.MeshBasicMaterial({ map: glowMap(), transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
  }), []);
  useLayoutEffect(() => () => {
    wireGeo.dispose();
    Object.values(materials).forEach((m) => m.dispose());
  }, [wireGeo, materials]);

  const bulbRef = useRef();
  const socketRef = useRef();
  const glowRef = useRef();
  const base = useMemo(() => bulbs.map((b) => new THREE.Color(b.color)), [bulbs]);
  const still = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)'), []);

  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const at = new THREE.Vector3();
    bulbs.forEach((b, i) => {
      q.setFromAxisAngle(UP, b.yaw);
      const along = (d, h) => at.set(b.x + b.dx * d, h, b.z + b.dz * d);
      socketRef.current.setMatrixAt(i, m.compose(along(0.12, 0.06), q, ONE));
      bulbRef.current.setMatrixAt(i, m.compose(along(BULB_OUT, 0.1), q, BULB_SCALE));
      glowRef.current.setMatrixAt(i, m.compose(along(0.4, 0.02), q, GLOW_SCALE));
      bulbRef.current.setColorAt(i, base[i]);
      glowRef.current.setColorAt(i, base[i]);
    });
    [bulbRef, socketRef, glowRef].forEach((r) => {
      r.current.instanceMatrix.needsUpdate = true;
      if (r.current.instanceColor) r.current.instanceColor.needsUpdate = true;
    });
  }, [bulbs, base]);

  const lit = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    if (still?.matches || !bulbRef.current) return;
    const t = clock.elapsedTime;
    bulbs.forEach((_, i) => {
      lit.copy(base[i]).multiplyScalar(0.62 + 0.38 * (0.5 + 0.5 * Math.sin(t * 1.7 - i * 0.9)) ** 2);
      bulbRef.current.setColorAt(i, lit);
      glowRef.current.setColorAt(i, lit);
    });
    bulbRef.current.instanceColor.needsUpdate = true;
    glowRef.current.instanceColor.needsUpdate = true;
  });

  return (
    <group position-y={y}>
      <mesh geometry={wireGeo} material={materials.wire} castShadow />
      <instancedMesh key={`s${bulbs.length}`} ref={socketRef} args={[SOCKET_GEO, materials.socket, bulbs.length]} />
      <instancedMesh key={`b${bulbs.length}`} ref={bulbRef} args={[BULB_GEO, materials.bulb, bulbs.length]} />
      <instancedMesh key={`g${bulbs.length}`} ref={glowRef} args={[GLOW_GEO, materials.glow, bulbs.length]} renderOrder={4} />
    </group>
  );
}
