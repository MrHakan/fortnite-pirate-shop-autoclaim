'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('./shop');

const classic = { shopDown: true };                    // the shop data is unreadable: auto mode falls back
const blind = { dataDown: true };                      // nothing but the page itself is readable

test('fast mode reads the shop and claims every free item, songs included', async () => {
  const r = await run({ items: [
    { name: 'Dance' },
    { name: 'NOKIA', type: 'jamtrack' },
    { name: 'Big Bundle', type: 'dynamicbundle', base: 3000 },
    { name: 'Old Hat', owned: true },
    { name: "Free Fallin'", type: 'jamtrack', price: 500 },
  ] });
  assert.equal(r.mode, 'fast', r.log.join('\n'));
  assert.equal(r.phase, 'done');
  assert.deepEqual(r.posted.map(p => p.name).sort(), ['Big Bundle', 'Dance', 'NOKIA']);
  assert.equal(r.posted[0].name, 'Big Bundle', 'bundles go first');
  assert.ok(r.posted.every(p => p.expected === '0'), 'every claim expects a price of 0');
  assert.deepEqual(r.errors, []);
});

test('fast mode never queues Epic placeholders', async () => {
  const r = await run({ items: [{ name: 'Dance' }, { name: '[VIRTUAL]1 x TBD (SID_Placeholder_688)' }, { name: 'TBD' }] });
  assert.deepEqual(r.posted.map(p => p.name), ['Dance']);
});

test('fast mode looks up FREE cards that are missing from the shop data', async () => {
  const r = await run({ items: [{ name: 'Dance' }, { name: 'Curated Pick', hidden: true }] });
  assert.equal(r.mode, 'fast');
  assert.deepEqual(r.posted.map(p => p.name).sort(), ['Curated Pick', 'Dance']);
});

for (const [label, down] of [['page and data', classic], ['page only', blind]]) {
  test(`classic mode (${label}) claims free items and leaves paid ones alone`, async () => {
    const r = await run({ ...down, items: [
      { name: "Free Fallin'", type: 'jamtrack', price: 500 },
      { name: 'Free', type: 'jamtrack', price: 500 },
      { name: 'Dance' },
      { name: 'Explicit Song', type: 'jamtrack', page: { lyrics: true } },
      { name: 'Old Hat', owned: true },
    ] });
    assert.equal(r.mode, 'classic');
    assert.equal(r.phase, 'done', r.log.join('\n'));
    assert.deepEqual(r.clicked.sort(), ['Dance', 'Explicit Song']);
    assert.equal(r.status["Free Fallin'"], 'other');
    assert.equal(r.status.Free, 'other');
    assert.deepEqual(r.errors, []);
  });
}

test('classic mode does not buy an item that costs V-Bucks on its own page', async () => {
  const r = await run({ ...blind, items: [{ name: 'Dance' }, { name: 'Changed', page: { price: 500 } }] });
  assert.deepEqual(r.clicked, ['Dance']);
  assert.equal(r.status.Changed, 'other');
});

test('classic mode trusts the data over the page when the data says it costs V-Bucks', async () => {
  const r = await run({ ...classic, items: [{ name: 'Dance' }, { name: 'Stale', page: { dataPrice: 500 } }] });
  assert.deepEqual(r.clicked, ['Dance']);
});

test('classic mode does not confirm a dialog with a V-Bucks price', async () => {
  const r = await run({ ...classic, items: [{ name: 'Dance' }, { name: 'Trap', page: { dialogPrice: 500 } }] });
  assert.deepEqual(r.clicked, ['Dance']);
});

test('classic mode skips an item when no price can be read', async () => {
  const r = await run({ ...blind, items: [{ name: 'Dance' }, { name: 'Mystery', page: { noPrice: true } }] });
  assert.deepEqual(r.clicked, ['Dance']);
  assert.equal(r.status.Mystery, 'failed');
});

test('classic mode stops when the token runs out mid-run', async () => {
  const page = { price: 500 };
  const r = await run({ ...blind, items: ['A1', 'B2', 'C3', 'D4', 'E5'].map(name => ({ name, page })) });
  assert.equal(r.phase, 'stopped');
  assert.equal(r.notice, 'expired');
  assert.deepEqual(r.clicked, []);
  assert.equal(r.status.D4, 'free', 'the rest is left untouched');
});

test('classic mode stops at once if the V-Bucks balance goes down', async () => {
  const r = await run({ ...classic, charges: 500, items: [{ name: 'Dance' }, { name: 'Second' }, { name: 'Third' }] });
  assert.equal(r.phase, 'stopped');
  assert.equal(r.notice, 'safety');
  assert.equal(r.clicked.length, 1);
  assert.deepEqual(r.balance, { start: 1000, end: 500 });
});

test('classic mode stops when the account is signed out', async () => {
  const r = await run({ ...blind, signedOut: true, items: [{ name: 'Dance' }] });
  assert.equal(r.phase, 'stopped');
  assert.equal(r.notice, 'signin');
});

test('forced classic mode refuses to start without an active token', async () => {
  const r = await run({ cfg: { mode: 'classic' }, items: [{ name: 'Dance', price: 500 }, { name: 'Hat', price: 800 }] });
  assert.equal(r.phase, 'stopped');
  assert.equal(r.notice, 'notoken');
});
