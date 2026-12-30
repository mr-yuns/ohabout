// 실제 개발용 Electron 창을 임시 서버·임시 프로필에 견본 자료를 넣어 띄우고, 장면 목록대로 눌러 화면을 png 로 저장합니다(AI 는 실행하지 않음).
// macOS 에서 npm run build 뒤에 실행합니다. 새 패키지 없이 Electron 의 CDP(Page.captureScreenshot)만 씁니다.
//   node scripts/ui-shot.mjs --scenes scenes.json --out ./shots [--only home,chat.room] [--keep-open] [--server-options '{"accountDeletionEnabled":true}'] [--world empty|noagent|norows] [--env KEY=VAL]
//   --world: nowait(=idle) = 견본 자료 전부에서 승인·질문 대기만 뺀 계정(채널·방 화면에 승인 띠가 안 뜸) · empty = 채널·메모·에이전트 작업이 모두 없는 계정 · noagent = 에이전트를 연결하지 않은 계정 · norows = 연결은 했지만 에이전트 작업이 없는 계정(기본은 견본 자료 전부)
// 장면 파일(JSON 배열):
//   { "name": "home", "size": [1176, 744], "theme": "light" | "dark", "steps": [ ... ] }
// steps 의 한 칸은 아래 중 하나입니다(차례로 실행, 칸마다 settle 만큼 기다림).
//   --lang ko|en: 앱 언어(설정 › 언어와 같은 값: 로그인 전엔 config.json 의 lastLanguage, 로그인 뒤엔 setPrefs({language}))로 띄움. 단추 글자는 언어마다 달라서 { "click": { "ko": "…", "en": "…" } } · { "click": { "key": "사전.키" } } 로 쓸 수 있고,
//     한국어 문자열은 en 에서 같은 사전 키의 영어 글로 자동 변환(shotLang.mjs). 되도록 clickCss 를 쓰세요.
//   --audit: 장면마다 찍은 뒤 화면을 검사해 <out>/audit.json 에 씀(영어인데 남은 한글·잘린 글·화면 밖 요소, shotLang.mjs 의 auditExpr). 장면 칸 "audit": false 면 건너뜀.
//   장면 칸 "runner": "auth" 는 ui-shot-auth.mjs 가 찍고 여기서는 건너뜀. "popout": "방 이름" 은 그 방을 별도 창으로 열어 그 창을 찍음(최소 폭 720).
//   { "click": "버튼 글자", "scope": "button" }   글자·aria-label·title 이 같은 단추를 실제 마우스로 누름(scope 는 선택자, 기본 button). "includes": true 면 글자가 들어 있기만 해도 찾음("홈 9" 같은 이름)
//   { "clickIf": "글자", "scope": "선택자" }       그 단추가 있을 때만 누름
//   { "clickCss": ".rail-me", "nth": 0 }          선택자로 찾은 요소를 누름(nth: 몇 번째, 기본 0)
//   { "fill": ["#선택자", "글자"] }                입력칸에 씀
//   { "hover": ".ai-reply", "nth": 0 }          선택자로 찾은 요소 위에 마우스를 올려 둔 채 찍음(가리킬 때만 보이는 동작 줄)
//   { "key": "Escape" }                            Escape · Enter · Tab 같은 키 하나
//   { "eval": "document.title", "print": true }  화면 안에서 식을 실행(print 면 결과를 출력)
//   { "has": ".room-title" }                       그 요소가 보일 때까지 기다림
//   { "codexConfig": true }                      봇 실행 폴더가 속한 저장소에 .codex/config.toml 을 둠(서비스 봇 Codex 저장소 설정 확인)
//   { "gitRepo": "real-shop" }                     촬영 홈의 work/<이름> 을 실제 git 저장소로(main·fix/cart-total 커밋 + 커밋하지 않은 변경, shotParts.mjs shotRepo)
//   { "gitChanges": "식" }                         화면에서 식으로 읽은 폴더(촬영 홈 아래, 예: 작업 공간 worktree)에 같은 커밋하지 않은 변경
//   { "wait": 500 }                                ms 만큼 기다림
// 장면 칸 "reducedMotion": true 면 움직임 줄이기(prefers-reduced-motion: reduce)를 켠 채 찍음.
// 장면 칸 "scale": 2(기기 배율) · "clip": "선택자"(그 요소 둘레만 잘라 찍음): 부품을 확대해 끝선·테두리·초점 고리를 볼 때.
// 장면 사이에 상태가 이어지므로, 장면은 앞 장면이 남긴 모양에서 시작해도 되도록 쓰거나 첫 칸에 Escape 를 넣습니다.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness } from './electronHarness.mjs';
import { MEMOS, NOW, buildWorld, fixMemoTimes, fixSvcChat, fixSvcRuns, makeClock } from './shotWorld.mjs';
import { sealAtRest } from '../core/sealed.mjs';
import { seedSettingsExtras } from './shotExtras.mjs';
import { auditExpr } from './shotLang.mjs';
import { shotChanges, shotRepo } from './shotParts.mjs';

const args = process.argv.slice(2);
const opt = { scenes: '', out: '', only: '', keepOpen: false, audit: false, lang: '', 'server-options': '', world: '', env: '' };
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--keep-open') opt.keepOpen = true;
  else if (args[i] === '--audit') opt.audit = true;
  else if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i];
}
if (!opt.scenes || !opt.out) {
  console.error('사용법: node scripts/ui-shot.mjs --scenes <장면.json> --out <폴더> [--only 이름,이름]');
  process.exit(2);
}
const scenes = JSON.parse(await readFile(resolve(opt.scenes), 'utf8'));
const only = opt.only ? new Set(opt.only.split(',')) : null;
const picked = scenes.filter((scene) => scene.runner !== 'auth' && (!only || only.has(scene.name)));
if (!picked.length) { console.error('찍을 장면이 없어요.'); process.exit(2); }
await mkdir(resolve(opt.out), { recursive: true });

const SETTLE = 450;
// 장면의 밝기(theme)와 움직임 줄이기("reducedMotion": true → prefers-reduced-motion: reduce)를 창에 흉내 내요.
const media = (scene) => [{ name: 'prefers-color-scheme', value: scene.theme === 'dark' ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: scene.reducedMotion ? 'reduce' : 'no-preference' }];
const password = randomUUID();
const clock = makeClock(); // 서버 시계: 견본 자료를 넣는 동안은 장면마다 돌리고, 끝나면 기준 날짜(shotWorld 의 NOW)에서 이어서 흐름
// 임시 서버 설정(예: 계정 삭제를 켠 서버 화면). 서비스 봇은 켜 둠(ROOM_SERVICE_BOTS 와 같은 표지).
const h = await createHarness({ prefix: 'ohabout-ui-shot-', allowedDomain: 'example.com', lang: opt.lang, serverOptions: { clock: clock.now, rateLimit: false, serviceBots: true, svcConnectors: true, ...(opt['server-options'] ? JSON.parse(opt['server-options']) : {}) } });

// 견본 자료 중 내 메모와 화면 시계: 화면(렌더러)의 roomBridge 로 넣어서 앱이 직접 잠가 보냅니다. 나머지(사람·채널·메시지)는 shotWorld.mjs 가 서버에 넣어요.
const SEED = `(async () => {
  const out = {};
  try {
    // 화면의 "지금"을 기준 날짜로 옮김(날짜 구분선의 오늘·어제, 몇 분 전 같은 표시가 기준과 같아짐)
    const shift = ${NOW} - Date.now();
    const RealDate = Date;
    window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); } static now() { return RealDate.now() + shift; } };
    // 이 Mac 에 로그인된 에이전트를 연결한 상태(에이전트 목록·홈의 연결 안내가 연결 뒤 모습). 연결 안 한 상태가 필요한 장면은 장면 steps 에서 해제.
    try { if (${opt.world !== 'noagent'}) for (const id of ['claude', 'codex', 'kiro', 'gemini', 'cursor']) await window.room.connectLocalAgents(id); } catch (e) { out.connectError = String(e.message || e); }
    // 앱 언어(설정 › 언어와 같은 길)
    try { if (${JSON.stringify(opt.lang)}) await window.room.setPrefs({ language: ${JSON.stringify(opt.lang)} }); } catch (e) { out.languageError = String(e.message || e); }
    // 에이전트 작업 두세 개에 글을 보내 실제 "승인·질문을 기다리는" 상태로 둠(지어낸 에이전트가 요청을 띄우고 기다림). 기다리느라 끝나지 않으니 기다리지 않음.
    try {
      if (${!opt.world || opt.world === 'nowait' || opt.world === 'idle'}) {
        const rows = (await window.room.soloList(false, false)).rows || [];
        const key = (n) => rows.find((r) => r.name === n)?.key;
        const send = (n, t) => { const k = key(n); if (k) window.room.soloChat(k, t, [], {}).catch((e) => { out['sendError:' + n] = String(e.message || e); }); };
        if (${!opt.world}) {
          send('cart.js 의 total 계산을 수량 기준으로 고치기', 'cart.js 의 total 이 수량을 무시하고 가격만 더하고 있어요. 수량 기준으로 고치고 시험도 돌려 줘.\u2063');
          send('결제 모듈 캐시 비우는 순서 정리', '결제 모듈에서 캐시를 비우는 순서가 꼬여서 가끔 이전 가격이 보여요. 순서를 정리해 줘.\u2064');
          send('주문 내역 CSV 내보내기 추가', '[승인 3건] 파일 수정');
          send('알림 설정 화면 개편 계획', '[질문] 접근성');
        }
      }
    } catch (e) { out.soloError = String(e.message || e); }
    // 기본 작업 폴더(새 작업이 폴더 고르기 창 없이 바로 시작됨): 촬영용 임시 폴더 아래 real-shop
    try { if (${opt.world !== 'empty' && opt.world !== 'noagent'}) { const picked = await window.room.pickFolder(); await window.room.setPrefs({ defaultFolder: picked?.path || picked?.folder || picked }); } } catch (e) { out.folderError = String(e.message || e); }
    // 서비스 봇은 이 Mac 에서 실행하는 것으로(기준의 "배포 알림 봇"만 다른 Mac): 기본으로 만든 봇은 가짜 기기(shot-mac)라 모두 "다른 Mac" 으로 보이기 때문
    try {
      if (${opt.world !== 'empty' && opt.world !== 'noagent'}) {
        const { device } = await window.room.svcBotsDevice();
        const listed = (await window.room.api('GET', '/api/svc-bots')).bots || [];
        for (const b of listed) if (b.handle !== 'deploy-note') await window.room.api('PATCH', '/api/svc-bots/' + b.id, { hostDevice: device });
      }
    } catch (e) { out.svcHostError = String(e.message || e); }
    // 즐겨찾는 사람(채널 만들기·다이렉트 메시지 창의 '즐겨찾기' 묶음): 시안 자료처럼 이동료·최유나
    try {
      const users = (await window.room.api('GET', '/api/users?q=&limit=50')).users || [];
      await window.room.setPrefs({ favoritePeople: users.filter((u) => ['이동료', '최유나'].includes(u.name)).map((u) => u.id) });
    } catch (e) { out.favoriteError = String(e.message || e); }
    for (const m of ${JSON.stringify(opt.world === 'empty' ? [] : MEMOS)}) { try { const d = new Date(); if (m.day != null) d.setDate(d.getDate() + m.day); await window.roomBridge.memoAdd(m.text, m.pinned === true, m.day == null ? '' : [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')); } catch (e) { out.memoError = String(e.message || e); } }
    return out;
  } catch (e) { out.error = String(e.message || e); return out; }
})()`;

// 크기·밝기 흉내는 그 연결이 살아 있는 동안만 유지되므로, 장면 내내 열어 두는 연결 하나로 설정하고 찍습니다.
async function openSession(port, wsUrl = '') {
  const targets = wsUrl ? [] : await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(wsUrl || targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => { const msg = JSON.parse(e.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
  const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  return { send, close: () => ws.close() };
}

let hovering = false; // hover 단계 뒤에는 마우스를 그 자리에 둬서 찍음
let held = null; // 끌기 도중(step.drag.hold)에 멈춘 마우스 자리
const steps = async (ui, list) => {
  for (const step of list) {
    if (step.click) await ui.click(step.click, step.scope, step.includes);
    else if (step.clickCss) await ui.clickCss(step.clickCss, step.nth || 0);
    else if (step.hover) {
      const at = await ui.read(`(() => { const el = document.querySelectorAll(${JSON.stringify(step.hover)})[${step.nth || 0}]; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 24) }; })()`);
      if (!at) throw new Error('hover 대상이 없어요: ' + step.hover);
      await ui.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
      hovering = true;
    }
    else if (step.fill) await ui.fill(step.fill[0], step.fill[1]);
    else if (step.clickIf) { // 있을 때만 누름(앞 장면이 남긴 창을 닫는 용도)
      const there = await ui.read(`[...document.querySelectorAll(${JSON.stringify(step.scope || 'button')})].some(el => el.getBoundingClientRect().width && [el.innerText.trim(), el.ariaLabel, el.title].some(s => typeof s === 'string' && ${JSON.stringify(h.L(step.clickIf))}.some(c => s.includes(c))))`);
      if (there) await ui.click(step.clickIf, step.scope, true);
    }
    else if (step.drag) { held = await ui.drag(step.drag.from, step.drag.to, { hold: !!step.drag.hold }); }
    else if (step.release) { if (held) await ui.release(held); held = null; }
    else if (step.key) await ui.key(step.key, step.key.length === 1 ? 'Key' + step.key.toUpperCase() : step.key, { Escape: 27, Enter: 13, Tab: 9 }[step.key] || 0);
    else if (step.eval) { const value = await ui.read(step.eval); if (step.print) console.log(step.eval.slice(0, 40), "=>", JSON.stringify(value)); }
    else if (step.has) await ui.has(step.has);
    else if (step.codexConfig) { // 봇 실행 폴더(앱 자료 폴더 안)가 저장소 안이고 그 저장소에 Codex 설정이 있는 상태(서비스 봇 Codex 저장소 설정 확인 창)
      await mkdir(join(h.root, 'main', '.git'), { recursive: true }); await writeFile(join(h.root, 'main', '.git', 'HEAD'), 'ref: refs/heads/main\n');
      await mkdir(join(h.root, 'main', '.codex'), { recursive: true }); await writeFile(join(h.root, 'main', '.codex', 'config.toml'), 'sandbox_mode = "danger-full-access"\n');
    }
    else if (step.gitRepo) shotRepo(join(h.root, 'work', step.gitRepo)); // 변경 사항 창: 그 작업 폴더를 실제 git 저장소로(커밋하지 않은 변경 포함)
    else if (step.gitChanges) { const dir = await ui.read(step.gitChanges); if (typeof dir !== 'string' || !dir.startsWith(h.root)) throw new Error('gitChanges 폴더가 없어요: ' + dir); shotChanges(dir); } // 화면에서 읽은 폴더(작업 공간 worktree)에 같은 변경
    else if (step.serverDown) h.server.close(); // 연결 띠 촬영: 서버를 끊음(그 뒤 장면은 같은 서버를 못 씀, 맨 마지막 장면에서만)
    else if (step.wait) await delay(step.wait);
    else throw new Error('알 수 없는 단계: ' + JSON.stringify(step));
    await delay(SETTLE);
  }
};

try {
  await h.writeFakes({ sessions: !opt.world || opt.world === 'nowait' || opt.world === 'idle' }); // idle 은 nowait 와 같은 뜻(작업 목록은 있고 승인·질문 대기는 없음)
  await h.startServer();
  const world = await buildWorld({ base: h.serverUrl, db: h.server.db, clock, password, log: console.log, empty: opt.world === 'empty' });
  if (opt.world !== 'empty') console.log('설정 견본:', JSON.stringify(seedSettingsExtras({ db: h.server.db })));
  fixSvcRuns(h.server.db); // 앱이 처음 봇 목록을 읽기 전에 실행 기록을 넣음
  // 봇 대화 견본(주인 열쇠로 잠근 요약): 결과를 올릴 곳은 '배포' 가 든 채널
  fixSvcChat(h.server.db, world.meKeys, { seal: sealAtRest, roomId: h.server.db.prepare("SELECT id FROM rooms WHERE title LIKE '%배포%' AND dm_key IS NULL ORDER BY id LIMIT 1").get()?.id ?? null }); // hangul-ok: 견본 채널 이름 찾기
  await h.writeSoloStore(h.server.db.prepare('SELECT id FROM users WHERE email = ?').get(world.me.email).id); // Kiro·Gemini 같은 ACP 작업과 고정·보관 표시
  console.log('견본 자료:', JSON.stringify(world.ids), world.gaps.length ? '넣지 못한 것 ' + world.gaps.length + '건' : '');
  // --env KEY=VAL,KEY=VAL: 앱 프로세스에 더 넘길 환경 값(예: ROOM_FAKE_ASK=hang 지어낸 에이전트가 답하지 않고 기다림)
  const shotHome = realpathSync(h.root);
  // 서비스 봇이 Codex 로 일하려면 봇 전용 Codex 홈에 옮길 로그인 파일(~/.codex/auth.json)이 있어야 해요(지어낸 값, 실제 로그인이 아님)
  await mkdir(join(shotHome, '.codex'), { recursive: true });
  await writeFile(join(shotHome, '.codex', 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { id_token: 'shot', access_token: 'shot', refresh_token: 'shot' } }));
  const extraEnv = { HOME: shotHome, CFFIXED_USER_HOME: shotHome, ROOM_TEST_PICK_FOLDER: shotHome + '/work/real-shop', // HOME 도 촬영 폴더로: 경로가 시안처럼 ~/work/real-shop 으로 줄어 보여요
    ...Object.fromEntries(String(opt.env || '').split(',').filter(Boolean).map((kv) => kv.split('='))) };
  const ui = await h.openClient('main', { fillMode: 'replace', firstLine: true, cdpTimeout: 60000, extraEnv });
  await h.signin(ui, world.me.email, password);
  await h.onboarding(ui);
  const seeded = await ui.read(SEED);
  console.log('화면 자료:', JSON.stringify(seeded));
  if (seeded?.error) throw new Error('견본 자료를 넣지 못했어요: ' + seeded.error);
  fixMemoTimes(h.server.db);
  await delay(1500);
  // 폴더 쓰기 확인 창(작업 폴더를 처음 쓸 때)이 뜨면 허용: 글이 에이전트에 닿아야 대기 상태가 됨
  for (let i = 0; i < 4; i++) {
    const open = await ui.read("Boolean(document.querySelector('[role=dialog] .btn.primary'))");
    if (!open) break;
    await ui.clickCss('[role=dialog] .btn.primary');
    await delay(700);
  }
  await delay(1500);
  await ui.clickCss('.space-switch'); // 견본 워크스페이스로 옮김
  await ui.click('가나다 팀', '.space-menu-name');
  await delay(2500);
  const session = await openSession(ui.port);
  let failed = 0;
  const audit = {};
  // 방 하나의 별도 창(popout)을 열어 그 창 하나만 찍습니다(최소 폭 720). 끝나면 창을 닫아요.
  async function shootPopout(scene) {
    const pages = async () => (await (await fetch(`http://127.0.0.1:${ui.port}/json`)).json()).filter((t) => t.type === 'page');
    const before = new Set((await pages()).map((t) => t.id));
    const roomId = await ui.read(`(async () => ((await window.room.api('GET', '/api/rooms')).rooms || []).find((r) => r.title === ${JSON.stringify(scene.popout)})?.id)()`);
    if (!roomId) throw new Error('방을 찾지 못했어요: ' + scene.popout);
    await ui.read(`window.room.openRoomWindow(${Number(roomId)})`);
    let target = null;
    for (let i = 0; i < 100 && !target; i++) { await delay(200); target = (await pages()).find((t) => !before.has(t.id)); }
    if (!target) throw new Error('별도 창이 열리지 않았어요');
    const pop = await openSession(ui.port, target.webSocketDebuggerUrl);
    try {
      const [width, height] = scene.size || [720, 640];
      await pop.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await pop.send('Emulation.setEmulatedMedia', { features: media(scene) });
      const evalIn = async (expression) => (await pop.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
      for (let i = 0; i < 100 && !(await evalIn("!!document.querySelector('.msg-body, .msg-text, .composer-input, textarea')")); i++) await delay(200);
      await delay(1500 + SETTLE);
      const file = join(resolve(opt.out), `${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}.png`);
      await writeFile(file, Buffer.from((await pop.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
      console.log('저장:', file);
      if (opt.audit && scene.audit !== false) audit[`${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}`] = (await pop.send('Runtime.evaluate', { expression: auditExpr({ lang: opt.lang || 'ko' }), returnByValue: true })).result?.result?.value;
      await evalIn('window.close()').catch(() => {});
    } finally { pop.close(); }
    await delay(600);
  }
  for (const scene of picked) {
    if (scene.popout) { try { await shootPopout(scene); } catch (err) { console.error('장면 실패:', scene.name, String(err.message || err).slice(0, 120)); failed++; } continue; }
    const [width, height] = scene.size || [1176, 744];
    await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scene.scale || 1, mobile: false });
    await session.send('Emulation.setEmulatedMedia', { features: media(scene) });
    await delay(SETTLE);
    try { await steps(ui, scene.steps || []); } catch (err) { console.error('장면 실패:', scene.name, scene.theme, String(err.message || err).slice(0, 120)); failed++; continue; } // 한 장면이 막혀도 나머지는 계속 찍음(끝에 실패 수만큼 종료 코드 1)
    if (!held && !hovering) await ui.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }); // 끌기를 쥔 채 찍는 장면(hold)은 마우스를 그 자리에 둬요 // 마지막으로 누른 자리에 마우스가 남아 줄이 눌린 듯 보이지 않게 구석으로 치움
    await delay(SETTLE);
    const file = join(resolve(opt.out), `${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}.png`);
    // 장면 칸 "clip": "선택자" 면 그 요소 둘레(여백 12px)만 잘라 찍어요. "scale": 2 와 함께 쓰면 부품의 끝선·테두리 겹침을 확대해 봐요.
    const box = scene.clip ? await ui.read(`(() => { const r = document.querySelector(${JSON.stringify(scene.clip)})?.getBoundingClientRect(); return r ? { x: Math.max(0, r.x - 12), y: Math.max(0, r.y - 12), width: r.width + 24, height: r.height + 24 } : null; })()`) : null;
    const shot = await session.send('Page.captureScreenshot', { format: 'png', ...(box ? { clip: { ...box, scale: 1 } } : {}) });
    await writeFile(file, Buffer.from(shot.result.data, 'base64'));
    hovering = false;
    console.log('저장:', file);
    if (opt.audit && scene.audit !== false) audit[`${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}`] = await ui.read(auditExpr({ lang: opt.lang || 'ko' })).catch((e) => ({ error: String(e.message || e) }));
  }
  if (opt.audit) await writeFile(join(resolve(opt.out), 'audit.json'), JSON.stringify({ ...(await readFile(join(resolve(opt.out), 'audit.json'), 'utf8').then(JSON.parse, () => ({}))), ...audit }, null, 1)); // --only 로 일부만 다시 찍으면 앞서 남긴 검사 결과에 합침
  if (failed) process.exitCode = 1;
} finally {
  if (opt.keepOpen) { console.log('창을 열어 둡니다. Ctrl+C 로 끝내세요.'); await new Promise(() => {}); }
  await h.cleanup();
}
