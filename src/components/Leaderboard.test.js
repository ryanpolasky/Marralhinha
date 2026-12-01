import { fireEvent, render, screen, within } from '@testing-library/react';
import Leaderboard from './Leaderboard';

const user = (id, luckyMonths) => ({ id, name: id, tags: [], badges: [], luckyMonths, luckyLast: '2026-10' });

test('tied players share a rank', () => {
  const boards = { wins: [], lucky: [user('a', 2), user('b', 1), user('c', 1), user('d', 0.5)] };
  render(<Leaderboard boards={boards} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: 'Luckiest' }));
  const rank = (id, n) => within(screen.getByTitle(`See ${id}'s stats`)).getByText(n).className;
  expect(rank('a', '1')).toBe('board-rank top1');
  expect(rank('b', '2')).toBe('board-rank top2');
  expect(rank('c', '2')).toBe('board-rank top2');
  expect(rank('d', '4')).toBe('board-rank');
});
