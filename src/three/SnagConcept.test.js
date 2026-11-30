import { SNAG_CONCEPTS, snagBeat } from './SnagConcept';

test.each(Object.keys(SNAG_CONCEPTS))('%s has an impact and release before settling', (kind) => {
  const { impact, release, end } = SNAG_CONCEPTS[kind];
  expect(impact).toBeLessThan(release);
  expect(end).toBeGreaterThan(release + 0.36);
  expect(end).toBeGreaterThanOrEqual(1);
  expect(end).toBeLessThanOrEqual(1.5);
  expect(snagBeat(kind, 0)).toMatchObject({ approach: 0, impact: false, released: false, burst: false });
  expect(snagBeat(kind, impact)).toMatchObject({ approach: 1, impact: true, caught: true, catch: 0 });
  expect(snagBeat(kind, release)).toMatchObject({ catch: 1, released: true, burst: true });
  expect(snagBeat(kind, end)).toMatchObject({ exit: 1, impact: false, burst: false, done: true });
});
