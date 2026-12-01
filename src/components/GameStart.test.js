/* eslint-disable testing-library/no-container, testing-library/no-node-access */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PlacementNotice, PlayerChip, StartWheel } from './Game';
import { fitChipTags } from './ChipName';
import { TagBadge } from './Economy';
import { ITEMS } from '../game/catalog';
import { LocaleContext } from '../i18n';

const palette = [{ main: '#ff0000' }, { main: '#00ff00', rainbow: true }];
const props = { contenders: [0, 1], palette, target: 1700, spun: true, landed: false, elapsedAtMount: 0 };

test('the wheel paints static slices and cycles only the rainbow layer with CSS', () => {
  jest.useFakeTimers();
  const { container, rerender, unmount } = render(<StartWheel {...props} />);
  const wheel = container.querySelector('.start-wheel');
  const rainbow = container.querySelector('.start-wheel-rainbow');
  expect(wheel.style.transform).toBe('rotate(1700deg)');
  expect(wheel.style.transition).toContain('transform');
  expect(rainbow.style.maskImage).toContain('180deg 360deg');
  expect(jest.getTimerCount()).toBe(0);
  rerender(<StartWheel {...props} landed />);
  expect(wheel.style.transition).toBe('none');
  expect(container.querySelector('.start-wheel-rainbow')).toBe(rainbow);
  unmount();
  jest.useRealTimers();
});

test('a plain wheel has no animated slice layers', () => {
  const { container } = render(<StartWheel {...props} palette={[palette[0], { main: '#0000ff' }]} spun={false} />);
  expect(container.querySelector('.start-wheel').style.transform).toBe('rotate(0deg)');
  expect(container.querySelector('.start-wheel-rainbow')).toBeNull();
});

test('missing seat colors fall back without adding rainbow layers', () => {
  const { container } = render(<StartWheel {...props} palette={[]} />);
  expect(container.querySelector('.start-wheel-rainbow')).toBeNull();
});

test('the placement notice shows the settled reward and offers watching or leaving', () => {
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.setAttribute('open', ''); };
  proto.close = function () { this.removeAttribute('open'); };
  const onWatch = jest.fn();
  const onLeave = jest.fn();
  try {
    const { unmount } = render(<PlacementNotice rank={2} reward={{ total: 45, xp: 40 }} onWatch={onWatch} onLeave={onLeave} />);
    const notice = within(screen.getByRole('dialog', { name: 'You placed #2' }));
    expect(notice.getByText('45 Marbucks · 40 XP')).toBeVisible();
    fireEvent.click(notice.getByRole('button', { name: 'Keep watching' }));
    fireEvent.click(notice.getByRole('button', { name: 'Leave game' }));
    expect(onWatch).toHaveBeenCalledTimes(1);
    expect(onLeave).toHaveBeenCalledTimes(1);
    unmount();
  } finally {
    proto.showModal = showModal;
    proto.close = close;
  }
});

test('placed player chips show the rank on the avatar without replacing the name or tags', () => {
  const player = { name: 'Caramelo Dourado', level: 42, cosmetics: { nameplate: 'nameplate.honey' }, tags: ['supporter'] };
  const game = { phase: 'roll', marbles: [[], []], placements: [1, 0] };
  const { rerender } = render(<PlayerChip seat={0} player={player} game={game} />);
  const plate = screen.getByRole('button');
  const chip = within(plate);
  const nameRow = within(plate.querySelector('.chip-name-fit > .chip-tag-rack'));
  expect(chip.getByText('#2').parentElement).toHaveClass('avatar');
  expect(chip.getByText('42')).toBeVisible();
  expect(within(plate.querySelector('.chip-name-fit')).getAllByText('Caramelo Dourado')[0]).toBeVisible();
  expect(nameRow.getByText(/supporter/i)).toBeVisible();
  expect(nameRow.queryByText('bot')).not.toBeInTheDocument();
  const stack = plate.querySelector('.chip-content');
  expect(Array.from(stack.children, row => row.className)).toEqual(['chip-name chip-name-fit', 'pips']);
  expect(stack.lastElementChild).toHaveAccessibleName('0 of 0 marbles home');
  rerender(<PlayerChip seat={0} player={player} game={{ ...game, placements: [1] }} />);
  expect(chip.queryByText('#2')).not.toBeInTheDocument();
  expect(Array.from(stack.children, row => row.className)).toEqual(['chip-name chip-name-fit', 'pips']);
});

test('the primary label takes priority; only extreme phone widths may use its icon', () => {
  const fit = (width, phoneName) => fitChipTags(width, 100, [25], 35, [15, 15, 15], [20, 20, 20], phoneName);
  expect(fit(210)).toEqual({ shown: 3, firstIcon: false });
  expect(fit(186)).toEqual({ shown: 1, firstIcon: false });
  expect(fit(178)).toEqual({ shown: 1, firstIcon: false });
  expect(fit(100, 13)).toEqual({ shown: 1, firstIcon: true });
  expect(fit(105, 13)).toEqual({ shown: 1, firstIcon: false });
  expect(fitChipTags(60, 100, [], 35, [15], [])).toEqual({ shown: 1, firstIcon: false });
  expect(fitChipTags(60, 100, [], 0, [], [])).toEqual({ shown: 0, firstIcon: false });
});

test('only BOT shows on bot chips and untagged humans have no badge rack', () => {
  const game = { phase: 'roll', marbles: [[], []] };
  const { rerender } = render(<PlayerChip seat={0} player={{ name: 'Milo', isBot: true, badges: ['supporter'] }} game={game} />);
  const plate = screen.getByRole('button');
  const rack = plate.querySelector('.chip-name-fit > .chip-tag-rack');
  expect(rack).toHaveTextContent(/^bot$/);
  expect(plate.querySelector('.tag-badge')).not.toBeInTheDocument();
  expect(plate).not.toHaveAccessibleName(/supporter/i);
  rerender(<PlayerChip seat={0} player={{ name: 'Rui', connected: true }} game={game} />);
  expect(plate.querySelector('.chip-name-fit > .chip-tag-rack')).not.toBeInTheDocument();
});

test('only the condensed Jolly art uses the centered viewBox', () => {
  const { container, rerender } = render(<TagBadge tag="christmas" small icon />);
  expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 1.5 24 24');
  rerender(<TagBadge tag="christmas" small />);
  expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 24 24');
  expect(screen.getByText('Jolly')).toBeVisible();
});

test('all cosmetics render long human names in a marquee separate from tags', () => {
  const plates = Object.values(ITEMS).filter(item => item.slot === 'nameplate');
  const game = { phase: 'roll', marbles: [[], []], placements: [1, 0] };
  const name = 'Conceição Dourada';
  const { container } = render(
    <LocaleContext.Provider value="pt-PT">
      {plates.map(({ id }) => (
        <PlayerChip key={id} seat={0} player={{ name, tags: ['supporter', 'christmas', 'lucky'], connected: true, cosmetics: { nameplate: id } }} game={game} fullPlate />
      ))}
    </LocaleContext.Provider>
  );
  const chips = container.querySelectorAll('.chip');
  expect(chips).toHaveLength(plates.length);
  for (const chip of chips) {
    const row = chip.querySelector('.chip-name-fit');
    expect(row.querySelectorAll(':scope > .chip-name-text')).toHaveLength(1);
    const marquee = row.querySelector(':scope > .marquee');
    expect(marquee.querySelector('.marquee-inner')).toBeInTheDocument();
    expect(marquee.querySelector('.chip-tag-rack')).not.toBeInTheDocument();
    expect(row.querySelector(':scope > .chip-tag-rack .tag-badge')).toHaveTextContent(/supporter/i);
    expect(chip.querySelector('.chip-placement')).toHaveTextContent('#2');
  }
});
