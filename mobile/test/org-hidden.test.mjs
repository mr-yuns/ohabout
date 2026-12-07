// 폰 설정 › 회사: 회사 관리자(대표·서브)가 같은 회사 계정을 워크스페이스 구성원 목록·사람 찾기에서 숨기고 다시 보이게 해요(Mac 설정 › 회사와 같은 경로).
//   · 숨긴 계정 목록과 [다시 보이기], [숨길 계정 선택] 시트(달라지는 것을 한 줄로 알린 뒤 [숨기기])
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

test('회사 화면: 회사 관리자만 숨긴 계정을 관리하고, 숨길 때 달라지는 것을 알린 뒤 숨김', () => {
  const s = read('ui/Me.jsx');
  assert.match(s, /\{org\.me\?\.orgAdmin && Array\.isArray\(org\.members\) \? \(\s*<Section title="구성원 목록에서 숨긴 계정"/);
  assert.match(s, /room\.api\('PATCH', `\/api\/org\/users\/\$\{member\.id\}\/hidden`, \{ hidden \}\)/);
  assert.match(s, /onClick=\{\(\) => setHidden\(member, false\)\}[^\n]*>다시 보이기<\/Busy>/);
  assert.match(s, /<Sheet open=\{hiding\} title="구성원 목록에서 숨기기"[\s\S]*?<p className="sheet-note">사람 검색과 접속 중 목록에도 안 보여요\. 주고받은 메시지는 그대로예요\.<\/p>[\s\S]*?setHidden\(hidePick, true\)/);
});

test('회사 화면: 서버가 바꿀 수 없다고 알린 계정(canHide false)은 숨길 목록과 [다시 보이기]에서 빠져요', () => {
  const src = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(src, /const hideable = \(org\?\.members \|\| \[\]\)\.filter\(\(member\) => !member\.hidden && !member\.selfHidden && member\.canHide !== false\);/);
  assert.match(src, /\{member\.hidden && member\.canHide !== false\s*\? <Busy className="btn small gray" onClick=\{\(\) => setHidden\(member, false\)\}/);
});

test('회사 화면: 본인이 숨은 계정은 숨긴 계정 목록에 "본인이 숨김"으로만 보이고 [다시 보이기]는 없어요', () => {
  const src = read('ui/Me.jsx');
  assert.match(src, /const hiddenMembers = \(org\?\.members \|\| \[\]\)\.filter\(\(member\) => member\.hidden \|\| member\.selfHidden\);/);
  assert.match(src, /: !member\.hidden \? <span className="nav-value">본인이 숨김<\/span> : null\}/);
});

test('계정 화면: 서버가 알릴 때만 "구성원 목록에서 나 숨기기" 스위치를 보이고 PUT /api/me/directory-hidden 으로 바꿔요', () => {
  const src = read('ui/Me.jsx');
  assert.match(src, /\{user\.features\?\.selfHide === true \? \(\s*<Section title="구성원 목록">\s*<Switch checked=\{selfHidden\}/);
  assert.match(src, /room\.api\('PUT', '\/api\/me\/directory-hidden', \{ hidden \}\)/);
});
