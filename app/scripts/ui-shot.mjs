// 실제 개발용 Electron 창을 임시 서버·임시 프로필에 견본 자료를 넣어 띄우고, 장면 목록대로 눌러 화면을 png 로 저장합니다(AI 는 실행하지 않음).
// macOS 에서 npm run build 뒤에 실행합니다. 새 패키지 없이 Electron 의 CDP(Page.captureScreenshot)만 씁니다.
//   node scripts/ui-shot.mjs --scenes scenes.json --out ./shots [--only home,chat.room] [--keep-open] [--server-options '{"accountDeletionEnabled":true}']
// 장면 파일(JSON 배열):
//   { "name": "home", "size": [1176, 744], "theme": "light" | "dark", "steps": [ ... ] }
// steps 의 한 칸은 아래 중 하나입니다(차례로 실행, 칸마다 settle 만큼 기다림).
//   { "click": "버튼 글자", "scope": "button" }   글자·aria-label·title 이 같은 단추를 실제 마우스로 누름(scope 는 선택자, 기본 button)
//   { "clickCss": ".rail-me" }                     선택자로 찾은 요소를 누름
//   { "fill": ["#선택자", "글자"] }                입력칸에 씀
//   { "key": "Escape" }                            Escape · Enter · Tab 같은 키 하나
//   { "eval": "document.title" }                   화면 안에서 식을 실행
//   { "has": ".room-title" }                       그 요소가 보일 때까지 기다림
//   { "wait": 500 }                                ms 만큼 기다림
// 장면 사이에 상태가 이어지므로, 장면은 앞 장면이 남긴 모양에서 시작해도 되도록 쓰거나 첫 칸에 Escape 를 넣습니다.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness } from './electronHarness.mjs';

const args = process.argv.slice(2);
const opt = { scenes: '', out: '', only: '', keepOpen: false, 'server-options': '' };
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--keep-open') opt.keepOpen = true;
  else if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i];
}
if (!opt.scenes || !opt.out) {
  console.error('사용법: node scripts/ui-shot.mjs --scenes <장면.json> --out <폴더> [--only 이름,이름]');
  process.exit(2);
}
const scenes = JSON.parse(await readFile(resolve(opt.scenes), 'utf8'));
const only = opt.only ? new Set(opt.only.split(',')) : null;
const picked = scenes.filter((scene) => !only || only.has(scene.name));
if (!picked.length) { console.error('찍을 장면이 없어요.'); process.exit(2); }
await mkdir(resolve(opt.out), { recursive: true });

const SETTLE = 450;
const password = randomUUID();
const h = await createHarness({ prefix: 'ohabout-ui-shot-', serverOptions: opt['server-options'] ? JSON.parse(opt['server-options']) : {} }); // 임시 서버 설정(예: 계정 삭제를 켠 서버 화면)

// 견본 자료: 가상 이름과 example.invalid 메일만 씁니다. 화면(렌더러)의 roomBridge.api 로 넣어서 앱이 직접 잠가 보냅니다.
const SEED = `(async () => {
  const api = async (method, path, body) => { const r = await window.roomBridge.api(method, path, body); if (!r.ok) throw new Error(method + ' ' + path + ' ' + (r.error?.message || r.error)); return r.data; };
  const out = {};
  try {
  try { out.space = (await api('POST', '/api/spaces', { name: '가나다 팀' })).space; } catch (e) { out.spaceError = String(e.message || e); } // 회사 관리자가 아니면 새로 못 만들어요(기본 워크스페이스에 만듦)
  const spaceId = out.space?.id;
  const rooms = [['배포 준비', ['이번 주 금요일에 배포해도 될까요?', '태그와 릴리스 노트는 제가 맡을게요']], ['점심방', ['오늘 점심 뭐 드실래요?']], ['디자인 고도화', ['시안 2안 올렸어요. 아이콘 굵기만 봐 주세요']], ['주간 회의', ['오늘 회의는 4시로 옮겨요']]];
  out.rooms = [];
  for (const [title, lines] of rooms) {
    const { room } = await api('POST', '/api/rooms', { title, kind: 'discussion', ai: 'none', ...(spaceId ? { spaceId } : {}) });
    for (const body of lines) await api('POST', '/api/rooms/' + room.id + '/messages', { kind: 'chat', body });
    out.rooms.push(room.id);
  }
  for (const text of ['배포 체크리스트: 태그 → 릴리스 노트 → 공지 순서', '점심 예약: 12시 30분, 4명']) { try { await window.roomBridge.memoAdd(text, false); } catch {} }
  return out;
  } catch (e) { out.error = String(e.message || e); return out; }
})()`;

// 크기·밝기 흉내는 그 연결이 살아 있는 동안만 유지되므로, 장면 내내 열어 두는 연결 하나로 설정하고 찍습니다.
async function openSession(port) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => { const msg = JSON.parse(e.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
  const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  return { send, close: () => ws.close() };
}

const steps = async (ui, list) => {
  for (const step of list) {
    if (step.click) await ui.click(step.click, step.scope);
    else if (step.clickCss) await ui.clickCss(step.clickCss);
    else if (step.fill) await ui.fill(step.fill[0], step.fill[1]);
    else if (step.key) await ui.key(step.key, step.key.length === 1 ? 'Key' + step.key.toUpperCase() : step.key, { Escape: 27, Enter: 13, Tab: 9 }[step.key] || 0);
    else if (step.eval) await ui.read(step.eval);
    else if (step.has) await ui.has(step.has);
    else if (step.wait) await delay(step.wait);
    else throw new Error('알 수 없는 단계: ' + JSON.stringify(step));
    await delay(SETTLE);
  }
};

try {
  await h.writeFakes();
  await h.startServer();
  const ui = await h.openClient('main', { fillMode: 'replace', firstLine: true, cdpTimeout: 60000 });
  await h.signup(ui, 'haneul@example.invalid', '김하늘', password);
  await h.onboarding(ui);
  const seeded = await ui.read(SEED);
  console.log('견본 자료:', JSON.stringify(seeded));
  if (seeded?.error) throw new Error('견본 자료를 넣지 못했어요: ' + seeded.error);
  await delay(1500);
  const session = await openSession(ui.port);
  for (const scene of picked) {
    const [width, height] = scene.size || [1176, 744];
    await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scene.theme === 'dark' ? 'dark' : 'light' }] });
    await delay(SETTLE);
    await steps(ui, scene.steps || []);
    await delay(SETTLE);
    const file = join(resolve(opt.out), `${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}.png`);
    const shot = await session.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(file, Buffer.from(shot.result.data, 'base64'));
    console.log('저장:', file);
  }
} finally {
  if (opt.keepOpen) { console.log('창을 열어 둡니다. Ctrl+C 로 끝내세요.'); await new Promise(() => {}); }
  await h.cleanup();
}
