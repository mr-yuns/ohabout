// 에이전트 대화의 '맨 아래로' 단추: 조금만 올려도 보여요(2026-12-18 소유자 결정), Mac·폰 같은 기준
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { awayFromBottom, TO_BOTTOM_PX } from '../src/lib/toBottom.js';

const el = (below) => ({ scrollHeight: 5000, clientHeight: 600, scrollTop: 5000 - 600 - below });

test('awayFromBottom: 맨 아래에서 200px 넘게 올라오면 true(화면 한 장을 다 올리지 않아도)', () => {
  assert.equal(TO_BOTTOM_PX, 200);
  assert.equal(awayFromBottom(el(0)), false);
  assert.equal(awayFromBottom(el(200)), false);
  assert.equal(awayFromBottom(el(201)), true);
  assert.equal(awayFromBottom(el(400)), true, '화면 높이(600)보다 덜 올려도 보임');
  assert.equal(awayFromBottom(null), false);
});

test('Mac 에이전트 대화: 새 내용이 있으면 새 내용 단추, 아니면 조금만 올려도 둥근 맨 아래로 단추', () => {
  const src = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(src, /const isAway = awayFromBottom\(el\);\n\s*if \(isAway !== away\) setAway\(isAway\);/);
  assert.match(src, /\{newBelow \? <Leave as="button" type="button" kind="menu" className="new-below"[^\n]+\n\s*: away && <Leave as="button" type="button" kind="menu" className="to-bottom" onClick=\{toBottom\} aria-label=\{t\('ai\.chat\.toBottom'\)\}/);
});

test('폰 에이전트 대화: 같은 기준으로 둥근 맨 아래로 단추(입력칸과 함께 키보드를 따라 움직이게 .msg-area 바로 아래)', () => {
  const src = readFileSync(new URL('../../mobile/src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(src, /import \{ awayFromBottom \} from '@app\/lib\/toBottom\.js';/);
  assert.match(src, /<\/div>\n\s*\{away \? <button ref=\{fades\} type="button" className="to-bottom" onClick=\{toBottom\} aria-label=\{t\('mobile\.room\.toBottom'\)\}><Icon\.Down size=\{18\} \/><\/button> : null\}\n\s*<\/div>\n\s*<AiDock/);
});

test('채널도 같은 기준(2026-12-18): Mac 채널은 새 글 단추가 없을 때 둥근 맨 아래로, 폰 채널은 화면 한 장이 아니라 200px', () => {
  const room = readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  assert.match(room, /setAway\(cutRef\.current \|\| awayFromBottom\(el\)\);/); // 나눠 그리는 중이라 아래쪽을 덜 붙였으면 맨 아래가 아님
  assert.match(room, /: away && <Leave as="button" type="button" kind="menu" className="to-bottom" aria-label=\{t\('ai\.chat\.toBottom'\)\}/);
  const phone = readFileSync(new URL('../../mobile/src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(phone, /else if \(!below && fromEnd\(el\) > TO_BOTTOM_PX\) setBelow\(-1\);/);
  assert.doesNotMatch(phone, /el\.clientHeight > el\.clientHeight/);
});
