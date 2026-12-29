// 입력칸 도구 줄은 칸이 좁아도 늘 한 줄(lib/toolFold.js): 덜 쓰는 단추부터 + 메뉴로 들어가고, 넣은 것은 모두 그 메뉴에 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FOLD_ORDER, chipClass, foldTools, hasFolded, watchRow } from '../src/lib/toolFold.js';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const ICON = 28, GAP = 2;
const TOOLS = { emoji: ICON, mention: ICON, sep: 11, ask: ICON, polish: ICON, schedule: ICON };
const REST = [ICON, 0, ICON]; // + · 빈 자리 · 보내기
const CHIPS = {
  off: { full: 117, short: 0, icon: 48 }, // 봇 사용 안 함
  claude: { full: 166, short: 126, icon: 48 }, // 내 봇 · Claude Code
  long: { full: 214, short: 170, icon: 48 }, // My bot · 이름이 긴 플랫폼
  none: null,
};
const width = (out, chip, tools = TOOLS, rest = REST, least = {}) => { // least: 글을 "…"로 줄여 버티는 것은 줄인 폭으로
  const chipW = chip && (out.includes('name') ? chip.icon : out.includes('mine') ? chip.short : chip.full);
  const w = [...rest, ...(chip ? [chipW] : []), ...Object.keys(tools).filter((id) => !out.includes(id)).map((id) => least[id] ?? tools[id])];
  return w.reduce((n, x) => n + x, 0) + GAP * (w.length - 1);
};
const fold = (room, chip, tools = TOOLS, rest = REST, least = {}) => foldTools({ room, gap: GAP, tools, least, rest, chip });
const THREAD = { emoji: ICON, mention: ICON, also: 150 }; // 스레드 입력칸(영어 "Also send to channel")
const LEAST = { also: 120 };

test('넓으면 모두 도구 줄에, 좁아지면 정한 차례대로 하나씩만 들어가요', () => {
  assert.deepEqual(fold(528, CHIPS.claude), []);
  assert.deepEqual(fold(342, CHIPS.off), [], '딱 맞는 폭에서는 아무것도 넣지 않아요');
  assert.deepEqual(fold(341, CHIPS.off), ['sep'], '단추보다 가는 세로선이 먼저');
  assert.deepEqual(fold(368, CHIPS.claude), ['sep', 'schedule'], '칸 440');
  assert.deepEqual(fold(298, CHIPS.claude), ['sep', 'schedule', 'polish', 'ask'], '칸 370(가장 좁은 채널 칸): 이모지·멘션·봇 이름·보내기는 그대로');
  assert.deepEqual(fold(260, CHIPS.claude), ['sep', 'schedule', 'polish', 'ask', 'mine'], '봇 이름은 자르지 않고 "내 봇 ·"부터 빼요');
  assert.deepEqual(fold(200, CHIPS.claude), ['sep', 'schedule', 'polish', 'ask', 'mine', 'name']);
  assert.deepEqual(fold(200, CHIPS.off), ['sep', 'schedule', 'polish', 'ask', 'name'], '짧은 이름이 없는 칩(봇 사용 안 함)은 바로 아이콘만');
  assert.deepEqual(fold(150, CHIPS.claude), ['sep', 'schedule', 'polish', 'ask', 'mine', 'name', 'mention']);
  // 스레드: 멘션 → 이모지 → "채널에도 보내기" 글 줄이기(아직 도구 줄에) → + 메뉴로
  assert.deepEqual(fold(272, null, THREAD, REST, LEAST), []);
  assert.deepEqual(fold(242, null, THREAD, REST, LEAST), ['mention']);
  assert.deepEqual(fold(212, null, THREAD, REST, LEAST), ['mention', 'emoji']);
  assert.deepEqual(fold(182, null, THREAD, REST, LEAST), ['mention', 'emoji'], '글만 줄어요');
  assert.deepEqual(fold(181, null, THREAD, REST, LEAST), ['mention', 'emoji', 'also']);
});

test('어느 폭에서든 한 줄에 들어가고, 넓힐수록 단추가 늘기만 하고, 꼭 필요한 만큼만 넣어요', () => {
  // 셋째 값은 가장 좁은 줄: 채널 칸은 370(줄 298)이 가장 좁고 글자 수가 보이면 그만큼 더 접어요. 스레드 칸은 164(줄 112)까지. 다 접어도 넘치면 안 돼요.
  const NOTE = 109; // 글자 수 "18,500 / 20,000"
  const sets = [[TOOLS, REST, {}], [THREAD, REST, LEAST], [THREAD, [ICON, 0, NOTE, ICON], LEAST], [TOOLS, [ICON, 0, NOTE, ICON], {}], [{ emoji: ICON, mention: ICON, sep: 11, ask: ICON }, REST, {}]];
  for (const [name, chip] of Object.entries(CHIPS)) for (const [tools, rest, least] of sets) {
    if (tools === THREAD && chip) continue; // 스레드 입력칸에는 봇 칩이 없어요
    const folded = width(Object.keys(tools).concat('mine', 'name'), chip, tools, rest); // 다 접었을 때 남는 것(+·보내기·칩 아이콘·글자 수)
    assert.ok(folded <= (rest.includes(NOTE) ? 298 : 112), `${name}: 다 접어도 ${folded}`);
    let before = null;
    for (let room = folded; room <= 700; room += 0.5) {
      const out = fold(room, chip, tools, rest, least);
      assert.ok(width(out, chip, tools, rest, least) <= room, `${name} ${room}: 넘침`);
      if (out.length) assert.ok(width(out.slice(0, -1), chip, tools, rest, out.at(-1) === 'also' ? least : {}) > room, `${name} ${room}: 하나를 더 넣음`);
      if (before) assert.deepEqual(out, before.slice(0, out.length), `${name} ${room}: 차례가 뒤바뀜`);
      before = out;
    }
    assert.deepEqual(before, []);
  }
});

test('칩을 줄인 차례는 줄의 클래스로, + 메뉴에 넣은 단추가 있는지는 단추만 봐요', () => {
  assert.equal(chipClass(new Set(['sep', 'schedule'])), '');
  assert.equal(chipClass(new Set(['ask', 'mine'])), ' chip-short');
  assert.equal(chipClass(new Set(['ask', 'mine', 'name'])), ' chip-icon');
  assert.equal(hasFolded(new Set(['sep'])), false);
  assert.equal(hasFolded(new Set(['sep', 'schedule'])), true);
  const css = read('styles.css');
  assert.match(css, /\.composer-row:not\(\.chip-short\) \.ai-chip-name\.short, \.composer-row\.chip-short \.ai-chip-name:not\(\.short\), \.composer-row\.chip-icon \.ai-chip-name \{ display: none; \}/);
  assert.match(css, /\.composer-row \{[^}]*flex-wrap: nowrap;/);
  assert.doesNotMatch(css, /\.composer-row \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.ai-chip > svg \{ flex: none; \}/); // ▾ 가 눌리면 칩 폭을 작게 재서 덜 넣어요
  assert.match(read('components/serviceBots.css'), /\.svc-ctools \{ display: flex; align-items: center; gap: 4px; padding: 4px 8px 8px 8px; container-type: inline-size; \}/); // 서비스 봇 입력칸도 한 줄
});

test('넣을 수 있는 단추는 모두 도구 줄과 + 메뉴 두 곳에 있고, 같은 일을 해요', () => {
  const src = read('components/Composer.jsx');
  const at = src.indexOf('export function ComposerShell');
  const live = src.slice(0, at), shell = src.slice(at);
  const ids = FOLD_ORDER.filter((id) => !['sep', 'mine', 'name', 'also'].includes(id));
  assert.deepEqual(ids, ['schedule', 'polish', 'ask', 'mention', 'emoji']);
  for (const id of ids) {
    assert.match(live, new RegExp(`!folded\\.has\\('${id}'\\)[^\\n]*(?:\\n[^\\n]*)?<ToolIcon fold `), `도구 줄 ${id}`);
    assert.match(live, new RegExp(`\\{foldedItem\\('${id}', <Icon\\.\\w+ size=\\{16\\} />, `), `+ 메뉴 ${id}`);
    assert.match(shell, new RegExp(`!folded\\.has\\('${id}'\\) && <ToolIcon fold `), `미리보기 칸 ${id}`); // 칸을 눌러 실제 대화가 되어도 단추 자리가 그대로
  }
  for (const [id, run] of [['emoji', 'setEmojiAnchor'], ['mention', 'insertAt'], ['polish', 'openPolish'], ['schedule', 'openSchedule']]) assert.match(live, new RegExp(`foldedItem\\('${id}',[^\\n]*, ${run}[,)]`), id);
  assert.match(live, /foldedItem\('ask',[^\n]*toggleAsking\(\); input\.current\?\.focus\(\);[^\n]*checked: asking/);
  // 지금 쓸 수 없는 까닭(글이 없음 등)은 메뉴에서도 말풍선으로
  assert.match(live, /foldedItem\('polish',[^\n]*disabled: !canRewrite\(body, true, rewriteBusy\), title: polishTip \}/);
  assert.match(live, /foldedItem\('schedule',[^\n]*disabled: !body \|\| busy, title: !body \? t\('composer\.scheduleNoBody'\)/);
});

test('스레드의 "채널에도 보내기": 좁으면 글이 줄고, 더 좁으면 + 메뉴로. 켜 둔 동안에는 언제나 입력칸에 보여요', () => {
  const src = read('components/Composer.jsx'), css = read('chatFidelity.css');
  assert.match(src, /useToolFold\(toolRow, threadMode \? \['emoji', 'mention', 'also'\] : toolIds\(/);
  assert.match(src, /\{threadMode && alsoBox\(\{ hidden: folded\.has\('also'\) \}\)\}/); // 넣어 두어도 폭을 다시 재게 줄에 남겨요
  assert.match(src, /foldedItem\('also',[^\n]*setAlsoChannel\(!alsoChannel\);[^\n]*checked: alsoChannel \}\)/);
  // 모르고 채널에 보내지 않게: 메뉴로 들어간 채 켜져 있으면 도구 줄 위 한 줄로
  assert.match(src, /\{threadMode && alsoChannel && folded\.has\('also'\) && <div className="c-also-line">/);
  assert.match(css, /\.c-also\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.c-also > span \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(css, /\.composer-row > \.c-also \{ flex: 0 999 auto; min-width: 0; \}/); // 글자 수보다 먼저 줄어요
});

test('서비스 봇 입력칸: 칩의 글은 모두 "…"로 줄 수 있고(▾ 가 옆 칩에 겹치지 않음), 좁으면 플랫폼 이름 대신 모델 이름이 남아요', () => {
  const src = read('components/ServiceBotChips.jsx'), css = read('components/serviceBots.css');
  const chips = src.match(/<Chip [\s\S]*?<\/Chip>/g);
  assert.equal(chips.length, 3);
  for (const chip of chips) assert.match(chip, /className="svc-cchip-text"/);
  assert.match(chips[0], /<span className="warn"><span className="svc-cchip-text">/);
  assert.match(css, /@container \(max-width: 520px\) \{ \.svc-cchip-name:has\(\+ \.svc-cchip-text\) \{ display: none; \} \}/);
});

test('끊긴 동안에도 접힌 단추가 있으면 + 를 열 수 있고, 서버로 바로 가는 셋만 꺼요', () => {
  const src = read('components/Composer.jsx');
  assert.match(src, /disabled=\{!connected && !inMenu\} onClick=\{\(event\) => setPlusAnchor/);
  for (const key of ['menuAttach', 'menuPoll', 'menuGame']) assert.match(src, new RegExp(`<MenuItem icon=[^\\n]*disabled=\\{!connected[^\\n]*title=\\{needConn\\}[^\\n]*t\\('composer\\.${key}'\\)\\}`), key);
  assert.match(src, /const needConn = connected \? undefined : t\('misc\.conn\.needed'\);/); // 꺼진 까닭
  // 접힌 채로 문장을 다듬는 동안에는 + 자리에서 도는 표시가 보여요
  assert.match(src, /const polishHidden = folded\.has\('polish'\) && rewriteBusy;/);
  assert.match(src, /\{polishHidden \? <i className="spin sm" aria-hidden="true" \/> : <Icon\.Plus size=\{16\} \/>\}/);
});

test('재는 쪽: 폭이 바뀐 그 장면을 그리기 전에 맞추고, 넣고 빼는 것과 칩은 지켜보지 않아요', () => {
  const src = read('lib/toolFold.js');
  assert.match(src, /watchRow\(rowRef\.current, \(\) => measure\(flushSync\), MOVABLE\)/);
  assert.match(src, /const MOVABLE = '\.tool-fold, \.tool-sep, \.c-also, \.ai-chip-tip, \.grow';/);
  assert.match(src, /\}, \[measure, rowRef, lang\]\);/); // 언어가 바뀌면 글 폭이 달라져 다시 재요
  assert.equal(read('components/Composer.jsx').match(/useToolFold\([^\n]*, locale\);/g).length, 2);
  assert.match(src, /if \(next === now\.current\) return;/); // 답이 같으면 입력칸을 다시 그리지 않음
  assert.match(src, /if \(!room \|\| !rest\.length\) return;/); // 감춰진 칸의 0 폭으로 모두 넣어 버리지 않게
  assert.match(read('components/BotChip.jsx'), /short: usesAi \? aiLabelOf\(ai\) \|\| ai : '',/);
  assert.match(read('components/AiChat.jsx'), /\{!hideName && fit\.name !== false && platform\?\.short && <b className="ai-chip-name short">\{platform\.short\}<\/b>\}/);
});

test('단추가 들고 나면 그 자리에서 재지 않고, 줄을 다시 지켜봐 배치가 끝난 뒤 한 번 재요', async () => {
  const saved = [globalThis.ResizeObserver, globalThis.MutationObserver];
  const seen = []; let mutate = null, sized = null;
  globalThis.ResizeObserver = class { constructor(fn) { sized = fn; } observe(el) { seen.push(['+', el.name]); } unobserve(el) { seen.push(['-', el.name]); } disconnect() {} };
  globalThis.MutationObserver = class { constructor(fn) { mutate = fn; } observe() {} disconnect() {} };
  try {
    const kid = (name) => ({ name, matches: () => false });
    const row = { name: 'row', children: [kid('a')] };
    let n = 0;
    const stop = watchRow(row, () => { n++; }, '.skip');
    assert.deepEqual(seen.splice(0), [['+', 'row'], ['+', 'a']]);
    row.children = [kid('b')];
    mutate();
    assert.equal(n, 0);
    assert.deepEqual(seen.splice(0), [['-', 'a'], ['+', 'b'], ['-', 'row'], ['+', 'row']]); // 빠지기만 해도 줄의 크기 알림이 와요
    sized(); mutate(); // 크기 알림이 다시 그리며 단추가 들고 남: 그 장면 안에서 바로
    assert.equal(n, 2);
    assert.deepEqual(seen.splice(0), []);
    await null;
    mutate(); // 알림이 끝난 뒤에는 다시 지켜보기만
    assert.equal(n, 2);
    assert.deepEqual(seen.splice(0), [['-', 'row'], ['+', 'row']]);
    stop();
  } finally { [globalThis.ResizeObserver, globalThis.MutationObserver] = saved; }
});
