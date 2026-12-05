// macOS에서 npm run build 후 node scripts/smoke-membership.mjs로 실행한다.
// 두 개발용 Electron 창과 임시 로컬 서버에서 가입 승인과 초대한 팀원의 원문 수신을 확인한다.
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
const root = await mkdtemp(join(tmpdir(), 'ohabout-membership-'));
let server;
let serverUrl;

async function startServer(port = 0) {
  server = createRoomServer({ dbPath: join(root, 'test.sqlite'), allowedDomain: 'example.invalid' });
  await new Promise((resolve, reject) => {
    server.server.once('error', reject);
    server.server.listen(port, '127.0.0.1', resolve);
  });
  serverUrl = `http://127.0.0.1:${server.server.address().port}`;
}

async function stopClient(child) {
  if (child.exitCode !== null || child.signalCode) return;
  const closed = new Promise((resolve) => child.once('close', resolve));
  child.kill('SIGTERM');
  const stop = setTimeout(() => child.kill('SIGKILL'), 3000);
  try { await closed; } finally { clearTimeout(stop); }
}
const children = [];
const password = randomUUID();
const channel = '협업 점검';
const message = '승인된 팀원이 읽을 수 있는 합성 메시지';

async function until(check, description) {
  const end = Date.now() + 25000;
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
  let launchError;
  child.on('error', (err) => { launchError = err; });
  createInterface({ input: child.stderr }).on('line', (line) => {
    const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(line);
    if (match) port = match[1];
  });
  await until(() => {
    if (launchError || child.exitCode !== null || child.signalCode) throw launchError || new Error('창이 종료됐습니다.');
    return port;
  }, name + ' 창 시작');

  async function cdp(command, ...args) {
    const { stdout } = await run(process.execPath, [join(appDir, 'scripts/cdp.mjs'), port, command, ...args], { timeout: 4000 });
    const result = JSON.parse(stdout);
    if (command === 'call' && result?.code < 0) throw new Error(result.message);
    return result;
  }
  const read = (expr) => cdp('eval', expr);
  const call = (method, params = {}) => cdp('call', method, JSON.stringify(params));
  const css = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
  const button = (text, scope = 'button') => `[...document.querySelectorAll(${JSON.stringify(scope)})].find(el => el.getBoundingClientRect().width && [el.innerText.trim(), el.ariaLabel, el.title].includes(${JSON.stringify(text)}))`;
  // 모달·메뉴가 겹칠 때는 가려진 뒷단추를 누르지 않는다.
  async function click(find, description) {
    await call('Page.bringToFront');
    const point = await until(async () => {
      const hit = await read(`(() => {
      const el = ${find};
      if (!el || el.disabled) return false;
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return r.width && el.contains(document.elementFromPoint(x,y)) ? {x,y} : false;
      })()`);
      return Number.isFinite(hit?.x) && Number.isFinite(hit?.y) ? hit : false;
    }, description).catch(async error => {
      const modal = await read('Array.from(document.querySelectorAll("[role=dialog]")).map(el => el.ariaLabel || el.querySelector("h2")?.textContent).filter(Boolean).join(", ")');
      if (modal) error.message += ' (열린 창: ' + modal + ')';
      throw error;
    });
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await call('Input.dispatchMouseEvent', { type, ...point, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) });
    }
  }
  async function fill(selector, text) {
    await until(async () => {
      await click(css(selector), selector);
      if (!(await read(`document.activeElement === ${css(selector)}`))) return false;
      if (await read(`Boolean(${css(selector)}.value)`)) {
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 4, commands: ['selectAll'] });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4 });
      }
      await call('Input.insertText', { text });
      return (await read(`${css(selector)}.value`)) === text;
    }, selector + ' 입력');
  }
  return {
    stop: () => stopClient(child), read, fill, click: (text, scope) => click(button(text, scope), text),
    clickCss: (selector) => click(css(selector), selector),
    clickInRow: (selector, value) => click(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.innerText.includes(${JSON.stringify(value)}))?.querySelector('button:not(:disabled)')`, '번호가 일치한 메시지 보기 요청'),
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
  await ui.click('AI 없이 시작', '[role=dialog] button');
  // 고른 값이 저장되어야 창이 닫힘. 닫히기 전에 다음 단계(관리자의 재설정 등)로 로그인이 끝나면 고른 값이 남지 않아 다음 로그인 때 다시 물음
  await ui.gone('[role=dialog][aria-label="기본 AI 선택"]');
  await ui.has('.side-action');
  const releaseNotes = '[role=dialog][aria-label="릴리스 노트"]';
  if (await ui.read(`!!document.querySelector(${JSON.stringify(releaseNotes)})`)) {
    await ui.click('닫기', releaseNotes + ' .btn.primary');
  }
}

async function signInMember(ui, memberPassword) {
  await ui.has('#email');
  await ui.fill('#email', 'member@example.invalid');
  await ui.fill('#password', memberPassword);
  await ui.click('로그인', 'form button');
}

// 관리자 화면과 팀원 창에서 같은 계정의 상태 변화를 각각 확인합니다.
async function checkAccountRecovery(admin, member) {
  await admin.click('비밀번호 재설정', '.user-list button');
  await admin.click('재설정', '[role=dialog] .btn.danger-solid'); // 앱 안 확인 창은 [취소] [동작], 되돌리기 어려운 동작은 빨간 단추
  await admin.has('.temp-pw code');
  const temporary = await admin.read('document.querySelector(".temp-pw code").textContent');
  await admin.click('전달했어요');
  await signInMember(member, temporary);
  const chosen = randomUUID();
  await member.fill('#new-pw', chosen);
  await member.fill('#new-pw2', chosen + 'x');
  await member.click('비밀번호 바꾸고 로그인');
  await member.shows('[role=alert]', '서로 달라요');
  await member.fill('#new-pw2', chosen);
  await member.click('비밀번호 바꾸고 로그인');
  await member.shows('.profile-name', '점검 팀원');
  await admin.click('사용 중지', '.user-list button');
  await admin.click('중지', '[role=dialog] .btn.danger-solid');
  await signInMember(member, chosen);
  await member.shows('[role=alert]', '중지');
  await admin.click('다시 사용', '.user-list button');
  await signInMember(member, chosen);
  await member.shows('.profile-name', '점검 팀원');
}

try {
  await writeFile(join(root, 'sessions.mjs'), 'export const api = { listClaude: async()=>[], listCodex: async()=>[], listCodexArchived: async()=>[], claudeElsewhere: async()=>[] };');
  await writeFile(join(root, 'ai.mjs'), 'export async function run() { throw new Error("이 검사는 AI를 실행하지 않습니다."); }');
  await startServer();
  const port = server.server.address().port;
  const admin = await openClient('admin');
  const member = await openClient('member');
  await signup(admin, 'admin@example.invalid', '점검 관리자');
  await onboarding(admin);
  await signup(member, 'member@example.invalid', '점검 팀원');
  await member.shows('h1', '승인을 기다리고');
  await admin.clickCss('.pending-row:has(.badge.accent)');
  await admin.click('승인', '.user-list button');
  await onboarding(member);
  await checkAccountRecovery(admin, member);
  await member.clickCss('button.profile');
  await member.click('프로필', '[role=menuitem]');
  await member.click('보안', '.settings button'); // 본인 확인 번호는 계정 탭 맨 아래 접힌 '보안' 안에 있음
  await member.has('.print-masked span');
  const fingerprint = await member.read('document.querySelector(".print-masked span").textContent.trim()');
  await admin.click('계정', '.settings button');
  await admin.shows('.settings .user-row', fingerprint);
  if (!/^\d{5}( \d{5}){5}$/.test(fingerprint)) throw new Error('팀원의 본인 확인 번호를 읽지 못했어요.');
  // 팀원이 다시 접속하면 '바뀐 열쇠 확인' 줄이 '공간 열쇠 요청' 줄로 바뀌어 새로 그려집니다. 누르는 순간 줄이 바뀌면 눌림이 닿지 않으므로
  // 확인 창이 뜰 때까지 다시 누릅니다(사람도 다시 누름). 이미 떠 있는 창은 같은 줄을 다시 눌러도 하나만 뜹니다.
  const askShown = `!!document.querySelector('.modal.confirm[aria-label*="점검 팀원"]')`;
  await until(async () => {
    if (await admin.read(askShown)) return true;
    await admin.clickInRow('.settings .user-row', fingerprint);
    for (let i = 0; i < 15 && !(await admin.read(askShown)); i++) await delay(100);
    return admin.read(askShown);
  }, '구성원 확인 창');
  // 승인하는 사이 같은 사람의 요청이 바뀌면(바뀐 열쇠 확인 → 공간 대화 보기) 이어서 뜬 창도 승인합니다. 남은 창이 없을 때까지.
  await until(async () => {
    if (await admin.read(askShown)) {
      await admin.click('승인', '.modal.confirm[aria-label*="점검 팀원"] button').catch(() => {}); // 실제 마우스 입력(앱은 사람이 누른 승인만 받음)
      await delay(700);
      return false;
    }
    await delay(900);
    return !(await admin.read(askShown));
  }, '구성원 확인 창 모두 승인');
  await member.clickCss('.settings [aria-label="닫기"]');
  await admin.clickCss('.settings [aria-label="닫기"]');
  await admin.click('새 채널 만들기');
  await admin.fill('#room-title', channel);
  await admin.click('만들기', '[role=dialog] button');
  await admin.shows('.room-title', channel);
  await admin.clickCss('.room-list .room-more');
  await admin.click('사람 초대', '[role=menuitem]');
  await admin.fill('[role=dialog] .user-search input', 'member@example.invalid');
  await admin.click('초대', '[role=dialog] button');
  await admin.shows('[role=dialog]', '초대했어요');
  await admin.clickCss('[role=dialog] [aria-label="닫기"]');
  await member.click(channel, '.room-row');
  // 팀원의 열쇠가 바뀐 뒤라 새 채널의 대화를 건넬 때 관리자에게 다시 물을 수 있습니다(보안상 의도된 동작). 뜨면 승인합니다.
  const approveAsks = async () => {
    for (let i = 0; i < 10 && await admin.read(askShown); i++) {
      await admin.click('승인', '.modal.confirm[aria-label*="점검 팀원"] button').catch(() => {});
      await delay(500);
    }
  };
  await approveAsks();
  await admin.fill('textarea[aria-label="메시지"]', message);
  await admin.clickCss('button.send.ready');
  await until(async () => {
    await approveAsks();
    return member.read(`[...document.querySelectorAll('.msg')].some((el) => el.innerText.includes(${JSON.stringify(message)}))`);
  }, message);
  await server.close();
  server = null;
  await admin.click('지금 다시 연결');
  await member.stop();
  const offline = await openClient('member');
  await offline.shows('h1', '서버에 연결하고 있어요');
  await offline.click('서버 주소 변경');
  await offline.click('취소', '[role=dialog] button');
  await offline.click('지금 다시 시도');
  await startServer(port);
  await offline.has('.room-row');
  await offline.click(channel, '.room-row');
  await offline.shows('.msg', message);
  await offline.stop();
  await server.close();
  server = null;
  const switcher = await openClient('member');
  await switcher.click('다른 계정으로 로그인');
  await switcher.has('#email');
  await startServer(port);
  await switcher.fill('#email', 'admin@example.invalid');
  await switcher.fill('#password', password);
  await switcher.click('로그인');
  await switcher.shows('.profile-name', '점검 관리자');
  console.log('가입 승인, 비밀번호 재설정, 사용 중지·복구, 초대, 원문 수신, 재연결, 저장된 로그인 복구 및 다른 계정 전환 확인');
} finally {
  await Promise.all(children.map(stopClient));
  await server?.close();
  await rm(root, { recursive: true, force: true });
}
