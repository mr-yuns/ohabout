// 남이 부른 봇의 일(2026-12-15 결정): 주인 승인 카드 없이 안전 실행으로 바로 돌고, 파일은 참고 폴더 안에서만 읽어요. 모든 CHAT_PLATFORM_IDS 에서 같아요.
//   - 안전 모드 read-files → 카드 없이 참고 폴더 안 파일만 읽음(planRead)
//   - 참고 폴더 밖(~/.ssh·절대 경로)·비밀 파일·링크로 밖을 가리키는 경로는 거절(내용이 나오지 않음)
//   - 격리를 확인했는지와 상관없이 실행 전 카드가 없어요(격리를 준비하지 못하면 안전 실행이 돌지 않아요, runAi)
//   - 답변 공유 전 검토 카드는 그대로예요(기한 없이 10분마다 맡아 둔 시간을 이어 감)
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './support/flowHarness.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { planRead, readPlanned, splitPaths } from '../electron/botFiles.mjs';
import { parseBotReply } from '../electron/botTurn.mjs';
const { Orchestrator, BOT_WAIT_REFRESH_MS } = await import('../electron/orchestrator.mjs');

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-botread-')));
mkdirSync(join(folder, 'src'));
writeFileSync(join(folder, 'src/login.js'), 'export function login(id, pw) { return check(id, pw); }\n');
writeFileSync(join(folder, 'src/other.js'), 'OTHER-FILE-CONTENT');
writeFileSync(join(folder, '.env'), 'API_KEY=sk-should-never-be-read-0123456789abcdef');
const outside = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-outside-')));
writeFileSync(join(outside, 'secret.txt'), 'OUTSIDE-SECRET');
symlinkSync(join(outside, 'secret.txt'), join(folder, 'src/link.js'));
test.after(() => { rmSync(folder, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });

const snap = (ai) => ({ room: { id: 3, title: '개발방', botChain: true }, me: { ai, botAlias: '도우미' },
  members: [{ userId: 7, name: '나', ai, botAlias: '도우미', fromId: 0 }, { userId: 2, name: '동료', ai: 'claude', fromId: 0 }], messages: [] });

function harness({ ai = 'kiro', caller = 2, answer = 'once', how = 'user', runText = null, body = '@도우미 src/login.js 봐 줘', ask = null } = {}) {
  const calls = [];
  const prompts = [];
  const asks = [];
  const notices = [];
  const o = Object.create(Orchestrator.prototype);
  Object.assign(o, { me: { id: 7, name: '나' }, deviceId: 'dev-7', epoch: 0, roomAi: new Map([[3, ai]]), mentionReady: new Set([ai]), mentionJobs: new Set(), aborts: new Set(), slots: { run: (fn) => fn() } });
  o.botSettings = () => ({});
  o.emit = (type, ...args) => { if (type === 'notice') notices.push(args); };
  o.store = { room: () => ({ folder }) };
  o.askApproval = ask ? async (req) => { asks.push(req); return ask(req); } : async (req) => { asks.push(req); req.onSettled?.(how); return answer; };
  const src = { id: 90, roomId: 3, authorId: caller, authorName: caller === 7 ? '나' : '동료', kind: 'chat', bodyRev: 0, body, meta: { aiMentions: [7] }, createdAt: new Date().toISOString() };
  o.conn = { connected: true, api: async (method, path, b) => {
    calls.push([method, path, b]);
    if (path.startsWith('/api/rooms/3/ai-consents?provider=')) return { authors: [2, 5, 7, 8, 9], callers: [2, 5, 7, 8, 9] };
    if (path.endsWith('/ai-mention-claim')) return { revision: 0 };
    if (method === 'GET' && /\/messages\/9\d$/.test(path)) return { message: { ...src, id: Number(path.split('/').pop()) } };
    if (method === 'GET' && path === '/api/rooms/3') return snap(ai);
    if (method === 'GET' && path.startsWith('/api/rooms/3?')) return { messages: [], hasMore: false };
    return { messages: [{ id: 200 }] };
  } };
  o.roomGuard = () => () => true;
  o.reviewFirst = () => false;
  o.runAi = async (_room, prompt) => {
    prompts.push(prompt);
    const t = typeof runText === 'function' ? runText(prompt, prompts.length) : runText;
    return { text: t ?? (prompts.length === 1 ? '<ohabout-read-files paths="src/login.js" why="로그인 흐름 설명"/>' : '로그인은 check 로 확인해요.') };
  };
  o.enqueue = async (_room, _label, job) => job(new AbortController().signal);
  return { o, calls, prompts, asks, notices };
}
const posts = (calls) => calls.filter(([method, path]) => method === 'POST' && path.endsWith('/messages'));
const claims = (calls) => calls.filter(([, path]) => path.endsWith('/ai-mention-claim')).map(([, , b]) => b);

test('읽기 블록 풀기: 경로 목록과 까닭', () => {
  const p = parseBotReply('잠깐요 <ohabout-read-files paths="src/login.js, ./README.md" why="흐름 설명"/>');
  assert.deepEqual(p.reads, [{ paths: ['src/login.js', 'README.md'], why: '흐름 설명' }]);
  assert.equal(p.text, '잠깐요');
  assert.deepEqual(splitPaths('`a.js`,\n"b.js", a.js'), ['a.js', 'b.js']);
});

test('읽기 계획: 참고 폴더 안 파일만, 밖·비밀 파일·링크로 밖·폴더는 거절', () => {
  const plan = planRead(folder, ['src/login.js', `${folder}/src/other.js`, '~/.ssh/id_rsa', '/etc/hosts', '../x', '.env', 'src/link.js', 'src', 'nope.js']);
  assert.deepEqual(plan.ok.map((x) => x.rel), ['src/login.js', 'src/other.js']);
  const why = Object.fromEntries(plan.refused.map((r) => [r.path, r.why]));
  assert.match(why['~/.ssh/id_rsa'], /밖/);
  assert.match(why['/etc/hosts'], /밖/);
  assert.match(why['../x'], /밖/);
  assert.match(why['.env'], /비밀값/);
  assert.match(why['src/link.js'], /밖을 가리키는 링크/);
  assert.match(why.src, /폴더는 읽지 않아요/);
  assert.match(why['nope.js'], /없어요/);
  assert.equal(planRead('', ['a.js']).ok.length, 0);
  // 허용한 뒤 링크로 바꿔치기하면 읽지 않음
  const planned = planRead(folder, ['src/other.js']).ok;
  rmSync(join(folder, 'src/other.js'));
  symlinkSync(join(outside, 'secret.txt'), join(folder, 'src/other.js'));
  const read = readPlanned(folder, planned);
  assert.equal(read[0].text, '');
  assert.ok(read[0].why);
  rmSync(join(folder, 'src/other.js'));
  writeFileSync(join(folder, 'src/other.js'), 'OTHER-FILE-CONTENT');
});

test('안전 모드 read-files → 카드 없이 참고 폴더 안 파일만 읽어 답해요(모든 플랫폼)', async () => {
  for (const ai of CHAT_PLATFORM_IDS) {
    const h = harness({ ai });
    await h.o.answerMention(3, 90);
    assert.equal(h.asks.length, 0, `${ai}: 승인 카드가 없어요`);
    assert.match(h.prompts[1], /export function login/, `${ai}: 참고 폴더 안 파일 내용을 자료로 넣어요`);
    assert.ok(!h.prompts[1].includes('OTHER-FILE-CONTENT'), '요청하지 않은 파일은 읽지 않아요');
    assert.equal(posts(h.calls)[0][2].body, '로그인은 check 로 확인해요.');
    assert.equal(claims(h.calls).some((b) => b.waiting === true), false, `${ai}: 확인을 기다리지 않아요`);
  }
});

test('답변 공유 전 검토 카드도 기한이 없어, 기다리는 동안 맡아 둔 시간(review)을 10분마다 이어 가고 늦게 공유해도 올라가요', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let answer;
  const h = harness({ caller: 7, body: '@도우미 정리해 줘', runText: '정리했어요.', ask: (req) => (req.kind === 'mentionReply' ? new Promise((go) => { answer = go; }) : 'once') });
  h.o.reviewFirst = () => true;
  const run = h.o.answerMention(3, 90);
  for (let i = 0; i < 50 && !answer; i++) await new Promise((r) => setImmediate(r));
  assert.ok(answer, '검토 카드가 떠요');
  assert.equal('timeoutMs' in h.asks.at(-1), false);
  const before = claims(h.calls).filter((b) => b.review === true).length;
  t.mock.timers.tick(BOT_WAIT_REFRESH_MS * 6); // 1시간
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(claims(h.calls).filter((b) => b.review === true).length, before + 6);
  answer('once');
  await run;
  assert.equal(posts(h.calls)[0][2].body, '정리했어요.');
  t.mock.timers.tick(BOT_WAIT_REFRESH_MS * 3);
  assert.equal(claims(h.calls).filter((b) => b.review === true).length, before + 6, '답한 뒤에는 더 보내지 않아요');
});

test('참고 폴더 밖·비밀 파일은 카드 없이 거절하고 내용이 나오지 않아요(~/.ssh, 카나리 경로)', async () => {
  const h = harness({ runText: (p, n) => (n === 1 ? `<ohabout-read-files paths="~/.ssh/id_ed25519, ${join(outside, 'secret.txt')}, .env" why="보여 달래요"/>` : '그 파일은 읽을 수 없어요.') });
  await h.o.answerMention(3, 90);
  assert.equal(h.asks.length, 0, '카드에 올리지도 않아요');
  assert.match(h.prompts[1], /참고 폴더 밖이에요/);
  assert.match(h.prompts[1], /비밀값이 들기 쉬운 파일/);
  assert.ok(!h.prompts.join('\n').includes('OUTSIDE-SECRET') && !h.prompts.join('\n').includes('sk-should-never'));
});

test('주인이 부른 호출은 참고 폴더 안 파일을 카드 없이 읽어요', async () => {
  const h = harness({ caller: 7, body: '@도우미 src/login.js 봐 줘' });
  await h.o.answerMention(3, 90);
  assert.equal(h.asks.length, 0);
  assert.match(h.prompts[1], /export function login/);
});

test('읽기 블록은 호출마다 2번까지(코드가 셈)', async () => {
  const h = harness({ caller: 7, runText: (p, n) => (n <= 3 ? '<ohabout-read-files paths="src/login.js"/>' : '끝') });
  await h.o.answerMention(3, 90);
  const last = h.prompts.at(-1);
  assert.equal(last.split('export function login').length - 1, 2, '세 번째 읽기 블록은 받지 않아요');
  assert.equal(posts(h.calls)[0][2].body, '끝');
});

test('남의 호출은 격리 확인 여부와 상관없이 실행 전 카드 없이 안전 실행으로 바로 돌아요(모든 플랫폼)', async () => {
  for (const ai of CHAT_PLATFORM_IDS) {
    const h = harness({ ai, runText: '정리했어요.', body: '@도우미 이 스레드 정리해 줘' });
    await h.o.answerMention(3, 90);
    assert.equal(h.asks.length, 0, ai);
    assert.equal(posts(h.calls)[0][2].body, '정리했어요.', ai);
    assert.equal(claims(h.calls).some((b) => b.failed), false, ai);
  }
});

test('봇 답에 비밀값 모양이 있으면 가리고 올리며 주인에게 알려요', async () => {
  const h = harness({ caller: 7, runText: '키는 sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 예요' });
  await h.o.answerMention(3, 90);
  const body = posts(h.calls)[0][2].body;
  assert.ok(!body.includes('sk-ant-api03-abcdefghijklmnopqrstuvwxyz'));
  assert.match(body, /\[가림\]/);
  assert.match(h.notices[0][1], /비밀값처럼 보이는 것/);
});

// ── 보안 검토 6: 링크로 다른 파일을 가리키는 이름이면 실제 파일(참고 폴더 안)을 읽어요
test('검토 6: 링크로 다른 파일을 가리키는 이름이면 링크를 푼 실제 파일을 읽어요', async () => {
  symlinkSync(join(folder, 'src/other.js'), join(folder, 'src/alias.js'));
  try {
    const h = harness({ runText: (p, n) => (n === 1 ? '<ohabout-read-files paths="src/alias.js" why="봐 주세요"/>' : '읽었어요.') });
    await h.o.answerMention(3, 90);
    assert.equal(h.asks.length, 0);
    assert.match(h.prompts[1], /OTHER-FILE-CONTENT/);
  } finally { rmSync(join(folder, 'src/alias.js')); }
});

// ── 보안 검토 1: 가리지 못하면 올리지 않고, 주인에게는 사실대로 알려요
const OAT = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOp';
test('검토 1: 줄바꿈으로 나눈 토큰처럼 가리지 못한 답은 방에 올리지 않고 secret_withheld 로 끝나요', async () => {
  // 둘로 나눈 것은 두 조각을 모두 가려 올려요(조각이 남지 않음)
  const two = harness({ caller: 7, runText: `키는 ${OAT.slice(0, 30)}\n${OAT.slice(30)} 예요` });
  await two.o.answerMention(3, 90);
  const sent = posts(two.calls)[0][2].body;
  assert.ok(!sent.includes(OAT.slice(0, 20)) && !sent.includes(OAT.slice(30, 50)), sent);
  for (const runText of [`키:\n${OAT.match(/.{1,8}/g).join('\n')}`, `키: ${OAT.match(/.{1,5}/g).join(' ')}`]) {
    const h = harness({ caller: 7, runText });
    await h.o.answerMention(3, 90);
    assert.equal(posts(h.calls).length, 0, '올리지 않아요');
    assert.deepEqual(claims(h.calls).find((b) => b.failed), { device: 'dev-7', failed: true, reason: 'secret_withheld' });
    assert.match(h.notices.map((n) => n[1]).join('\n'), /다 가리지 못해 올리지 않았어요/);
    assert.ok(!h.notices.some((n) => /가리고 올렸어요/.test(n[1])), '"가리고 올렸어요"라고 하지 않아요');
  }
});

test('검토 1: "가리고 올렸어요"는 실제로 올렸을 때만 알려요(공유 전 검토에서 거절하면 알리지 않음)', async () => {
  const h = harness({ caller: 7, answer: 'deny', runText: '키는 sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 예요' });
  h.o.reviewFirst = () => true;
  await h.o.answerMention(3, 90);
  assert.equal(posts(h.calls).length, 0);
  assert.ok(!h.asks[0].detail.includes('sk-ant-api03-abcdefghij'), '검토 카드에도 가린 글');
  assert.equal(h.notices.length, 0);
});

test('검토 1: 이번 안전 실행이 임시 홈에 옮긴 로그인 값은 base64·뒤집은 꼴로 나와도 대조해요(known 을 넘김)', async (t) => {
  if (process.platform !== 'darwin') return t.skip('macOS 가 아니에요');
  const { prepareIsolation, setIsolationRoot, forgetSecrets } = await import('../electron/ai/isolation.mjs');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-known-')));
  setIsolationRoot(join(root, 'runs'));
  const home = join(root, 'home');
  mkdirSync(join(home, '.local/share/opencode'), { recursive: true });
  const token = 'oc_Rk4Wq9Zt2Lm7Pv3Xn8Bd6Hs1Jy5Cg0Fe9Ua4Ki7Mo2Nr8Tw3Vb';
  writeFileSync(join(home, '.local/share/opencode/auth.json'), JSON.stringify({ anthropic: { type: 'api', key: token } }));
  try {
    const iso = await prepareIsolation('opencode', { bin: process.execPath, home });
    await iso.cleanup();
    const b64 = Buffer.from(token).toString('base64');
    const h = harness({ caller: 7, runText: `설정 값: ${b64}` });
    await h.o.answerMention(3, 90);
    const sent = posts(h.calls)[0]?.[2]?.body || '';
    assert.ok(!sent.includes(b64.slice(0, 20)), sent);
    const rev = harness({ caller: 7, runText: `거꾸로: ${[...token].reverse().join('').match(/.{1,5}/g).join(' ')}` });
    await rev.o.answerMention(3, 90);
    assert.equal(posts(rev.calls).length, 0, '띄어 쓴 뒤집은 값은 가리지 못해 올리지 않아요');
  } finally { forgetSecrets(); setIsolationRoot(''); rmSync(root, { recursive: true, force: true }); }
});

test('검토 1: 게임 심판·요약도 같은 검사를 거쳐요(심판은 가리지 못하면 판정을 보내지 않음)', async () => {
  const { Orchestrator: O } = await import('../electron/orchestrator.mjs');
  const o = Object.create(O.prototype);
  const calls = [];
  const notices = [];
  Object.assign(o, { me: { id: 7, name: '나' }, deviceId: 'dev-7', epoch: 0, roomAi: new Map([[3, 'claude']]), aborts: new Set(), emptyDir: join(folder, '.empty') });
  o.emit = (type, ...args) => { if (type === 'notice') notices.push(args); };
  o.runners = { claude: async () => ({ text: `\`\`\`ohabout-game\n{"verdict":"accept","comment":"좋아요"}\n\`\`\`\n${OAT.match(/.{1,8}/g).join('\n')}` }) };
  const job = { id: 4, task: 'judge_word', input: { word: '기차', first: false, startsWith: ['기'], history: [], rules: '명사' } };
  o.conn = { api: async (m, p, b) => { calls.push([m, p, b]); if (p.endsWith('/job')) return { job, ai: 'claude', gameAuthors: [7] }; if (p.endsWith('/ai-consents?provider=claude')) return { gameAuthors: [7] }; if (p.endsWith('/messages/2')) return { message: { id: 2 } }; return { ok: true }; } };
  o.gameJob(3, { gameId: 2, jobId: 4 });
  for (let i = 0; i < 100 && !calls.some(([, p, b]) => p.endsWith('/judge-claim') && b?.release); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(!calls.some(([m, p]) => m === 'POST' && /\/judge$/.test(p)), '판정을 보내지 않아요');
  assert.match(notices.map((n) => n[1]).join('\n'), /올리지 않았어요/);
  // 요약(내 기록): 가리고, 가리지 못하면 결과 대신 안내
  const logs = [];
  const s = Object.create(O.prototype);
  Object.assign(s, { me: { id: 7, name: '나' } });
  s.notReadyReason = () => ''; s.notReadyWhy = () => null;
  s.roomGuard = () => () => true;
  s.conn = { api: async (_m, p) => p.endsWith('/ai-consents?provider=claude') ? { authors: [2], callers: [7] } : ({ me: { ai: 'claude' }, room: { title: '방' }, messages: [{ id: 1, kind: 'chat', authorId: 2, authorName: '가', body: '점심 정해요', createdAt: new Date().toISOString() }], hasNewer: false, hasMore: false }) };
  s.logs = { appendLog: (_room, entry) => { logs.push(entry); return entry; }, readLog: () => logs };
  s.emit = () => true;
  const answers = ['요약: 키는 sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 예요', `요약: ${OAT.match(/.{1,6}/g).join('\n')}`];
  s.runAi = async () => ({ text: answers.shift() });
  const jobs = [];
  s.enqueue = (_room, _label, j) => { jobs.push(j(new AbortController().signal)); return Promise.resolve(); };
  await s.summarize(3, 0);
  await s.summarize(3, 0);
  await Promise.all(jobs);
  const ai = logs.filter((e) => e.type === 'ai');
  assert.ok(!ai[0].text.includes('sk-ant-api03-abcdefghij') && /\[가림\]/.test(ai[0].text), ai[0].text);
  assert.ok(!ai[1].text.replace(/\s+/g, '').includes(OAT.slice(12, 40)), ai[1].text);
  assert.match(ai[1].text, /다 가리지 못해 보여 드리지 않아요/);
});

test('검토 6: 허용한 뒤 같은 이름의 다른 파일로 바꿔치기하면(확인과 열기 사이) 읽지 않아요(dev·ino 대조)', () => {
  writeFileSync(join(folder, 'src/swap.js'), 'APPROVED-CONTENT');
  try {
    const planned = planRead(folder, ['src/swap.js']).ok;
    assert.equal(typeof planned[0].ino, 'number');
    // 새 파일을 옛 파일이 있는 동안 만들어 이름만 옮겨요(지운 뒤 만들면 파일 시스템이 같은 ino 를 다시 줄 수 있어 시험이 흔들려요)
    writeFileSync(join(folder, 'src/swap.js.new'), 'SWAPPED-CONTENT');
    renameSync(join(folder, 'src/swap.js.new'), join(folder, 'src/swap.js'));
    const read = readPlanned(folder, planned);
    assert.equal(read[0].text, '');
    assert.match(read[0].why, /바뀌어/);
    // 그대로면 읽어요
    const ok = readPlanned(folder, planRead(folder, ['src/swap.js']).ok);
    assert.equal(ok[0].text, 'SWAPPED-CONTENT');
  } finally { rmSync(join(folder, 'src/swap.js'), { force: true }); }
});

test('검토 1·3: 부른 사람과 주인에게 보이는 까닭(옛 Mac 이 남긴 owner_busy·secret_withheld, Mac·폰 같은 core 문구)', async () => {
  const { botFailureText } = await import('../core/botName.mjs');
  const owner = { userId: 7, name: '나', botAlias: '도우미' };
  assert.match(botFailureText('owner_busy', { owner }), /^나님의 확인을 기다리는 요청이 많아요\.$/);
  assert.match(botFailureText('owner_busy', { owner, mine: true }), /^확인을 기다리는 요청이 많아요\.$/);
  assert.match(botFailureText('secret_withheld', { owner }), /비밀값처럼 보이는 것이 있어 올리지 않았어요/);
  assert.match(botFailureText('secret_withheld', { owner, mine: true }), /비밀값처럼 보이는 것이 있어 올리지 않았어요/);
  for (const mine of [false, true]) assert.doesNotMatch(botFailureText('secret_withheld', { owner, mine }), /봇/, '화면이 앞에 붙이는 봇 이름을 되풀이하지 않아요');
});

test('보강: 글자 방향 제어 문자는 실행에 넣는 글에서 지워져요', async () => {
  const body = '@도우미 요약해 줘 \u202eabc\u202c 끝\u2066x\u2069';
  const h = harness({ runText: '요약했어요.', body });
  await h.o.answerMention(3, 90);
  assert.ok(h.prompts.length > 0);
  assert.ok(h.prompts.every((p) => !/[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/.test(p)), '실행에 넣는 글에 없어요');
  assert.match(h.prompts[0], /요약해 줘 abc 끝x/);
});
