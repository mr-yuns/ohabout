// 메뉴 단축키(⌘K 찾기 · ⌘, 설정 · ⌘⇧H 에이전트 · ⌘⇧B 서비스 봇)를 실제 키 입력으로 눌러 봅니다(AI 는 실행하지 않음).
// macOS 에서 npm run build 뒤 node scripts/smoke-shortcuts.mjs 로 실행합니다. 임시 로컬 서버와 임시 프로필만 쓰고,
// 키 입력은 시스템 이벤트(osascript)로 보내 Electron 응용 메뉴의 단축키가 실제로 일하는지 봅니다(손쉬운 사용 권한이 필요).
// 터미널(또는 실행한 앱)에 시스템 설정 › 개인정보 보호 및 보안 › 손쉬운 사용 권한이 없는 Mac 에서는 키 입력이 막혀 실패해요(앱 결함 아님). 권한 있는 Mac 에서만 돌려요.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createHarness, until } from './electronHarness.mjs';

const run = promisify(execFile);
const h = await createHarness({ prefix: 'ohabout-shortcuts-' });
const password = randomUUID();
const ok = (text) => console.log('확인 · ' + text);

// key: 글쇠 하나, using: 함께 누르는 글쇠(osascript 이름)
const press = async (ui, key, using) => {
  await ui.call('Page.bringToFront');
  const pid = h.children.at(-1).pid; // 점검 창을 맨 앞으로 올려야 글쇠가 그 창 메뉴로 가요
  const front = async () => (await run('osascript', ['-e', 'tell application "System Events" to get unix id of first process whose frontmost is true'])).stdout.trim();
  await run('osascript', ['-e', `tell application "System Events"
    set frontmost of (first process whose unix id is ${pid}) to true
    delay 0.3
    keystroke "${key}" using {${using.join(', ')}}
  end tell`]);
  if ((await front()) !== String(pid)) throw new Error('점검 창이 맨 앞에 있지 않아 글쇠가 다른 앱으로 갔을 수 있어요.');
};

// 손쉬운 사용 권한이 없으면 글쇠를 보내지 못해요: 먼저 알려 줍니다.
try { await run('osascript', ['-e', 'tell application "System Events" to get name of first process']); } catch {
  console.error('System Events 를 쓸 수 없어요. 시스템 설정 › 개인정보 보호 및 보안 › 손쉬운 사용에서 터미널(실행한 앱)을 켜 주세요.');
  process.exit(2);
}

try {
  await h.writeFakes();
  await h.startServer();
  const admin = await h.openClient('admin', { fillMode: 'append', firstLine: true });
  await h.signup(admin, 'admin@example.invalid', '단축키 점검', password);
  await h.onboarding(admin);

  // 위 막대 입력창 칸의 자리를 기억해 두고, ⌘K 로 열면 같은 왼쪽·위에서 펼쳐지는지 봅니다.
  const cell = await admin.read(`(() => { const r = document.querySelector('.tb-cmd').getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top) }; })()`);
  await press(admin, 'k', ['command down']);
  await admin.has('[role=dialog][aria-label="검색"]');
  await new Promise((r) => setTimeout(r, 700)); // 펼치는 움직임이 끝난 뒤에 잼
  const box = await admin.read(`(() => { const r = document.querySelector('.palette').getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top) }; })()`);
  if (Math.abs(box.left - cell.left) > 1 || Math.abs(box.top - cell.top) > 1) throw new Error(`찾기 창 자리가 입력창 칸과 달라요: ${JSON.stringify(box)} ≠ ${JSON.stringify(cell)}`);
  ok('⌘K → 찾기 창이 입력창 칸의 왼쪽·위(±1px)에서 열림');
  await press(admin, 'k', ['command down']);
  await admin.gone('.palette');
  ok('⌘K 를 한 번 더 누르면 닫힘');

  await press(admin, ',', ['command down']);
  await admin.has('.settings');
  ok('⌘, → 설정이 열림');
  await admin.click('앱으로 돌아가기', '.settings button');
  await admin.gone('.settings');

  await press(admin, 'h', ['command down', 'shift down']);
  await until(async () => (await admin.read(`document.querySelector('.rail button[aria-current="page"]')?.getAttribute('aria-label') || ''`)).includes('에이전트'), '⌘⇧H 에이전트 목록');
  ok('⌘⇧H → 에이전트 목록으로 바뀜');
  await press(admin, 'b', ['command down', 'shift down']);
  await delay0();
  const stayed = await admin.read(`document.querySelector('.rail button[aria-current="page"]')?.getAttribute('aria-label') || ''`);
  if (!stayed.includes('에이전트')) throw new Error(`⌘⇧B 로 화면이 바뀌었어요: ${stayed}`);
  ok('⌘⇧B → 서비스 봇을 끈 계정이라 화면이 그대로(에이전트 목록)');

  // ⌘⇧N: 작업 맡기기(에이전트 책상으로), ⌘⇧L: 밝게·어둡게
  await press(admin, 'n', ['command down', 'shift down']);
  await until(async () => (await admin.read(`document.querySelector('.rail button[aria-current="page"]')?.getAttribute('aria-label') || ''`)).includes('에이전트'), '⌘⇧N 에이전트 책상');
  ok('⌘⇧N → 작업 맡기기(에이전트 책상)가 열림');
  const dark0 = await admin.read(`matchMedia('(prefers-color-scheme: dark)').matches`);
  await press(admin, 'l', ['command down', 'shift down']);
  await until(async () => (await admin.read(`matchMedia('(prefers-color-scheme: dark)').matches`)) !== dark0, '⌘⇧L 밝기 바뀜');
  ok('⌘⇧L → 밝게·어둡게가 바뀜');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await h.cleanup();
}
function delay0() { return new Promise((r) => setTimeout(r, 500)); }
