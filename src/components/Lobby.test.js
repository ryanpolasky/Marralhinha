import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LocaleContext } from '../i18n';
import Lobby from './Lobby';

test('lobby localizes the seat swap button before and after offering', () => {
  const seats = [{ id: 'p1', name: 'Host', connected: true }, { id: 'p2', name: 'Guest', connected: true }, null, null];
  const room = { code: 'DEMO', hostId: 'p1', seats, variant: 'classic', turnSeconds: 30 };
  const lobby = (view) => <LocaleContext.Provider value="es">
    <Lobby room={view} playerId="p1" onAction={() => {}} onLeave={() => {}} />
  </LocaleContext.Provider>;
  const { rerender } = render(lobby(room));
  expect(screen.getByRole('button', { name: 'Proponer intercambio' })).toBeEnabled();
  rerender(lobby({ ...room, swapOffers: [{ fromId: 'p1', to: 1 }] }));
  expect(screen.getByRole('button', { name: 'Propuesta enviada' })).toBeDisabled();
});

test.each([
  ['short landscape', 'max-height: 600px'],
  ['phone portrait', 'max-width: 620px) and (orientation: portrait'],
])('%s lobby chat shows unread messages and focuses the composer', async (_, media) => {
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query.includes(media) });
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.setAttribute('open', ''); };
  proto.close = function () { this.removeAttribute('open'); };
  const onAction = jest.fn().mockResolvedValue(true);
  const seats = [{ id: 'p1', name: 'Host', connected: true }, { id: 'p2', name: 'Guest', connected: true }, null, null];
  const room = { code: 'DEMO', hostId: 'p1', seats, variant: 'classic', turnSeconds: 30 };
  const lobby = (view) => <Lobby room={view} playerId="p1" onAction={onAction} onLeave={() => {}} initialChatSeenAt={0} />;
  const { rerender, unmount } = render(lobby(room));
  try {
    expect(screen.getByRole('button', { name: 'Chat' })).toBeVisible();
    const chat = [
      { chat: true, text: 'Ready!', name: 'Guest', from: 'p2', seat: 1, t: 1 },
      { chat: true, text: 'Welcome!', name: 'Host', from: 'p1', seat: 0, t: 2 },
    ];
    rerender(lobby({ ...room, chat }));
    const launcher = screen.getByRole('button', { name: 'Chat · 1 unread message' });
    expect(launcher).toHaveTextContent('1');
    fireEvent.click(launcher);
    const panel = within(screen.getByRole('dialog', { name: 'Chat' }));
    expect(panel.getByText('Ready!', { exact: false })).toBeVisible();
    const input = panel.getByRole('textbox', { name: 'Chat message' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'Let’s go!' } });
    fireEvent.click(panel.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith('game:chat', { text: 'Let’s go!', channel: 'all' }));
    fireEvent.click(panel.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Chat' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chat' })).toHaveFocus();
  } finally {
    unmount();
    window.matchMedia = matchMedia;
    proto.showModal = showModal;
    proto.close = close;
  }
});
