import { render, screen } from '@testing-library/react';
import Locker from './Locker';
import { SETS } from '../game/catalog';

jest.mock('./Economy', () => ({
  ...jest.requireActual('./Economy'),
  PreviewStage: () => null,
}));

const mythicIds = Object.values(SETS).flatMap((set) => set.items);
const account = {
  name: 'Tester',
  tags: [],
  inventory: mythicIds,
  equipped: { marble: 'marble.classic', board: 'board.oak', dice: 'dice.ivory', nameplate: 'plate.basic', fx: 'fx.pop', trail: 'trail.dust', emotes: 'emotes.starter' },
};

const renderLocker = (overrides = {}) => render(<Locker account={{ ...account, ...overrides }} onClose={() => {}} onEquip={() => {}} onTagLoadout={() => {}} onShop={() => {}} />);

test('mythic pieces sit in an expanded shelf before tag exclusives', () => {
  const { container } = renderLocker();
  const shelf = screen.getByText('Mythic sets').closest('details');
  expect(shelf.open).toBe(true);
  expect(screen.getByText('7/7')).toBeInTheDocument();
  expect(screen.getByText('Sol').compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const divider = container.querySelector('.locker-divider');
  expect(shelf.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(divider.compareDocumentPosition(screen.getByText('Molten')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
