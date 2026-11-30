import React, { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';

const WALL = 0.09;
const WIRE_OUT = 0.03;
const WIRE_Y = -0.3;
const WIRE_R = 0.028;
const PITCH = 0.52;
const REACH = 0.28;
const MIN_REACH = 0.12;
const BULB_R = 0.085;
const DIE_REACH = 0.6 + 0.4 * Math.SQRT2;
const DISH_LIP = 0.12;
const GAP = 0.05;
const COLORS = ['#ff3b30', '#ffc94a', '#2ecc5a', '#3d8bff'];

export function outline({ halfWidth: W, halfLength: L }) {
  const corners = [[-W, -L], [W, -L], [W, -W], [L, -W], [L, W], [W, W], [W, L], [-W, L], [-W, W], [-L, W], [-L, -W], [-W, -W]];
  const radius = Math.min(0.65, W * 0.35);
  const path = new THREE.Path();
  corners.forEach((p, i) => {
    const toward = (b) => {
      const len = Math.hypot(b[0] - p[0], b[1] - p[1]);
      return [p[0] + ((b[0] - p[0]) / len) * radius, p[1] + ((b[1] - p[1]) / len) * radius];
    };
    const a = toward(corners[(i + 11) % 12]);
    const b = toward(corners[(i + 1) % 12]);
    if (i === 0) path.moveTo(...a);
    else path.lineTo(...a);
    path.quadraticCurveTo(p[0], p[1], ...b);
  });
  path.closePath();
  return path;
}


// Spots along the board wall, with the bulbs shortened or dropped wherever a dish or a landing die would touch them
export function lightLayout(layout) {
  const { spec } = layout;
  const path = outline(spec);
  const n = Math.round(path.getLength() / 0.05);
  const pts = path.getSpacedPoints(n).slice(0, n);
  const out = THREE.ShapeUtils.isClockWise(pts) ? -1 : 1;
  const ring = pts.map((p, i) => {
    const a = pts[(i + n - 1) % n];
    const b = pts[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: p.x, z: p.y, nx: (out * (b.y - a.y)) / len, nz: (out * (a.x - b.x)) / len };
  });
  const wire = ring.map((p) => [p.x + p.nx * (WALL + WIRE_OUT), WIRE_Y, p.z + p.nz * (WALL + WIRE_OUT)]);
  const obstacles = [
    ...layout.BASE_TRAY.map(([r, c]) => ({ x: c, z: r, r: spec.dishR + DISH_LIP })),
    ...layout.DIE_SPOT.map(([r, c]) => ({ x: c, z: r, r: DIE_REACH })),
  ];
  const step = Math.round(PITCH / 0.05);
  const bulbs = [];
  for (let i = 0; i < n; i += step) {
    const p = ring[i];
    const base = WALL + WIRE_OUT;
    const room = Math.min(...obstacles.map((o) => {
      let lo = 0;
      for (let d = 0; d <= REACH + BULB_R; d += 0.01) {
        if (Math.hypot(p.x + p.nx * (base + d) - o.x, p.z + p.nz * (base + d) - o.z) < o.r + GAP) break;
        lo = d;
      }
      return lo;
    }));
    const reach = Math.min(REACH, room - BULB_R);
    if (reach < MIN_REACH) continue;
    bulbs.push({ x: p.x + p.nx * base, z: p.z + p.nz * base, nx: p.nx, nz: p.nz, reach, color: COLORS[bulbs.length % COLORS.length] });
  }
  return { wire, bulbs };
}

const BULB_GEO = new THREE.SphereGeometry(1, 16, 10);
const SOCKET_GEO = new THREE.CylinderGeometry(0.035, 0.042, 0.09, 10).rotateX(Math.PI / 2);
const GLOW_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const ONE = new THREE.Vector3(1, 1, 1);
const FLAT = new THREE.Quaternion();
const GLOW_SCALE = new THREE.Vector3(1.5, 1, 1.5);

let glowTexture;
function glowMap() {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.4)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

export default function ChristmasLights({ layout, y = 0 }) {
  const { wire, bulbs } = useMemo(() => lightLayout(layout), [layout]);
  const wireGeo = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wire.map((p) => new THREE.Vector3(...p)), true), wire.length, WIRE_R, 6, true), [wire]);
  const materials = useMemo(() => ({
    wire: new THREE.MeshStandardMaterial({ color: '#1b3a26', roughness: 0.55 }),
    socket: new THREE.MeshStandardMaterial({ color: '#21452d', roughness: 0.5 }),
    bulb: new THREE.MeshBasicMaterial({ toneMapped: false }),
    glow: new THREE.MeshBasicMaterial({ map: glowMap(), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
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
    const dir = new THREE.Vector3();
    const tilt = new THREE.Vector3();
    bulbs.forEach((b, i) => {
      dir.set(b.nx, 0.85, b.nz).normalize();
      q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      const half = Math.max(BULB_R * 0.8, (b.reach - 0.07) / 2);
      const along = b.reach - half;
      tilt.set(b.x + dir.x * 0.045, WIRE_Y + dir.y * 0.045, b.z + dir.z * 0.045);
      socketRef.current.setMatrixAt(i, m.compose(tilt, q, ONE));
      tilt.set(b.x + dir.x * along, WIRE_Y + dir.y * along, b.z + dir.z * along);
      bulbRef.current.setMatrixAt(i, m.compose(tilt, q, new THREE.Vector3(BULB_R, BULB_R, half)));
      glowRef.current.setMatrixAt(i, m.compose(new THREE.Vector3(b.x + b.nx * 0.35, 0.012, b.z + b.nz * 0.35), FLAT, GLOW_SCALE));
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
      const k = 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(t * 1.7 - i * 0.9)) ** 2;
      lit.copy(base[i]).multiplyScalar(k);
      bulbRef.current.setColorAt(i, lit);
      glowRef.current.setColorAt(i, lit);
    });
    bulbRef.current.instanceColor.needsUpdate = true;
    glowRef.current.instanceColor.needsUpdate = true;
  });

  return (
    <group>
      <mesh geometry={wireGeo} material={materials.wire} />
      <instancedMesh key={`s${bulbs.length}`} ref={socketRef} args={[SOCKET_GEO, materials.socket, bulbs.length]} />
      <instancedMesh key={`b${bulbs.length}`} ref={bulbRef} args={[BULB_GEO, materials.bulb, bulbs.length]} />
      <group position-y={y}>
        <instancedMesh key={`g${bulbs.length}`} ref={glowRef} args={[GLOW_GEO, materials.glow, bulbs.length]} renderOrder={4} />
      </group>
    </group>
  );
}
