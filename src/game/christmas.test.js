import { act, renderHook } from '@testing-library/react';
import { christmasEnabled, useChristmasEnabled } from './christmas';

test('Christmas starts and ends at Central midnight, with an explicit off and preview override', () => {
  const before = Date.parse('2026-12-01T05:59:59.999Z');
  const after = Date.parse('2027-01-01T06:00:00.000Z');
  expect(christmasEnabled('', before)).toBe(false);
  expect(christmasEnabled('', before + 1)).toBe(true);
  expect(christmasEnabled('', after - 1)).toBe(true);
  expect(christmasEnabled('', after)).toBe(false);
  expect(christmasEnabled('?christmas=off', before + 1)).toBe(false);
  expect(christmasEnabled('?christmas=on', before)).toBe(true);
  expect(christmasEnabled('?christmas=snow', before)).toBe(false);
});

test.each([
  ['2026-12-01T05:59:59.998Z', false, true],
  ['2027-01-01T05:59:59.998Z', true, false],
])('an open tab crosses the season boundary at %s using the midnight timer', (time, from, to) => {
  jest.useFakeTimers().setSystemTime(new Date(time));
  try {
    const { result, unmount } = renderHook(useChristmasEnabled);
    expect(result.current).toBe(from);
    act(() => jest.advanceTimersByTime(2));
    expect(result.current).toBe(to);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
