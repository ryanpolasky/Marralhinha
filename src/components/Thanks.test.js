import { render, screen, fireEvent } from '@testing-library/react';
import { ThanksModal, ThankTab } from './Thanks';
import { LocaleContext } from '../i18n';
import { post } from '../net/api';

jest.mock('../net/api', () => ({ post: jest.fn() }));
jest.mock('../game/sound', () => ({ sfx: { coins: jest.fn() } }));

const thanks = { id: 7, offers: [{ type: 'coins', amount: 1000 }, { type: 'box', box: 'box.gold' }] };

test('the dev thank-you speaks the player language and claims the picked gift once', async () => {
  post.mockResolvedValue({ gift: thanks.offers[0], result: null, profile: { id: 'u1', thanks: null } });
  const onClaim = jest.fn();
  render(<LocaleContext.Provider value="pt-BR"><ThanksModal thanks={thanks} name="Ana" onClaim={onClaim} onLater={() => {}} /></LocaleContext.Provider>);
  expect(screen.getByRole('dialog', { name: 'Um agradecimento do dev' })).toBeVisible();
  expect(screen.getByText('Oi, Ana! Aqui é o Ryan, fui eu que fiz o Marralhinha.')).toBeVisible();
  const claim = screen.getByRole('button', { name: 'Resgatar' });
  expect(claim).toBeDisabled();
  fireEvent.click(screen.getAllByRole('radio')[0]);
  fireEvent.click(claim);
  expect(await screen.findByText('Aproveita, e valeu de novo por jogar!')).toBeVisible();
  expect(post).toHaveBeenCalledWith('/thanks/7/claim', { pick: 0 });
  expect(onClaim).toHaveBeenCalledWith({ id: 'u1', thanks: null });
});

test('picking the emote gift asks which pack and sends it with the claim', async () => {
  post.mockReset();
  post.mockResolvedValue({ gift: { type: 'item', item: 'emotes.cat' }, result: { item: 'emotes.cat' }, profile: { id: 'u1', thanks: null } });
  const offers = { id: 9, offers: [{ type: 'coins', amount: 1350 }, { type: 'box', box: 'box.gold', count: 3 }, { type: 'emotes', max: 'epic' }] };
  render(<ThanksModal thanks={offers} name="Ana" owned={[]} onClaim={() => {}} onLater={() => {}} />);
  expect(screen.getByText('3× Golden Chest')).toBeVisible();
  fireEvent.click(screen.getByRole('radio', { name: /Any emote pack/ }));
  const claim = screen.getByRole('button', { name: 'Claim' });
  expect(claim).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('button', { name: 'Later' })).toBeVisible();
  fireEvent.click(screen.getByRole('radio', { name: /Any emote pack/ }));
  const pack = screen.getAllByRole('button').find((b) => b.classList.contains('item-card'));
  fireEvent.click(pack);
  fireEvent.click(claim);
  expect(await screen.findByText('Enjoy, and thanks again for playing!')).toBeVisible();
  expect(post).toHaveBeenCalledWith('/thanks/9/claim', { pick: 2, item: expect.stringMatching(/^emotes\./) });
});

test('the dev tab marks past recipients and confirms before sending another thank-you', async () => {
  post.mockReset();
  const lastAt = Date.now() - 2 * 3600 * 1000;
  post.mockImplementation((path) => {
    if (path === '/admin/thanks/status') return Promise.resolve({ statuses: { u1: { count: 1, lastAt, pending: false, lastClaimedAt: lastAt } } });
    return Promise.resolve({ status: { count: 2, lastAt: Date.now(), pending: true, lastClaimedAt: lastAt } });
  });
  render(<ThankTab players={[{ userId: 'u1', name: 'Guest123' }, { userId: 'u2', name: 'Ana' }]} />);

  expect(await screen.findByText(/thanked 2h ago/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Thank Guest123' }));
  expect(await screen.findByText(/already got a thank-you/)).toBeVisible();
  expect(post).not.toHaveBeenCalledWith('/admin/users/u1/thank', expect.anything());

  fireEvent.click(screen.getByRole('button', { name: 'Send another anyway' }));
  expect(await screen.findByText(/Sent!/)).toBeVisible();
  expect(post).toHaveBeenCalledWith('/admin/users/u1/thank', { coins: 1350, box: 'box.gold', allowRepeat: true });
});

test('a custom thank-you shows the dev message instead of the default letter', () => {
  render(<ThanksModal thanks={{ ...thanks, message: 'First Supporter ever. Absolutely legendary.' }} name="Ana" onClaim={() => {}} onLater={() => {}} />);
  expect(screen.getByText('First Supporter ever. Absolutely legendary.')).toBeVisible();
  expect(screen.getByText(/pick whichever you want/)).toBeVisible();
});

test('a claimed custom thank-you reopens as a read-only keepsake', () => {
  render(
    <ThanksModal
      thanks={{ ...thanks, message: 'Every paid pack is yours forever.', claimedAt: Date.now(), gift: { type: 'coins', amount: 1000 } }}
      name="Ana"
      onClaim={() => {}}
      onLater={() => {}}
    />
  );
  expect(screen.getByText('Every paid pack is yours forever.')).toBeVisible();
  expect(screen.getByText('Claimed 1,000 Marbucks!')).toBeVisible();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Done' })).toBeVisible();
});
