// 6차 다듬기 지킴(Mac): 아이콘 메뉴의 글 자리, 화면 밝기 타일 한 줄, 내 자료 삭제 단추의 처리 중 표시, 차단 목록 설명 끝 마침표.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('아이콘 항목이 섞인 메뉴는 아이콘 없는 항목의 글도 아이콘 항목 글과 같은 세로선에서 시작해요', () => {
  const css = src('src/styles.css');
  // 아이콘 칸은 16(14·15px 아이콘도 같은 폭), 아이콘 없는 항목은 그만큼(16 + 사이 8) 들여요
  assert.match(css, /\.mi-icon \{ display: inline-flex; justify-content: center; min-width: 16px;/);
  assert.match(css, /\.menu:has\(\.menu-item > \.mi-icon\) \.menu-item:not\(:has\(> \.mi-icon\)\) \{ padding-left: calc\(var\(--sp-2\) \+ 16px \+ 8px\); \}/);
  assert.match(css, /\.menu-item \{ display: flex; align-items: center; gap: 8px;[^}]*padding: 0 var\(--sp-2\);/, '항목 사이(8)·안쪽(8)이 위 계산과 같아야 해요');
  // 보기 방식 구획만 따로 맞추던 33px 규칙은 공통 규칙으로 바뀌었어요
  assert.doesNotMatch(css, /padding-left: 33px/);
  // 정렬 메뉴: 최근순·이름순(아이콘 없음)과 채널 둘러보기·모두 읽음(아이콘)이 한 메뉴
  const side = src('src/components/Sidebar.jsx');
  assert.match(side, /ROOM_SORTS\.map\(\(o\) => <MenuItem key=\{o\.value\} radio/);
  assert.match(side, /<MenuItem icon=\{<Icon\.CheckAll size=\{16\} \/>\}/);
});

test('설정 › 화면 › 밝기 타일은 960px 창에서도 한 줄(r7: 세 칸 같은 너비, 좁은 창에서는 미리보기가 아래로)', () => {
  assert.match(src('src/dialogs/Settings.jsx'), /<SlideGroup className="set-ttiles set-modes" variant="ring" role="radiogroup" aria-label=\{t\('settings\.appearance\.mode'\)\}>/);
  const css = src('src/settingsPage.css');
  assert.match(css, /\.set-ttiles\.set-modes \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.set-ttiles\.set-modes \.set-ttile \{ white-space: nowrap; \}/);
});

test('이 Mac 에서 내 자료 삭제: 확인 창이 떠 있는 동안에는 단추가 돌지 않고, 확인한 뒤에만 처리 중', () => {
  const settings = src('src/dialogs/Settings.jsx');
  const wipe = settings.slice(settings.indexOf('const wipe = async () => {'), settings.indexOf('const check = async () => {'));
  // 먼저 묻고(확인 창), 확인했을 때만 wiping 을 켠 뒤 지워요
  assert.match(wipe, /if \(!\(await window\.room\.wipeLocalAsk\(\)\)\?\.ok\) return;\n\s*setWiping\(true\);\n\s*const r = await window\.room\.wipeLocal\(\);/);
  assert.match(wipe, /finally \{ setWiping\(false\); \}/);
  // 단추는 onClick 이 Promise 를 돌려주지 않아 스스로 처리 중이 되지 않고, busy={wiping} 만 따라요
  assert.match(settings, /<BusyButton className="btn sm danger-text" busy=\{wiping\} onClick=\{\(\) => \{ void wipe\(\); \}\}>/);
  const preload = fs.readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(preload, /wipeLocalAsk: \(\) => call\('local:wipeAsk'\),\n\s*wipeLocal: \(\) => call\('local:wipe'\),/);
  // 지우기는 여전히 메인이 받은 확인(한 번, 잠깐)이 없으면 스스로 다시 물어요
  const main = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const ask = main.slice(main.indexOf("handle('local:wipeAsk'"), main.indexOf('async function wipeLiveAccount'));
  assert.match(ask, /wipeAskedAt = answer\.ok \? Date\.now\(\) : 0;/);
  assert.match(ask, /const asked = wipeAskedAt > 0 && Date\.now\(\) - wipeAskedAt < WIPE_ASK_MS;\n\s*wipeAskedAt = 0;\n\s*if \(!asked\) \{\n\s*const answer = await confirmBox\(\{ message: t\('desktop\.dialog\.confirm\.logoutPurge'\) \}\);\n\s*if \(!answer\.ok\) return \{ wiped: false \};/);
});

test('설정 › 차단한 사용자: 줄마다 되풀이하던 설명도, 빈 화면의 사용법도 없이 이름과 [차단 해제]만(D-24)', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  for (const lang of ['ko', 'en']) for (const key of ['misc.block.hiding', 'misc.block.emptyHint', 'report.history.emptyHint']) assert.equal(createI18n(lang).has(key), false, `${lang} ${key}`);
  assert.match(src('src/components/UserBlocks.jsx'), /<div className="rep-lt"><strong>\{person\.name\}<\/strong><\/div>/);
});
