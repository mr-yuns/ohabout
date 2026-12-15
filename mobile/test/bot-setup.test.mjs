// 폰 방 머리글의 내 봇 칩·내 봇 시트(ui/BotSetup.jsx): Mac 내 봇 창(app/src/components/AiSetup.jsx AiSetupMenu)과 같은 차례·같은 말·같은 요청.
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const noop = () => {};
const remote = { mac: null, macs: [], macGen: 0, on: noop, off: noop, info: async () => ({ ais: [] }), botOptions: async () => ({}) };
const room = { remote, api: async () => ({}) };
const AIS = [
  { id: 'claude', name: 'Claude Code', connected: true, available: true, ok: true, choices: [{ id: 'opus', name: 'Opus', efforts: ['low', 'high'] }] },
  { id: 'codex', name: 'Codex', connected: true, available: true, ok: false, login: 'needed', choices: [] },
];
const CHANNEL = { id: 7, title: '배포 준비', kind: 'chat', dm: null, botChain: true };
const DM = { id: 8, title: '이동료', kind: 'dm', dm: { userId: 9 }, botChain: true };
const MINE = { userId: 1, role: 'QA', ai: 'claude', aiPinned: true, botOthers: null };

let vite;
let mod;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  mod = await vite.ssrLoadModule('/src/ui/BotSetup.jsx');
});
test.after(() => vite?.close());

const body = (p = {}) => renderToStaticMarkup(React.createElement(mod.BotSetupBody, {
  room, roomId: 7, info: CHANNEL, mine: MINE, botDefault: 'members', botPlatform: 'claude', onAskBot: noop, onMemory: noop, onChanged: noop, onClose: noop, toast: noop, ais: AIS, ...p,
}));
const order = (html, words) => {
  const at = words.map((w) => html.indexOf(w));
  at.forEach((i, n) => assert.ok(i >= 0, `없음: ${words[n]}`));
  assert.deepEqual([...at].sort((a, b) => a - b), at, `차례: ${words.join(' → ')}`);
};

test('칩: 플랫폼 이름(쉬면 "봇 쉬는 중")과 ▾, 화면 읽기에는 "내 봇 · 이름" 전체, 보관한 곳은 흐리게', () => {
  const on = renderToStaticMarkup(React.createElement(mod.BotHeadChip, { ai: 'claude', onOpen: noop }));
  assert.match(on, /class="bot-head-chip"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"[^>]*aria-label="내 봇 · Claude"/);
  assert.match(on, /<span class="chip">[\s\S]*<span class="bot-head-chip-text">Claude<\/span>/, '보이는 모양은 공용 칩');
  const off = renderToStaticMarkup(React.createElement(mod.BotHeadChip, { ai: 'none', onOpen: noop }));
  assert.match(off, /aria-label="내 봇 · 쉬는 중"/);
  assert.match(off, /bot-head-chip-text">봇 쉬는 중</);
  assert.match(renderToStaticMarkup(React.createElement(mod.BotHeadChip, { ai: 'codex', archived: true, onOpen: noop })), /class="bot-head-chip locked"/);
  // 아주 좁은 화면은 아이콘과 ▾ 만(Mac 칩 'icon')
  assert.match(read('src/ui/botSetup.css'), /@media \(max-width: 359px\) \{ \.bot-head-chip-text \{ display: none; \} \}/);
});

test('시트 차례는 Mac 내 봇 창과 같다: 내 봇 부르기 → 봇 플랫폼 → 모델과 추론 강도 → 부르기, 끝에 봇 기억', () => {
  const html = body();
  order(html, ['>' + ko('ai.setup.askBot') + '<', ko('ai.setup.platformOf', { where: '이 채널의', kind: 'channel' }), ko('bots.core.followDefault'), '>Claude<', '>Codex<', ko('ai.setup.none'),
    `<h3>${ko('ai.setup.model')}</h3>`, `>${ko('ai.chat.model')}<`, `<h3>${ko('ai.setup.calling')}</h3>`, ko('settings.bot.cOthers'), ko('settings.bot.chain'), '채널 기억']);
  assert.match(html, /입력칸에 넣어요/, '내 봇 부르기 오른쪽 작은 글(Mac 과 같은 말)');
  assert.match(html, /role="radio" aria-checked="true"[^>]*>[\s\S]*?Claude<\/span><span class="bs-hint">지금<\/span>/, '지금 쓰는 플랫폼은 체크·지금');
  assert.match(html, /Codex<\/span><span class="bs-hint">로그인 필요<\/span>/, '플랫폼 상태 글(Mac 과 같은 aiCheckLabel)');
  assert.match(html, /Codex 로그인은 Mac에서 해 주세요/, '폰은 로그인 단추 대신 Mac 에서 하라고 알림');
  assert.match(html, /사용 안 함<\/span><span class="bs-hint">내가 직접 답해요/);
  assert.match(html, /다른 사람이 내 봇 부르기<\/span><span class="bs-hint">기본값 따르기\(켜짐\)/, '세 갈래(기본값 따르기·켜기·끄기)의 지금 값');
  assert.match(html, /role="switch" class="switch" checked=""/, '봇끼리 서로 부르기 스위치');
  assert.match(html, /내 봇이 이 채널에서 기억하는 것/);
  assert.doesNotMatch(html, /aria-label="플랫폼 상태 새로고침"/, '새로고침은 시트를 아래로 당겨서(U-119)');
  for (const word of ['에이전트', '작업 공간']) assert.doesNotMatch(html, new RegExp(word), `내 봇 시트에 "${word}" 없음`);
});

test('다이렉트 메시지: 봇끼리 서로 부르기는 없고 이름이 다이렉트 메시지 말', () => {
  const html = body({ info: DM });
  assert.match(html, /이 다이렉트 메시지의 봇 플랫폼/);
  assert.doesNotMatch(html, new RegExp(ko('settings.bot.chain')));
  assert.match(html, /다른 사람이 내 봇 부르기/);
  assert.match(html, /내 봇이 이 다이렉트 메시지에서 기억하는 것/);
});

test('보관한 곳: 내 봇 부르기·모델은 없고, 고르는 줄은 모두 막고 까닭 한 줄(ai.setup.archived)', () => {
  const html = body({ info: { ...CHANNEL, archived: true } });
  assert.doesNotMatch(html, new RegExp(`>${ko('ai.setup.askBot')}<`));
  assert.doesNotMatch(html, new RegExp(ko('ai.setup.model')));
  assert.match(html, new RegExp(ko('ai.setup.archived')));
  const radios = [...html.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map((m) => m[0]);
  assert.ok(radios.length >= 3);
  for (const r of radios) assert.match(r, /disabled=""/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*다른 사람이 내 봇 부르기/);
  assert.match(html, /<input type="checkbox" role="switch" class="switch" disabled="" checked=""\/>/);
});

test('봇이 쉬면: 내 봇 부르기·모델 없이 사용 안 함이 지금, 글을 쓸 수 없으면 부르기 없음', () => {
  const html = body({ mine: { ...MINE, ai: 'none' } });
  assert.doesNotMatch(html, new RegExp(`>${ko('ai.setup.askBot')}<`));
  assert.doesNotMatch(html, new RegExp(ko('ai.setup.model')));
  assert.match(html, /aria-checked="true"[^>]*>[\s\S]*?사용 안 함<\/span><span class="bs-hint">지금/);
  assert.doesNotMatch(body({ onAskBot: null }), new RegExp(`>${ko('ai.setup.askBot')}<`));
});

test('켜진 Mac 이 없으면 고를 수 있는 플랫폼을 모두 두고 상태 글 없이, Mac 이 켜져 있을 때 목록을 받는다고 알림', () => {
  const html = body({ ais: 'off' });
  for (const name of ['Claude', 'Codex']) assert.match(html, new RegExp(`>${name}<`));
  assert.match(html, new RegExp(ko('mobile.svc.chipsMacOff')));
  assert.doesNotMatch(html, /로그인 필요/);
});

test('영어 화면: 같은 키(ai.setup.*·settings.bot.*)로 그려 한글이 없다', async () => {
  const { I18nProvider } = await vite.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
  const { setLocale } = await vite.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
  setLocale('en');
  try {
    const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, React.createElement(mod.BotSetupBody, {
      room, roomId: 7, info: CHANNEL, mine: MINE, botDefault: 'off', botPlatform: 'claude', onAskBot: noop, onMemory: noop, onChanged: noop, onClose: noop, toast: noop, ais: AIS,
    })));
    assert.match(html, new RegExp(en('ai.setup.askBot')));
    assert.match(html, new RegExp(en('settings.bot.cOthers')));
    assert.match(html, /Sign in to Codex on your Mac\./);
    assert.doesNotMatch(html.replace(/배포 준비/g, ''), /[가-힣]/);
  } finally { setLocale('ko'); }
});

test('요청: 플랫폼·기본 따르기·부르기·서로 부르기는 Mac 과 같은 서버 요청, 모델·추론 강도는 Mac 의 봇 칸(remote.botOptions)', () => {
  const src = read('src/ui/BotSetup.jsx');
  assert.match(src, /room\.api\('POST', `\/api\/rooms\/\$\{roomId\}\/join`, \{ role: String\(mine\?\.role \|\| ''\), ai: next, pinned \}\)/, '역할은 지금 값 그대로 실어 보냄');
  assert.match(src, /room\.api\('POST', '\/api\/me\/bot\/unpin', \{ roomIds: \[roomId\] \}\)/);
  assert.match(src, /room\.api\('PUT', `\/api\/rooms\/\$\{roomId\}\/me\/bot-others`, \{ value: next \|\| null \}\)/);
  assert.match(src, /room\.api\('PATCH', `\/api\/rooms\/\$\{roomId\}`, \{ botChain: v \}\)/);
  assert.match(src, /room\.remote\.botOptions\(roomId, ai, patch\)/);
  assert.match(src, /<ModelSheet open=\{modelOpen\}/, '모델·추론 강도 고르기는 에이전트 작업과 같은 시트(ModelSheet.jsx)');
  assert.match(read('src/bridge/remote.js'), /return this\.request\('room\.botOptions', \{ roomId, ai, \.\.\.\(options \? \{ options \} : \{\}\) \}\);/);
  // 방 화면: 칩은 입력칸 아래 줄 [+] 옆(2026-12 폰 개편 B5, 머리에는 제목과 ⋯ 만), [내 봇 부르기]는 입력칸 앞에 "@내 봇"(askBotPatch)
  const screen = read('src/ui/RoomScreen.jsx');
  assert.match(screen, /<Composer\n\s*bot=\{showBotChip \? <BotHeadChip ai=\{meRow\.ai\} archived=\{archived\} open=\{botOpen\} onOpen=\{\(\) => setBotOpen\(true\)\} \/> : null\}/);
  assert.doesNotMatch(screen.slice(screen.indexOf('<Header'), screen.indexOf('<BotSetupSheet')), /BotHeadChip/);
  assert.match(read('src/ui/Composer.jsx'), /aria-haspopup="dialog"><Icon\.Plus size=\{20\} \/><\/button>\n\s*\{bot\}\n\s*\{also\}/);
  assert.match(screen, /draft\.edit\(askBotPatch\(draft\.snapshot\(\), meRow, null\)\)/);
  assert.match(screen, /onAskBot=\{canWrite \? askMyBot : null\}/);
  assert.doesNotMatch(screen, /botSub/, '머리 부제의 "내 봇 Claude"는 칩으로 옮김');
});

test('새로고침은 시트를 당겨서(U-119): ↻ 단추 없이 시트 onPull 이 켜진 Mac 에 다시 묻고, 실패하면 던짐', async () => {
  const html = body();
  assert.doesNotMatch(html, /bs-refresh|aria-label="새로고침"/, '↻ 단추 없음');
  assert.match(read('src/ui/BotSetup.jsx'), /<Sheet open=\{open\} onClose=\{onClose\} title=\{t\('chat\.room\.botChip', \{ name \}\)\} onPull=\{\(\) => reload\.current\?\.\(\)\}>/);
  assert.doesNotMatch(read('src/ui/botSetup.css'), /bs-refresh/);
  // 당길 때 부르는 다시 읽기: 받은 목록을 넣고, 실패하면 'Mac 없음' 표시와 함께 던짐(시트 맨 위 실패 줄)
  const ref = { current: null };
  let calls = 0;
  const flaky = { ...remote, info: async () => { calls += 1; throw new Error('끊김'); } };
  renderToStaticMarkup(React.createElement(mod.BotSetupBody, { room: { ...room, remote: flaky }, roomId: 7, info: CHANNEL, mine: MINE, onChanged: noop, onClose: noop, toast: noop, ais: AIS, pullRef: ref }));
  assert.equal(typeof ref.current, 'function');
  await assert.rejects(() => ref.current(), /끊김/);
  assert.equal(calls, 1);
});
