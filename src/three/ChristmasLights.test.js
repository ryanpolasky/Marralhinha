import { lightLayout, BULB_REACH } from './ChristmasLights';
import { layoutFor } from '../game/geometry';

const CLEAR = 0.06;

describe.each(['classic', 'blitz'])('%s board lights', (variant) => {
  const layout = layoutFor(variant);
  const { wire, bulbs, obstacles } = lightLayout(layout);
  const gap = (x, z) => Math.min(...obstacles.map((o) => Math.hypot(x - o.x, z - o.z) - o.r));

  test('the string loops right round the table', () => {
    expect(bulbs.length).toBeGreaterThan(variant === 'classic' ? 50 : 38);
    const angles = wire.map(([x, , z]) => Math.atan2(z, x));
    const buckets = new Set(angles.map((a) => Math.floor(((a + Math.PI) / (Math.PI * 2)) * 36)));
    expect(buckets.size).toBe(36);
  });

  test('the wire keeps clear of the board, the dishes and every die spot', () => {
    for (const [x, , z] of wire) expect(gap(x, z)).toBeGreaterThan(CLEAR + 0.035);
  });

  test('no bulb reaches the board, a dish or a die', () => {
    for (const b of bulbs) {
      for (let d = 0; d <= BULB_REACH; d += 0.05) expect(gap(b.x + b.dx * d, b.z + b.dz * d)).toBeGreaterThan(CLEAR);
    }
  });
});
