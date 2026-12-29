// 입력칸 안내 글(placeholder)에는 키 안내(Enter·Shift+Enter·⌘·Esc·띄어쓰기…)를 넣지 않아요. 키 안내는 말풍선(Tip)이나 title 로만(round 4 결함 묶음).
// 두 방향으로 봐요: (1) 이름이 안내 글인 사전 값(…placeholder·…Ph·ph.…), (2) 화면 코드에서 placeholder={t('…')} 로 쓰는 키.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PACKS } from '../core/i18n/packs.mjs';
import { i18nFor } from '../core/i18n/index.mjs';

const KEY_HINT = /(⌘|⌥|⌃|Shift\+|\bEsc\b|\b[Pp]ress (Enter|[Ss]pace|Return)\b|\bEnter (to|저장|보내|줄|로|나)|후 Enter|Enter\s*[·:]|스페이스바|띄어쓰기)/;

const named = [];
const walk = (o, at) => {
  for (const [k, v] of Object.entries(o)) {
    const key = at ? `${at}.${k}` : k;
    if (v && typeof v === 'object') walk(v, key);
    else if (/(placeholder|Placeholder|Ph)$/.test(k) || /(^|\.)ph\./.test(key)) named.push(key);
  }
};
walk(PACKS.ko.dict, '');

const srcDir = new URL('../src/', import.meta.url).pathname;
const used = new Set();
for (const f of fs.readdirSync(srcDir, { recursive: true })) {
  if (!/\.jsx?$/.test(f)) continue;
  const text = fs.readFileSync(path.join(srcDir, f), 'utf8');
  for (const m of text.matchAll(/placeholder=\{t\('([\w.]+)'/g)) used.add(m[1]);
}

test('입력칸 안내 글에는 키 안내가 없어요(키 안내는 말풍선으로)', () => {
  assert.ok(named.length > 20 && used.size > 20, `${named.length} ${used.size}`);
  const bad = [];
  for (const lang of ['ko', 'en']) {
    const { t } = i18nFor(lang);
    for (const key of new Set([...named, ...used])) {
      let text = '';
      try { text = String(t(key, { kind: 'channel', name: 'x', n: 1, max: 3, where: 'x', who: 'x' })); } catch { continue; }
      if (KEY_HINT.test(text)) bad.push(`${lang} ${key}: ${text}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('시험 자체 확인: 키 안내가 든 안내 글은 잡아요', () => {
  for (const s of ['메모를 적어 보세요. Enter 저장 · Shift+Enter 줄바꿈', '직접 입력 후 Enter', 'Type a role, then press Enter', '⌘K 로 찾기']) assert.match(s, KEY_HINT, s);
  for (const s of ['메모를 적어 보세요.', 'https:// 주소', '메시지 입력', 'Write a note.']) assert.doesNotMatch(s, KEY_HINT, s);
});
