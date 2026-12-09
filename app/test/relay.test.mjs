import test from 'node:test';
import assert from 'node:assert/strict';
import { DELIVER_FENCE, MARK_RE, checkCoverage, itemsFromCard, relayPrompt, splitDelivery } from '../electron/relay.mjs';

const block = (o) => '```' + DELIVER_FENCE + '\n' + (typeof o === 'string' ? o : JSON.stringify(o)) + '\n```';
const item = (n, extra = {}) => ({ n, to: 'all', text: `item ${n}`, must: true, ...extra });

test('splitDelivery: takes the deliver block off the body', () => {
  const r = splitDelivery(`Result text.\n\n${block({ items: [item(1), item(2, { to: 'Kim' })] })}\n`);
  assert.equal(r.items.length, 2);
  assert.equal(r.items[1].to, 'Kim');
  assert.equal(r.body, 'Result text.');
  assert.ok(!r.body.includes('deliver'));
});

test('splitDelivery: missing and broken', () => {
  assert.deepEqual(splitDelivery('plain'), { body: 'plain', items: null, why: 'missing' });
  assert.equal(splitDelivery(`x\n${block('{nope')}`).why, 'broken');
  assert.equal(splitDelivery(`x\n${block({ items: [item(1), item(1)] })}`).why, 'broken');
  assert.equal(splitDelivery(`x\n${block({ items: Array.from({ length: 31 }, (_, i) => item(i + 1)) })}`).why, 'broken');
  assert.equal(splitDelivery(`x\n${block({ items: [] })}`).why, 'broken');
  assert.equal(splitDelivery(`x\n${block({ items: [item(1, { text: '' })] })}`).why, 'broken');
  assert.equal(splitDelivery(`x\n${block({ items: [item(0)] })}`).why, 'broken');
  assert.equal(splitDelivery(`x\n${block({ items: [item(1, { text: 'a'.repeat(301) })] })}`).why, 'broken');
});

test('checkCoverage: all must items marked', () => {
  const r = checkCoverage([item(1), item(2)], 'First ⟦1⟧ and second ⟦2⟧.');
  assert.equal(r.ok, true);
  assert.deepEqual(r.missing, []);
  assert.ok(!r.text.includes('⟦'));
});

test('checkCoverage: a must item missing', () => {
  const r = checkCoverage([item(1), item(2)], 'Only first ⟦1⟧.');
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, [2]);
});

test('checkCoverage: when no item is must, every item counts as must', () => {
  const loose = [item(1, { must: false }), item(2, { must: false })];
  const r = checkCoverage(loose, 'Nothing marked at all.');
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, [1, 2]);
  assert.equal(checkCoverage(loose, 'a ⟦1⟧ b ⟦2⟧').ok, true);
  assert.equal(checkCoverage([item(1), item(2, { must: false })], 'a ⟦1⟧').ok, true, 'with a must item, the others stay optional');
});

test('checkCoverage: invented marks are stripped, not counted', () => {
  const r = checkCoverage([item(1), item(2)], 'a ⟦1⟧ b ⟦2⟧ c ⟦9⟧');
  assert.equal(r.ok, true);
  assert.ok(!r.text.includes('⟦9⟧'));
  const r2 = checkCoverage([item(1), item(2)], 'a ⟦1⟧ c ⟦9⟧');
  assert.equal(r2.ok, false);
  assert.deepEqual(r2.missing, [2]);
});

test('checkCoverage: optional items may be dropped', () => {
  const r = checkCoverage([item(1), item(2), item(3, { must: false })], '⟦1⟧ ⟦2⟧');
  assert.equal(r.ok, true);
});

test('itemsFromCard: one item per direction row and per consult choice', () => {
  const rows = [
    { stageId: 's1', produce: 'Draft the spec', decider: { role: 'Lead' }, done: 'Spec merged' },
    { stageId: 's2', produce: 'Review it', decider: { userId: 7 }, done: '' },
  ];
  const d = itemsFromCard('direction', { rows });
  assert.equal(d.length, 2);
  assert.deepEqual(d.map((x) => x.n), [1, 2]);
  assert.equal(d[0].to, 'Lead');
  assert.equal(d[1].to, 'all');
  assert.ok(d.every((x) => x.must === true && x.text.length >= 1 && x.text.length <= 300));
  assert.ok(d[0].text.includes('Draft the spec'));
  const c = itemsFromCard('consult', { issue: 'Which?', options: [{ label: 'A', text: 'Go', impact: 'fast' }, { label: 'B', text: 'Wait', impact: '' }] });
  assert.equal(c.length, 2);
  assert.ok(c[0].text.includes('A') && c[0].text.includes('Go'));
  assert.deepEqual(itemsFromCard('consult', null), []);
  assert.deepEqual(itemsFromCard('direction', {}), []);
});

test('relayPrompt: asks for per-assignee rewrite with marks', () => {
  const p = relayPrompt({ body: 'BODY', items: [item(1, { to: 'Kim' })], members: [{ name: 'Kim', role: 'Lead' }], myName: 'Me' });
  assert.ok(p.includes('BODY') && p.includes('⟦1⟧') && p.includes('Kim'));
});

test('MARK_RE matches 1 to 3 digits', () => {
  assert.deepEqual([...'⟦12⟧⟦x⟧⟦1234⟧'.matchAll(MARK_RE)].map((m) => m[1]), ['12']);
});
