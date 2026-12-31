'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const reactions = require('../Scripts/reactions.cjs');

const golden = `### URL\n\nhttps://example.org/a?x=1&y=2#intro\n\n### Reaction\n\n👏🏽\n\n### URL Title (Optional)\n\n_No response_\n`;

test('parses the golden issue body including literal query and fragment', () => {
  assert.deepEqual(reactions.parseIssueBody(golden), {
    url: 'https://example.org/a?x=1&y=2#intro', reaction: '👏🏽', title: '',
  });
  assert.equal(reactions.parseIssueBody(golden.replace(/\n/g, '\r\n')).reaction, '👏🏽');
});

test('accepts omitted optional heading and supplied single line title', () => {
  assert.deepEqual(reactions.parseIssueBody('### URL\n\nhttps://example.org/\n\n### Reaction\n\n❤️'), {
    url: 'https://example.org/', reaction: '❤️', title: '',
  });
  assert.equal(reactions.parseIssueBody(golden.replace('_No response_', 'R&D <notes>')).title, 'R&D <notes>');
});

test('rejects duplicate headings, multiline values, missing values, prose and multiple emoji', () => {
  const cases = [
    golden.replace('### Reaction', '### URL\n\nhttps://example.net/\n\n### Reaction'),
    golden.replace('👏🏽', '👏🏽\nextra'),
    golden.replace('https://example.org/a?x=1&y=2#intro', ''),
    golden.replace('👏🏽', 'A'),
    golden.replace('👏🏽', '👏😂'),
  ];
  cases.forEach((body) => assert.throws(() => reactions.parseIssueBody(body)));
});

test('normalizes HTTP(S) URL components and rejects unsafe URLs', () => {
  const cases = JSON.parse(fs.readFileSync('test-scripts/reaction-url-cases.json', 'utf8'));
  for (const item of cases) assert.equal(reactions.normalizeUrl(item.input), item.expected, item.input);
  for (const value of ['javascript:alert(1)', 'file:///tmp/a', 'https://u:p@example.org/', 'https://example.org/\n']) {
    assert.throws(() => reactions.normalizeUrl(value));
  }
});

test('accepts common emoji sequences and rejects scalar lookalikes and prose', () => {
  for (const emoji of ['❤️', '👏🏽', '🇲🇽', '👨‍👩‍👧', '1️⃣']) assert.equal(reactions.isSingleEmoji(emoji), true, emoji);
  for (const text of ['', '1', 'A', '👏😂', '👏 great']) assert.equal(reactions.isSingleEmoji(text), false, text);
  assert.equal(reactions.isSingleEmoji('👏‍👏'), false, 'non-RGI joined sequence');
});

test('the issue form IDs and headings match the golden parser contract', () => {
  const form = fs.readFileSync('.github/ISSUE_TEMPLATE/add-reaction.yml', 'utf8');
  assert.deepEqual([...form.matchAll(/^    id: (.+)$/gmu)].map((match) => match[1]), ['url', 'reaction', 'url_title']);
  assert.deepEqual([...form.matchAll(/^      label: (.+)$/gmu)].map((match) => match[1]), ['URL', 'Reaction', 'URL Title (Optional)']);
});

test('the static host serves JSON-LD with its linked-data media type', () => {
  const config = JSON.parse(fs.readFileSync('staticwebapp.config.json', 'utf8'));
  assert.equal(config.mimeTypes['.jsonld'], 'application/ld+json');
});

test('fetched titles decode HTML named and numeric entities exactly once', () => {
  assert.equal(reactions.decodeHtmlEntities('R&amp;D &lt;notes&gt; &#x1F44F;'), 'R&D <notes> 👏');
  assert.equal(reactions.decodeHtmlEntities('&amp;lt;'), '&lt;');
});

test('new, replacement, duplicate, stale and equal-time conflicting writes are deterministic', () => {
  const first = reactions.applyReaction([], {
    url: 'https://example.org/a', reaction: '👏🏽', title: 'R&D <notes>',
  }, '2026-12-29T18:37:52Z');
  assert.equal(first.kind, 'changed');
  assert.deepEqual(first.rows[0], {
    url: 'https://example.org/a', title: 'R&D <notes>', reaction: '👏🏽', dateAdded: '2026-12-29T18:37:52.000Z',
  });
  assert.equal(reactions.applyReaction(first.rows, { url: 'https://example.org/a', reaction: '👏🏽' }, '2026-12-30T00:00:00Z').kind, 'noop');
  const replace = reactions.applyReaction(first.rows, { url: 'https://example.org/a', reaction: '❤️' }, '2026-12-30T00:00:00Z');
  assert.equal(replace.rows[0].title, 'R&D <notes>');
  assert.equal(reactions.applyReaction(replace.rows, { url: 'https://example.org/a', reaction: '👏🏽' }, '2026-12-29T18:37:52Z').kind, 'stale');
  assert.throws(() => reactions.applyReaction(replace.rows, { url: 'https://example.org/a', reaction: '😂' }, '2026-12-30T00:00:00Z'), /same timestamp/);
  let raced = [];
  for (let index = 0; index < 3; index += 1) {
    raced = reactions.applyReaction(raced, { url: `https://example.org/${index}`, reaction: ['👏🏽', '❤️', '😂'][index] }, `2026-12-30T00:00:0${index}Z`).rows;
  }
  assert.equal(raced.length, 3, 'three latest-base reapplications preserve every reaction');
});

test('malformed storage fails validation and private title targets are rejected before connect', async () => {
  assert.throws(() => reactions.validateRows([{ url: 'https://example.org/', title: 'x', reaction: '👏', dateAdded: '2026-01-01Z', extra: true }]));
  assert.throws(() => reactions.validateRows([
    { url: 'https://example.org/', title: 'x', reaction: '👏', dateAdded: '2026-01-01T00:00:00Z' },
    { url: 'https://example.org/', title: 'y', reaction: '😂', dateAdded: '2026-01-02T00:00:00Z' },
  ]));
  await assert.rejects(() => reactions.discoverTitle('http://127.0.0.1/'), /Private network/);
});

test('mocked title discovery decodes HTML and rejects a redirect to a private address', async () => {
  const title = await reactions.discoverTitle('http://93.184.216.34/', {
    resolvePublicIpv4: async () => '93.184.216.34',
    requestHtml: async () => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from('<title>R&amp;D &lt;notes&gt;</title>') }),
  });
  assert.equal(title, 'R&D <notes>');

  let calls = 0;
  await assert.rejects(() => reactions.discoverTitle('http://93.184.216.34/', {
    requestHtml: async () => { calls += 1; return { status: 302, headers: { location: 'http://127.0.0.1/private' } }; },
  }), /Private network/);
  assert.equal(calls, 1, 'private redirect was rejected before another request');
});

test('dual-stack title targets use only pinned public IPv4 addresses', async () => {
  assert.equal(await reactions.resolvePublicIpv4('dual.example', async () => [
    { address: '2606:4700:4700::1111', family: 6 },
    { address: '93.184.216.34', family: 4 },
  ]), '93.184.216.34');
  await assert.rejects(reactions.resolvePublicIpv4('mixed.example', async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '10.0.0.4', family: 4 },
  ]), /exclusively public IPv4/u);
});

test('pinned lookup supports Node automatic family selection and legacy lookup', () => {
  reactions.pinnedIpv4Lookup('93.184.216.34', 'example.org', { all: true }, (error, result) => {
    assert.ifError(error);
    assert.deepEqual(result, [{ address: '93.184.216.34', family: 4 }]);
  });
  reactions.pinnedIpv4Lookup('93.184.216.34', 'example.org', {}, (error, address, family) => {
    assert.ifError(error);
    assert.equal(address, '93.184.216.34');
    assert.equal(family, 4);
  });
});

test('title request rejects response stream errors', async () => {
  const originalRequest = http.request;
  try {
    http.request = (_url, options, onResponse) => {
      const request = new EventEmitter();
      request.end = () => {
        const response = new EventEmitter();
        response.statusCode = 200;
        response.headers = { 'content-type': 'text/html' };
        onResponse(response);
        queueMicrotask(() => response.emit('error', new Error('response interrupted')));
      };
      request.destroy = (error) => request.emit('error', error);
      assert.equal(typeof options.lookup, 'function');
      return request;
    };
    await assert.rejects(reactions.requestHtml(new URL('http://example.org/'), '93.184.216.34'), /response interrupted/u);
  } finally {
    http.request = originalRequest;
  }
});

test('filter enhancement sorts counts, hides empty days, updates history and falls back on unknown values', () => {
  class Element {
    constructor(emoji = '') { this.textContent = emoji; this.dataset = {}; this.attributes = {}; this.children = []; this.listeners = {}; this.hidden = false; }
    querySelector(selector) { return selector === '.reaction-emoji' ? { textContent: this.textContent } : null; }
    querySelectorAll() { return []; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    append(element) { this.children.push(element); }
    contains(element) { return this.children.includes(element); }
    setAttribute(name, value) { this.attributes[name] = value; }
  }
  const rows = [new Element('❤️'), new Element('😂'), new Element('❤️')];
  const days = [new Element(), new Element()];
  days[0].querySelectorAll = () => rows.slice(0, 2).filter((row) => !row.hidden);
  days[0].querySelector = (selector) => selector === '.reaction-row:not([hidden])' && days[0].querySelectorAll().length ? {} : null;
  days[1].querySelectorAll = () => rows.slice(2).filter((row) => !row.hidden);
  days[1].querySelector = (selector) => selector === '.reaction-row:not([hidden])' && days[1].querySelectorAll().length ? {} : null;
  const filters = new Element(); filters.hidden = true;
  const count = new Element();
  const document = {
    querySelector: (selector) => selector === '[data-reaction-filters]' ? filters : count,
    querySelectorAll: (selector) => selector === '.reaction-row' ? rows : days,
    createElement: () => new Element(),
  };
  let popstate;
  const window = {
    location: { href: 'https://lqdev.me/reactions/?keep=yes&emoji=❤️' },
    history: { pushState: (_state, _title, url) => { window.location.href = url.toString(); } },
    addEventListener: (name, callback) => { if (name === 'popstate') popstate = callback; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../_src/js/reactions.js'), 'utf8'), { document, window, URL });
  assert.equal(filters.hidden, false);
  assert.deepEqual(filters.children.map((button) => button.textContent), ['All', '❤️ 2', '😂 1']);
  assert.equal(count.textContent, '2 reactions');
  assert.equal(filters.children[1].attributes['aria-pressed'], 'true');
  filters.listeners.click({ target: { closest: () => filters.children[2] } });
  assert.equal(count.textContent, '1 reaction');
  assert.equal(new URL(window.location.href).searchParams.get('keep'), 'yes');
  assert.equal(new URL(window.location.href).searchParams.get('emoji'), '😂');
  assert.equal(days[1].hidden, true);
  window.location.href = 'https://lqdev.me/reactions/?emoji=unknown';
  popstate();
  assert.equal(count.textContent, '3 reactions');
  assert.equal(filters.children[0].attributes['aria-pressed'], 'true');
});

test('reaction filter and row hidden states override their display layouts', () => {
  const stylesheet = fs.readFileSync(path.join(__dirname, '../_src/css/custom/reactions.css'), 'utf8');
  assert.match(stylesheet, /\.reaction-filters\[hidden\],\s*\.reaction-row\[hidden\]\s*\{\s*display:\s*none;/u);
});

test('reaction incident routes to diagnosis and can recover through owner labeling', () => {
  const body = '### URL\n\nhttps://github.com/xraymemory/shrooms.md\n\n### Reaction\n\n😂\n\n### URL Title (Optional)\n\nxraymemory/shrooms.md: LOG IN, TURN ON, FREAK OUT';
  const issue = { number: 3221, state: 'open', user: { login: 'lqdev' }, title: '[Reaction] 😂 xraymemory/shrooms.md', body, labels: [], created_at: '2026-12-31T13:50:33Z' };
  assert.deepEqual(reactions.classifyReactionEvent({ action: 'opened', sender: { login: 'lqdev' }, issue }), { kind: 'diagnose-missing-label' });
  const recovered = { action: 'labeled', sender: { login: 'lqdev' }, label: { name: 'reaction' }, issue: { ...issue, labels: [{ name: 'reaction' }] } };
  assert.deepEqual(reactions.classifyReactionEvent(recovered), { kind: 'process' });
  const request = reactions.parseIssueBody(body);
  const result = reactions.applyReaction([], request, issue.created_at);
  assert.deepEqual(result.rows[0], { url: request.url, title: request.title, reaction: '😂', dateAdded: '2026-12-31T13:50:33.000Z' });
});

test('reaction event routing fails closed for unauthorized and unrelated events', () => {
  const issue = { state: 'open', user: { login: 'lqdev' }, title: '[Reaction] 😂 target', body: '### URL\n\nhttps://example.org\n\n### Reaction\n\n😂', labels: [] };
  assert.deepEqual(reactions.classifyReactionEvent({ action: 'opened', issue: { ...issue, user: { login: 'attacker' } } }), { kind: 'ignore' });
  assert.deepEqual(reactions.classifyReactionEvent({ action: 'edited', issue }), { kind: 'ignore' });
  assert.deepEqual(reactions.classifyReactionEvent({ action: 'labeled', sender: { login: 'attacker' }, label: { name: 'reaction' }, issue: { ...issue, labels: [{ name: 'reaction' }] } }), { kind: 'ignore' });
  assert.deepEqual(reactions.classifyReactionEvent({ action: 'labeled', sender: { login: 'lqdev' }, label: { name: 'bug' }, issue }), { kind: 'ignore' });
});

test('open reaction pull requests match only the exact issue and repository', () => {
  const pr = (ref, repo = 'lqdev/luisquintanilla.me') => ({ state: 'open', base: { ref: 'main' }, head: { ref, repo: { full_name: repo } } });
  const matches = reactions.findOpenReactionPullRequest([pr('content/issue-3221/reaction'), pr('content/issue-3221/reaction-retry-2-abcdef0'), pr('content/issue-32210/reaction'), pr('content/issue-3221/reaction', 'other/site')], 3221, 'lqdev/luisquintanilla.me');
  assert.equal(matches.length, 2);
});
