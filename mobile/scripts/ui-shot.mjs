// 폰 앱(웹 묶음)의 로그인 뒤 화면을 headless Chrome(390×844, 배율 2, 모바일 흉내)으로 띄워 장면 목록대로 눌러 png 로 저장합니다.
// 운영 서버·운영 계정은 쓰지 않아요: 임시 서버(가상 메일 @example.invalid) + 임시 https 인증서 + 임시 프로필만 쓰고, 끝나면 모두 지웁니다.
// macOS 에서 새 패키지 없이 시스템 Chrome 과 이 저장소에 있는 것만 씁니다.
//   node scripts/ui-shot.mjs --scenes scenes.json --out ./shots [--only home,room] [--keep-open] [--auth 1] [--safe-area device]
//   --env FAKE_MAC=1: 켜진 Mac 이 있는 것처럼 폰 다리(room.remote)의 AI에게 묻기·메시지 찾기 요청(ask.*)을 가짜로 받아요(디버그 묶음 전용). 장면 칸의 eval 로 window.__fake({ mac, agent, ask: 'answer'|'loading'|'error' }) 를 바꾸면 그 상태를 그려요.
//   장면 칸 "safeArea": "device"(59/34) | "compare"(47/21): 그 장면만 안전 영역을 다르게(--safe-area 보다 우선).
//   --lang ko|en: 앱 언어("나" 탭의 언어 고르기와 같은 값). 첫 그리기부터 그 언어(기기에 남기는 마지막 언어 ohabout.locale.last)이고, 로그인 뒤에는 계정 설정(language)도 같은 값. 단추 글자는 { "click": { "ko": "…", "en": "…" } } · { "click": { "key": "사전.키" } } 로 쓰고, 한국어 문자열은 en 에서 같은 키의 영어 글로 자동 변환(app/scripts/shotLang.mjs).
//   --audit: 장면마다 찍은 뒤 화면을 검사해 <out>/audit.json 에 씀(영어인데 남은 한글·잘린 글·화면 밖 요소). 장면 칸 "audit": false 면 건너뜀. 장면 칸 "auth": true 인 장면만 --auth 1 일 때, 아닌 것만 평소에 찍어요(통합 장면 파일용).
//   --auth 1: 로그인하지 않은 채(견본 자료 없이) 로그인 전 화면만 찍습니다. 장면마다 화면을 새로 불러오고, 단계에 { "stop": true }(임시 서버 끄기)와 { "splash": true }(시작 화면 유지)를 쓸 수 있어요.
// 공개 사이트용 ko/en 영상과 포스터: mobile/ 에서 node scripts/ui-shot.mjs --world site --lang en --scenes scripts/shots/site-preview.json --out <임시 폴더> (ko 도 따로 실행, 사이트에 쓸 것만 골라 server/src/ohabout-site/media 로 옮김). ffmpeg, cwebp 필요.
//   --site-fixture <path>: --world site 에서 다른 로컬 견본 모듈(fixtureFor, macFixture, capture)을 불러옵니다.
// 동작: 빈 포트 하나를 골라 `vite build --mode debug`(VITE_ROOM_URL=https://localhost:<포트>)로 임시 묶음을 만들고, 임시 서버와 https 중계(묶음도 같은 출처로 냄)를 켭니다.
//   Chrome 은 그 인증서 하나(공개 키 해시)만 믿게 해서 띄워요. 서버 주소를 바꾸는 길은 이 디버그 묶음에서만 열립니다(src/bridge/debugServer.js).
// 장면 파일(JSON 배열): { "name": "home", "size": [390, 844], "theme": "light" | "dark", "steps": [ ... ] }
// steps 의 한 칸은 아래 중 하나입니다(차례로 실행, 칸마다 settle 만큼 기다림).
//   { "click": "버튼 글자", "scope": "button" }   글자·aria-label·title 이 같은 단추를 손가락으로 탭(scope 는 선택자, 기본 button)
//                                                  "includes": true 면 글자가 들어 있기만 해도 찾음(줄 전체 aria-label 에서 이름만 쓸 때)
//   { "clickIf": "글자", "scope": "선택자" }     그 단추가 있을 때만 탭
//   { "clickCss": ".tab", "nth": 0 }               선택자로 찾은 요소를 탭(nth: 몇 번째, 기본 0)
//   { "fill": ["선택자", "글자", 0] }              입력칸에 씀(셋째는 몇 번째 칸인지, 기본 0)
//   { "key": "Escape" }                            Escape · Enter · Tab 같은 키 하나
//   { "eval": "document.title", "print": true }  화면 안에서 식을 실행(print 면 결과를 출력)
//   { "has": ".room-title" }                       그 요소가 보일 때까지 기다림
//   { "home": true }                               쌓인 화면을 뒤로 가기로 닫고 첫 화면(채팅 탭의 채널 목록)으로 돌아옴
//   { "tab": "ai" }                                첫 화면에서 볼 목록을 고름: channel · dm · ai(에이전트) · svc(서비스 봇) · settings
//   { "wait": 500 }                                ms 만큼 기다림
// 장면 사이에 상태가 이어지므로 장면은 앞 장면이 남긴 모양에서 시작해도 되게 쓰거나 첫 칸에 { "home": true } 를 넣습니다.
// 로그인 뒤 촬영은 장면마다 시작 전에(그리고 실패한 뒤에도) 열려 있는 찾기 화면(취소 단추)과 시트를 닫아, 앞 장면이 남긴 모양이 다음 장면에 섞이지 않게 합니다.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { createRoomServer } from '../../server/src/server.js';
import { MEMOS, NOW, buildWorld, fixMemoTimes, fixSvcChat, fixSvcRuns, makeClock } from '../../app/scripts/shotWorld.mjs';
import { sealAtRest } from '../../app/core/sealed.mjs';
import { seedSettingsExtras } from '../../app/scripts/shotExtras.mjs';
import { auditExpr, labeler, localize } from '../../app/scripts/shotLang.mjs';
import { createI18n } from '../../app/core/i18n/index.mjs';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SETTLE = 450;
const mobileDir = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const args = process.argv.slice(2);
const opt = { scenes: '', out: '', only: '', keepOpen: false, audit: false, lang: '', auth: '', world: '', 'safe-area': '' }; // world: empty = 채널·다이렉트 메시지가 없는 계정(메모는 그대로)
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--keep-open') opt.keepOpen = true;
  else if (args[i] === '--audit') opt.audit = true;
  else if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i];
}
if (!opt.scenes || !opt.out) {
  console.error('사용법: node scripts/ui-shot.mjs --scenes <장면.json> --out <폴더> [--only 이름,이름] [--keep-open]');
  process.exit(2);
}
// 안전 영역: 기본은 시안 비교용(47/21), --safe-area device 는 실제 기기값(59/34)
// 장면 칸의 "safeArea": "device" | "compare" 가 이 기본값보다 우선합니다(짝 목록에서 장면마다 고르기).
const SAFE_BY = { device: { top: '59px', bottom: '34px' }, compare: { top: '47px', bottom: '21px' } };
const SAFE_DEFAULT = opt['safe-area'] === 'device' ? 'device' : 'compare';
let SAFE = SAFE_BY[SAFE_DEFAULT];
const scenes = JSON.parse(readFileSync(resolve(opt.scenes), 'utf8'));
const only = opt.only ? new Set(opt.only.split(',')) : null;
const picked = scenes.filter((scene) => (!!scene.auth === !!opt.auth) && (!only || only.has(scene.name)));
if (!picked.length) { console.error('찍을 장면이 없어요.'); process.exit(2); }
mkdirSync(resolve(opt.out), { recursive: true });

// 견본 자료 중 내 메모와 화면 시계: 화면(디버그 묶음의 window.ohaboutShotSeed)으로 넣어서 앱이 직접 잠가 보냅니다. 나머지(사람·채널·메시지)는 app/scripts/shotWorld.mjs 가 서버에 넣어요(Mac 촬영과 같은 자료).
// An optional local fixture module uses the same interface as the public preview fixture.
const site = opt.world === 'site'
  ? await import(opt['site-fixture'] ? pathToFileURL(resolve(opt['site-fixture'])).href : './site-preview.mjs')
  : null;
const fixture = site?.fixtureFor(opt.lang);
const SEED = `(async () => {
  const seed = window.ohaboutShotSeed;
  const out = {};
  try {
    // 화면의 "지금"을 기준 날짜로 옮김(날짜 구분선의 오늘·어제, 몇 분 전 같은 표시가 기준과 같아짐)
    const shift = ${NOW} - Date.now();
    const RealDate = Date;
    window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); } static now() { return RealDate.now() + shift; } };
    for (const m of ${JSON.stringify(fixture?.memos || MEMOS)}) { try { const d = new Date(); if (m.day != null) d.setDate(d.getDate() + m.day); await seed.memoAdd(m.text, m.pinned === true, m.day == null ? '' : [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')); } catch (e) { out.memoError = String(e.message || e); } }
    return out;
  } catch (e) { out.error = String(e.message || e); return out; }
})()`;


// 켜진 Mac 이 있는 것처럼(--env FAKE_MAC=1): 디버그 묶음이 열어 준 room.remote 의 요청 함수만 바꿔 ask.* 에 정해진 답을 줘요(다른 요청은 offline). 배포 묶음에는 이 통로가 없어요(src/main.jsx 의 BROWSER_SHOT).
const FAKE_MAC = `(async () => {
  const remote = window.ohaboutShotSeed.remote;
  const rooms = (await window.ohaboutShotSeed.api('GET', '/api/rooms')).rooms || [];
  const roomId = (t) => (rooms.find((r) => r.title === t) || {}).id || 0;
  const F = window.__fakeState = { mac: true, agent: true, ask: 'answer', approvals: true, ws: false, run: false };
  const LIMIT = ${JSON.stringify(Object.fromEntries(['fiveHour', 'weekly'].map((k) => [k, createI18n(opt.lang || 'ko').t(`agents.limit.${k}`)])))};
  const sessAt = (h, m, days = 0) => { const d = new Date(Date.now() - days * 864e5); d.setHours(h, m, 0, 0); return d.getTime(); };
  // 에이전트 탭 목록(작업 9개): [에이전트, 제목, 폴더, 시각, 표시]
  const SOLO_ROWS = [['claude', '배포 스크립트 점검하고 실패하는 테스트 고쳐 줘', 'real-shop', sessAt(17, 11), {}], ['claude', 'UI/UX 디자인 및 기능 개선', 'workspace', sessAt(16, 35), { busy: true, busyAt: Date.now() - 4 * 60e3 }], ['codex', 'cart.js 줄 수만 숫자로 알려 줘', 'real-shop', sessAt(15, 54), { unread: true }], ['kiro', 'src/cart.js 의 total 에 수량(qty)을 곱하게 고치고 테스트 추가해 줘', 'real-shop', sessAt(15, 30), { unread: true }],
    ['gemini', 'README 를 한국어로 다듬어 줘', 'docs-site', sessAt(21, 2, 1), {}], ['codex', 'src 폴더의 파일을 하나씩 천천히 읽고 각 파일이 하는 일을 자세히 정리해 줘', 'real-shop', sessAt(14, 15, 1), { pinned: true }], ['cursor', '결제 모듈 리팩터링 계획 세워 줘', 'payments', sessAt(12, 0, 3), {}], ['claude', '로그 수집 스크립트에 날짜 옵션 추가', 'ops-tools', sessAt(12, 0, 16), {}], ['claude', 'PR 설명 초안 써 줘', 'real-shop', sessAt(12, 0, 18), {}]]
    .map(([ai, name, dir, at, extra], i) => ({ key: 'solo:' + ai + ':shot-' + (i + 1), ai, name, cwd: '/Users/me/' + dir, at, ...extra }));
  const MODELS = {
    claude: [{ id: 'claude-opus-4-5', name: 'Opus 4.5', efforts: ['low', 'medium', 'high'], defaultEffort: 'high' }, { id: 'claude-sonnet-4-5', name: 'Sonnet 4.5', efforts: ['low', 'medium', 'high'] }],
    codex: [{ id: 'gpt-5.1-codex', name: 'GPT-5.1-Codex', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' }, { id: 'gpt-5.1-codex-mini', name: 'GPT-5.1-Codex-Mini', efforts: ['medium', 'high'] }],
    kiro: [{ id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5' }, { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5' }],
    gemini: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }, { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' }],
  };
  const sid = 'f'.repeat(24);
  const sync = () => remote.onMessage({ type: 'mac_status', macs: [{ sid, device: 'MacBook Pro', online: F.mac, lastSeen: new Date().toISOString() }] });
  window.__fake = (patch) => { Object.assign(F, patch); sync(); return F; };
  const at = (h, m, days = 0) => { const d = new Date(Date.now() - days * 864e5); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const agent = { id: 'codex', name: 'Codex', maker: 'OpenAI' };
  const answer = { state: 'answer', text: '이번 주 배포는 금요일 오후 4시로 잡혀 있어요. 아직 정해야 할 것은 두 가지예요.\\n- 롤백 담당은 박서준 님으로 확인됐어요.\\n- 배포 체크리스트 5개 중 3개를 마쳤고, 시험 서버 확인과 알림 문구가 남았어요.\\n- 디자인 고도화에서 버튼 눌림 크기 확인이 배포 전에 남아 있어요.', sent: 12, scope: 'space', refs: [
    { id: 11, roomId: roomId('배포 준비'), threadId: null, roomTitle: '배포 준비', authorName: '이동료', createdAt: at(14, 16), preview: '롤백 담당은 박서준 님으로 확인했어요' },
    { id: 12, roomId: roomId('배포 준비'), threadId: null, roomTitle: '배포 준비', authorName: '이동료', createdAt: at(14, 2), preview: '배포 체크리스트 5개 중 3개를 마쳤어요' },
    { id: 13, roomId: roomId('디자인 고도화'), threadId: 5, roomTitle: '디자인 고도화', authorName: '김하늘', createdAt: at(10, 4, 1), preview: '배포 전에 버튼 눌림 크기만 한 번 더 봐 주세요' }] };
  const hits = [
    { id: 21, roomId: roomId('배포 준비'), threadId: null, roomTitle: '배포 준비', authorName: '이동료', createdAt: at(14, 20), preview: '오늘 배포 순서 정리해 볼게요. 체크리스트는 위키에 올려 두었어요.' },
    { id: 22, roomId: roomId('배포 준비'), threadId: null, roomTitle: '배포 준비', authorName: '나주인', createdAt: at(14, 10), preview: '@이동료님의 봇 오늘 배포 전 확인할 것 정리해 줘' },
    { id: 23, roomId: roomId('배포 준비'), threadId: null, roomTitle: '배포 준비', authorName: '이동료님의 봇', createdAt: at(14, 11), preview: '배포 전에 확인할 것을 정리했어요.\\n1. 결제 재시도 3회가 스테이징에 올라갔는지\\n2. 되돌리기 순서' },
    { id: 24, roomId: roomId('배포 준비'), threadId: null, roomTitle: '배포 준비', authorName: '이동료', createdAt: at(13, 50), preview: '배포 체크리스트 3번까지 끝났어요. 4번은 @김하늘님이 봐 주세요' },
    { id: 25, roomId: roomId('디자인 고도화'), threadId: null, roomTitle: '디자인 고도화', authorName: '김하늘', createdAt: at(10, 4, 1), preview: '배포 전에 버튼 눌림 크기만 한 번 더 봐 주세요' }];
  // 승인 요청(에이전트 탭 승인 띠 3건과 서비스 봇 칸의 내 확인 필요 카드 3건: CI 지킴이 명령·PC 작업, 릴리스 봇 파일 수정)
  const bots = ((await window.ohaboutShotSeed.api('GET', '/api/svc-bots').catch(() => ({}))).bots) || [];
  const botOf = (name) => bots.find((b) => b.name === name) || {};
  const ask = (id, row, extra) => ({ id, scope: { kind: 'solo', key: SOLO_ROWS[row].key }, roomTitle: SOLO_ROWS[row].name, canRespond: true, context: { kind: 'chat' }, lines: 1, diff: false, ...extra });
  const APPROVALS = [
    ask('ap1', 0, { ai: 'claude', tool: 'Bash', kind: 'tool', act: 'command', createdAt: at(17, 8), summary: '테스트를 다시 돌려 고친 곳을 확인해요', detail: 'npm test -- cart' }),
    ask('ap4', 0, { ai: 'claude', tool: 'Edit', kind: 'tool', createdAt: at(17, 9), summary: 'src/cart.js', detail: '- old\\n+ new', diff: true }),
    ask('ap2', 1, { ai: 'claude', tool: 'Edit', kind: 'tool', createdAt: at(16, 40), summary: 'src/ui/Panel.jsx', detail: '- old\\n+ new', diff: true }),
    ask('ap3', 6, { ai: 'cursor', tool: 'ExitPlanMode', kind: 'plan', createdAt: at(12, 0, 3), summary: '', detail: '결제 모듈 리팩터링 계획', planChoices: [['plan-default', '매번 묻기'], ['plan-acceptEdits', '편집 자동 수락']] }),
    ask('sv1', 0, { scope: { kind: 'room', roomId: roomId('배포 준비') }, ai: 'codex', tool: 'Bash', kind: 'tool', act: 'command', createdAt: new Date(Date.now() - 3 * 60e3).toISOString(), summary: 'git push origin fix/retry', detail: 'git push origin fix/retry', svcBot: { botId: botOf('CI 지킴이').id, botName: 'CI 지킴이', runId: 1, where: '인프라 알림' } }),
    ask('sv2', 0, { scope: { kind: 'room', roomId: roomId('배포 준비') }, ai: 'codex', tool: 'svcRun', kind: 'tool', createdAt: new Date(Date.now() - 12 * 60e3).toISOString(), summary: '', detail: 'CI 지킴이가 이 Mac에서 일해도 될까요?', svcBot: { botId: botOf('CI 지킴이').id, botName: 'CI 지킴이', runId: 2, pcWork: true } }),
    ask('sv3', 0, { scope: { kind: 'room', roomId: roomId('배포 준비') }, ai: 'codex', tool: 'Edit', kind: 'tool', createdAt: new Date(Date.now() - 60 * 60e3).toISOString(), summary: 'release.md', detail: '- 1.8.1\\n+ 1.8.2', diff: true, svcBot: { botId: botOf('릴리스 봇').id, botName: '릴리스 봇', runId: 3, where: '배포 준비' } }),
  ];
  // 끝난 차례의 줄인 조각(Mac 의 slimTurnParts 와 같은 모양, docs/remote-ai.md 4절)과 걸린 시간: 폰이 "작업함 · 3분 12초"로 접는 견본
  const TURN = [
    { id: 'th', kind: 'thinking', done: true, title: '실패하는 테스트 원인 찾기', ms: 4200 },
    { id: 'x1', kind: 'text', text: '먼저 장바구니 계산부터 살펴볼게요.' },
    { id: 'r1', kind: 'tool', group: 'read', label: '파일 읽기', target: 'src/cart.js', status: 'done' },
    { id: 'r2', kind: 'tool', group: 'read', label: '파일 읽기', target: 'test/cart.test.js', status: 'done' },
    { id: 's1', kind: 'tool', group: 'search', label: '검색', target: 'total(', status: 'done' },
    { id: 'c1', kind: 'tool', group: 'command', label: '명령 실행', target: 'npm test -- cart', status: 'error', exit: 1, ms: 3200 },
    { id: 'ap', kind: 'approval', approvalId: 'old1', tool: 'Bash', summary: 'npm test -- cart', state: 'once' },
    { id: 'd1', kind: 'diff', file: 'src/cart.js', added: 8, removed: 2, status: 'done' },
    { id: 'd2', kind: 'diff', file: 'test/cart.test.js', added: 14, removed: 0, status: 'done', created: false },
    { id: 'c2', kind: 'tool', group: 'command', label: '명령 실행', target: 'npm test', status: 'done', exit: 0, ms: 5100 },
  ];
  const TURN_ROW = { id: 'h2', type: 'ai', text: 'total() 이 line.price 만 더하고 있었어요. price × qty 로 바꾸고 시험 2개를 더했어요. 전체 시험이 모두 통과해요.', at: at(14, 25), took: 192000, changed: 2, parts: TURN, note: '파일 2개 읽음 · 검색 1개 · 명령 2개 실행함 · 파일 2개 고침 · 승인 1번 · 1개 실패', history: true };
  const err = (code, message) => Object.assign(new Error(message), { code });
  // 에이전트 진행 표시 촬영(설계 agent-visibility, F.vis: 'run'|'done'|'limit'|'resumed'|'fail'): 'UI/UX 디자인 및 기능 개선'(Claude) 대화의
  // 범위 상태(작업판·한도 기다림)와 기록을 Mac 의 slimExtra·slimEntry 모양 그대로 보내요(app/electron/remoteAi.mjs).
  const VIS_KEY = SOLO_ROWS[1].key;
  const MIN = 60e3;
  const visBoard = (mode) => {
    const now = Date.now();
    const st = (id, label, target, group, status) => ({ id, label, target, group, status });
    const a = (id, title, extra = {}) => ({ id, kind: 'agent', title, agent: 'general-purpose', state: 'running', toolUseId: 'tu-' + id, startedAt: now - 4.2 * MIN, lastAt: now - 8e3, tools: 23, steps: [], ...extra });
    const base = [
      a('a1', '기준 측정 비교', { summary: '로그 파일을 비교하는 중', steps: [st('s1', '파일 읽기', 'bench/base.json', 'read', 'done'), st('s2', '코드 찾기', 'measure(', 'search', 'done'), st('s3', '명령 실행', 'node bench/compare.mjs', 'command', 'running')] }),
      a('a2', '폰 화면 점검', { state: 'waiting', startedAt: now - 2.6 * MIN, lastAt: now - 31e3, tools: 9, summary: '스크린샷을 찍어 간격을 재는 중', steps: [st('p1', '명령 실행', 'node scripts/ui-shot.mjs', 'command', 'running')] }),
      a('a3', '문서 링크 확인', { startedAt: now - 1.4 * MIN, lastAt: now - 3e3, tools: 14, summary: '깨진 링크 2개를 찾음', steps: [st('d1', '파일 읽기', 'docs/remote-ai.md', 'read', 'done')] }),
      { id: 'b1', kind: 'shell', title: '촬영 묶음 실행', parent: 'a1', state: 'running', startedAt: now - 2.05 * MIN, lastAt: now - 12e3, steps: [] },
    ];
    if (mode === 'fail') return [{ ...base[1], state: 'failed', endedAt: now - 40e3, error: 'ui-shot.mjs 가 종료 코드 1로 끝났어요' }, { ...base[2], state: 'limit', endedAt: now - 55e3, error: 'rate_limit' }, { ...base[3], state: 'stopped', endedAt: now - 70e3 }, { ...base[0], state: 'done', endedAt: now - 12e3, result: '기준보다 3% 빨라졌어요' }];
    if (mode === 'limit') return base.slice(0, 3).map((x) => ({ ...x, state: 'limit', endedAt: now - 2 * MIN, error: 'rate_limit' }));
    if (mode === 'resumed') return base.slice(0, 3).map((x, i) => ({ ...x, startedAt: now - (40 + i * 7) * 1e3, lastAt: now - 4e3, tools: 3 + i, summary: ['측정을 다시 시작하는 중', '멈춘 화면부터 다시 찍는 중', '남은 링크를 확인하는 중'][i] }));
    // 설계 agent-activity 단계 A: 'auto' 다 끝나 스스로 이어 답함(끝난 지 얼마 안 됨) · 'between' 끝난 뒤 내가 다음 말을 함
    if (mode === 'auto' || mode === 'between') return base.slice(0, 3).map((x, i) => ({ ...x, state: 'done', startedAt: now - (6.2 - i) * MIN, endedAt: now - (90 - i * 20) * 1e3, lastAt: now - (90 - i * 20) * 1e3, result: ['기준보다 3% 빨라졌어요', '간격 4곳을 고쳤어요', '깨진 링크 2개를 고쳤어요'][i] }));
    return base;
  };
  // 보조 에이전트 상세(설계 agent-activity P4, task.log): 작업판 줄 + 받은 지시·한 일·결과·바뀐 파일. 이 촬영용 가짜 글은 화면 그림에만 써요.
  const visLog = (mode, args) => {
    const row = visBoard(mode).find((x) => x.id === args.taskId || x.toolUseId === args.toolUseId) || visBoard(mode).find((x) => x.kind === 'agent');
    const live = ['running', 'waiting', 'paused'].includes(row.state);
    const tool = (id, tool, group, label, target, status = 'done', extra = {}) => ({ id, kind: 'tool', tool, group, label, target, status, ...extra });
    const parts = [
      { id: 'l0', kind: 'text', text: '바뀐 화면 세 곳을 먼저 찍고 기준 이미지와 비교할게요.' },
      tool('l1', 'Read', 'read', '파일 읽기', 'mobile/src/ui/Composer.jsx'),
      tool('l2', 'Grep', 'search', '코드 찾기', 'ai-task-strip'),
      tool('l3', 'Bash', 'command', '명령 실행', 'node scripts/ui-shot.mjs --scenes shots/agent-activity-a.json', live ? 'running' : row.state === 'failed' ? 'error' : 'done', live ? {} : { output: row.state === 'failed' ? 'Error: page.goto: net::ERR_CONNECTION_REFUSED' : '촬영 6장 저장' }),
      ...(live ? [] : [
        { id: 'l4', kind: 'diff', file: 'Composer.jsx', path: 'mobile/src/ui/Composer.jsx', added: 6, removed: 2, status: 'done' },
        { id: 'l5', kind: 'diff', file: 'mobile.css', path: 'mobile/src/mobile.css', added: 11, removed: 4, status: 'done' },
        { id: 'l6', kind: 'text', text: '입력칸 위 띠의 왼쪽 간격이 목록과 4px 어긋나 있어 맞췄어요.' }]),
    ];
    return { log: { id: row.id, kind: 'agent', title: row.title, agentType: 'general-purpose', model: 'claude-sonnet-4-5', state: row.state, startedAt: row.startedAt, endedAt: row.endedAt,
      prompt: '폰 앱의 대화 화면에서 입력칸 위 상태 띠와 작업 시트를 점검해 줘.\\n\\n1. scripts/ui-shot.mjs 로 밝은·어두운 화면을 찍어.\\n2. 목록과 띠의 왼쪽 간격, 글자 크기, 줄 높이가 디자인 토큰과 맞는지 봐.\\n3. 어긋난 곳은 고치고, 고친 파일과 까닭을 짧게 정리해.\\n4. 촬영이 실패하면 오류 글을 그대로 남겨.\\n\\n다른 화면은 건드리지 마.',
      parts, ...(live ? { note: row.summary || '' } : { files: [{ path: 'mobile/src/ui/Composer.jsx', file: 'Composer.jsx', added: 6, removed: 2 }, { path: 'mobile/src/mobile.css', file: 'mobile.css', added: 11, removed: 4 }] }),
      result: live ? '' : row.state === 'failed' ? '' : (row.result || '') + '\\n\\n- 띠 왼쪽 간격을 목록과 같은 16px 로\\n- 작업 시트 줄 높이를 44px 로',
      error: row.state === 'failed' ? row.error : '', source: 'claude', rev: mode + row.id } };
  };
  const visResetAt = Date.now() + (2 * 60 + 13) * MIN;
  const visExtra = (mode) => ({ tasks: visBoard(mode), ...(mode === 'limit' ? { wait: { state: 'scheduled', resetAt: visResetAt, n: 0, kind: 'five_hour', platform: 'claude', sub: 3 } } : {}), at: Date.now() });
  const agentParts = (state) => [['a1', '기준 측정 비교'], ['a2', '폰 화면 점검'], ['a3', '문서 링크 확인']].map(([id, title], i) => ({ id: 'g' + i, kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: title, status: 'done', task: { id, state: typeof state === 'function' ? state(id) : state }, startedAt: Date.now() - 4 * MIN }));
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  // 차례 사이 편집 줄(Mac orchestrator.bgEdit → remoteAi.slimEntry 모양: auto 'edit' + bg, 되돌리기 꼬리표는 폰에 오지 않음)
  const bgEdit = (id, task, files, msAgo) => ({ id, type: 'ai', auto: 'edit', text: '‘' + task + '’이 파일 ' + files.length + '개를 고쳤어요', at: ago(msAgo), bg: { task, n: files.length, files: files.slice(0, 5) } });
  const visHistory = (mode) => {
    const me = { id: 'v1', type: 'me', text: '세 가지를 나눠서 동시에 확인해 줘.', at: at(17, 30), history: true };
    const started = { id: 'v2', type: 'ai', text: '세 작업을 백그라운드에서 돌리고 있어요. 끝나는 대로 결과를 정리해 드릴게요.', took: 41000, parts: [{ id: 'p0', kind: 'thinking', done: true, title: '작업 나누기', ms: 1200 }, ...agentParts('completed'), { id: 'px', kind: 'text', text: '세 작업을 백그라운드에서 돌리고 있어요. 끝나는 대로 결과를 정리해 드릴게요.' }] };
    if (mode === 'auto') return [{ ...me, at: ago(7 * MIN) }, { ...started, at: ago(6.9 * MIN) },
      bgEdit('e1', '폰 화면 점검', ['Composer.jsx', 'mobile.css'], 4 * MIN), bgEdit('e2', '문서 링크 확인', ['remote-ai.md'], 3.5 * MIN), bgEdit('e3', '폰 화면 점검', ['AiTasks.jsx', 'review.css'], 3 * MIN),
      bgEdit('e4', '문서 링크 확인', ['agent-flow.md'], 2.5 * MIN), bgEdit('e5', '기준 측정 비교', ['compare.mjs'], 2 * MIN),
      { id: 'v6', type: 'ai', auto: true, autoTask: '기준 측정 비교', text: '세 작업이 모두 끝났어요.\\n- 기준 측정: 기준보다 3% 빨라졌어요.\\n- 폰 화면: 간격이 어긋난 4곳을 고쳤어요.\\n- 문서: 깨진 링크 2개를 고쳤어요.', at: ago(60e3), took: 14000, changed: 1, parts: [{ id: 'q1', kind: 'tool', group: 'read', label: '파일 읽기', target: 'bench/result.json', status: 'done' }, { id: 'q2', kind: 'diff', file: 'bench/README.md', added: 6, removed: 1, status: 'done' }, { id: 'qx', kind: 'text', text: '세 작업이 모두 끝났어요.' }] }];
    if (mode === 'between') return [{ ...me, at: ago(7 * MIN) }, { ...started, at: ago(6.9 * MIN) },
      bgEdit('e1', '폰 화면 점검', ['Composer.jsx', 'mobile.css', 'AiTasks.jsx'], 4 * MIN), bgEdit('e2', '문서 링크 확인', ['remote-ai.md', 'agent-flow.md'], 3 * MIN), bgEdit('e3', '기준 측정 비교', ['compare.mjs'], 2 * MIN),
      { id: 'v7', type: 'me', text: '고마워요. 바뀐 것 커밋하기 전에 한 번만 더 볼게요.', at: ago(30e3), history: true }];
    if (mode === 'run') return [me];
    if (mode === 'done') return [me, { id: 'v2', type: 'ai', text: '세 작업을 백그라운드에서 돌리고 있어요. 끝나는 대로 결과를 정리해 드릴게요.', at: at(17, 31), took: 41000, parts: [{ id: 'p0', kind: 'thinking', done: true, title: '작업 나누기', ms: 1200 }, ...agentParts('running'), { id: 'px', kind: 'text', text: '세 작업을 백그라운드에서 돌리고 있어요. 끝나는 대로 결과를 정리해 드릴게요.' }] }];
    if (mode === 'fail') return [me, { id: 'v2', type: 'ai', text: '세 작업 중 기준 측정만 끝났어요. 폰 화면 점검은 촬영 스크립트가 실패했고, 문서 링크 확인은 사용 한도로 멈췄어요.', at: at(17, 31), took: 64000, parts: [...agentParts((id) => ({ a1: 'completed', a2: 'failed', a3: 'failed' })[id]), { id: 'px', kind: 'text', text: '세 작업 중 기준 측정만 끝났어요.' }] }];
    const limitRow = { id: 'v3', type: 'error', text: '작업을 끝내지 못했어요: Claude 사용 한도에 걸렸어요.', at: at(17, 32), limit: { resetAt: visResetAt }, took: 9000, parts: agentParts('failed') };
    if (mode === 'limit') return [{ ...me, text: '캐시 순서를 나눠서 점검해 줘.' }, limitRow];
    return [{ ...me, text: '캐시 순서를 나눠서 점검해 줘.' }, limitRow, { id: 'v4', type: 'session', text: '한도가 풀려 이어서 진행했어요', at: at(19, 46), resume: { at: Date.now(), n: 0 } },
      { id: 'v5', type: 'ai', auto: 'resume', text: '한도가 풀려 멈췄던 곳부터 이어 가고 있어요. 보조 에이전트 3개가 다시 돌고 있고, 끝나면 결과를 모아 알려 드릴게요.', at: at(19, 46), took: 12000, parts: [...agentParts('running'), { id: 'px', kind: 'text', text: '한도가 풀려 멈췄던 곳부터 이어 가고 있어요.' }] }];
  };
  remote.request = async (op, args) => {
    if (!F.mac) throw err('offline', '켜져 있는 내 Mac이 없어요.');
    if (F.vis && args?.key === VIS_KEY) {
      if (op === 'solo.history') return { entries: visHistory(F.vis), cursor: null };
      if (op === 'solo.watch') return { scope: { kind: 'solo', key: VIS_KEY }, queued: 0, activity: null, extra: visExtra(F.vis),
        live: F.vis !== 'run' ? null : { streamId: 'sv', kind: 'chat', startedAt: Date.now() - 52e3, elapsed: 52e3, parts: [
          { id: 'th', kind: 'thinking', done: true, title: '작업 나누기', ms: 1200 },
          { id: 't1', kind: 'text', text: '세 가지를 보조 에이전트에 나눠 백그라운드에서 돌릴게요.' },
          ...agentParts('running'),
          { id: 'm1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: 'npm run build', status: 'running' }] } };
      if (op === 'task.stop') return { stopped: true };
      if (op === 'task.log') return visLog(F.vis, args);
      if (op.startsWith('wait.')) return { ok: true };
      if (op === 'solo.read' || op === 'unwatch') return {};
    }
    // 에이전트 탭이 쓰는 Mac 응답(모양은 app/electron/remoteAi.mjs 의 run: info 390·solo.list 391·solo.history 392·solo.watch 417·approval.list 554·ws.info 436 과 같게, 시안 목록과 맞춘 견본)
    if (op === 'info') return { device: 'MacBook Pro', agentSessionModels: true, roomFolder: true, approvals: true, folders: ['/Users/me/real-shop', '/Users/me/infra', '/Users/me/ohabout'], defaultFolder: '/Users/me/real-shop', folderLevels: {},
      ais: [['claude', 'Claude Code'], ['codex', 'Codex'], ['kiro', 'Kiro'], ['gemini', 'Gemini CLI']].map(([id, name]) => ({ id, name, connected: true, ok: !(F.botLogin && id === 'codex'), available: true, ...(F.botLogin && id === 'codex' ? { login: 'needed' } : {}),
        // 플랫폼마다 실제 모양의 모델 목록(맨 위가 첫째, "기본" 줄 없음 — 2026-12-18 소유자 결정)
        choices: MODELS[id] || [] })) };
    // 내 봇 시트의 모델·추론 강도(채팅방 봇 칸, app/electron/remoteAi.mjs room.botOptions): 고른 값을 기억했다 돌려줘요
    // 작업 화면 모델 칩(remoteAi solo.options): 고른 모델·추론 강도를 기억했다 돌려주고, 승인 방식은 Claude 매번 묻기 · Codex 내 설정(폴더 신뢰에 따라). 장면이 F.taskMode 로 바꿀 수 있어요
    // 에이전트 탭의 서비스 봇 목록(remoteAi svcBots.list): 서버에 넣은 견본 봇을 이 Mac 이 돌리는 것처럼
    if (op === 'svcBots.list') return { bots: bots.map((b) => ({ id: b.id, name: b.name, photoV: 0, state: 'on', platform: 'codex', thisMac: true, host: 'MacBook Pro', hasHost: true, places: 1, active: [], asks: 0, live: [], next: null, last: null })) };
    if (op === 'solo.options') { F.taskOpts = { ...(F.taskOpts || { model: '', effort: '' }), ...(args.options || {}) }; return { ...F.taskOpts, mode: F.taskMode ?? (String(args.key || '').includes(':codex:') ? 'by-trust' : 'default') }; }
    if (op === 'room.botOptions') { F.botOpts = { ...(F.botOpts || { model: '', effort: '' }), ...(args.options || {}) }; return F.botOpts; }
    // 목록 줄 동작(폰 P2, remoteAi 의 solo.pin·rename·fork·manage 와 같은 모양): 찍을 때는 결과만 돌려줌
    if (op === 'solo.pin') return { pinned: !!args?.pinned };
    if (op === 'solo.rename') return { name: String(args?.name || ''), savedToAi: true };
    if (op === 'solo.fork') return { key: (args?.key || 'claude:x') + '-fork' };
    if (op === 'solo.manage') return { action: args?.action, total: 1, done: 1, ok: 1, failed: 0, reason: '', stopped: 0, skipped: { channel: 0, busy: 0, elsewhere: 0, fresh: 0, unavailable: 0 } };
    if (op === 'solo.read') return {};
    // F.busyRows: { 줄 번호: 지난 분 } — 그 줄을 일하는 중(시작 시각 busyAt)으로(목록 꼬리의 지난 시간 장면)
    if (op === 'solo.list' && F.busyRows) return { rows: SOLO_ROWS.map((r, i) => (F.busyRows[i] != null ? { ...r, unread: false, busy: true, busyAt: Date.now() - F.busyRows[i] * 60e3 } : r)) };
    if (op === 'solo.list') return { rows: F.vis ? SOLO_ROWS.map((r) => (r.key === VIS_KEY ? { ...r, busy: F.vis === 'run' || F.vis === 'done' || F.vis === 'resumed', ...(F.vis === 'limit' ? { busy: false, limitWait: { state: 'scheduled', resetAt: visResetAt } } : {}), ...(F.vis === 'done' || F.vis === 'resumed' ? { bgTasks: 3 } : {}) } : r)) : SOLO_ROWS };
    if (op === 'solo.history') {
      if (args?.key === SOLO_ROWS[0].key) return { entries: [{ id: 'h1', type: 'me', text: '배포 스크립트 점검하고 실패하는 테스트 고쳐 줘', at: at(17, 0), history: true }], cursor: null };
      return { entries: [
        { id: 'h1', type: 'me', text: 'cart.js 의 total 이 수량을 무시하고 가격만 더하고 있어요. 수량 기준으로 고치고 시험도 돌려 줘.', at: at(14, 20), history: true },
        TURN_ROW], cursor: null };
    }
    // 실제 Mac 의 solo.watch(remoteAi.mjs watchView)처럼 지금 도는 진행 조각(할 일·바뀐 파일·기다리는 승인)을 응답에 실어요.
    if (op === 'solo.watch') {
      // 승인 없이 도는 진행(읽는 중인 도구 하나 + 할 일 + 흐르는 시계)
      if (F.run && args?.key === SOLO_ROWS[2].key) return { scope: { kind: 'solo', key: args.key }, queued: 0, activity: null, live: { streamId: 's5', kind: 'chat', startedAt: Date.now() - 63e3, elapsed: 63e3, parts: [
        { id: 'th', kind: 'thinking', done: true, title: '읽을 파일 순서 정하기', ms: 2400 },
        { id: 't1', kind: 'text', text: 'src 폴더에 파일이 열한 개 있어요. 하나씩 읽으면서 정리할게요.' },
        { id: 'r1', kind: 'tool', group: 'read', label: '파일 읽기', target: 'src/cart.js', status: 'done' },
        { id: 'r2', kind: 'tool', group: 'read', label: '파일 읽기', target: 'src/checkout.js', status: 'done' },
        { id: 's1', kind: 'tool', group: 'search', label: '검색', target: 'export function', status: 'done' },
        { id: 'td', kind: 'todo', items: [{ text: '파일 목록 확인', status: 'done' }, { text: '파일 하나씩 읽기', status: 'running' }, { text: '하는 일 정리하기', status: 'pending' }] },
        { id: 'r3', kind: 'tool', group: 'read', label: '파일 읽기', target: 'src/payment/retry.js', status: 'running' }] } };
      if (args?.key !== SOLO_ROWS[0].key) return { scope: { kind: 'solo', key: args?.key }, live: null, queued: 0, activity: null };
      return { scope: { kind: 'solo', key: args.key }, queued: 0, activity: { label: '승인을 기다리는 중' }, live: { streamId: 's1', kind: 'chat', startedAt: Date.now() - 63e3, elapsed: 63e3, parts: [
        { id: 'th', kind: 'thinking', done: true, title: '실패 원인 찾기', ms: 3000 },
        { id: 't1', kind: 'text', text: '테스트 2개가 실패해요. cart.total() 이 수량(qty)을 곱하지 않아서예요.' },
        { id: 'r1', kind: 'tool', group: 'read', label: '파일 읽기', target: 'src/cart.js', status: 'done' },
        { id: 'r2', kind: 'tool', group: 'read', label: '파일 읽기', target: 'test/cart.test.js', status: 'done' },
        { id: 'c0', kind: 'tool', group: 'command', label: '명령 실행', target: 'npm test -- cart', status: 'error', exit: 1, ms: 2800 },
        { id: 'todo', kind: 'todo', items: [{ text: '실패 원인 찾기', status: 'done' }, { text: 'src/cart.js 고치기', status: 'running' }, { text: '테스트 다시 돌리기', status: 'pending' }] },
        { id: 'df1', kind: 'diff', file: 'src/cart.js', added: 8, removed: 2, status: 'done' },
        { id: 'df2', kind: 'diff', file: 'test/cart.test.js', added: 4, removed: 1, status: 'done' },
        { id: 't2', kind: 'text', text: '고쳤어요. 시험을 다시 돌려 볼게요.' },
        { id: 'ap1', kind: 'approval', approvalId: 'ap1', tool: 'Bash', summary: '테스트를 다시 돌려 고친 곳을 확인해요', state: 'pending' }] } };
    }
    if (op === 'approval.list') return { items: F.approvals ? [...APPROVALS] : [] };
    // 사용 한도(remoteLimits.mjs 의 모양): 연결한 플랫폼 모두, 한도를 읽을 곳이 없는 Kiro·Gemini CLI 는 빈 목록("한도를 볼 수 없어요"). 이름표는 Mac 언어의 사전 글
    if (op === 'limits') return { warnAt: 80, platforms: [
      { id: 'claude', name: 'Claude Code', source: true, limits: [{ label: LIMIT.fiveHour, used: 42, resetsAt: at(15, 20) }, { label: LIMIT.weekly, used: 18, resetsAt: at(9, 0, -2) }] },
      { id: 'codex', name: 'Codex', source: true, limits: [{ label: LIMIT.fiveHour, used: 85, resetsAt: at(13, 0) }, { label: LIMIT.weekly, used: 31, resetsAt: at(9, 0, -4) }] },
      { id: 'kiro', name: 'Kiro', source: false, limits: [] }, { id: 'gemini', name: 'Gemini CLI', source: false, limits: [] }] };
    // 변경 사항 보기(remoteAi.mjs run 의 review.list·review.diff 와 같은 모양, 폴더는 이름만): 견본 저장소 하나, 범위마다 목록이 달라요.
    // diff 도 같은 범위의 목록에 있는 파일만(진짜 Mac 처럼 아니면 review_changed): 이번 차례는 turn 으로, 범위가 목록을 못 만들면 diff 도 못 받아요.
    const reviewFiles = (a) => {
      const f = (path, status, added, removed, extra = {}) => ({ path, status, added, removed, staged: false, unstaged: true, ...extra });
      const all = [f('src/cart.js', 'modified', 8, 2), f('test/cart.test.js', 'modified', 14, 0), f('src/format.js', 'modified', 3, 3, { staged: true, unstaged: false }), f('notes/release-notes.md', 'untracked', 12, 0), f('legacy/old-total.js', 'deleted', 0, 21)];
      if (a.scope === 'turn') return a.turn === TURN_ROW.id ? all.filter((x) => ['src/cart.js', 'test/cart.test.js'].includes(x.path)) : [];
      return a.scope === 'staged' ? all.filter((x) => x.staged) : a.scope === 'branch' ? [...all, f('docs/api.md', 'modified', 5, 1)] : all;
    };
    if (op === 'review.list') {
      const files = reviewFiles(args);
      return { ...(args.scope === 'turn' && !files.length ? { reason: 'turn_unknown' } : {}), folders: [{ name: 'real-shop' }, { name: 'infra' }], git: true, branch: 'ai/deploy-check', head: 'f80ad00', scope: args.scope, files, added: files.reduce((n, x) => n + x.added, 0), removed: files.reduce((n, x) => n + x.removed, 0), more: 0,
        ...(args.scope === 'branch' ? { base: args.base || 'main', bases: ['main', 'origin/main'] } : {}) };
    }
    if (op === 'review.diff') {
      if (!reviewFiles(args).some((x) => x.path === args.path)) throw err('review_changed', '그 파일의 변경을 찾지 못했어요. 다시 불러와 주세요.');
      const hunks = args.path === 'src/cart.js'
        ? [{ header: '@@ -10,7 +10,13 @@ export function total(items) {', lines: [' export function total(items) {', '-  let sum = 0;', '-  for (const r of items) sum += r.price;', '+  // price x qty, rounded to whole won', '+  let sum = 0;', '+  for (const r of items) {', '+    sum += Math.round(r.price * r.qty);', '+  }', '   return sum;', ' }', ' ', ' export function count(items) {'] },
          { header: '@@ -31,3 +37,8 @@ export function count(items) {', lines: ['   return items.length;', ' }', '+', '+export function isEmpty(items) {', '+  return count(items) === 0;', '+}'] }]
        : [{ header: '@@ -1,3 +1,4 @@', lines: [' import { total } from "../src/cart.js";', '+import { count } from "../src/cart.js";', ' ', ' test("total", () => {'] }];
      return { path: args.path, status: 'modified', parts: [{ part: 'unstaged', hunks }] };
    }
    if (op === 'ws.info') return { workspace: F.ws ? { has: true, available: true, carry: false, folderLabel: 'real-shop', busy: '', mode: 'worktree', branch: 'ai/deploy-check', platform: 'claude', state: 'idle', bytes: 2400000 } : null };
    if (F.ws && op === 'room.log') return { entries: [{ id: 'w1', type: 'me', text: '배포 전에 확인할 것을 정리해 줘', at: at(14, 20) }, { ...TURN_ROW, id: 'w2', at: at(14, 25), history: false }], cursor: null };
    if (F.ws && op === 'room.watch') return { scope: { kind: 'room', roomId: args.roomId }, live: null, queued: 0, activity: null };
    if (op === 'ask.status') return { enabled: true, noticed: true, agent: F.agent ? agent : null, ready: 'ok' };
    if (op === 'ask.find') { // 거르기 칩(filter)만 골라도 찾음: 봇 답·보낸 사람만 가짜로 걸러요
      const f = args.filter || null;
      if (!String(args.query || '').includes('배포') && !f) return { hits: [] };
      return { hits: hits.filter((h) => (f?.kind !== 'ai' || h.authorIsAi) && (!f?.authorId || h.authorId === f.authorId)) };
    }
    if (op === 'ask.stop') return { stopped: true };
    if (op === 'ask.start') {
      const id = 'fake' + Math.random().toString(16).slice(2, 8);
      setTimeout(() => { if (F.ask === 'answer') remote.emit('ask', { id, ...answer }); else if (F.ask === 'error') remote.emit('ask', { id, state: 'error', code: 'error', message: '이 Mac의 에이전트와 연결이 끊겨 있어요. 에이전트가 켜져 있는지 확인한 뒤 다시 시도해 주세요.' }); }, 30);
      return { id, agent };
    }
    throw err('offline', '켜져 있는 내 Mac이 없어요.');
  };
  sync();
  return 'fake mac';
})()`;

async function until(check, description, ms = Number(process.env.SHOT_WAIT_MS) || 25000) { // SHOT_WAIT_MS: 못 찾는 단추를 기다리는 시간(장면 고칠 때 짧게)
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const result = await check(); if (result) return result; } catch (err) { last = err; }
    await delay(100);
  }
  throw new Error(`화면 확인 시간 초과 — ${description}`, { cause: last });
}

const dir = mkdtempSync(join(tmpdir(), 'ohabout-phone-shot-'));
const sh = (...a) => execFileSync(a[0], a.slice(1), { cwd: dir, stdio: 'pipe' });
const children = [];
let room = null;
let front = null;
let cdpIn = null;
// 어떤 이유로 끝나든(예외·신호 포함) Chrome 을 죽이고 임시 폴더를 지웁니다.
function cleanupSync() {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
async function cleanup() {
  // Chrome이 프로필을 쓰는 도중에 지우지 않도록 정상 종료를 먼저 기다립니다.
  await Promise.all(children.map((child) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    return new Promise((resolve) => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 4000);
      child.once('close', () => { clearTimeout(timer); resolve(); });
      child.kill('SIGTERM');
    });
  }));
  try { cdpIn?.destroy(); } catch {}
  front?.close();
  front?.closeAllConnections?.();
  await room?.close().catch(() => {});
  cleanupSync();
}
process.on('exit', cleanupSync);
process.on('uncaughtException', (err) => { console.error(err); process.exit(1); });
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

try {
  // 1) 빈 포트와 임시 https 인증서(1일). Chrome 은 이 인증서의 공개 키 해시 하나만 믿어요(다른 인증서 오류는 그대로 막힘).
  const port = await new Promise((ok, fail) => { const s = net.createServer(); s.once('error', fail); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const origin = `https://localhost:${port}`;
  sh('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.pem', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1');
  const spki = execFileSync('sh', ['-c', 'openssl x509 -in leaf.pem -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64'], { cwd: dir }).toString().trim();

  // 2) 디버그 묶음(이 주소만 쓰도록 빌드), 임시 서버, https 중계
  const dist = join(dir, 'dist');
  const before = process.env.VITE_ROOM_URL;
  process.env.VITE_ROOM_URL = origin;
  try { await build({ root: mobileDir, mode: 'debug', logLevel: 'silent', build: { outDir: dist, emptyOutDir: true } }); } finally { if (before === undefined) delete process.env.VITE_ROOM_URL; else process.env.VITE_ROOM_URL = before; }
  // --server-options: 임시 서버에 더 넘길 설정(JSON). 공개 모드(비밀번호 10자 이상)로 찍을 때 씁니다.
  const extra = opt['server-options'] ? JSON.parse(opt['server-options']) : {};
  if (extra.mailer) extra.mailer = { ...extra.mailer, send: async () => {} };
  const clock = makeClock(); // 서버 시계: 견본 자료를 넣는 동안은 장면마다 돌리고, 끝나면 기준 날짜에서 이어서 흐름
  room = createRoomServer({ dbPath: join(dir, 'shot.sqlite'), allowedDomain: 'example.com', privateProfiles: false, appOrigins: [origin], allowedHosts: [`localhost:${port}`], clock: clock.now, rateLimit: false, serviceBots: true, svcConnectors: true, ...extra });
  await new Promise((ok, fail) => { room.server.once('error', fail); room.server.listen(0, '127.0.0.1', ok); });
  const upstream = room.server.address().port;
  front = https.createServer({ key: readFileSync(join(dir, 'leaf.key')), cert: readFileSync(join(dir, 'leaf.pem')) }, (req, res) => {
    try {
      const url = new URL(req.url, origin);
      if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/hooks/')) {
        const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
        const file = resolve(dist, rel);
        if (!file.startsWith(dist + '/')) { res.writeHead(403).end(); return; }
        try { const body = readFileSync(file); res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }).end(body); } catch { res.writeHead(404).end(); }
        return;
      }
      const out = http.request({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      out.on('error', () => res.destroy());
      req.pipe(out);
    } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
  });
  front.on('upgrade', (req, socket, head) => {
    const out = net.connect(upstream, '127.0.0.1', () => {
      out.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      out.write(head);
      socket.pipe(out).pipe(socket);
    });
    out.on('error', () => socket.destroy());
    socket.on('error', () => out.destroy());
  });
  await new Promise((ok, fail) => { front.once('error', fail); front.listen(port, '127.0.0.1', ok); });

  // 3) headless Chrome(임시 프로필). 디버깅 통로는 네트워크 포트가 아니라 파이프(fd 3·4)라 다른 프로그램이 붙을 수 없어요.
  const profile = join(dir, 'chrome');
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-pipe', `--user-data-dir=${profile}`, `--ignore-certificate-errors-spki-list=${spki}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  children.push(chrome);
  cdpIn = chrome.stdio[3];
  let id = 0;
  let sessionId = '';
  const pending = new Map();
  let buffer = '';
  chrome.stdio[4].on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    for (let end = buffer.indexOf('\0'); end >= 0; end = buffer.indexOf('\0')) {
      const msg = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      else if (msg.method === 'Runtime.exceptionThrown') console.error('화면 오류:', msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    }
  });
  const send = (method, params = {}, session = sessionId) => new Promise((ok) => { const i = ++id; pending.set(i, ok); cdpIn.write(JSON.stringify({ id: i, method, params, ...(session ? { sessionId: session } : {}) }) + '\0'); });
  const call = async (method, params = {}) => {
    const msg = await send(method, params);
    if (msg.error) throw new Error(`${method}: ${msg.error.message}`);
    return msg.result;
  };
  const page = await until(async () => (await send('Target.getTargets', {}, '')).result?.targetInfos?.find((t) => t.type === 'page'), 'Chrome 창');
  sessionId = (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true }, '')).result.sessionId;
  const read = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  await call('Runtime.enable');
  await call('Page.enable');
  const emulate = async ([width, height], theme) => {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await call('Emulation.setUserAgentOverride', { userAgent: IPHONE_UA, platform: 'iPhone' });
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme === 'dark' ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    // 기기 안전 영역 흉내(노치·홈 막대): headless 는 0 이라 실제 폰과 머리줄·아래 탭 자리가 달라 보임
    await call('Runtime.evaluate', { expression: "document.documentElement.style.setProperty('--safe-area-inset-top', '" + SAFE.top + "'); document.documentElement.style.setProperty('--safe-area-inset-bottom', '" + SAFE.bottom + "');" });
  };
  await emulate([390, 844], 'light');

  const css = (selector) => JSON.stringify(selector);
  const L = labeler(opt.lang || 'ko'); // 글자 지정 → 후보 글들(언어마다)
  const label = (text, scope, includes) => `[...document.querySelectorAll(${css(scope)})].find((el) => el.getBoundingClientRect().width && [el.innerText?.trim(), el.innerText?.trim().split('\\n')[0].trim(), el.ariaLabel, el.title].some((s) => ${includes ? `${css(L(text))}.some((c) => s?.includes(c))` : `${css(L(text))}.includes(s)`}))`;
  async function tap(find, description) {
    const point = await until(async () => {
      const hit = await read(`(() => {
        const el = ${find};
        if (!el || el.disabled) return false;
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return r.width && el.contains(document.elementFromPoint(x, y)) ? { x, y } : false;
      })()`);
      return Number.isFinite(hit?.x) && Number.isFinite(hit?.y) ? hit : false;
    }, description);
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  // 아래로 당기기(당겨서 새로 고침 확인용): 고른 칸 위쪽에서 손가락을 by 만큼 천천히 내리고 뗍니다. hold 면 떼지 않고 멈춰요(당기는 중 모양 찍기).
  async function pullDown(selector, by, hold) {
    const at = await until(async () => {
      const r = await read(`(() => { const el = [...document.querySelectorAll(${css(selector)})].find((x) => x.getBoundingClientRect().width); if (!el) return false; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + Math.min(b.height / 2, 200) }; })()`);
      return Number.isFinite(r?.x) ? r : false;
    }, selector + ' 당기기');
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    for (let i = 1; i <= 12; i += 1) {
      await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x, y: at.y + (by * i) / 12 }] });
      await delay(16);
    }
    if (!hold) await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  async function fill(selector, text, nth = 0) {
    const find = `document.querySelectorAll(${css(selector)})[${nth}]`;
    await until(async () => {
      await tap(find, selector);
      if (!(await read(`document.activeElement === ${find}`))) return false;
      if (await read(`Boolean(${find}.value)`)) {
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 4, commands: ['selectAll'] });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4 });
      }
      await call('Input.insertText', { text });
      return (await read(`${find}.value`)) === text;
    }, selector + ' 입력');
  }
  const key = async (k) => {
    const code = k.length === 1 ? 'Key' + k.toUpperCase() : k;
    const vk = { Escape: 27, Enter: 13, Tab: 9 }[k] || 0;
    await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  };
  const has = (selector) => until(async () => (await read(`!!document.querySelector(${css(selector)})?.getBoundingClientRect().width`)) === true, selector);
  // 대표 회사 관리자 견본 계정은 처음에 회사 기본 워크스페이스를 정하라는 안내 화면(data-org-home-gate, 닫는 길 없음)이 탭 막대를 덮어요.
  // 안내 화면이 뜬 동안만 견본 팀 공간을 고르고 저장해 닫습니다(앱이 직접 목록을 새로 읽어요). 안 떠 있으면 아무것도 안 해요.
  const orgHome = async () => {
    const gate = '[data-org-home-gate]';
    if (!(await read(`!!document.querySelector(${css(gate)})`))) return;
    if (await read(`!!document.querySelector(${css(gate + ' input[name="org-home-gate"]')})`)) await read(`(() => { const radios = [...document.querySelectorAll(${css(gate + ' input[name="org-home-gate"]')})]; const team = radios.find((r) => (r.closest('label')?.innerText || '').includes(${css(fixture?.spaceName || '가나다')})); if (team) team.click(); })()`);
    await tap(`document.querySelector(${css(gate + ' button[type=submit]')})`, '회사 기본 워크스페이스 저장');
    await until(async () => (await read(`!document.querySelector(${css(gate)})`)) === true, '회사 기본 워크스페이스 안내 화면 닫힘');
  };
  // 첫 화면(ListRoot.jsx)의 목록 고르기: 아래 탭(채팅·에이전트·설정) → 위 두 칸(채널|DM, 에이전트|서비스 봇). 서비스 봇을 쓰지 않는 서버에는 에이전트 탭의 위 칸이 없어요.
  const PLACES = { channel: [0, 0], dm: [0, 1], ai: [1, 0], svc: [1, 1], settings: [2] };
  // 화면을 이어 찍는 동안에는 탭이 길게 누르기로 읽힐 수 있어, 화면 안에서 누르고 골라졌는지 봐요.
  const openTab = async (name) => {
    const place = PLACES[name];
    if (!place) throw new Error('알 수 없는 탭: ' + name);
    const pick = (selector, nth) => until(async () => (await read(`(() => { const el = document.querySelectorAll(${css(selector)})[${nth}]; if (!el) return false; if (el.classList.contains('on')) return true; el.click(); return false; })()`)) === true, name + ' 탭');
    await pick('.tabbar .tab', place[0]);
    await delay(SETTLE);
    if (place[1] === 1 || (place[1] === 0 && await read(`!!document.querySelector('.side-part')`))) await pick('.side-part', place[1]);
  };
  // 쌓인 화면을 뒤로 가기로 모두 닫고 채널 목록으로 돌아옵니다(장면마다 같은 자리에서 시작).
  const home = async () => {
    const visible = (selector) => `[...document.querySelectorAll(${css(selector)})].filter((el) => el.getBoundingClientRect().width)`;
    for (let i = 0; i < 8 && !(await read(`(() => { const t = document.querySelector('.tabbar'); const r = t?.getBoundingClientRect(); return !!r?.width && t.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })()`)); i++) { await tap(`${visible('.bar-back, .ms-cancel')}.pop()`, '뒤로'); await delay(SETTLE); }
    await openTab('channel');
  };
  // 로그인 전 화면의 React 상태를 직접 지정합니다: { "fiber": { "match": [앞쪽 상태 값들("*" 는 아무 값)], "set": { "자리": 값 } } }.
// 앞쪽 상태 값들이 모두 맞는 첫 함수 컴포넌트를 찾아 그 자리의 useState 를 바꿉니다(맞는 곳이 없으면 멈춰서, 상태 순서가 바뀐 것을 알려 줍니다).
const SET_FIBER = (spec) => `(() => {
  const host = document.getElementById('root'); const key = Object.keys(host).find((k) => k.startsWith('__reactContainer$')); if (!key) return 'no react root';
  const match = ${JSON.stringify(spec.match)}; const set = ${JSON.stringify(spec.set)};
  for (const top of [host[key], host[key].alternate]) {
  const stack = [top];
  while (stack.length) {
    const f = stack.pop(); if (!f) continue;
    if (typeof f.type === 'function' && f.memoizedState) {
      const hs = []; for (let s = f.memoizedState; s && hs.length < match.length; s = s.next) if (s.queue && s.queue.dispatch) hs.push(s);
      if (hs.length === match.length && match.every((m, i) => m === '*' || JSON.stringify(hs[i].memoizedState) === JSON.stringify(m))) {
        for (const [i, v] of Object.entries(set)) hs[+i].queue.dispatch(v);
        return 'ok';
      }
    }
    if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child);
  }
  }
  return '맞는 컴포넌트가 없어요: ' + JSON.stringify(match);
})()`;
const steps = async (list) => {
    for (const step of list) {
      if (step.click) await tap(label(step.click, step.scope || 'button', step.includes), step.click);
      else if (step.clickIf) { // 있을 때만 탭(앞 장면이 남긴 모양을 닫는 용도)
        const there = await read(`[...document.querySelectorAll(${css(step.scope || 'button')})].some((el) => el.getBoundingClientRect().width && [el.innerText?.trim(), el.ariaLabel, el.title].some((s) => typeof s === 'string' && ${css(L(step.clickIf))}.some((c) => s.includes(c))))`);
        if (there) await tap(label(step.clickIf, step.scope || 'button', true), step.clickIf);
      }
      else if (step.clickCss) await tap(`document.querySelectorAll(${css(step.clickCss)})[${step.nth || 0}]`, step.clickCss);
      else if (step.fill) await fill(step.fill[0], step.fill[1], step.fill[2] || 0);
      else if (step.pull) await pullDown(step.pull, step.by || 260, step.hold);
      else if (step.release) await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); // hold 로 멈춘 손가락 떼기
      else if (step.key) await key(step.key);
      else if (step.home) await home();
      else if (step.tab) await openTab(step.tab);
      else if (step.eval) { const value = await read(step.eval); if (step.print) console.log(step.eval.slice(0, 40), '=>', JSON.stringify(value)); }
      else if (step.has) await has(step.has);
      else if (step.wait) await delay(step.wait);
      else if (step.fiber) { const r = await read(SET_FIBER(localize(step.fiber, opt.lang || 'ko'))); if (r !== 'ok') throw new Error('상태 지정 실패: ' + r); }
      else if (step.stop) { await room.close().catch(() => {}); }
      else throw new Error('알 수 없는 단계: ' + JSON.stringify(step));
      await delay(SETTLE);
    }
  };

  // 4) 견본 자료를 서버에 넣고(사람마다 따로 가입·로그인), 나주인 계정으로 로그인 → 화면 자료(메모)
  const password = randomUUID();
  // 로그인 전 촬영(--auth 1)은 견본 자료가 필요 없어요: 서버 옵션(signupCode 등)과 맞지 않아 가입이 막히는 일을 피합니다.
  let world = null;
  if (!opt.auth) {
    world = await buildWorld({ base: `http://127.0.0.1:${upstream}`, db: room.db, clock, password, host: `localhost:${port}`, log: console.log, empty: opt.world === 'empty', phone: true, fixture });
    if (opt.world !== 'empty' && !site) console.log('설정 견본:', JSON.stringify(seedSettingsExtras({ db: room.db })));
    fixSvcRuns(room.db, fixture?.SVC_BOTS);
    if (!fixture) fixSvcChat(room.db, world.meKeys, { seal: sealAtRest, roomId: room.db.prepare("SELECT id FROM rooms WHERE title LIKE '%배포%' AND dm_key IS NULL ORDER BY id LIMIT 1").get()?.id ?? null }); // hangul-ok: 봇 대화 견본(Mac 과 같음)
    // 견본 사람들은 이미 쓰던 계정으로 둡니다(가입하면 서버가 처음 설정 키를 적어 로그인 때 처음 설정이 뜨므로, 키를 지워 기존 계정처럼 로그인하게).
    room.db.prepare("DELETE FROM user_settings WHERE key = 'onboarding'").run();
    // 안전 실행 상태 표(설정 › 봇): Mac 이 계정 설정 botIsolation 에 올린 값(플랫폼 아이콘·긴 이름 줄 확인용)
    if (process.env.FAKE_MAC === '1') {
      const at = new Date().toISOString();
      const platforms = [['claude', 'ok', '2.1.0'], ['codex', 'ok', '0.9.1'], ['kiro', 'stale', '1.2.0'], ['gemini', 'failed', ''], ['cursor', 'missing', ''], ['copilot', 'missing', '']].map(([id, state, version]) => ({ id, state, version, at, why: state === 'failed' ? 'x' : '' }));
      room.db.prepare('INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value').run(room.db.prepare('SELECT id FROM users WHERE email = ?').get(world.me.email).id, 'botIsolation', JSON.stringify({ at, platforms }), at);
    }
    console.log('견본 자료:', JSON.stringify(world.ids), world.gaps.length ? '넣지 못한 것 ' + world.gaps.length + '건' : '');
  }
  // 언어: 첫 그리기부터 그 언어로(기기에 남는 마지막 언어 = ui/locale.js 의 LAST_LOCALE_KEY). 로그인 뒤에는 계정 설정(language)이 같은 값이라 그대로 유지돼요.
  if (opt.lang) {
    await call('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('ohabout.locale.last', ${JSON.stringify(opt.lang)}); } catch {}` });
    if (world) room.db.prepare('INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value').run(room.db.prepare('SELECT id FROM users WHERE email = ?').get(world.me.email).id, 'language', JSON.stringify(opt.lang), new Date().toISOString());
  }
  await call('Page.navigate', { url: origin + '/' });
  await has('main');
  if (!opt.auth) {
  await steps([{ fill: ['input[type=email]', world.me.email] }, { fill: ['input[type=password]', password] }, { click: '로그인', scope: 'form button' }]);
  await has('.tabbar');
  // 견본의 첫 계정은 대표 회사 관리자라, 회사 기본 워크스페이스를 정하기 전에는 앱 위에 닫을 수 없는 안내 화면(data-org-home-gate)이 탭 막대를 덮어요. 견본 팀 공간을 기본으로 정해 둡니다(orgHome).
  if (world) await orgHome();
  const seeded = await read(SEED);
  if (site) await read(site.macFixture(fixture));
  else if (opt.env === 'FAKE_MAC=1') console.log('가짜 Mac:', await read(FAKE_MAC));
  console.log('화면 자료:', JSON.stringify(seeded));
  if (seeded?.error) throw new Error('견본 자료를 넣지 못했어요: ' + seeded.error);
  fixMemoTimes(room.db);
  // 대표 회사 관리자의 기본 워크스페이스 정하기 화면(OrgHomeGate)과 처음 설정 화면이 앱을 덮으면 먼저 닫아요.
  await steps([{ clickIf: '정하기', scope: '.m-setup button' }, { wait: 1500 }, { clickIf: '건너뛰기', scope: '.m-setup button' }, { clickIf: '나중에', scope: '.m-setup button' }, { clickIf: '건너뛰기', scope: '.m-setup button' }, { tab: 'channel' }, { clickCss: '.side-space button' }, { click: fixture?.spaceName || '가나다 팀', scope: '.ws-item', includes: true }, { wait: 800 }]); // 견본 워크스페이스로 옮김
  await delay(3000); // 목록이 새 방을 받을 시간(이 기기 보관소는 메모리라 다시 열면 로그인이 풀려서 다시 열지 않아요)
  }

  // 5) 장면마다 찍기
  // 장면 시작 전(실패한 뒤에도): 열려 있는 찾기 화면([취소])과 시트를 닫아, 앞 장면이 남긴 모양이 다음 장면을 막지 않게 합니다.
  const RESET_STEPS = [{ clickIf: '취소', scope: '.ms-cancel' }, { eval: "document.querySelectorAll('.sheet-cancel').forEach((b) => b.click())" }, { wait: 300 }];
  let failed = 0;
  const audit = {};
  for (const scene of picked) {
    SAFE = SAFE_BY[scene.safeArea] || SAFE_BY[SAFE_DEFAULT];
    await emulate(scene.size || [390, 844], scene.theme);
    await delay(SETTLE);
    if (opt.auth) { await call('Page.navigate', { url: origin + '/' }); await has('main'); await read("document.documentElement.style.setProperty('--safe-area-inset-top', '" + SAFE.top + "'); document.documentElement.style.setProperty('--safe-area-inset-bottom', '" + SAFE.bottom + "')"); await delay(SETTLE); }
    try {
      if (!opt.auth) await steps(RESET_STEPS);
      await steps(scene.steps || []);
      if (site) await site.capture({ call, read, steps, scene, out: resolve(opt.out), lang: opt.lang });
    } catch (err) { console.error('장면 실패:', scene.name, scene.theme, String(err.message || err).slice(0, 120)); failed++; if (!opt.auth) await steps(RESET_STEPS).catch(() => {}); continue; } // 한 장면이 막혀도 나머지는 계속 찍음(끝에 실패 수만큼 종료 코드 1)
    await delay(scene.settle ?? SETTLE); // settle: 잠깐만 보이는 모양(새로 고치는 중 돌이 등)을 찍을 때 장면에서 줄여요
    if (site) continue;
    const file = join(resolve(opt.out), `${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}.png`);
    const shot = await call('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log('저장:', file);
    if (opt.audit && scene.audit !== false) audit[`${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}`] = await read(auditExpr({ lang: opt.lang || 'ko' })).catch((e) => ({ error: String(e.message || e) }));
  }
  if (opt.audit) { let before = {}; try { before = JSON.parse(readFileSync(join(resolve(opt.out), 'audit.json'), 'utf8')); } catch {} writeFileSync(join(resolve(opt.out), 'audit.json'), JSON.stringify({ ...before, ...audit }, null, 1)); } // --only 로 일부만 다시 찍으면 앞서 남긴 결과에 합침
  if (failed) process.exitCode = 1;
  if (opt.keepOpen) { console.log(`서버 ${origin} 를 열어 둡니다. Ctrl+C 로 끝내세요.`); await new Promise(() => {}); }
} finally {
  await cleanup();
}
