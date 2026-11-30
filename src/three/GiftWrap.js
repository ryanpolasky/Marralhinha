import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';

export const GIFT_WRAP = { wrap: 0.24, pop: 0.40, settle: 0.36, home: 0.21, lift: 0.14 };

const TAU = Math.PI * 2;
const GOLD = '#f4b866';
const CREAM = '#fff1ca';
const CRANBERRY = '#b62d4a';
const HEM = new THREE.TorusGeometry(0.49, 0.044, 10, 48);
const STITCH = new THREE.BoxGeometry(0.18, 0.038, 0.045);
const STITCH_INK = new THREE.MeshBasicMaterial();
const STITCH_ARMS = [-0.72, 0.72].map((angle) => new THREE.Matrix4().makeRotationZ(angle));
const stitchPose = new THREE.Object3D();
const stitchArm = new THREE.Matrix4();
const stage = (t, start, end) => THREE.MathUtils.clamp((t - start) / (end - start), 0, 1);
const out = (p) => 1 - (1 - p) ** 3;
const sine = (p) => Math.sin(Math.PI * p);

function Present({ node }) {
  return <group ref={node}>
    <mesh>
      <boxGeometry args={[0.72, 0.70, 0.72]} /><meshStandardMaterial color={CRANBERRY} roughness={0.68} />
    </mesh>
    <mesh position-y={0.31}>
      <boxGeometry args={[0.78, 0.16, 0.78]} /><meshStandardMaterial color="#d44a60" roughness={0.64} />
    </mesh>
    <mesh>
      <boxGeometry args={[0.16, 0.80, 0.79]} /><meshStandardMaterial color={GOLD} roughness={0.52} />
    </mesh>
    <mesh>
      <boxGeometry args={[0.79, 0.80, 0.16]} /><meshStandardMaterial color={GOLD} roughness={0.52} />
    </mesh>
    {[-1, 1].map((side) => <mesh key={side} position={[side * 0.15, 0.49, 0]} rotation-z={side * 0.37} scale={[1, 0.62, 1]}>
      <torusGeometry args={[0.16, 0.049, 10, 20]} /><meshStandardMaterial color={GOLD} roughness={0.45} />
    </mesh>)}
    <mesh position-y={0.42}>
      <sphereGeometry args={[0.086, 12, 10]} /><meshStandardMaterial color={CREAM} roughness={0.53} />
    </mesh>
  </group>;
}

function Stitches({ node, count, color }) {
  useLayoutEffect(() => {
    const mesh = node.current;
    const palette = [CREAM, color, GOLD].map((ink) => new THREE.Color(ink));
    for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, palette[Math.floor(i / 2) % palette.length]);
    mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }, [node, color]);
  return <instancedMesh ref={node} args={[STITCH, STITCH_INK, count * 2]} frustumCulled={false} />;
}

function spread(mesh, p, y) {
  mesh.visible = p >= 0 && p < 1;
  if (!mesh.visible) return;
  mesh.position.y = y;
  const count = mesh.count / 2;
  for (let i = 0; i < count; i++) {
    const angle = i * TAU / count;
    const radius = 0.44 + out(p) * (1.0 + (i % 3) * 0.10);
    stitchPose.position.set(Math.cos(angle) * radius, sine(p) * (0.42 + i % 2 * 0.2) + 0.08, Math.sin(angle) * radius * 0.75);
    stitchPose.rotation.set(i * 0.44 + p * 3, angle + p * 2, i * 0.8 + p * 3);
    stitchPose.scale.setScalar(1.15 * (1 - p));
    stitchPose.updateMatrix();
    STITCH_ARMS.forEach((arm, side) => mesh.setMatrixAt(i * 2 + side, stitchArm.multiplyMatrices(stitchPose.matrix, arm)));
  }
  mesh.instanceMatrix.needsUpdate = true;
}

function Parcel({ slot, timeScale }) {
  const group = useRef();
  const present = useRef();
  const bands = useRef();
  const ring = useRef();
  const impact = useRef();
  const burst = useRef();
  useFrame((_, dt) => {
    const { pop, settle } = GIFT_WRAP;
    const t = slot.age;
    group.current.visible = t < pop + settle;
    if (!group.current.visible) return;
    slot.age += Math.min(dt, 0.05) * timeScale;
    group.current.position.set(...slot.at);
    const c = Math.min(t / pop, 1);
    const hit = t / 0.31;
    const ribbons = bands.current;
    ribbons.visible = c < 0.74;
    ribbons.position.y = -0.18 + c * 0.34;
    ribbons.rotation.set(c * 3, c * 5, c * 3);
    ribbons.scale.setScalar(1.2 - 0.45 * c);

    ring.current.visible = hit < 1;
    if (ring.current.visible) {
      ring.current.position.y = -0.24 + 0.25 * (1 - hit);
      ring.current.scale.setScalar(0.75 + 1.7 * out(hit));
      ring.current.material.opacity = 0.94 * (1 - hit);
    }
    spread(impact.current, hit, -0.13);
    spread(burst.current, (t - pop) / settle, 0.74);

    const box = present.current;
    box.visible = c > 0.15 && t < pop;
    if (box.visible) {
      const build = out(stage(c, 0.15, 0.64));
      const launch = stage(c, 0.60, 1);
      const stretch = build * (1 + launch * 0.16);
      box.position.y = -0.16 + 0.99 * launch * launch;
      box.rotation.set(0, 0.30 + 0.61 * build, -0.23 * sine(build) + launch * 0.29);
      box.scale.set(stretch, stretch, build);
    }
  });

  return <group ref={group} visible={false}>
    <Present node={present} />
    <group ref={bands}>
      <mesh geometry={HEM} rotation-x={Math.PI / 2}><meshBasicMaterial color={GOLD} /></mesh>
      <mesh geometry={HEM} rotation-y={Math.PI / 2}><meshBasicMaterial color={CRANBERRY} /></mesh>
    </group>
    <mesh ref={ring} geometry={HEM} rotation-x={-Math.PI / 2}>
      <meshBasicMaterial color="#ffacb3" transparent depthWrite={false} />
    </mesh>
    <Stitches node={impact} count={7} color={CRANBERRY} />
    <Stitches node={burst} count={14} color="#70e59c" />
  </group>;
}

export default function GiftWrap({ bus, timeScale }) {
  const slots = useMemo(() => Array.from({ length: 4 }, () => ({ age: Infinity, at: null })), []);
  const cursor = useRef(0);
  useEffect(() => bus.on((type, data) => {
    if (type !== 'gift-wrap') return;
    const slot = slots[cursor.current];
    slot.age = 0;
    slot.at = data.at;
    cursor.current = (cursor.current + 1) % slots.length;
  }), [bus, slots]);
  return slots.map((slot, i) => <Parcel key={i} slot={slot} timeScale={timeScale} />);
}
