import * as THREE from 'three';

const SIZE = 64;
const TAU = Math.PI * 2;
const REPEAT = 0.18;

export const yarnU = ({ x, z }) => (x + z * 1.37) / REPEAT;

const makeYarnMap = () => {
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE;
      const twist = TAU * (u + 2 * v);
      const ply = Math.pow(0.5 + 0.5 * Math.cos(twist), 0.35);
      const fibers = Math.sin(TAU * (5 * u + 14 * v) + 0.7 * Math.sin(twist));
      const fleck = Math.cos(TAU * (17 * u - 23 * v));
      const value = Math.round(94 + 143 * ply + 11 * fibers + 6 * fleck);
      pixels.set([value, value, value, 255], (y * SIZE + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
};

export const YARN_MAP = makeYarnMap();
