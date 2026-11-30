import React, { useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { MARBLE_GEO } from './marbleGeometry';
import { marbleSkin } from './skins';
import { YARN_MAP } from './yarn';

export const SNAG_CONCEPTS = {
  unspool: { name: 'Unspool', impact: 0.28, release: 0.62, end: 1.20 },
  'gift-trap': { name: 'Gift Trap', impact: 0.30, release: 0.70, end: 1.18 },
  'crochet-yank': { name: 'Crochet Yank', impact: 0.24, release: 0.70, end: 1.22 },
};

const stage = (t, start, end) => THREE.MathUtils.clamp((t - start) / (end - start), 0, 1);
const out = (p) => 1 - (1 - p) ** 3;
const sine = (p) => Math.sin(Math.PI * p);
const lerp = THREE.MathUtils.lerp;
const TAU = Math.PI * 2;
const CONTACT_Y = 0.07;
const GOLD = '#f4b866';
const CREAM = '#fff1ca';
const CRANBERRY = '#b62d4a';
const FIR = '#19694b';

export function snagBeat(kind, t) {
  const { impact, release, end } = SNAG_CONCEPTS[kind];
  return {
    approach: stage(t, 0.09, impact),
    catch: stage(t, impact, release),
    exit: stage(t, release, end),
    impact: t >= impact && t < impact + 0.31,
    burst: t >= release && t < release + 0.36,
    caught: t >= impact,
    released: t >= release,
    done: t >= end,
  };
}

const tube = (points, radius) => new THREE.TubeGeometry(
  new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))),
  Math.max(24, points.length * 2), radius, 7, false,
);
const HOOK = tube([
  [-2.25, 0.08, -0.08], [-0.46, 0.08, -0.08], [-0.14, 0.01, 0.03],
  [0.02, -0.16, 0.20], [0.30, -0.11, 0.23], [0.35, 0.09, 0.12], [0.22, 0.16, 0.06],
], 0.078);
const HEM = new THREE.TorusGeometry(0.49, 0.044, 10, 48);
const BALL_WRAPS = [-0.6, -0.26, 0.12, 0.48].map((tilt) => tube(Array.from({ length: 37 }, (_, i) => {
  const a = (i / 36) * (TAU * 1.22);
  const y = 0.15 * (i / 18 - 1);
  const r = Math.sqrt(0.34 ** 2 - y * y);
  return [r * Math.cos(a), y + Math.sin(a) * tilt * 0.18, r * Math.sin(a)];
}), 0.038));
const SPIRAL = tube(Array.from({ length: 33 }, (_, i) => {
  const k = i / 32, a = TAU * 2.25 * k, r = 0.42 * (1 - 0.43 * k);
  return [r * Math.cos(a), 0.04 + 0.9 * k, r * Math.sin(a)];
}), 0.043);

function Needle({ node }) {
  return <group ref={node} visible={false}>
    <mesh position={[-0.30, 0, 0]} rotation-z={Math.PI / 2}>
      <cylinderGeometry args={[0.065, 0.012, 0.60, 12]} /><meshStandardMaterial color={CREAM} metalness={0.32} roughness={0.36} />
    </mesh>
    <mesh position={[-1.36, 0, 0]} rotation-z={Math.PI / 2}>
      <cylinderGeometry args={[0.078, 0.065, 1.52, 12]} /><meshStandardMaterial color={GOLD} metalness={0.32} roughness={0.38} />
    </mesh>
    <mesh position={[-2.07, 0, 0]} rotation-z={Math.PI / 2}>
      <cylinderGeometry args={[0.105, 0.097, 0.46, 12]} /><meshStandardMaterial color={CRANBERRY} roughness={0.8} />
    </mesh>
    <mesh position={[-2.36, 0, 0]}>
      <sphereGeometry args={[0.17, 16, 12]} /><meshStandardMaterial color={GOLD} roughness={0.45} />
    </mesh>
  </group>;
}

function YarnBall({ node }) {
  return <group ref={node} visible={false}>
    <mesh>
      <sphereGeometry args={[0.34, 24, 16]} /><meshStandardMaterial color="#2868ae" map={YARN_MAP} roughness={1} />
    </mesh>
    {BALL_WRAPS.map((geometry, i) => <mesh key={i} geometry={geometry} rotation={[i * 0.55, i * 0.5, i * 0.25]}>
      <meshStandardMaterial color={i % 2 ? '#94cbff' : '#5aabf1'} map={YARN_MAP} roughness={1} />
    </mesh>)}
  </group>;
}

function Gift({ node }) {
  return <group ref={node} visible={false}>
    <mesh>
      <boxGeometry args={[0.72, 0.70, 0.72]} /><meshStandardMaterial color={CRANBERRY} roughness={0.68} />
    </mesh>
    <mesh position-y={0.31}>
      <boxGeometry args={[0.78, 0.16, 0.78]} /><meshStandardMaterial color="#d44a60" roughness={0.64} />
    </mesh>
    {[[0.16, 0.80, 0.79], [0.79, 0.80, 0.16]].map((size, i) => <mesh key={i}>
      <boxGeometry args={size} /><meshStandardMaterial color={GOLD} roughness={0.52} />
    </mesh>)}
    {[-1, 1].map((side) => <mesh key={side} position={[side * 0.15, 0.49, 0]} rotation-z={side * 0.37} scale={[1, 0.62, 1]}>
      <torusGeometry args={[0.16, 0.049, 10, 20]} /><meshStandardMaterial color={GOLD} roughness={0.45} />
    </mesh>)}
    <mesh position-y={0.42}>
      <sphereGeometry args={[0.086, 12, 10]} /><meshStandardMaterial color={CREAM} roughness={0.53} />
    </mesh>
  </group>;
}

function CrochetHook({ node }) {
  return <group ref={node} visible={false}>
    <mesh geometry={HOOK}><meshStandardMaterial color={GOLD} roughness={0.40} metalness={0.25} /></mesh>
    <mesh position={[-1.84, 0.08, -0.08]} rotation-z={Math.PI / 2}>
      <cylinderGeometry args={[0.13, 0.12, 0.84, 14]} /><meshStandardMaterial color={FIR} roughness={0.78} map={YARN_MAP} />
    </mesh>
  </group>;
}

function ImpactRing({ node, color }) {
  return <mesh ref={node} geometry={HEM} visible={false} rotation-x={-Math.PI / 2}>
    <meshBasicMaterial color={color} transparent depthWrite={false} />
  </mesh>;
}

function Stitches({ node, count, color }) {
  return <group ref={node} visible={false}>
    {Array.from({ length: count }, (_, i) => <group key={i}>
      {[-1, 1].map((side) => <mesh key={side} rotation-z={side * 0.72}>
        <boxGeometry args={[0.18, 0.038, 0.045]} />
        <meshBasicMaterial color={i % 3 === 0 ? CREAM : i % 3 === 1 ? color : GOLD} />
      </mesh>)}
    </group>)}
  </group>;
}

function spread(group, active, progress, centerX, centerY) {
  group.visible = active;
  if (!active) return;
  group.position.set(centerX, centerY, 0);
  group.children.forEach((stitch, i) => {
    const angle = (i / group.children.length) * TAU;
    const radius = 0.44 + out(progress) * (1.0 + (i % 3) * 0.10);
    stitch.position.set(Math.cos(angle) * radius, sine(progress) * (0.42 + i % 2 * 0.2) + 0.08, Math.sin(angle) * radius * 0.75);
    stitch.rotation.set(i * 0.44 + progress * 3, angle + progress * 2, i * 0.8 + progress * 3);
    stitch.scale.setScalar(1.15 * (1 - progress));
  });
}

export default function SnagConcept({ kind }) {
  const actor = useRef();
  const victim = useRef();
  const tool = useRef();
  const prop = useRef();
  const thread = useRef();
  const shock = useRef();
  const stitches = useRef();
  const finale = useRef();
  const unspool = kind === 'unspool', gift = kind === 'gift-trap', crochet = kind === 'crochet-yank';
  const red = marbleSkin('marble.christmas', 0);
  const blue = marbleSkin('marble.christmas', 1);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const { impact, release } = SNAG_CONCEPTS[kind];
    const b = snagBeat(kind, t);
    const hit = stage(t, impact, impact + 0.31);
    const pop = stage(t, release, release + 0.36);
    red.animate?.(t);
    blue.animate?.(t);
    actor.current.position.set(lerp(1.16, 0.62, out(b.approach)), CONTACT_Y + 0.19 * sine(b.approach), -0.22);
    const victimBody = victim.current;
    victimBody.visible = !b.released;
    const a = out(b.approach), c = b.catch, e = b.exit;
    shock.current.visible = b.impact;
    const ring = shock.current;
    ring.position.set(0, 0.16 + 0.25 * (1 - hit), 0);
    ring.scale.setScalar(0.75 + 1.7 * out(hit));
    ring.material.opacity = 0.94 * (1 - hit);
    spread(stitches.current, b.impact, hit, 0, 0.27);

    const item = prop.current;
    let burstX = 0, burstY = 0.55;
    if (unspool) {
      tool.current.visible = t >= 0.10 && e < 0.57;
      tool.current.position.set(lerp(-0.88, 0.03, a) - 1.65 * c * c - e * 2, lerp(1.13, 0.38, a) + c * 0.76 + e, 0.08);
      tool.current.rotation.z = lerp(-0.51, -0.31, a) - 0.20 * c;
      victimBody.position.set(-c * 0.55, CONTACT_Y + sine(c) * 0.25, 0);
      victimBody.rotation.y = c * 4;
      victimBody.scale.setScalar(1 - out(c));
      const yarn = thread.current;
      yarn.visible = c > 0.06 && !b.released;
      yarn.position.set(-0.35 * c, 0.13, 0);
      yarn.rotation.y = c * 10;
      yarn.scale.setScalar(0.68 + sine(c) * 0.52);
      item.visible = t > impact + 0.12 && !b.done;
      item.position.set(-0.38 - 2.44 * e, 0.42 + (e < 0.56 ? 0.66 * sine(e / 0.56) : 0.28 * sine((e - 0.56) / 0.44)), 0.12 + 0.45 * e);
      item.rotation.set(e * 9, e * 3, -e * 7);
      item.scale.setScalar(out(stage(c, 0.34, 0.83)) * (1 - stage(e, 0.79, 1)));
      burstX = -0.45;
    } else if (gift) {
      victimBody.position.set(0, CONTACT_Y + c * 0.24, 0);
      victimBody.scale.setScalar(1 - out(stage(c, 0, 0.6)));
      const bands = thread.current;
      bands.visible = c > 0 && c < 0.74;
      bands.position.set(0, 0.22 + c * 0.34, 0);
      bands.rotation.set(c * 3, c * 5, c * 3);
      bands.scale.setScalar(1.2 - 0.45 * c);
      item.visible = c > 0.15 && !b.released;
      const build = out(stage(c, 0.15, 0.64)), launch = stage(c, 0.60, 1);
      item.position.set(0, 0.24 + 0.99 * launch * launch, 0);
      item.rotation.set(0, 0.30 + 0.61 * build, -0.23 * sine(build) + launch * 0.29);
      item.scale.set(build * (1 + launch * 0.16), build * (1 + launch * 0.16), build);
      burstY = 1.14;
    } else if (crochet) {
      const yank = out(stage(c, 0.20, 1));
      const x = -1.48 * yank;
      const y = CONTACT_Y + 1.07 * sine(yank * 0.60);
      tool.current.visible = t >= 0.10 && e < 0.53;
      tool.current.position.set(lerp(-1.3, -0.10, a) + x - 1.4 * e, lerp(0.86, 0.35, a) + y + e, -0.05);
      tool.current.rotation.z = lerp(-0.4, 0.12, a) - 0.52 * yank;
      victimBody.position.set(x, y, 0);
      victimBody.rotation.z = -yank * 4;
      victimBody.scale.setScalar(1 - stage(c, 0.85, 1) * 0.34);
      item.visible = t >= 0.13 && !b.released;
      item.position.set(x, y + 0.24, 0);
      item.rotation.set(Math.PI / 2 - a * 0.8 + yank * 0.6, 0, a * 2 + yank * 4);
      item.scale.setScalar(lerp(1.75, 0.75, a) * (1 + 0.11 * sine(c)));
      burstX = -1.48;
      burstY = 1.05;
    }
    spread(finale.current, b.burst, pop, burstX, burstY);
  }, -3);

  return <>
    <mesh ref={actor} geometry={MARBLE_GEO} material={red.material} position={[1.16, CONTACT_Y, -0.22]} castShadow />
    <mesh ref={victim} geometry={MARBLE_GEO} material={blue.material} position={[0, CONTACT_Y, 0]} castShadow />
    <ImpactRing node={shock} color={gift ? '#ffacb3' : CREAM} />
    <Stitches node={stitches} count={7} color={gift ? CRANBERRY : '#d2ebf7'} />
    <Stitches node={finale} count={gift ? 14 : 9} color={gift ? '#70e59c' : '#8dcafb'} />
    {unspool && <>
      <Needle node={tool} />
      <YarnBall node={prop} />
      <mesh ref={thread} geometry={SPIRAL} visible={false}><meshStandardMaterial color="#72b7fa" map={YARN_MAP} roughness={1} /></mesh>
    </>}
    {gift && <>
      <Gift node={prop} />
      <group ref={thread} visible={false}>
        <mesh geometry={HEM} rotation-x={Math.PI / 2}><meshBasicMaterial color={GOLD} /></mesh>
        <mesh geometry={HEM} rotation-y={Math.PI / 2}><meshBasicMaterial color={CRANBERRY} /></mesh>
      </group>
    </>}
    {crochet && <>
      <CrochetHook node={tool} />
      <group ref={prop} visible={false}>
        <mesh geometry={HEM}><meshStandardMaterial color={CREAM} map={YARN_MAP} roughness={0.92} /></mesh>
        <mesh geometry={HEM} rotation={[0.30, 0.32, 0]} scale={1.03}><meshStandardMaterial color={CRANBERRY} map={YARN_MAP} roughness={0.92} /></mesh>
      </group>
    </>}
  </>;
}
