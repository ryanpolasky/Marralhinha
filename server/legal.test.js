const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { legalRoutes, markdownToHtml, faqEntries } = require('./legal');

test('renders the Markdown the legal docs use', () => {
  const html = markdownToHtml('# Title\n**Bold**\nSecond line\n\n## Section\n- one [link](https://example.com)\n- two `code`\n\nSee the [Privacy Policy](PRIVACY.md).');
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<p><strong>Bold<\/strong><br>Second line<\/p>/);
  assert.match(html, /<h2>Section<\/h2>/);
  assert.match(html, /<ul><li>one <a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">link<\/a><\/li><li>two <code>code<\/code><\/li><\/ul>/);
  assert.match(html, /<a href="\/privacy">Privacy Policy<\/a>/);
});

test('escapes HTML so the docs cannot inject markup', () => {
  assert.equal(markdownToHtml('<script>alert(1)</script>'), '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
});

test('both real legal docs render with their headings', () => {
  for (const file of ['TERMS.md', 'PRIVACY.md', 'RULES.md', 'FAQ.md']) {
    const html = markdownToHtml(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
    assert.match(html, /<h1>/);
    assert.ok((html.match(/<h[23]>/g) || []).length >= 5, `${file} has its sections`);
  }
});

test('FAQ questions become FAQPage entries without leaking section headings', () => {
  const entries = faqEntries('# FAQ\n\n## Group\n\n### Q one?\n\nFirst [answer](RULES.md).\n\n## Next group\n\n### Q two?\n\nSecond answer.');
  assert.deepEqual(entries.map((e) => [e.name, e.acceptedAnswer.text]), [['Q one?', 'First answer.'], ['Q two?', 'Second answer.']]);
});

test('rules and FAQ are served as canonical answer pages without JavaScript', async (t) => {
  const app = express();
  legalRoutes(app);
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const options = { redirect: 'manual', headers: { 'User-Agent': 'OAI-SearchBot' } };

  const redirect = await fetch(`${origin}/rules`, options);
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('location'), '/how-to-play');
  for (const [route, heading] of [
    ['/how-to-play', '<h2>How does the center shortcut work?</h2>'],
    ['/faq', '<h3>How do you play Marralhinha online with friends?</h3>'],
  ]) {
    const response = await fetch(origin + route, options);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(`<link rel="canonical" href="https://marralhinha.app${route}"`));
    assert.ok(html.includes(heading));
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    if (route === '/faq') {
      assert.ok(schema['@graph'][0]['@type'].includes('FAQPage'));
      const entry = schema['@graph'][0].mainEntity.find(({ name }) => name === 'How do you play Marralhinha online with friends?');
      assert.match(entry.acceptedAnswer.text, /Create a room for friends/);
    }
  }
});
