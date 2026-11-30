import { render, screen, fireEvent } from '@testing-library/react';
import { ThanksModal } from './Thanks';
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
