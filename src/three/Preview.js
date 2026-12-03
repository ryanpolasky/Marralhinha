import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Lights } from './Stage';
import FrameCap from './FrameCap';
import { tuneRenderer } from './quality';
import { marbleSkin, diceSkin, diceGeometry, animateDiceSkin } from './skins';
import { LeadSlug, HalfFullWater, HALF_FULL_ACRYLIC } from './Die';
import Board, { hasBoardProps } from './Board';
import KillFxLayer from './KillFxLayer';
import Spectacle from './Spectacle';
import { makeFxBus } from './fx';
import { playKillFx, warmKillFx } from './killfx';
import { playTrail } from './trails';
import * as THREE from 'three';
import { MARBLE_GEO, MARBLE_R, victimPlan, hopPosition, wellContact, wellRebound } from './Marbles';
import { ballRock } from './Props';
import { skinKey } from '../game/catalog';
import { SingularityAura } from './Gravity';
import { TapeX, Seep } from './DuctTape';
import { ITEMS } from '../game/catalog';
import { SEAT_COLORS, layoutFor } from '../game/geometry';
import { sfx } from '../game/sound';

function Spinner({ children, speed = 0.6, tilt = 0.35 }) {
  const ref = useRef();
  useFrame(({ clock }, dt) => {
    ref.current.rotation.y += dt * speed;
    ref.current.rotation.x = Math.sin(clock.elapsedTime * 0.8) * tilt * 0.3 + tilt;
  });
  return <group ref={ref}>{children}</group>;
}

const PREVIEW_ENERGY = { current: 0.75 };

function MarblePreview({ itemId, seat, color }) {
  const skin = marbleSkin(itemId, seat, color);
  const anchor = useRef();
  useFrame(({ clock }) => skin.animate?.(clock.elapsedTime));
  if (skin.aura === 'singularity') return <SingularityAura size={0.62} color={color || SEAT_COLORS[seat]} energy={PREVIEW_ENERGY} seed={seat} />;
  return (
    <group>
      <group ref={anchor}>
        <Spinner>
          <mesh material={skin.material} geometry={skin.geometry} scale={skin.geometry ? 1.35 / MARBLE_R : 1}>
            {!skin.geometry && <sphereGeometry args={[1.35, 64, 40]} />}
            {skin.aura === 'duct-tape' && <TapeX size={1.35} />}
                </mesh>
        </Spinner>
      </group>
      {skin.aura === 'duct-tape' && <Seep size={1.35} />}
    </group>
  );
}

function DicePreview({ itemId }) {
  const materials = diceSkin(itemId);
  useFrame(() => animateDiceSkin(materials));
  const geometry = useMemo(() => new RoundedBoxGeometry(1.9, 1.9, 1.9, 6, 0.28), []);
  const orientation = useRef();
  const state = useMemo(() => ({ roll: null, landedAt: -10 }), []);
  const halfFull = skinKey(itemId) === 'unlucky';
  return (
    <Spinner speed={0.8} tilt={0.6}>
      <group ref={orientation}>
        {halfFull && <mesh geometry={geometry} material={HALF_FULL_ACRYLIC} renderOrder={3} />}
        <mesh geometry={diceGeometry(itemId, geometry)} material={materials} renderOrder={4}>
          {skinKey(itemId) === 'loaded' && <LeadSlug size={1.9} />}
        </mesh>
        {halfFull && <HalfFullWater orientation={orientation} state={state} size={1.9} />}
      </group>
    </Spinner>
  );
}

function BoardPreview({ itemId }) {
  return (
    <group scale={itemId === 'board.minecraft' ? 0.115 : hasBoardProps(itemId) ? 0.15 : 0.19} rotation-x={0.75}>
      <Spinner speed={0.3} tilt={0}>
        <Board active={[0, 1, 2, 3]} names={[]} turn={null} skin={itemId} preview />
      </Spinner>
    </group>
  );
}

const CLASSIC = layoutFor('classic');
const BOARD_ORIGIN = [2, 4];
const LANE = 3;
const HOPS = 3;
const HOP_TIME = 0.2;
const START = 0.9;
const PERIOD = 5.5;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const FLIGHTS = ['deflate', 'stage', 'anvil', 'claw', 'wild', 'train', 'unlucky', 'christmas'];
const VICTIM_AT = new THREE.Vector3(0, 0.07, 0);
const ACROSS = new THREE.Vector3(0, 0, -1);

const SET_PREVIEWS = new Set(['wellspring', 'blitz']);

function flightAt({ segs, from: initial = VICTIM_AT }, t) {
  let from = initial;
  let scale = [1, 1, 1];
  for (const seg of segs) {
    const to = seg.scale || scale;
    if (t < seg.dur) {
      const k = Math.max(0, t) / seg.dur;
      const e = easeInOut(k);
      const p = hopPosition(from, seg, k);
      return { p, seg, scale: scale.map((v, j) => v + (to[j] - v) * e) };
    }
    t -= seg.dur;
    from = seg.to;
    scale = to;
  }
  return null;
}

// A strip of the real board: one marble hops three cells onto another, then the kill effect plays. Private bus so nothing leaks into a live game
function FxPreview({ itemId, seat, replay, timeScale }) {
  const bus = useMemo(() => makeFxBus(), [replay]); // eslint-disable-line react-hooks/exhaustive-deps
  const victim = (seat + 1) % 4;
  useMemo(() => warmKillFx(itemId), [itemId]);
  const wellspring = skinKey(itemId) === 'wellspring';
  const set = SET_PREVIEWS.has(skinKey(itemId)) ? skinKey(itemId) : null;
  const attackerSkin = marbleSkin(set ? `marble.${set}` : 'marble.classic', seat);
  const victimSkin = marbleSkin(set ? `marble.${set}` : 'marble.classic', victim);
  const attacker = useRef();
  const target = useRef();
  const fired = useRef(false);
  const flight = useRef(null);
  const origin = useRef(null);
  const stomp = useMemo(() => ({ from: VICTIM_AT.clone().setZ(1), contact: wellContact(VICTIM_AT), segs: wellRebound(VICTIM_AT) }), []);
  useFrame(({ clock }) => {
    if (!origin.current || origin.current.replay !== replay) {
      origin.current = { at: clock.elapsedTime, replay };
      fired.current = false;
      target.current.visible = true;
    }
    const elapsed = (clock.elapsedTime - origin.current.at) * timeScale;
    attackerSkin.animate?.(elapsed);
    victimSkin.animate?.(elapsed);
    const t = elapsed % PERIOD;
    const h = t > START ? Math.min(HOPS, (t - START) / HOP_TIME) : 0;
    const i = Math.min(HOPS - 1, Math.floor(h));
    const e = h >= HOPS ? 1 : h - i;
    const rock = fired.current && skinKey(itemId) === 'wild' ? ballRock(t - START - HOPS * HOP_TIME) : 0;
    attacker.current.position.set(0, 0.07 + (h > 0 && h < HOPS ? Math.sin(Math.PI * e) * 0.45 : 0), LANE - i - easeInOut(e) - rock);
    const contactAt = START + HOPS * HOP_TIME + (wellspring ? 0.04 : 0);
    if (wellspring && t >= START + (HOPS - 1) * HOP_TIME) {
      if (t < contactAt) hopPosition(stomp.from, { to: stomp.contact, height: 0.45 }, (t - START - (HOPS - 1) * HOP_TIME) / (HOP_TIME + 0.04), attacker.current.position);
      else if (!fired.current) attacker.current.position.copy(stomp.contact);
      else attacker.current.position.copy(flightAt({ from: stomp.contact, segs: stomp.segs }, t - origin.current.contactAt)?.p || VICTIM_AT);
    }
    attacker.current.rotation.x = -rock / MARBLE_R;
    if (flight.current) {
      const at = flightAt(flight.current, t - flight.current.at);
      if (at) {
        target.current.position.copy(at.p);
        target.current.scale.fromArray(at.scale);
        if (at.seg.puff) bus.emit('spr', { position: at.p.toArray(), tile: 1, c: ['#f2f4f5', '#dfe5e8'], add: false, speed: 0.3, size: 0.18, size2: 0.5, life: 0.45, a: 0.55, drag: 2 });
      } else {
        target.current.visible = false;
        flight.current = null;
      }
    }
    if (t < START && fired.current) {
      fired.current = false;
      flight.current = null;
      target.current.position.copy(VICTIM_AT);
      target.current.scale.set(1, 1, 1);
      target.current.visible = true;
    } else if ((wellspring ? t >= contactAt : h >= HOPS) && !fired.current) {
      fired.current = true;
      origin.current.contactAt = t;
      const kind = skinKey(itemId);
      if (FLIGHTS.includes(kind)) flight.current = { at: t, segs: victimPlan(kind, VICTIM_AT, new THREE.Vector3(0, 7, 0), {}, ACROSS) };
      else target.current.visible = false;
      sfx.capture('mine');
      playKillFx(itemId, { at: [0, wellspring ? VICTIM_AT.y + MARBLE_R : 0.4, 0], by: seat, victim, across: ACROSS.toArray() }, { bus, sfx: (name, ...args) => sfx[name]?.(...args) });
    }
  }, wellspring ? -1 : 0);
  return (
    <group rotation-y={-Math.PI / 2}>
      <group position={[-2, 0, -4]}>
        <Board active={[0, 1, 2, 3]} names={[]} turn={null} skin={set ? `board.${set}` : 'board.oak'} table={false} />
      </group>
      <mesh ref={target} geometry={victimSkin.geometry || MARBLE_GEO} material={victimSkin.material} position={[0, 0.07, 0]} castShadow />
      <mesh ref={attacker} geometry={attackerSkin.geometry || MARBLE_GEO} material={attackerSkin.material} position={[0, 0.07, LANE]} castShadow />
      <KillFxLayer key={replay} bus={bus} layout={CLASSIC} origin={BOARD_ORIGIN} timeScale={timeScale} />
    </group>
  );
}

const RUN = 3;
const RUN_HOP_TIME = 0.22;
const RUN_PAUSE = 1.4;
const RUN_LEG = RUN * RUN_HOP_TIME;
const RUN_PERIOD = 2 * (RUN_LEG + RUN_PAUSE);
const STACK_Y = 0.07 + 0.335 * 1.95;
const BLOCKER = [[0, 1]];

// Same lane as the kill fx stage, but the stand-in sits one cell into the path so the runner stacks onto it and hops off like a real over-jump
function TrailPreview({ itemId, seat, replay, timeScale }) {
  const bus = useMemo(() => makeFxBus(), [replay]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = skinKey(itemId) === 'blitz' ? 'blitz' : null;
  const skin = marbleSkin(set ? `marble.${set}` : 'marble.classic', seat);
  const blockerSkin = marbleSkin(set ? `marble.${set}` : 'marble.classic', (seat + 1) % 4);
  const m = useRef();
  const last = useRef(null);
  const prevI = useRef(-1);
  const origin = useRef(null);
  useFrame(({ clock }) => {
    if (origin.current == null) origin.current = clock.elapsedTime;
    const elapsed = (clock.elapsedTime - origin.current) * timeScale;
    skin.animate?.(elapsed);
    blockerSkin.animate?.(elapsed);
    const t = elapsed % RUN_PERIOD;
    const leg = Math.floor(t / (RUN_LEG + RUN_PAUSE));
    const back = leg === 1;
    const u = t - leg * (RUN_LEG + RUN_PAUSE);
    const h = Math.min(RUN, u / RUN_HOP_TIME);
    const i = Math.min(RUN - 1, Math.floor(h));
    const e = Math.max(0, Math.min(1, h - i));
    const e2 = easeInOut(e);
    const zAt = (c) => (back ? c : RUN - c);
    const yAt = (c) => (zAt(c) === 1 ? STACK_Y : 0.07);
    const moving = h < RUN;
    const z = zAt(i) + (zAt(i + 1) - zAt(i)) * e2;
    const y = yAt(i) + (yAt(i + 1) - yAt(i)) * e2 + (moving ? Math.sin(Math.PI * e) * 0.45 : 0);
    m.current.position.set(0, y, z);
    if (moving) {
      if (i !== prevI.current) {
        prevI.current = i;
        if (yAt(i) === STACK_Y) sfx.clack();
      }
      const p = m.current.position;
      if (!last.current) last.current = p.clone();
      else if (p.distanceTo(last.current) > 0.32) {
        playTrail(itemId, [p.x, p.y - 0.08, p.z], { by: seat, prev: [last.current.x, last.current.y - 0.08, last.current.z], bumps: BLOCKER }, { emit: bus.emit });
        last.current.copy(p);
      }
    } else {
      last.current = null;
      prevI.current = -1;
    }
  });
  return (
    <group rotation-y={-Math.PI / 2}>
      <group position={[-2, 0, -4]}>
        <Board active={[0, 1, 2, 3]} names={[]} turn={null} skin={set ? `board.${set}` : 'board.oak'} table={false} />
      </group>
      <mesh geometry={blockerSkin.geometry || MARBLE_GEO} material={blockerSkin.material} position={[0, 0.07, 1]} castShadow />
      <mesh ref={m} geometry={skin.geometry || MARBLE_GEO} material={skin.material} position={[0, 0.07, RUN]} castShadow />
      <Spectacle key={replay} bus={bus} timeScale={timeScale} />
    </group>
  );
}

function ReadySignal({ onReady }) {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    if (frames.current === 3) onReady?.();
  });
  return null;
}

// Drawing a fresh material blocks the main thread until the driver finishes compiling it, so compile in parallel while hidden
function CompileGate({ children, onReady }) {
  const ref = useRef();
  const { gl, camera, scene } = useThree();
  const [compiled, setCompiled] = useState(false);
  useEffect(() => {
    let alive = true;
    gl.compileAsync(ref.current, camera, scene)
      .then((root) => {
        const programs = new Set();
        root.traverse((o) => [o.material].flat().forEach((m) => m && programs.add(gl.properties.get(m).currentProgram)));
        // First use reads back shader logs synchronously, so pay that one program per task instead of all in one frame
        const queue = [...programs].filter(Boolean);
        return new Promise((resolve) => {
          const step = () => {
            if (!alive || !queue.length) return resolve();
            queue.shift().getUniforms();
            setTimeout(step, 0);
          };
          step();
        });
      })
      .catch(() => {})
      .then(() => alive && setCompiled(true));
    return () => {
      alive = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <group ref={ref} visible={compiled}>
      {compiled && <ReadySignal onReady={onReady} />}
      {children}
    </group>
  );
}

export default function ItemPreview({ itemId, seat = 0, color = null, replay = 0, onReady, timeScale = 1 }) {
  const slot = ITEMS[itemId]?.slot;
  const stage = slot === 'fx' || slot === 'trail';
  return (
    <Canvas key={stage ? 'stage' : 'item'} frameloop="never" dpr={[1, 2]} camera={{ fov: 32, position: stage ? [0, 3.8, 6.4] : [0, 0.4, 6.2] }} onCreated={(state) => {
        tuneRenderer(state);
        state.camera.lookAt(0, stage ? 0.9 : 0, 0);
      }} gl={{ alpha: true, antialias: true }} resize={{ offsetSize: true }} events={() => ({ enabled: false, priority: 1, handlers: {} })}>
      <FrameCap />
      <Lights shadowSize={stage ? 1024 : 512} extent={stage ? 7 : 4} />
      <CompileGate key={`${itemId}-${seat}-${color?.main || ''}`} onReady={onReady}>
        {slot === 'marble' && <MarblePreview itemId={itemId} seat={seat} color={color} />}
        {slot === 'dice' && <DicePreview itemId={itemId} />}
        {slot === 'board' && <BoardPreview itemId={itemId} />}
        {slot === 'fx' && <FxPreview itemId={itemId} seat={seat} replay={replay} timeScale={timeScale} />}
        {slot === 'trail' && <TrailPreview itemId={itemId} seat={seat} replay={replay} timeScale={timeScale} />}
      </CompileGate>
    </Canvas>
  );
}
