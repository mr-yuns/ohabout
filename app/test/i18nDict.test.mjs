import test from 'node:test';
import assert from 'node:assert/strict';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';
import { createI18n } from '../core/i18n/index.mjs';
import { LOCALES, PACKS } from '../core/i18n/packs.mjs';
import { packReport } from '../../ci/i18n-status.mjs';

// 사전을 '<영역>.<경로>' 키의 평평한 맵으로 펼쳐요. 함수·배열은 잎으로 봐요.
function flatten(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flatten(v, key));
    else out[key] = v;
  }
  return out;
}
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const uniq = (a) => [...new Set(a)];
const HANGUL = /[가-힣]/;
// 함수 값에 줄 견본 인자: 어떤 이름을 읽어도 'Sample' 이 나와요.
const sampleParams = (n) => new Proxy({ n }, {
  get: (o, p) => (p in o ? o[p] : typeof p === 'string' ? 'Sample' : undefined),
});

const areas = Object.keys(ko);
const koI = createI18n('ko');
const enI = createI18n('en');

test('영역 목록이 ko 와 en 에서 같아요', () => {
  assert.deepEqual(Object.keys(en).sort(), [...areas].sort());
});

for (const area of areas) {
  const k = flatten({ [area]: ko[area] });
  const e = flatten({ [area]: en[area] || {} });

  test(`${area}: ko·en 키가 같아요`, () => {
    assert.deepEqual(Object.keys(e).sort(), Object.keys(k).sort());
  });

  test(`${area}: 문자열 쌍의 {자리표시자}가 같아요`, () => {
    for (const key of Object.keys(k)) {
      if (typeof k[key] === 'string' && typeof e[key] === 'string') {
        assert.deepEqual(uniq(placeholders(e[key])), uniq(placeholders(k[key])), key);
      }
    }
  });

  test(`${area}: 함수 값은 어떤 인자에도 빈 문자열·undefined·{ 없이 돌려줘요`, () => {
    for (const [loc, flat, i] of [['ko', k, koI], ['en', e, enI]]) {
      for (const [key, v] of Object.entries(flat)) {
        if (typeof v !== 'function') continue;
        // 짝 문자열의 자리표시자 이름으로도 견본을 만들어요.
        const other = (loc === 'ko' ? e : k)[key];
        const named = typeof other === 'string' ? placeholders(other) : [];
        for (const n of [0, 1, 2]) {
          const params = sampleParams(n);
          for (const name of named) params[name] ??= 'Sample';
          const out = i.t(key, params);
          assert.equal(typeof out, 'string', `${loc} ${key} n=${n}`);
          assert.ok(out.length > 0, `${loc} ${key} n=${n} 비었어요`);
          assert.ok(!out.includes('undefined'), `${loc} ${key} n=${n}: undefined`);
          assert.ok(!out.includes('{'), `${loc} ${key} n=${n}: {`);
        }
      }
    }
  });

  test(`${area}: en 값에 한글이 없어요`, () => {
    for (const [key, v] of Object.entries(e)) {
      if (typeof v === 'string') assert.ok(!HANGUL.test(v), `${key}: ${v}`);
      else if (typeof v === 'function') {
        for (const n of [0, 1, 2]) assert.ok(!HANGUL.test(enI.t(key, sampleParams(n))), `${key} n=${n}`);
      }
    }
  });
}

// ko·en 밖의 언어 팩: 빠진 키는 괜찮지만(en 으로 보임) en 에 없는 키·자리표시자 불일치·함수 값 오류·한글은 안 돼요.
for (const code of LOCALES.filter((c) => c !== 'ko' && c !== 'en')) {
  test(`${code} 팩: en 에 없는 키·자리표시자 불일치·함수 값 오류·한글이 없어요`, () => {
    const r = packReport({ code, dict: PACKS[code].dict, en, i18n: createI18n(code) });
    assert.deepEqual(r.errors, []);
  });
}

test('notes decided renders chosen', () => {
  const p = { name: 'Dana', title: 'Plan', kind: 'tech', outcome: 'chosen', label: 'B' };
  assert.equal(createI18n('en').t('notes.local.orch.decided', p), 'Dana decided on "Plan": chose option B.');
  assert.equal(createI18n('ko').t('notes.local.orch.decided', p), 'Dana 님이 「Plan」에 B안으로 정했어요.');
  const bare = { ...p, label: '' };
  assert.equal(createI18n('en').t('notes.local.orch.decided', bare), 'Dana decided on "Plan": chose one option.');
  assert.equal(createI18n('ko').t('notes.local.orch.decided', bare), 'Dana 님이 「Plan」에 하나를 골라 정했어요.');
});

test('every new re-review and consult key exists in ko and en', () => {
  const keys = ['review.pickAction', 'review.section.open', 'review.newSources', 'consult.send', 'consult.chose', 'consult.noGrounds', 'chat.fmt.chosen', 'errors.bad_consult', 'errors.consult_not_target', 'errors.consult_not_asker']
    .map((k) => (k.startsWith('review.') || k.startsWith('consult.') ? `flow.${k}` : k));
  for (const key of keys) {
    for (const [loc, i] of [['ko', createI18n('ko')], ['en', createI18n('en')]]) {
      const out = i.t(key, { n: 2, name: 'Dana', label: 'A', time: '1' });
      assert.ok(out && out !== key, `${loc} ${key}`);
    }
  }
});
