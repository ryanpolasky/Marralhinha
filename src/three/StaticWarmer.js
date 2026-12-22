import { useEffect } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { idle } from './Board';
import { boardSkin, diceSkin, marbleSkin } from './skins';
import { warmBucket } from './BucketModel';
import { TAPE_MATERIAL, SEEP_MATERIAL } from './DuctTape';
import { GEM_GEO } from './marbleGeometry';
import { YARN_MAP } from './yarn';

const PROBE_GEO = new THREE.PlaneGeometry(1, 1);
const PROBE_MAP = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
PROBE_MAP.needsUpdate = true;

// Program variants that otherwise compile for the first time mid-game: name tags, the die/ghost labels,
// the invisible pick meshes, the turn gem and the burst particles
export const probeMaterials = () => {
  const base = [
    new THREE.SpriteMaterial({ map: PROBE_MAP, transparent: true }),
    new THREE.SpriteMaterial({ map: PROBE_MAP, transparent: true, toneMapped: false }),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 }),
    new THREE.MeshBasicMaterial({ map: YARN_MAP, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
    new THREE.MeshPhysicalMaterial({ roughness: 0.1, clearcoat: 1, flatShading: true }),
  ];
  const marble = marbleSkin('marble.unlucky', 0);
  const board = boardSkin('board.unlucky');
  const well = boardSkin('board.wellspring');
  const blitz = boardSkin('board.blitz');
  const sweater = boardSkin('board.christmas');
  return [...base, marble.material, ...board.surfaces, ...diceSkin('dice.unlucky'), marbleSkin('marble.wellspring', 0).material, ...well.surfaces, ...diceSkin('dice.wellspring'),
    marbleSkin('marble.blitz', 0).material, ...blitz.surfaces, ...diceSkin('dice.blitz'),
    marbleSkin('marble.christmas', 0).material, ...sweater.surfaces, ...diceSkin('dice.christmas'),
    marbleSkin('marble.chillzone', 0).material,
    TAPE_MATERIAL, SEEP_MATERIAL, ...warmBucket().materials, new THREE.MeshBasicMaterial({ toneMapped: false })];
};

export const buildProbes = (materials) => {
  const scratch = new THREE.Scene();
  materials.forEach((m, i) => {
    let probe;
    if (m.isSpriteMaterial) probe = new THREE.Sprite(m);
    else if (i === materials.length - 1) {
      probe = new THREE.InstancedMesh(PROBE_GEO, m, 1);
      probe.setColorAt(0, new THREE.Color(1, 1, 1));
    } else {
      probe = new THREE.Mesh(m.userData.marbleGeometry === 'gem' ? GEM_GEO : PROBE_GEO, m);
      probe.castShadow = true;
    }
    scratch.add(probe);
  });
  return scratch;
};

// Disposing a probe material would release its program from the cache, so the probes stay alive
const probes = new WeakMap();

export default function StaticWarmer() {
  const { gl, camera, scene } = useThree();
  useEffect(() => {
    if (probes.has(gl)) return undefined;
    let alive = true;
    const run = () => {
      if (!alive) return;
      const scratch = buildProbes(probeMaterials());
      probes.set(gl, scratch);
      gl.compile(scratch, camera, scene);
    };
    const handle = idle(run);
    return () => {
      alive = false;
      if (window.cancelIdleCallback) window.cancelIdleCallback(handle);
      else clearTimeout(handle);
    };
  }, [gl, camera, scene]);
  return null;
}
