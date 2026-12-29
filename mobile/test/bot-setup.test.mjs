// 폰 채널 입력칸의 내 봇 칩·내 봇 시트(ui/BotSetup.jsx): Mac 채널 입력칸의 내 봇 칩(app/src/components/BotChip.jsx)이 여는 두 칸과 같은 차례·같은 말·같은 요청.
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
const OPTS = { opts: { model: 'opus', effort: 'high' }, save: async () => true, reload: noop };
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
  room, roomId: 7, info: CHANNEL, mine: MINE, botPlatform: 'claude', options: OPTS, onMemory: noop, onChanged: noop, onClose: noop, toast: noop, ais: AIS, ...p,
}));
const order = (html, words) => {
  const at = words.map((w) => html.indexOf(w));
  at.forEach((i, n) => assert.ok(i >= 0, `없음: ${words[n]}`));
  assert.deepEqual([...at].sort((a, b) => a - b), at, `차례: ${words.join(' → ')}`);
};

test('칩: 플랫폼 그림 · 모델(굵게) · 추론 강도만 보이고 이름은 화면 읽기에만, 봇을 쓰지 않으면 "봇 사용 안 함"(D-34 14번)', () => {
  const on = renderToStaticMarkup(React.createElement(mod.BotChip, { ai: 'claude', ais: AIS, opts: { model: 'opus', effort: 'high' }, onOpen: noop }));
  assert.match(on, /class="ai-chip"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
  assert.match(on, /<b class="ai-chip-model main">Opus<\/b><span class="ai-chip-effort">· 높음<\/span>/);
  assert.doesNotMatch(on.replace(/<button[^>]*>/, ''), /ai-chip-name|내 봇/, '보이는 글에 이름 없음');
  assert.match(on, /aria-label="내 봇 · Claude Code · Opus · 높음"/, '화면 읽기에는 이름과 모델을 함께');
  // 모델 값을 아직 모르면(켜진 Mac 이 없음·읽는 중) 그림만. 화면 읽기에는 그때도 이름
  const unknown = renderToStaticMarkup(React.createElement(mod.BotChip, { ai: 'claude', ais: 'off', opts: null, onOpen: noop }));
  assert.doesNotMatch(unknown, /ai-chip-model|ai-chip-name/);
  assert.match(unknown, /aria-label="내 봇 · Claude Code"/);
  const off = renderToStaticMarkup(React.createElement(mod.BotChip, { ai: 'none', onOpen: noop }));
  assert.match(off, new RegExp(`<b class="ai-chip-name">${ko('ai.setup.offChip')}</b>`));
  assert.doesNotMatch(off, /ai-chip-model/);
  // 큰 글씨·좁은 폭: 글이 말줄임으로 줄고(모델이 먼저, 그다음 이름) 칩이 보내기 위로 넘치지 않음
  const css = read('src/ui/aiChip.css');
  assert.match(css, /\.ai-chip-name \{ flex: 0 1 auto; min-width: 0;[^}]*text-overflow: ellipsis;/);
  assert.match(css, /\.ai-chip-model \{ flex: 0 9999 auto; min-width: 0;[^}]*text-overflow: ellipsis;/);
  // 아주 좁은 화면은 추론 강도부터 뺌
  assert.match(read('src/ui/aiChip.css'), /@media \(max-width: 359px\) \{ \.ai-chip:not\(\.fit\) \.ai-chip-model:not\(\.main\), \.ai-chip-effort \{ display: none; \} \}/); // 맞추기(fit) 칩은 JS 가 정함
});

test('시트 차례는 Mac 칸과 같다: 봇 플랫폼(기본 따르기 · 플랫폼 · 구분선 · 사용 안 함) → 모델 목록 → 추론 강도 막대, 끝에 봇 기억', () => {
  const html = body();
  order(html, [ko('ai.setup.platformOf', { where: '이 채널의', kind: 'channel' }), ko('bots.core.followDefault'), '>Claude Code<', '>Codex<', '<hr class="bs-sep"/>', ko('ai.setup.none'),
    `<h3>${ko('ai.chat.model')}</h3>`, '>Opus<', 'class="effort-slider', '채널 기억']);
  assert.match(html, /role="radio" aria-checked="true"[^>]*>[\s\S]*?Claude Code<\/span><span class="bs-hint">지금<\/span>/, '지금 쓰는 플랫폼은 체크·지금');
  assert.match(html, /Codex<\/span><span class="bs-hint">로그인 필요<\/span>/, '플랫폼 상태 글(Mac 과 같은 aiPickLabel)');
  const unsure = body({ ais: [AIS[0], { ...AIS[1], ok: true, login: 'unknown' }] });
  assert.doesNotMatch(unsure, /로그인 필요/, '로그인을 확인하지 못했을 뿐이면 쓸 수 있는 것으로');
  assert.doesNotMatch(unsure, /Mac에서 해 주세요/);
  assert.doesNotMatch(body({ mine: { ...MINE, ai: 'codex' } }), /사용 가능/, '쓸 수 있는 줄에는 되풀이해 적지 않음(까닭이 있는 줄만)');
  assert.match(html, /Codex 로그인은 Mac에서 해 주세요/, '폰은 로그인 단추 대신 Mac 에서 하라고 알림');
  assert.match(html, /사용 안 함<\/span><span class="bs-hint">내가 직접 답해요/);
  // 모델 목록에 "기본 설정 · 기본 모델" 줄은 없고(2026-12-18) 첫 줄이 실제 모델, 추론 강도 막대는 고른 단계(높음)로
  assert.doesNotMatch(html, /기본 설정|기본 모델/);
  assert.match(html, /<span class="nav-title">Opus<\/span><\/span><input type="radio" class="choice" name="bot-model" checked=""/);
  assert.match(html, /aria-valuetext="높음"/);
  assert.match(html, /내 봇이 이 채널에서 기억하는 것/);
  // 부르기는 늘 켜져 있어 고르는 줄이 없고, [내 봇 부르기]도 없어요(입력칸 @ 목록과 같음)
  for (const gone of [ko('settings.bot.cOthers'), ko('settings.bot.chain'), 'role="switch"', '입력칸에 넣어요']) assert.ok(!html.includes(gone), gone);
  assert.doesNotMatch(html, /aria-label="플랫폼 상태 새로고침"/, '새로고침은 시트를 아래로 당겨서(U-119)');
  for (const word of ['에이전트', '작업 공간']) assert.doesNotMatch(html, new RegExp(word), `내 봇 시트에 "${word}" 없음`);
});

test('다이렉트 메시지: 이름이 다이렉트 메시지 말', () => {
  const html = body({ info: DM });
  assert.match(html, /이 다이렉트 메시지의 봇 플랫폼/);
  assert.match(html, /내 봇이 이 다이렉트 메시지에서 기억하는 것/);
});

test('보관한 곳: 모델은 없고, 고르는 줄은 모두 막고 까닭 한 줄(ai.setup.archived)', () => {
  const html = body({ info: { ...CHANNEL, archived: true } });
  assert.doesNotMatch(html, new RegExp(`<h3>${ko('ai.chat.model')}</h3>`));
  assert.match(html, new RegExp(ko('ai.setup.archived')));
  const radios = [...html.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map((m) => m[0]);
  assert.ok(radios.length >= 3);
  for (const r of radios) assert.match(r, /disabled=""/);
});

test('봇을 쓰지 않으면: 사용 안 함이 체크되고, 그 줄이 이미 말하니 아래에 같은 말을 또 적지 않음', () => {
  const html = body({ mine: { ...MINE, ai: 'none' } });
  assert.doesNotMatch(html, new RegExp(`<h3>${ko('ai.chat.model')}</h3>`));
  assert.match(html, /aria-checked="true"[^>]*>[\s\S]*?사용 안 함<\/span><span class="bs-hint">내가 직접 답해요/);
  assert.doesNotMatch(html, /봇이 답하지 않아요/);
  assert.equal(html.match(/class="bs-sep"/g).length, 2, "선은 '사용 안 함' 줄 앞과 기억 줄 앞 둘뿐");
});

// 2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 연결한 플랫폼만. Mac 이 꺼져 있으면 연결을 알 수 없어 지금 쓰는 것만 둬요(예전: 모든 플랫폼).
test('켜진 Mac 이 없으면 지금 쓰는 플랫폼만 상태 글 없이 두고, "Mac 꺼짐"만 짧게', () => {
  const html = body({ ais: 'off', room: { ...room, remote: { ...remote, macs: [{ sid: 'm1', device: 'MacBook', online: false }] } } });
  assert.match(html, />Claude Code</);
  assert.doesNotMatch(html, />Codex</);
  assert.match(html, new RegExp(ko('mobile.aiParts.macOffShort')));
  assert.doesNotMatch(html, /로그인 필요/);
  assert.doesNotMatch(html, /effort-slider/);
  assert.match(body({ ais: 'off' }), new RegExp(ko('mobile.aiParts.noMacShort')), '쓴 Mac 이 없으면 꺼졌다고 하지 않음');
});

test('영어 화면: 같은 키(ai.setup.*·ai.chat.*)로 그려 한글이 없다', async () => {
  const { I18nProvider } = await vite.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
  const { setLocale } = await vite.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
  setLocale('en');
  try {
    const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, React.createElement(mod.BotSetupBody, {
      room, roomId: 7, info: CHANNEL, mine: MINE, botPlatform: 'claude', options: OPTS, onMemory: noop, onChanged: noop, onClose: noop, toast: noop, ais: AIS,
    })));
    assert.match(html, new RegExp(en('ai.setup.byMe')));
    assert.match(html, /class="effort-now">/);
    assert.match(html, /Sign in to Codex on your Mac\./);
    assert.doesNotMatch(html.replace(/배포 준비/g, ''), /[가-힣]/);
  } finally { setLocale('ko'); }
});

test('요청: 플랫폼·기본 따르기는 Mac 과 같은 서버 요청, 모델·추론 강도는 Mac 의 봇 칸(remote.botOptions)', () => {
  const src = read('src/ui/BotSetup.jsx');
  assert.match(src, /room\.api\('POST', `\/api\/rooms\/\$\{roomId\}\/join`, \{ role: String\(mine\?\.role \|\| ''\), ai: next, pinned \}\)/, '역할은 지금 값 그대로 실어 보냄');
  assert.match(src, /room\.api\('POST', '\/api\/me\/bot\/unpin', \{ roomIds: \[roomId\] \}\)/);
  assert.doesNotMatch(src, /bot-others|botChain/, '부르기는 늘 켜져 있어요');
  assert.match(src, /room\.remote\.botOptions\(roomId, ai, patch\)/);
  assert.match(src, /<ModelPane remote=\{room\.remote\} ai=\{ai\} ais=\{ais\} opts=\{opts\} save=\{botOpts\.save\}/, '모델·추론 강도는 에이전트 작업과 같은 칸(AiChip.jsx ModelPane)');
  assert.match(read('src/bridge/remote.js'), /return this\.request\('room\.botOptions', \{ roomId, ai, \.\.\.\(options \? \{ options \} : \{\}\) \}\);/);
  // 방 화면: 칩은 입력칸 아래 줄 오른쪽 보내기 앞(Mac 채널 입력칸과 같은 자리), 칩과 시트는 같은 봇 값(useBotOptions)을 함께 써요
  const screen = read('src/ui/RoomScreen.jsx');
  assert.match(screen, /<Composer\n\s*bot=\{showBotChip \? <BotChip ai=\{botAi\} ais=\{macAis\} opts=\{botOpts\.opts\} open=\{botOpen\} onOpen=\{\(\) => setBotOpen\(true\)\} \/> : null\}/);
  assert.match(screen, /options=\{botOpts\}/);
  assert.doesNotMatch(screen, /askMyBot|onAskBot|BotHeadChip/);
  assert.match(read('src/ui/Composer.jsx'), /\{also\}\n\s*<span className="grow" \/>\n\s*\{bot\}/);
  assert.doesNotMatch(screen, /botSub/, '머리 부제의 "내 봇 Claude"는 칩으로 옮김');
});

test('추론 강도 막대: Mac 과 같은 공용 StepRange 라 손잡이·채움이 새 단계로 미끄러져 가요(설정 › 화면 › 밝기처럼)', () => {
  assert.match(read('src/ui/AiChip.jsx'), /<StepRange value=\{idx\} max=\{steps\.length - 1\} aria-label=\{label\}/);
  const css = read('src/ui/aiChip.css');
  assert.doesNotMatch(css, /\.effort-(fill|thumb|track)\b/, '자체 막대는 없음(공용 slide.css)');
  assert.match(css, /\.effort-slider \.step-range input\[type=range\] \{ height: 28px; margin: -5px 0; \}/, '폰은 누르는 자리만 넓힘');
  const html = body();
  assert.match(html, /class="step-range" style="--fill:1"/, '높음은 막대 끝');
});

test('새로고침은 시트를 당겨서(U-119): ↻ 단추 없이 시트 onPull 이 켜진 Mac 에 다시 묻고, 실패하면 던짐', async () => {
  const html = body();
  assert.doesNotMatch(html, /bs-refresh|aria-label="새로고침"/, '↻ 단추 없음');
  assert.match(read('src/ui/BotSetup.jsx'), /<Sheet open=\{open\} onClose=\{onClose\} title=\{title\}(?: titleLead=\{<PlatformIcon [^<>]*\/>\})? onPull=\{\(\) => reload\.current\?\.\(\)\}>/);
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
