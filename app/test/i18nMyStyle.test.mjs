import test from 'node:test';
import assert from 'node:assert/strict';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';
import { createI18n } from '../core/i18n/index.mjs';

function flatten(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flatten(v, key));
    else out[key] = v;
  }
  return out;
}
const mine = (d) => Object.fromEntries(Object.entries(flatten(d)).filter(([k]) => /^(flow|settings)\.myStyle\./.test(k) || k === 'flow.direction.habitOther'));
const params = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('every flow.myStyle.* and settings.myStyle.* key exists in ko and en with the same params', () => {
  const k = mine(ko);
  const e = mine(en);
  assert.ok(Object.keys(k).length >= 28);
  assert.deepEqual(Object.keys(e).sort(), Object.keys(k).sort());
  for (const key of Object.keys(k)) {
    if (typeof k[key] === 'function') { assert.equal(typeof e[key], 'function', key); continue; } // 조사를 받는 물음(evictAsk)
    assert.equal(typeof k[key], 'string', key);
    assert.ok(k[key] && e[key], key);
    assert.deepEqual(params(e[key]), params(k[key]), key);
  }
});

test('no 키/열쇠/암호/지문/HMAC/잠금/sealed in ko or en values', () => {
  for (const d of [mine(ko), mine(en)]) {
    for (const [key, v] of Object.entries(d)) assert.doesNotMatch(typeof v === 'function' ? v({ name: '', eul: '을' }) : v, /키|열쇠|암호|지문|HMAC|잠금|sealed|\bkeys?\b/i, key);
  }
});

test('row renders with role and with pos words', () => {
  const t = createI18n('ko').t;
  const te = createI18n('en').t;
  const withRole = t('flow.myStyle.row', { stage: '기획', produce: '요약', role: '리드', done: '합의' });
  assert.equal(withRole, '기획 단계 · 만들 것: 요약 · 정할 사람: 리드 · 끝: 합의');
  const withPos = t('flow.myStyle.row', { stage: t('flow.myStyle.pos.first'), produce: '요약', role: '리드', done: '합의' });
  assert.match(withPos, /^첫 단계 ·/);
  assert.match(te('flow.myStyle.row', { stage: te('flow.myStyle.pos.any'), produce: 'a', role: 'b', done: 'c' }), /^Any stage ·/);
});
