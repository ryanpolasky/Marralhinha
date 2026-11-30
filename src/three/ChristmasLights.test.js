import { lightLayout, outline } from './ChristmasLights';
import { layoutFor } from '../game/geometry';

const DIE_HALF_DIAG = 0.425 * Math.SQRT2;
const LAND_JITTER = 0.4 * Math.SQRT2;

describe.each(['classic', 'blitz'])('%s board lights', (variant) => {
  const layout = layoutFor(variant);
  const { wire, bulbs } = lightLayout(layout);
  const tips = bulbs.map((b) => [b.x + b.nx * b.reach, b.z + b.nz * b.reach]);

  test('the string runs right round the board', () => {
    expect(wire.length).toBeGreaterThan(400);
    expect(bulbs.length).toBeGreaterThan(variant === 'classic' ? 90 : 40);
  });

  test('no bulb reaches a landing die', () => {
    for (const [r, c] of layout.DIE_SPOT) {
      for (const [x, z] of tips) expect(Math.hypot(x - c, z - r)).toBeGreaterThan(DIE_HALF_DIAG + LAND_JITTER);
    }
  });

  test('no bulb pokes into a dish', () => {
    for (const [r, c] of layout.BASE_TRAY) {
      for (const [x, z] of tips) expect(Math.hypot(x - c, z - r)).toBeGreaterThan(layout.spec.dishR + 0.12);
    }
  });

  const edge = outline(layout.spec).getSpacedPoints(2000);
  const inside = (x, z) => {
    let hit = false;
    for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) {
      const a = edge[i];
      const b = edge[j];
      if ((a.y > z) !== (b.y > z) && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  };

  test('the wire and every bulb stay outside the board', () => {
    for (const [x, , z] of wire) expect(inside(x, z)).toBe(false);
    for (const b of bulbs) expect(inside(b.x + b.nx * b.reach, b.z + b.nz * b.reach)).toBe(false);
  });
});
