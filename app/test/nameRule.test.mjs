// 이름 규칙(core/nameRule.mjs): 보이는 글자가 하나도 없으면 빈 이름이에요. 서버 응답은 server/test/profileClean.test.js, 화면은 signupFields·mobile/test/signup-form
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seenName } from '../core/nameRule.mjs';
import { nameMissing } from '../src/lib/profileEdit.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('앱과 서버가 같은 규칙 파일을 써요', () => {
  assert.equal(read('../../server/src/nameRule.mjs'), read('../core/nameRule.mjs'));
  assert.match(read('../../server/src/server.js'), /import \{ seenName \} from '\.\/nameRule\.mjs';/);
});

test('보이지 않는 글자만이면 빈 이름, 하나라도 보이면 적은 그대로예요', () => {
  for (const blank of ['', ' ', '\u00a0', '\u3000', '\u3164', '\u115f', '\u1160', '\uffa0', '\u115f\u1160', '\u200b\u200d', '\u2060', '\ufeff', '\u00ad', '\u2800', '\ufe0f', '\u202e', '\u{e0020}', ' \u3164 \u200b ', null, undefined]) assert.equal(seenName(blank), '', JSON.stringify(blank));
  for (const name of ['김하늘', 'A', '.', '👩\u200d💻', '김\u3164하늘', '\u1112\u119e\u11ab', '\u1100\u1160', '0']) assert.equal(seenName(` ${name} `), name, JSON.stringify(name));
});

test('이름을 적어야 하는지: 앞서 지은 이름은 고치지 않으면 다른 칸을 저장할 수 있어요', () => {
  const old = { name: '\u3164' };
  assert.deepEqual([nameMissing('\u3164', old), nameMissing('\u1160', old), nameMissing('', old), nameMissing('하늘', old)], [false, true, true, false]);
  assert.deepEqual([nameMissing('\u3164', { name: '하늘' }), nameMissing(' ', { name: '하늘' }), nameMissing('하늘', { name: '하늘' }), nameMissing('', { name: '' }), nameMissing('', undefined)], [true, true, false, true, true]);
});
