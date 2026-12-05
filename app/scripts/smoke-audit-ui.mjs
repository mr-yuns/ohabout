// 2026-11-21 전수 점검에서 고친 화면을 실제 개발용 Electron 창에서 눌러 확인합니다(AI 는 실행하지 않음).
// macOS 에서 npm run build 뒤 node scripts/smoke-audit-ui.mjs 로 실행합니다. 임시 로컬 서버와 임시 프로필만 씁니다.
//   - 설정 › AI 의 "작업 흐름에 내 AI 자동 참여"(기본 켜짐)
//   - 내 차례 창이 "불러오는 중"에 머물지 않음
//   - 채널 설정에서 이름을 고친 뒤 Esc 로 닫히지 않음(쓰던 내용 보존), 고치지 않았으면 Esc 로 닫힘
//   - 새 채널 창의 AI 지침에 파일을 붙이면 쓰던 지침 뒤에 이어 붙음
//   - 서버 관리자 지정은 확인 창을 거침(취소하면 그대로)
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createRoomServer } from '../../server/src/server.js';
// 창이 다른 창에 가려지면 Chromium 이 화면 그리기를 멈춰 CDP 마우스 입력이 응답하지 않습니다(시험이 멈춤). 시험 창은 가려져도 계속 그립니다.
const KEEP_DRAWING = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];

const appDir = dirname(dirname(fileURLToPath(import.meta.url)));
const electron = createRequire(import.meta.url)('electron');
const run = promisify(execFile);
const root = await mkdtemp(join(tmpdir(), 'ohabout-audit-ui-'));
const password = randomUUID();
const children = [];
let server;
let serverUrl;
const ok = (text) => console.log('확인 · ' + text);

async function until(check, description, ms = 25000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const result = await check();
      if (result) return result;
    } catch (err) { last = err; }
    await delay(100);
  }
  throw new Error(`화면 확인 시간 초과 — ${description}`, { cause: last });
}

async function openClient(name) {
  const profile = join(root, name);
  await mkdir(profile, { recursive: true });
  const child = spawn(electron, ['.', '--remote-debugging-port=0', ...KEEP_DRAWING], {
    cwd: appDir,
    env: { ...process.env, CFFIXED_USER_HOME: profile, ROOM_USER_DATA: profile, ROOM_SERVER_URL: serverUrl,
      VITE_DEV_URL: '', ROOM_TEST_AUTO: '', ROOM_TEST_QUIT: 'stop', ROOM_FAKE_SESSIONS: join(root, 'sessions.mjs'), ROOM_FAKE_AI: join(root, 'ai.mjs') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  children.push(child);
  let port = '';
  createInterface({ input: child.stderr }).on('line', (line) => {
    const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(line);
    if (match) port = match[1];
  });
  await until(() => { if (child.exitCode !== null) throw new Error('창이 종료됐습니다.'); return port; }, name + ' 창 시작');
  async function cdp(command, ...args) {
    const { stdout } = await run(process.execPath, [join(appDir, 'scripts/cdp.mjs'), port, command, ...args], { timeout: 4000 });
    return JSON.parse(stdout);
  }
  const read = (expr) => cdp('eval', expr);
  const call = (method, params = {}) => cdp('call', method, JSON.stringify(params));
  const css = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
  const button = (text, scope = 'button') => `[...document.querySelectorAll(${JSON.stringify(scope)})].find(el => el.getBoundingClientRect().width && [el.innerText.trim(), el.innerText.trim().split('\\n')[0].trim(), el.ariaLabel, el.title].includes(${JSON.stringify(text)}))`;
  async function click(find, description) {
    await call('Page.bringToFront');
    const point = await until(async () => {
      const hit = await read(`(() => { const el = ${find}; if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return r.width && el.contains(document.elementFromPoint(x,y)) ? {x,y} : false; })()`);
      return Number.isFinite(hit?.x) ? hit : false;
    }, description);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, ...point, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) });
  }
  async function fill(selector, text) {
    await until(async () => {
      await click(css(selector), selector);
      if (!(await read(`document.activeElement === ${css(selector)}`))) return false;
      await call('Input.insertText', { text });
      return (await read(`${css(selector)}.value`)).includes(text);
    }, selector + ' 입력');
  }
  const key = async (k, code, keyCode) => {
    await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: keyCode });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: keyCode });
  };
  return {
    stop: async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await delay(500); } },
    read, call, fill, key, click: (text, scope) => click(button(text, scope), text), clickCss: (selector) => click(css(selector), selector),
    has: (selector) => until(async () => (await read(`!!${css(selector)}?.getBoundingClientRect().width`)) === true, selector),
    gone: (selector) => until(async () => (await read(`!${css(selector)}`)) === true, selector + ' 닫힘'),
    shows: (selector, text) => until(async () => (await read(`[...document.querySelectorAll(${JSON.stringify(selector)})].some(el => el.innerText.includes(${JSON.stringify(text)}))`)) === true, text),
  };
}

async function signup(ui, email, name) {
  await ui.has('#email');
  await ui.click('가입 신청');
  await ui.fill('#name', name);
  await ui.fill('#email', email);
  await ui.fill('#password', password);
  await ui.click('가입 신청하기');
}
async function onboarding(ui) {
  await ui.has('.rail button.rail-me');
  await ui.gone('[role=dialog][aria-label="기본 AI 선택"]');
  const notes = '[role=dialog][aria-label="릴리스 노트"]';
  if (await ui.read(`!!document.querySelector(${JSON.stringify(notes)})`)) await ui.click('닫기', notes + ' .btn.primary');
}

try {
  await writeFile(join(root, 'sessions.mjs'), 'export const api = { listClaude: async()=>[], listCodex: async()=>[], listCodexArchived: async()=>[], claudeElsewhere: async()=>[] };');
  await writeFile(join(root, 'ai.mjs'), 'export async function run() { throw new Error("이 검사는 AI를 실행하지 않습니다."); }');
  server = createRoomServer({ dbPath: join(root, 'test.sqlite'), allowedDomain: 'example.invalid' });
  await new Promise((resolve, reject) => { server.server.once('error', reject); server.server.listen(0, '127.0.0.1', resolve); });
  serverUrl = `http://127.0.0.1:${server.server.address().port}`;
  const admin = await openClient('admin');
  const member = await openClient('member');
  await signup(admin, 'admin@example.invalid', '점검 관리자');
  await onboarding(admin);

  // 1) 설정 › AI: 작업 흐름 자동 참여(기본 켜짐)
  await admin.clickCss('button.rail-me');
  await admin.click('설정', '[role=menuitem]');
  await admin.click('AI', '.settings button');
  await admin.shows('.settings', '작업 흐름에 내 AI 자동 참여');
  const autoJoin = await admin.read(`(() => { const t = [...document.querySelectorAll('.settings [role=switch], .settings input[type=checkbox]')].find(el => (el.ariaLabel || el.closest('label')?.innerText || '').includes('작업 흐름에 내 AI 자동 참여')); return t ? (t.getAttribute('aria-checked') ?? String(t.checked)) : 'missing'; })()`);
  if (autoJoin !== 'true') throw new Error(`자동 참여 스위치가 켜져 있지 않아요: ${autoJoin}`);
  ok('설정 › AI 의 작업 흐름 자동 참여 스위치가 기본으로 켜져 있음');
  await admin.clickCss('.settings [aria-label="닫기"]');

  // 2) 내 차례: 열면 바로 읽어 "불러오는 중"에 머물지 않음
  await admin.click('활동', '.rail button');
  await admin.click('내 차례', '[role=menuitem]');
  await admin.shows('[role=dialog]', '모두 처리했어요');
  ok('내 차례 창이 바로 읽혀 "모두 처리했어요"를 보임');
  await admin.click('닫기', '[role=dialog] button');

  // 3) 새 채널 창: AI 지침을 쓴 뒤 파일을 붙이면 뒤에 이어 붙음
  await admin.click('그룹 채팅 만들기', '.empty-actions button');
  await admin.fill('#room-title', '점검 채널');
  await admin.click('기능 개발', '[role=dialog] [role=radio]');
  await admin.click('설정 더 보기', '[role=dialog] summary');
  await admin.has('#room-guide');
  await admin.fill('#room-guide', '직접 쓴 지침 첫 줄');
  // 사람이 Finder 에서 .md 파일을 지침 칸에 끌어다 놓는 것과 같은 drop 이벤트를 보냅니다.
  await admin.read(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['# 파일로 붙인 기획\\n파일 본문 한 줄'], '기획.md', { type: 'text/markdown' }));
    document.querySelector('#room-guide').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
  await until(async () => (await admin.read(`document.querySelector('#room-guide').value`)).includes('파일 본문 한 줄'), '지침 파일 읽기');
  const guide = await admin.read(`document.querySelector('#room-guide').value`);
  if (!guide.startsWith('직접 쓴 지침 첫 줄') || !guide.includes('파일로 붙인 기획')) throw new Error(`지침이 이어 붙지 않았어요: ${guide}`);
  await admin.shows('[role=dialog]', '기존 지침 뒤에 붙였어요');
  ok('AI 지침에 파일을 붙이면 쓰던 지침 뒤에 이어 붙고 그렇다고 알림');
  await admin.click('만들기', '[role=dialog] button');
  await admin.shows('.room-title', '점검 채널');
  await admin.click('나중에', '[role=dialog][aria-label="AI 시작"] button');

  // 4) 채널 설정: 고친 뒤 Esc 로 닫히지 않음, 고치지 않았으면 Esc 로 닫힘
  await admin.click('더 보기', '.room-header button');
  await admin.click('채팅 설정', '[role=menuitem]');
  await admin.has('#rs-title');
  await admin.key('Escape', 'Escape', 27);
  await admin.gone('#rs-title');
  ok('고치지 않은 채널 설정은 Esc 로 닫힘');
  await admin.click('더 보기', '.room-header button');
  await admin.click('채팅 설정', '[role=menuitem]');
  await admin.fill('#rs-title', ' 바꿈');
  await admin.key('Escape', 'Escape', 27);
  await delay(400);
  if (!(await admin.read(`!!document.querySelector('#rs-title')`))) throw new Error('고친 채널 설정이 Esc 로 닫혔어요.');
  ok('이름을 고친 채널 설정은 Esc 로 닫히지 않음(쓰던 내용 보존)');
  await admin.click('취소', '[role=dialog] button');
  await admin.gone('#rs-title');

  // 5) 서버 관리자 지정은 확인 창을 거침
  await signup(member, 'member@example.invalid', '점검 팀원');
  await member.shows('h1', '승인을 기다리고');
  await admin.clickCss('button.rail-me');
  await admin.click('설정', '[role=menuitem]');
  await admin.clickCss('.settings .set-tab:has(.badge.accent)');
  await admin.click('승인', '.user-list button');
  await admin.shows('.modal.confirm', '가입을 승인할까요?');
  await admin.click('승인', '.modal.confirm button');
  await admin.click('관리자로', '.user-list button');
  await admin.shows('.modal.confirm, [role=dialog]', '서버 관리자로 정할까요');
  await admin.click('취소', '.modal.confirm button'); // 앱 안 확인 창은 [취소] [동작]
  await delay(300);
  if (await admin.read(`[...document.querySelectorAll('.user-list button')].some(b => b.innerText.trim() === '관리자 해제')`)) throw new Error('확인 창에서 거절했는데 관리자가 됐어요.');
  ok('서버 관리자 지정은 확인 창을 거치고, 거절하면 그대로임');
  console.log('통과 · 전수 점검 화면 수정 5가지');
} finally {
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  await delay(500);
  await server?.close();
  await rm(root, { recursive: true, force: true });
}
