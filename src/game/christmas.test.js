import { act, renderHook } from '@testing-library/react';
import { CHRISTMAS_HOME_STYLE, christmasStyle, useChristmasStyle } from './christmas';

test('Christmas starts and ends at UTC midnight, with an explicit off and preview override', () => {
  const before = Date.parse('2026-11-30T23:59:59.999Z');
  const after = Date.parse('2027-01-01T00:00:00.000Z');
  expect(christmasStyle('', before)).toBeNull();
  expect(['snow', 'table']).toContain(CHRISTMAS_HOME_STYLE);
  expect(christmasStyle('', before + 1)).toBe(CHRISTMAS_HOME_STYLE);
  expect(christmasStyle('', after - 1)).toBe(CHRISTMAS_HOME_STYLE);
  expect(christmasStyle('', after)).toBeNull();
  expect(christmasStyle('?christmas=off', before + 1)).toBeNull();
  expect(christmasStyle('?christmas=table', before)).toBe('table');
});

test.each([
  ['2026-11-30T23:59:59.998Z', null, CHRISTMAS_HOME_STYLE],
  ['2026-12-31T23:59:59.998Z', CHRISTMAS_HOME_STYLE, null],
])('an open tab crosses the season boundary at %s using the midnight timer', (time, from, to) => {
  jest.useFakeTimers().setSystemTime(new Date(time));
  try {
    const { result, unmount } = renderHook(useChristmasStyle);
    expect(result.current).toBe(from);
    act(() => jest.advanceTimersByTime(2));
    expect(result.current).toBe(to);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
