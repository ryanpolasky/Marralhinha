import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReactionBar } from './Game';

test('catalog emote buttons send their pack with duplicate keys', () => {
  const onReact = jest.fn();
  render(
    <ReactionBar
      inline
      emotesOnly
      onReact={onReact}
      emotes={[
        { key: 'sad', emoji: '🐹', hint: 'Devastated', pack: 'emotes.hampter', packName: 'Hampter' },
        { key: 'sad', emoji: '🐈', hint: 'Sad', pack: 'emotes.capy', packName: 'Capy' },
      ]}
    />
  );

  fireEvent.click(screen.getByTitle('Sad · Capy'));
  expect(onReact).toHaveBeenCalledWith('sad', 'emotes.capy');
});
