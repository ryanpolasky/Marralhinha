import { render, screen, fireEvent } from '@testing-library/react';
import Profile from './Profile';
import { DEFAULT_COSMETICS } from '../game/catalog';

const account = {
  id: 'u1',
  name: 'Ana',
  level: 1,
  into: 0,
  need: 100,
  equipped: { ...DEFAULT_COSMETICS },
  tags: [],
  badges: [],
  stats: { games: 0, wins: 0, captures: 0, captured: 0, sixes: 0, shortcuts: 0, home: 0, boxes: 0 },
  lucky: {},
  unlucky: {},
};

test('a saved dev letter is reopenable from the profile', () => {
  const onReadLetter = jest.fn();
  const letter = { id: 7, createdAt: Date.now() };
  render(<Profile account={{ ...account, letters: [letter] }} history={[]} onClose={() => {}} onLocker={() => {}} onReadLetter={onReadLetter} />);
  fireEvent.click(screen.getByRole('button', { name: /Read Ryan's letter/ }));
  expect(onReadLetter).toHaveBeenCalledWith(letter);
});

test('the profile omits the letter button without a saved dev letter', () => {
  render(<Profile account={account} history={[]} onClose={() => {}} onLocker={() => {}} />);
  expect(screen.queryByRole('button', { name: "Read Ryan's letter" })).toBeNull();
});
