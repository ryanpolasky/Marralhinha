const test = require('node:test');
const assert = require('node:assert/strict');
const { WIDTH, HEIGHT, roomCode, renderRoomPng, roomMeta } = require('./og');

test('accepts only real room-code characters', () => {
  assert.equal(roomCode('ngq9'), 'NGQ9');
  assert.equal(roomCode(' ABCD '), 'ABCD');
  assert.equal(roomCode('IO10'), null);
  assert.equal(roomCode('ABC'), null);
  assert.equal(roomCode('ABCDE'), null);
  assert.equal(roomCode('<script>'), null);
});

test('renders a cached png at open graph size', () => {
  const view = renderRoomPng('NGQ9');
  assert.equal(view.subarray(1, 4).toString(), 'PNG');
  assert.equal(view.readUInt32BE(16), WIDTH);
  assert.equal(view.readUInt32BE(20), HEIGHT);
  assert.equal(renderRoomPng('ngq9'), view);
  assert.throws(() => renderRoomPng('nope'));
});

test('rewrites social tags for a room invite', () => {
  const html = `<html><head><title>Marralhinha Online</title>
<meta name="description" content="base" />
<meta property="og:url" content="https://marralhinha.app/" />
<meta property="og:title" content="base" />
<meta property="og:description" content="base" />
<meta property="og:image" content="https://marralhinha.app/og-image.jpg" />
<meta property="og:image:width" content="2400" />
<meta property="og:image:height" content="1260" />
<meta property="og:image:alt" content="base" />
<meta name="twitter:title" content="base" />
<meta name="twitter:description" content="base" />
<meta name="twitter:image" content="https://marralhinha.app/og-image.jpg" />
<meta name="twitter:image:alt" content="base" />
</head></html>`;
  const out = roomMeta(html, 'NGQ9', 'https://marralhinha.app/?room=NGQ9', 'https://marralhinha.app/og/room/NGQ9.png');
  assert.match(out, /<title>Join Marralhinha room NGQ9<\/title>/);
  assert.match(out, /property="og:image" content="https:\/\/marralhinha\.app\/og\/room\/NGQ9\.png"/);
  assert.match(out, /property="og:image:width" content="1200"/);
  assert.match(out, /name="twitter:image" content="https:\/\/marralhinha\.app\/og\/room\/NGQ9\.png"/);
  assert.match(out, /race marbles in room NGQ9/);
  assert.equal(html.includes('NGQ9'), false);
});
