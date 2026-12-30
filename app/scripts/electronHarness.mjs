// 개발용 Electron 창을 임시 서버·임시 프로필로 띄워 CDP 로 조작하는 공통 부분.
// smoke-*.mjs 와 ui-shot.mjs 가 함께 씁니다. macOS 에서 npm run build 뒤에 쓸 수 있습니다.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createRoomServer } from '../../server/src/server.js';
import { createHash } from 'node:crypto';
import { NOW, SESSIONS, claudeTranscript, codexTurns } from './shotWorld.mjs';
import { kiroRows } from './shotParts.mjs';
import { normSessionId } from '../electron/soloScope.mjs';
import { pathToFileURL } from 'node:url';
import { labeler } from './shotLang.mjs';
import { createI18n } from '../core/i18n/index.mjs';

// 창이 다른 창에 가려지면 Chromium 이 화면 그리기를 멈춰 CDP 마우스 입력이 응답하지 않습니다(시험이 멈춤). 시험 창은 가려져도 계속 그립니다.
const KEEP_DRAWING = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];

export const appDir = dirname(dirname(fileURLToPath(import.meta.url)));
const run = promisify(execFile);

export async function until(check, description, ms = Number(process.env.SHOT_WAIT_MS) || 25000) { // SHOT_WAIT_MS: 못 찾는 단추를 기다리는 시간(장면 고칠 때 짧게)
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

// 창이 띄운 프로세스 전부(창 그룹 + 앱이 따로 띄운 AI CLI·MCP 그룹)를 끝냅니다. ownGroup 창은 그룹째 끝내고,
// 끄기 전에 자손 목록을 받아 두어 창이 먼저 끝나도 남은 자손을 찾아 끝냅니다. 끝낸 pid 목록을 돌려줍니다(시험이 남은 것을 확인).
function descendants(pid) {
  let rows = [];
  try { rows = execFileSync('/bin/ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)); } catch { return []; }
  const out = [];
  const walk = (p) => { for (const [c, pp] of rows) if (pp === p && !out.includes(c)) { out.push(c); walk(c); } };
  walk(pid);
  return out;
}
const signal = (pid, sig) => { try { process.kill(pid, sig); return true; } catch { return false; } };
const alive = (pid) => signal(pid, 0);
export async function stopClient(child) {
  if (!child.pid) return [];
  const kids = descendants(child.pid);
  const group = (sig) => signal(-child.pid, sig) || signal(child.pid, sig);
  if (child.exitCode === null && !child.signalCode) {
    const closed = new Promise((resolve) => child.once('close', resolve));
    group('SIGTERM');
    const stop = setTimeout(() => group('SIGKILL'), 3000);
    try { await closed; } finally { clearTimeout(stop); }
  }
  // 창이 끝난 뒤 남은 것: 같은 그룹(끝난 창의 pid 로는 다시 보내지 않음), 그리고 따로 그룹을 만든 자손(앱의 AI 실행은 detached)
  signal(-child.pid, 'SIGKILL');
  for (const k of kids) if (alive(k)) signal(k, 'SIGTERM');
  for (let i = 0; i < 20 && kids.some(alive); i++) await delay(100);
  for (const k of kids) if (alive(k)) signal(k, 'SIGKILL');
  return [child.pid, ...kids];
}

// prefix: 임시 폴더 이름. allowedDomain: 서버가 받는 메일 도메인. serverOptions: 임시 서버에 더 넘길 설정(예: publicEmailDomains 로 그 도메인을 회사가 없는 공개 메일로 다룸).
// root: 정한 폴더를 그대로 씀(이어 달리기에서 같은 서버 db·프로필을 다시 열 때). 없으면 임시 폴더를 새로 만듦.
export async function createHarness({ prefix, root: fixedRoot = '', allowedDomain = 'example.invalid', serverOptions = {}, lang = 'ko' }) {
  const electron = createRequire(import.meta.url)('electron');
  const root = fixedRoot ? (await mkdir(fixedRoot, { recursive: true }), fixedRoot) : await mkdtemp(join(tmpdir(), prefix));
  const h = { root, server: null, serverUrl: '', children: [], lang };
  const L = labeler(lang); // 단추 글자 지정(한국어 글자는 en 에서 같은 키의 영어 글로)
  h.L = L;
  // 속성 값이 그 글(들)과 같은 [role=dialog] 선택자(언어와 무관하게 창을 가리킴)
  h.dialog = (label) => L(label).map((x) => `[role=dialog][aria-label=${JSON.stringify(x)}]`).join(', ');

  h.writeFakes = async ({ sessions = true } = {}) => {
    // 촬영용 지어낸 세션(shotWorld.mjs SESSIONS): Claude·Codex 목록에 나눠 넣어 에이전트 목록이 비지 않게 함(시각은 기준 날짜 NOW 에서 거꾸로)
    // 작업 폴더는 실제로 있어야 글을 보낼 수 있어서 임시 폴더 아래에 같은 이름으로 만듦(화면에는 폴더 이름만 보임)
    // cwd '~' 는 홈 폴더(촬영 홈 = root), '/Volumes/…' 는 없는 디스크(잠긴 폴더)로 둠. 그 밖에는 root/work/<이름> 을 만듦
    const folderOf = (cwd) => (cwd === '~' ? root : cwd.startsWith('/Volumes/') ? cwd : join(root, 'work', cwd.split('/').pop()));
    const list = (sessions ? SESSIONS : []).map((x) => ({ ...x, cwd: folderOf(x.cwd) }));
    for (const x of list) {
      if (x.cwd.startsWith('/Volumes/')) continue;
      await mkdir(x.cwd, { recursive: true });
      // 작업 화면 머리 줄의 가지 이름(.git/HEAD 만 읽음): real-shop 은 fix/cart-total, 그 밖은 main
      if (x.cwd !== root) { await mkdir(join(x.cwd, '.git'), { recursive: true }); await writeFile(join(x.cwd, '.git', 'HEAD'), `ref: refs/heads/${x.cwd.endsWith('/real-shop') ? 'fix/cart-total' : 'main'}\n`); }
    }
    const ids = { claude: 0, codex: 0 };
    const idOf = (x) => (x.ai === 'claude' ? `00000000-0000-4000-8000-0000000001${String(++ids.claude).padStart(2, '0')}` : `00000000-0000-4000-8000-0000000002${String(++ids.codex).padStart(2, '0')}`);
    for (const x of list) if (x.ai === 'claude' || x.ai === 'codex') x.id = x.fixedId || idOf(x);
    const live = (x) => !x.arch;
    const claude = list.filter((x) => x.ai === 'claude').map((x) => ({ sessionId: x.id, summary: x.title, cwd: x.cwd, lastModified: NOW - x.ago * 60e3 }));
    const codex = list.filter((x) => x.ai === 'codex' && live(x)).map((x) => ({ id: x.id, name: x.title, cwd: x.cwd, updatedAt: Math.floor((NOW - x.ago * 60e3) / 1000) }));
    const codexArch = list.filter((x) => x.ai === 'codex' && x.arch).map((x) => ({ id: x.id, name: x.title, cwd: x.cwd, updatedAt: Math.floor((NOW - x.ago * 60e3) / 1000) }));
    // ACP 에이전트(Kiro·Gemini·Cursor·Grok·Antigravity …)의 작업은 ohabout 이 아는 것(solo 저장 파일)에서 만든 줄이라 writeSoloStore 가 씀
    h.shotSessions = list;
    const claudeMsgs = Object.fromEntries(list.filter((x) => x.ai === 'claude').map((x) => [x.id, claudeTranscript(x, x.id)]));
    const codexTurnsBy = Object.fromEntries(list.filter((x) => x.ai === 'codex').map((x) => [x.id, codexTurns(x)]));
    await writeFile(join(root, 'sessions.mjs'), `const claude = ${JSON.stringify(claude)}; const codex = ${JSON.stringify(codex)}; const codexArch = ${JSON.stringify(codexArch)}; const msgs = ${JSON.stringify(claudeMsgs)}; const turns = ${JSON.stringify(codexTurnsBy)};
export const api = { listClaude: async()=>claude, listCodex: async()=>codex, listCodexArchived: async()=>codexArch, claudeElsewhere: async()=>[],
  claudeInfo: async(id)=>claude.find((c)=>c.sessionId===id)||null, claudeMessages: async(id)=>msgs[id]||[],
  codexThread: async(id)=>[...codex, ...codexArch].find((c)=>c.id===id)||null, codexTurns: async(id)=>({ turns: turns[id]||[], cursor: null }), codexAllTurns: async(id)=>turns[id]||[] };`);
    // 지어낸 에이전트: 글에 [승인]·[질문]이 있으면 그 요청을 띄우고 답할 때까지(또는 멈출 때까지) 기다려요(홈의 "답을 기다리는 작업" 촬영용). 그 밖에는 실행하지 않음.
    await writeFile(join(root, 'ai.mjs'), `export async function run(o) {
  const p = String(o.prompt || '');
  const hold = (ask) => new Promise((resolve) => { const done = () => resolve({ text: '', sessionId: o.sessionId, threadId: o.threadId }); ask().then(done, done); o.signal?.addEventListener?.('abort', done); });
  if (p.includes('\u2064')) return hold(async () => { (await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'shotParts.mjs')).href)})).workLive(o.onPart, o.onProgress); await new Promise((r) => o.signal?.addEventListener?.('abort', r)); });
  // 채널 작업 공간 촬영용: 끝나는 차례 하나(생각·도구·중간 글·고친 파일 뒤 답 글). 끝나면 기록 줄이 되어 보기 방식대로 그려져요.
  if (p.includes('\u2065')) return { text: await (await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'shotParts.mjs')).href)})).deployLive(o.onPart), sessionId: o.sessionId || 'shot-ws-1', threadId: o.threadId || 'shot-ws-1' };
  // 일하는 중 지금 보내기 통로: Claude 열린 세션·Codex 보통 차례처럼 승인을 기다리는 동안에도 받아요(실행부 onSteer). ACP 는 실행부가 주지 않아 o.onSteer 가 없어요.
  const steerable = (plan = false) => (p.includes('[통로 없음]') ? undefined : o.onSteer?.({ send: async () => true, ...(plan ? { plan: true } : {}) })); // [통로 없음]: ACP·Codex 검토·압축처럼 받지 못하는 실행
  if (p.includes('\u2063')) return hold(async () => { steerable(); (await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'shotParts.mjs')).href)})).cartLive(o.onPart, o.cwd || ''); return o.askApproval({ ai: 'claude', tool: 'Bash', input: { command: 'npm test -- cart', description: '시험 실행' }, rule: { label: '‘npm test’로 시작하는 명령', raw: 'Bash(npm test:*)', dests: ['session', 'localSettings', 'userSettings'], dest: 'session' }, onRule() {}, signal: o.signal }); });
  // 승인 여러 건(입력칸 위 승인 칸의 "1/3" 촬영용): 한 차례에 세 요청이 동시에 기다려요.
  if (p.includes('[승인 3건]')) return hold(() => (steerable(), Promise.all([
    o.askApproval({ ai: o.ai || 'claude', tool: 'Bash', input: { command: 'npm test -- csv', description: '시험 실행' }, signal: o.signal }),
    o.askApproval({ ai: o.ai || 'claude', tool: 'Bash', input: { command: 'rm -rf dist && npm run build', description: '빌드 다시 하기' }, signal: o.signal }),
    o.askApproval({ ai: o.ai || 'claude', tool: 'Bash', input: { command: 'git commit -am "export csv"' }, signal: o.signal }),
  ])));
  // 스스로 이어 답한 차례(빈 말 + attach, 설계 agent-activity 단계 A 촬영의 [작업판 이어] 뒤): shotParts.mjs visAuto
  if (!p && o.attach) return (await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'shotParts.mjs')).href)})).visAuto(o);
  // 에이전트 진행 표시 촬영(설계 agent-visibility): 작업판·한도 기다림·이어 가기(shotParts.mjs visRun)
  if (p.includes('[작업판') || p.includes('[한도]') || p.startsWith('사용 한도가 풀렸습니다')) return (await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'shotParts.mjs')).href)})).visRun(o, p);
  // Codex 계획 승인 카드(일하는 중 보낸 말은 계획에 고칠 점): 계획 카드가 떠 있는 동안 통로는 plan
  if (p.includes('[계획 카드]')) return hold(() => { steerable(true); return o.askApproval({ ai: 'codex', tool: '계획', kind: 'plan', detail: '1. cart.js 의 total 을 수량 기준으로 고치기\\n2. 시험 돌리기', noRemember: true, planChoices: [['plan-default', '매번 묻기', ''], ['plan-acceptEdits', '알아서 판단', '']], signal: o.signal }); });
  // 서비스 봇 대화 안 확인 카드 촬영용: 분명한 바깥 쓰기(병합)라 승인 방식과 상관없이 주인에게 와요(serviceBots/extGuard.mjs)
  //   답한 뒤 몇 초 더 일하다 끝나요(답한 줄이 대화에 남은 모습을 찍을 수 있게)
  if (p.includes('[병합 승인]')) {
    const answer = await o.askApproval({ ai: o.ai || 'claude', tool: 'Bash', input: { command: 'gh pr merge 812 --squash' }, reason: '리뷰 승인이 끝났어요. 바로 병합해도 안전해요.', signal: o.signal }).catch(() => 'deny'); // reason: 에이전트가 적은 까닭(확인 카드가 따로 보임)
    await new Promise((r) => { const t = setTimeout(r, 8000); o.signal?.addEventListener?.('abort', () => { clearTimeout(t); r(); }); });
    return { text: answer === 'deny' ? 'PR #812 는 병합하지 않았어요.' : 'PR #812 를 병합했어요.', sessionId: o.sessionId, threadId: o.threadId };
  }
  if (p.includes('[승인]')) return hold(() => (steerable(), o.askApproval({ ai: o.ai || 'claude', tool: 'Bash', input: { command: 'npm test -- payment' }, signal: o.signal })));
  if (p.includes('[질문]') && o.askUser) return hold(() => o.askUser([{ id: 'q1', question: '어느 폴더로 옮길까요?', header: '위치', multiSelect: false, options: [{ label: 'src', description: '' }, { label: 'lib', description: '' }] }], o.signal));
  // AI에게 묻기(askRun.mjs): 지침에 '발췌'가 있는 도구 없는 한 번 실행이면 정해진 답과 근거 표시([번호])를 돌려줘요. ROOM_FAKE_ASK=hang 은 멈출 때까지 기다리고, fail 은 실패해요.
  if (String(o.system || '').includes('발췌')) {
    const mode = process.env.ROOM_FAKE_ASK || 'answer';
    if (mode === 'fail') throw new Error('연결이 끊겼어요');
    if (mode === 'hang') return new Promise((resolve) => { o.signal?.addEventListener?.('abort', () => resolve({ text: '' })); });
    // 앱 사용법 질문: 넘긴 사용 안내에 서비스 봇 만들기 항목이 있으면 그 항목([G번호])을 가리켜 답해요.
    const g = /\\[G(\\d+)\\] 서비스 봇 만들기/.exec(p);
    if (g) return { text: \`서비스 봇은 왼쪽 막대의 [서비스 봇](⌘⇧B)에서 목록 위 + 를 눌러 만들어요. [G\${g[1]}]\\n- 이름·핸들·한 문장 목적·실행할 플랫폼을 정해요. [G\${g[1]}]\\n- 예: 봇과 대화하며 "매일 아침 9시에 어제 머지된 PR을 #개발 채널에 정리해줘"라고 말해요.\` };
    return { text: '이번 주 배포는 금요일 오후 4시로 잡혀 있어요. 아직 정해야 할 것은 두 가지예요. [1]\\n- 롤백 담당은 박서준 님으로 확인됐어요. [2]\\n- 배포 체크리스트 5개 중 3개를 마쳤고, 시험 서버 확인과 알림 문구가 남았어요. [1]\\n- 디자인 고도화에서 버튼 눌림 크기 확인이 배포 전에 남아 있어요. [3]', sessionId: '', threadId: '' };
  }
  throw new Error('이 검사는 AI를 실행하지 않습니다.');
}
// 사용 한도 견본(에이전트 탭의 사용 한도 줄·메뉴 촬영용): Claude·Codex 만 값이 있고, 다른 연결 플랫폼은 읽을 곳이 없어 "볼 수 없어요"로 보여요. 이름표는 앱 언어의 사전 글.
const L = ${JSON.stringify(Object.fromEntries(['fiveHour', 'weekly'].map((k) => [k, createI18n(lang || 'ko').t(`agents.limit.${k}`)])))};
const later = (h) => new Date(Date.now() + h * 36e5).toISOString();
export const limits = {
  claude: async () => ({ limits: [{ label: L.fiveHour, used: 42, resetsAt: later(3) }, { label: L.weekly, used: 18, resetsAt: later(50) }] }),
  codex: async () => ({ limits: [{ label: L.fiveHour, used: 85, resetsAt: later(2) }, { label: L.weekly, used: 31, resetsAt: later(96) }] }),
};`);
  };

  // 계정으로 로그인한 뒤(userId 를 안 뒤) 이 Mac 의 solo 저장 파일(soloStore.mjs)에 ACP 에이전트 작업과 고정·보관 표시를 미리 씁니다.
  // 앱이 Kiro·Gemini·Cursor 같은 ACP 작업을 읽는 곳이 이 파일의 sessions(키 solo:<ai>:<번호> → { ai, sessionId, name, cwd, at, pinned })와 archived(`<ai>:<번호>` → 시각)예요.
  h.writeSoloStore = async (userId, { client = 'main' } = {}) => {
    const sessions = {};
    const archived = {};
    const folders = [];
    let n = 0;
    for (const x of h.shotSessions || []) {
      const id = x.id || `shot-${x.ai}-${String(++n).padStart(2, '0')}`;
      const acp = x.ai !== 'claude' && x.ai !== 'codex';
      if (acp || x.pin) sessions[`solo:${x.ai}:${id}`] = { ai: x.ai, sessionId: id, name: x.title, cwd: x.cwd, at: NOW - x.ago * 60e3, ...(x.pin ? { pinned: true } : {}) };
      if (x.arch && x.ai !== 'codex') archived[`${x.ai}:${id}`] = NOW - x.ago * 60e3;
      if (!x.cwd.startsWith('/Volumes/') && x.cwd !== root && !folders.includes(x.cwd)) folders.push(x.cwd);
    }
    const dir = join(root, client, 'solo');
    await mkdir(dir, { recursive: true });
    // 앱은 서버 주소 대신 서버가 주는 고유 번호(meta server_id)로 범위를 나눠요(serverScope.mjs 의 "ohabout-server:<번호>")
    const serverId = h.server.db.prepare("SELECT value FROM meta WHERE key = 'server_id'").get()?.value;
    const key = createHash('sha1').update(serverId ? `ohabout-server:${serverId}` : String(h.serverUrl)).digest('hex').slice(0, 10);
    // 작업 화면 촬영용 Kiro 작업: ACP 는 ohabout 이 남긴 기록(agent-chats)을 읽어 보이므로 그 파일을 미리 씀
    // ACP 에이전트가 알려 준 설정 목록(Kiro 의 모드): 입력칸 도구 줄의 [기본값 ▾] 칩
    await writeFile(join(root, client, 'acp-settings.json'), JSON.stringify({ kiro: { at: NOW, settings: [{ id: 'mode', name: '모드', via: 'mode', category: 'mode', current: '', options: [{ value: 'default', name: '기본값' }, { value: 'plan', name: '계획' }] }] } }));
    const kiro = (h.shotSessions || []).find((x) => x.ai === 'kiro' && x.title === '배포 스크립트에 롤백 단계 넣기');
    if (kiro) {
      const id = kiro.id || Object.keys(sessions).find((k) => sessions[k].name === kiro.title)?.split(':').pop();
      const chats = join(root, client, 'agent-chats');
      await mkdir(chats, { recursive: true });
      const rows = kiroRows(NOW - kiro.ago * 60e3);
      await writeFile(join(chats, `${createHash('sha256').update(`kiro:${normSessionId(String(id))}`).digest('hex').slice(0, 32)}.jsonl`), rows.map((r, i) => JSON.stringify({ n: Date.now() * 1000 + i, ...r })).join('\n') + '\n');
    }
    await writeFile(join(dir, `${key}-${Number(userId)}.json`), JSON.stringify({ sessions, folders: folders.slice(0, 8), okFolders: folders, seq: 0, archived }));
  };

  h.startServer = async (port = 0) => {
    h.server = createRoomServer({ dbPath: join(root, 'test.sqlite'), allowedDomain, privateProfiles: false, ...serverOptions });
    await new Promise((resolve, reject) => {
      h.server.server.once('error', reject);
      h.server.server.listen(port, '127.0.0.1', resolve);
    });
    h.serverUrl = `http://127.0.0.1:${h.server.server.address().port}`;
  };
  h.stopServer = async () => { const s = h.server; h.server = null; await s?.close(); };

  // fillMode: 'append' 는 입력칸에 이미 있는 글 뒤에 이어 쓰고, 'replace' 는 전체 선택 뒤에 덮어씁니다.
  // cdpTimeout: CDP 한 번의 최대 대기(ms). firstLine: 단추 글자가 여러 줄이면 첫 줄로도 찾습니다.
  h.openClient = async (name, { fillMode = 'append', firstLine = false, extraEnv = {}, extraArgs = [], cdpTimeout = 4000, ownGroup = false } = {}) => {
    const profile = join(root, name);
    await mkdir(profile, { recursive: true });
    // 창이 처음 그릴 때부터 그 언어로: 로그인 전에 쓰는 "마지막 언어"(store.mjs 의 lastLanguage)를 미리 적어 둠. 로그인 뒤에는 계정 설정(language)을 setPrefs 로 맞춤
    if (lang !== 'ko') await writeFile(join(profile, 'config.json'), JSON.stringify({ lastLanguage: lang }));
    // --use-mock-keychain: 임시 홈(CFFIXED_USER_HOME)에는 키체인이 없어서, 그대로 두면 safeStorage 가 macOS 의
    // "키체인 발견할 수 없음(기본값으로 재설정)" 창을 사용자 화면에 띄웁니다. 시험 창은 실제 키체인을 건드리지 않고 가짜 키체인을 써요.
    const child = spawn(electron, ['.', '--remote-debugging-port=0', '--use-mock-keychain', ...KEEP_DRAWING, ...extraArgs], {
      cwd: appDir,
      env: { ...process.env, CFFIXED_USER_HOME: profile, ROOM_USER_DATA: profile, ROOM_SERVER_URL: h.serverUrl,
        VITE_DEV_URL: '', ROOM_TEST_AUTO: '', ROOM_TEST_QUIT: 'stop', ROOM_TEST_HIDE_WINDOW: process.env.SHOW_WINDOW === '1' ? '' : '1', // 시험 창은 사람 화면에 보이지 않게(보며 고칠 때 SHOW_WINDOW=1)
        ROOM_FAKE_SESSIONS: join(root, 'sessions.mjs'), ROOM_FAKE_AI: join(root, 'ai.mjs'), ...extraEnv },
      stdio: ['ignore', 'ignore', 'pipe'],
      // ownGroup: 자기 프로세스 그룹으로 띄워 stopClient 가 그룹째 끝냄(시뮬레이터). 끄는 쪽이 꼭 stopClient 를 불러야 해요(터미널 Ctrl-C 가 창에 가지 않음).
      detached: ownGroup,
    });
    h.children.push(child);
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
      const { stdout } = await run(process.execPath, [join(appDir, 'scripts/cdp.mjs'), port, command, ...args], { timeout: cdpTimeout, maxBuffer: 64 * 1024 * 1024 });
      if (command === 'shot') return stdout.trim();
      const result = JSON.parse(stdout);
      if (command === 'call' && result?.code < 0) throw new Error(result.message);
      return result;
    }
    const read = (expr) => cdp('eval', expr);
    const call = (method, params = {}) => cdp('call', method, JSON.stringify(params));
    const css = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
    const labels = firstLine ? '[el.innerText.trim(), el.innerText.trim().split(\'\\n\')[0].trim(), el.ariaLabel, el.title]' : '[el.innerText.trim(), el.ariaLabel, el.title]';
    // includes: 글자가 들어 있기만 해도 찾음("홈 9"처럼 뒤에 숫자가 붙는 이름용)
    const button = (text, scope = 'button', includes = false) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find(el => el.getBoundingClientRect().width && ${labels}.some(s => ${includes ? `typeof s === 'string' && ${JSON.stringify(L(text))}.some(c => s.includes(c))` : `${JSON.stringify(L(text))}.includes(s)`}))`;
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
        if (fillMode === 'replace' && await read(`Boolean(${css(selector)}.value)`)) {
          await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 4, commands: ['selectAll'] });
          await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4 });
        }
        await call('Input.insertText', { text });
        const value = await read(`${css(selector)}.value`);
        return fillMode === 'replace' ? value === text : value.includes(text);
      }, selector + ' 입력');
    }
    const key = async (k, code, keyCode) => {
      await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: keyCode });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: keyCode });
    };
    // 실제 마우스 끌기: 출발 요소 가운데에서 눌러 도착 칸(to.css 안쪽 비율 fx·fy)까지 여러 걸음으로 움직입니다. hold 면 놓지 않고 그 자리에서 멈춰요(release() 로 놓음).
    const centerOf = (selector, fx = 0.5, fy = 0.5) => until(async () => {
      const hit = await read(`(() => { const el = ${css(selector)}; if (!el) return false; const r = el.getBoundingClientRect(); return r.width && r.height ? { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} } : false; })()`);
      return Number.isFinite(hit?.x) ? hit : false;
    }, selector);
    const mouse = (type, point, extra = {}) => call('Input.dispatchMouseEvent', { type, ...point, ...extra });
    async function drag(from, to, { hold = false, steps = 14 } = {}) {
      await call('Page.bringToFront');
      const a = await centerOf(from);
      await mouse('mouseMoved', a);
      await mouse('mousePressed', a, { button: 'left', buttons: 1, clickCount: 1 });
      const b = await centerOf(to.css, to.fx ?? 0.5, to.fy ?? 0.5);
      for (let i = 1; i <= steps; i++) {
        await mouse('mouseMoved', { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }, { button: 'left', buttons: 1 });
        await new Promise((r) => setTimeout(r, 30));
      }
      await new Promise((r) => setTimeout(r, 120));
      if (hold) return b;
      await mouse('mouseReleased', b, { button: 'left', buttons: 0, clickCount: 1 });
      return b;
    }
    const release = (point) => mouse('mouseReleased', point, { button: 'left', buttons: 0, clickCount: 1 });
    return {
      port, stop: () => stopClient(child), read, call, fill, key, drag, release,
      click: (text, scope, includes) => click(button(text, scope, includes), text), clickCss: (selector, nth = 0) => click(nth ? `document.querySelectorAll(${JSON.stringify(selector)})[${nth}]` : css(selector), selector),
      clickInRow: (selector, value) => click(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.innerText.includes(${JSON.stringify(value)}))?.querySelector('button:not(:disabled)')`, '번호가 일치한 메시지 보기 요청'),
      has: (selector, ms) => until(async () => (await read(`!!${css(selector)}?.getBoundingClientRect().width`)) === true, selector, ms),
      gone: (selector) => until(async () => (await read(`!${css(selector)}`)) === true, selector + ' 닫힘'),
      shows: (selector, text) => until(async () => (await read(`[...document.querySelectorAll(${JSON.stringify(selector)})].some(el => el.innerText.includes(${JSON.stringify(text)}))`)) === true, text),
      shot: async (file) => { await cdp('shot', file); },
    };
  };

  h.signup = async (ui, email, name, password) => {
    await ui.has('#email');
    await ui.clickCss('.au-foot .au-link');
    await ui.fill('#name', name);
    await ui.fill('#email', email);
    await ui.fill('#password', password);
    await ui.fill('#password2', password);
    await ui.clickCss('form .au-go');
  };
  // 이미 있는 계정으로 로그인합니다(견본 자료를 서버에 미리 넣어 둔 촬영용).
  h.signin = async (ui, email, password) => {
    await ui.has('#email');
    await ui.fill('#email', email);
    await ui.fill('#password', password);
    await ui.click('로그인', 'form button');
  };
  // 첫 계정(관리자)이 가입한 뒤 홈이 뜨고 처음 설정(새 계정에만 뜸)·릴리스 노트가 열려 있으면 닫습니다.
  // 처음 설정은 [전부 나중에 하기]로 건너뛰고(계정은 끝낸 것으로 기록), 뒤이어 뜨는 시작 목록은 닫아요(다른 단추를 가리지 않게).
  h.onboarding = async (ui) => {
    await ui.has('.rail button.rail-me');
    for (let i = 0; i < 40 && !(await ui.read(`!!document.querySelector('.ob-sheet')`)); i++) await delay(100); // 방 목록·서버 설정을 받은 뒤에야 처음 설정이 뜸(기존 계정이면 안 뜸)
    if (await ui.read(`!!document.querySelector('.ob-sheet')`)) {
      await ui.click('전부 나중에 하기', '.ob button');
      await ui.gone('.ob-sheet');
    }
    // 대표 회사 관리자가 아직 회사 기본 워크스페이스를 정하지 않았으면 닫을 수 없는 창이 떠 시작 목록 단추를 가려요: 첫 보기(기존 워크스페이스)로 정해요.
    const orgHome = h.dialog('회사 기본 워크스페이스 정하기');
    for (let i = 0; i < 6 && !(await ui.read(`!!document.querySelector(${JSON.stringify(orgHome)})`)); i++) await delay(100); // 창이 없는 계정은 0.6초만 기다림
    if (await ui.read(`!!document.querySelector(${JSON.stringify(orgHome)})`)) {
      const save = orgHome.split(', ').map((x) => `${x} .btn.primary`).join(', ');
      // 저장 단추가 꺼져 있으면(고를 곳이 없어 새로 만들기 모드, 또는 고르지 않음) 이름을 쓰거나 첫 항목을 골라 켠 뒤 누름
      if (!(await ui.read(`document.querySelector(${JSON.stringify(save)})?.disabled === false`))) {
        if (await ui.read(`!!document.querySelector('#org-home-name')`)) await ui.fill('#org-home-name', '기본 워크스페이스');
        else await ui.clickCss(orgHome.split(', ').map((x) => `${x} input[name="org-home"]`).join(', '));
      }
      await ui.clickCss(save.split(', ').map((x) => `${x}:not([disabled])`).join(', '));
      await ui.gone(orgHome);
    }
    if (await ui.read(`!!document.querySelector('.ob-check')`)) await ui.click('시작 목록 닫기', '.ob-check button');
    await ui.gone(h.dialog('기본 AI 선택'));
    const notes = h.dialog('릴리스 노트');
    if (await ui.read(`!!document.querySelector(${JSON.stringify(notes)})`)) await ui.click('닫기', notes.split(', ').map((x) => x + ' .btn.primary').join(', '));
  };

  h.cleanup = async () => {
    await Promise.all(h.children.map(stopClient));
    await h.stopServer();
    await rm(root, { recursive: true, force: true });
  };
  return h;
}
