// 촬영용 임시 서버에 넣는 견본 자료 한 벌(Mac·폰 촬영이 같은 것을 씁니다).
// 가상 이름과 example.invalid 메일만 씁니다. 사람마다 Node 에서 실제 앱 핵심(app/core 와 같은 코드)으로 가입·로그인해,
// 앱이 직접 잠가 보내는 것과 같은 방식으로 방·메시지·반응을 만듭니다(서버는 내용을 볼 수 없는 모양 그대로).
// 시각은 서버 시계를 장면마다 돌려서 정합니다: buildWorld 가 끝나면 world.live() 로 "지금"이 NOW 에서 이어서 흐르게 합니다.
//   const clock = makeClock();  createRoomServer({ ..., clock: clock.now })  →  const world = await buildWorld({ base, db, clock });
import http from 'node:http';
import { ROOM_PROTO } from '../electron/connection.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';

// 기준 날짜: 2026-12-05(토) 오후 3시 45분(시스템 시간대). 화면의 "오늘"·"어제"가 이 날짜 기준으로 나옵니다.
export const NOW = new Date(2026, 11, 5, 15, 45, 0).getTime();
const at = (month, day, hour, minute) => new Date(2026, month - 1, day, hour, minute, 0).getTime();

export function makeClock() {
  const c = { fixed: at(12, 1, 9, 0), offset: null, now: () => (c.offset === null ? c.fixed : Date.now() + c.offset) };
  c.set = (ms) => { c.fixed = ms; c.offset = null; };
  c.live = () => { c.offset = NOW - Date.now(); };
  return c;
}

export const PEOPLE = {
  me: { name: '나주인', title: '백엔드', mail: 'me@example.invalid' },
  lee: { name: '이동료', title: '기획', mail: 'lee@example.invalid' },
  kim: { name: '김하늘', title: '프론트', mail: 'kim@example.invalid' },
  park: { name: '박서준', title: 'QA', mail: 'park@example.invalid' },
  choi: { name: '최유나', title: '디자인', mail: 'choi@example.invalid' },
};

// 채널: who 는 만든 사람(첫 번째)과 초대받는 사람들. 메시지는 [시각, 글쓴이, 글, 옵션].
//   옵션: reply(앞 글 번호), thread(댓글 [글쓴이, 글]들), rx([[이모지, 누른 사람들]]), pin, poll({question, options, votes:[[사람, 번호]]}),
//         ask({to:[사람], judge, dueAt}) 판정·질문 카드, edit(고친 글), del(지운 글), mention(글 안 @이름은 본문에 그대로 씀)
const D = (h, m) => [12, 5, h, m]; // 오늘
const Y = (h, m) => [12, 4, h, m]; // 어제
export const CHANNELS = [
  { key: 'deploy', title: '배포 준비', who: ['lee', 'kim', 'park', 'choi', 'me'], favorite: true, unread: 3, msgs: [
    [[12, 1, 9, 10], 'lee', '이번 주 정기 배포는 목요일이에요. 체크리스트는 채널 정보 › 파일에 올려 둘게요.', { rx: [['👍', ['me', 'kim', 'park']]] }],
    [[12, 1, 9, 11], 'lee', '롤백 담당은 이번에도 서준 님이 맡아 주세요.'],
    [D(13, 40), 'park', '롤백 절차: 1) 트래픽 차단 2) 이전 이미지 태그로 재배포 3) DB 마이그레이션 down 실행'],
    [D(14, 8), 'kim', '결제 화면 회귀 시험 다 돌렸어요. **실패 0건**이에요.', { pin: true, rx: [['🎉', ['lee', 'park', 'choi']], ['✅', ['me']]], thread: [['lee', '고생했어요! 이제 시험 서버에 올려도 되겠네요.'], ['park', '저도 확인했어요. 문제 없어요.'], ['kim', '배포 시각만 정하면 돼요.']] }],
    [D(14, 11), 'lee', '@나주인 배포 시각을 목요일 오후 2시로 해도 될까요? 판정 부탁드려요.', { ask: { to: ['me'], judge: true } }],
    [D(14, 12), 'me', '@나주인님의 봇 배포 체크리스트 정리해 줘'],
    [D(14, 21), 'park', '@김하늘 시험 서버 상태 확인해 줄래요?'],
  ] },
  { key: 'lunch', title: '점심방', who: ['lee', 'kim', 'choi', 'park', 'me'], unread: 2, msgs: [
    [D(12, 4), 'lee', '오늘 점심 어디로 갈까요?', { poll: { question: '점심 메뉴', options: ['쌀국수', '김치찌개', '샐러드'], votes: [['lee', 0], ['kim', 0], ['choi', 1], ['me', 1]] } }],
    [D(12, 5), 'kim', '저는 국물이 당겨요.', { rx: [['🍜', ['kim', 'lee']], ['👍', ['choi']]] }],
    [D(12, 6), 'me', '쌀국수에 한 표요'],
    [D(12, 8), 'choi', '정하기 어려우면 돌림판으로 정해요!'],
    [D(12, 10), 'lee', '@나주인 계산은 사다리로 해요 😄'],
    [D(12, 11), 'me', '좋아요, 저 지금 내려가요'],
  ] },
  { key: 'design', title: '디자인 고도화', who: ['choi', 'kim', 'park', 'me'], msgs: [
    [Y(10, 20), 'choi', '버튼 눌림 크기 확인 부탁해요.', { thread: [['kim', '배포 전에 버튼 눌림 크기만 한 번 더 봐 주세요.']] }],
    [Y(10, 24), 'choi', '채널 목록 새 시안이에요. 선택 표시가 미끄러지게 바꿨어요.', { rx: [['😍', ['kim', 'lee']]], thread: [['kim', '움직임이 자연스러워요.'], ['me', '채널 목록에도 같은 움직임을 넣을게요'], ['choi', '좋아요!'], ['kim', '어두운 화면도 같이 봐요.'], ['choi', '네, 내일까지 올릴게요.']] }],
    [Y(10, 30), 'kim', '탭 표시가 미끄러지니까 어디로 옮겼는지 바로 보여요. 참고 글도 같이 봐 주세요.\nhttps://example.com/articles/sliding-tab-motion'],
    [Y(10, 32), 'me', '채널 목록에도 같은 움직임을 넣을게요', { rx: [['👍', ['choi', 'kim']]] }],
    [Y(10, 33), 'me', '시안 원본 파일도 받아 둘게요.'],
    [D(9, 41), 'choi', '@나주인님의 봇 어제 시안에서 바뀐 점을 세 줄로 정리해 줄래요?'],
    [D(9, 50), 'kim', '앗 이 메시지는 잘못 올렸어요.', { del: true }],
    [D(9, 52), 'kim', '어두운 화면에서 탭 표시 대비가 조금 낮아요. 3:1 은 넘는지 봐야 해요.', { reply: 0, edit: '어두운 화면에서 탭 표시 대비가 조금 낮아요. 3:1 은 넘는지 봐야 해요.' }],
  ] },
  { key: 'weekly', title: '주간 회의', who: ['lee', 'kim', 'park', 'choi', 'me'], msgs: [
    [[11, 27, 16, 0], 'choi', '다음 주 배포 창은 화요일 오후 2시로 잡을게요.'],
    [[11, 28, 9, 40], 'park', '**알림 묶기 설계 초안**\n같은 채널에서 1분 안에 온 알림을 하나로 합쳐요. 아래는 지금까지 정한 규칙이에요.\n- 같은 채널·같은 종류의 알림만 묶어요.\n- 묶은 알림을 누르면 그 채널의 첫 안 읽은 메시지로 가요.\n- 판정·승인 요청은 묶지 않아요.\n- 방해 금지 시간에는 묶어 두었다가 끝나는 시각에 한 번에 보여요.'],
    [[11, 28, 10, 0], 'lee', '**11월 4주 주간 회의**\n지난주에 한 일과 이번 주 할 일을 정리했어요.\n- **채널**: 탭 끌기·화면 분할 마무리\n- **에이전트**: Kiro·Gemini CLI 연결 시험\n- **폰**: 알림 묶기 1차'],
    [[11, 28, 10, 6], 'me', 'Kiro 연결은 아래 설정으로 시험하고 있어요.\n```\nacp.config.json\n{ "agent": "kiro-cli", "mode": "acp", "approve": "ask" }\n```'],
    [[11, 28, 10, 9], 'park', '이 규칙이면 판정 요청도 묶이나요? 판정은 따로 보여야 할 것 같아요.', { reply: 1 }],
    [[11, 28, 10, 11], 'lee', '맞아요, 판정·승인은 묶지 않기로 해요.', { reply: 3 }],
    [[11, 28, 10, 11], 'lee', '회의록은 `docs/meetings/2026-11-28.md` 에 올렸어요.'],
    [D(10, 14), 'park', '@김하늘 알림 묶기 설계안 금요일까지 볼 수 있을까요?', { ask: { to: ['kim'], judge: false } }],
    [D(10, 20), 'lee', '판정·승인 알림을 묶지 않는 쪽으로 바꿔도 될까요?', { ask: { to: ['me', 'park'], judge: true } }],
    [D(9, 30), 'choi', '오늘 회의는 4시로 옮겨요. 회의실은 그대로예요.', { rx: [['👌', ['lee', 'park']]] }],
  ] },
  { key: 'ops', title: '운영 장애 대응', who: ['lee', 'park', 'choi', 'me'], unread: 2, muted: true, msgs: [
    [[11, 30, 3, 20], 'park', '@이동료님의 봇 최근 배포 중에 결제 쪽 바뀐 것 찾아 줘'],
    [[12, 5, 9, 5], 'lee', '새벽 경보는 DB 연결 풀 문제였어요. 정리해서 공유할게요.'],
  ] },
  { key: 'infra', title: '인프라 점검', who: ['lee', 'park', 'me'], msgs: [] },
];
export const DMS = [
  { key: 'lee', with: 'lee', unread: 1, msgs: [
    [D(15, 38), 'lee', '나주인 님, 배포 공지 초안 봐 주실 수 있어요?'],
    [D(15, 39), 'lee', '회의실 예약했어요. 4시에 봬요.'],
    [D(15, 41), 'me', '네, 지금 볼게요'],
  ] },
  { key: 'kim', with: 'kim', msgs: [[D(14, 2), 'kim', '시안 링크 보냈어요. 내일 같이 봐요.', { rx: [['👀', ['me']]] }]] },
  { key: 'choi', with: 'choi', unread: 1, msgs: [[D(13, 20), 'choi', '아이콘 묶음 정리해서 올렸어요. 확인 부탁해요']] },
  { key: 'park', with: 'park', muted: true, msgs: [] },
];
// 즐겨찾는 대화 묶음(제목, 안에 넣을 채널 key)
// 내 메모(오래된 것부터 넣음). ago 는 지금(NOW)으로부터 몇 시간 전으로 보일지.
export const MEMOS = [
  { text: '디자인 고도화 정리\n- 홈은 날짜 제목과 숫자 카드로\n- 알림은 처리할 것만\n- 설정에 연결 탭이 생김\n- 접속자 창은 열린 채로 바뀜\n- 계정 전환 전에 확인 창이 떠요\n마지막으로 밝은 화면과 어두운 화면, 강조색 다섯 가지를 모두 눌러 보기', ago: 3 },
  { text: '점심 예약: 12시 30분, 4명', ago: 3 },
  { text: '금요일 회고 때 이야기할 것: 롤백 절차, 알림 소리 크기', ago: 24 },
  { text: '배포 체크리스트: 태그 → 릴리스 노트 → 공지 순서\nhttps://example.com/release-checklist', ago: 48, pinned: true },
];
// 메모는 앱이 내 열쇠로 잠가 올립니다(화면에서 memoAdd). 올린 뒤 서버의 만든 시각만 위 ago 에 맞춥니다.
export function fixMemoTimes(db) {
  const rows = db.prepare('SELECT id FROM memos ORDER BY created_at, rowid').all();
  rows.forEach((row, i) => {
    const iso = new Date(NOW - (MEMOS[i]?.ago ?? 1) * 3600e3).toISOString();
    db.prepare('UPDATE memos SET created_at = ?, updated_at = ? WHERE id = ?').run(iso, iso, row.id);
  });
}
// 이 Mac 의 에이전트 작업(화면 촬영에서 에이전트 목록에 보이게 하는 지어낸 세션). ago 는 NOW 로부터 분 단위.
export const SESSIONS = [
  // ago: NOW 로부터 분. pin: 고정, arch: 보관, ask: 첫 요청 글. 에이전트 8종(Claude·Codex 는 가짜 목록, 그 밖은 ACP 라 이 Mac 의 solo 저장 파일에 미리 써 둠: harness.writeSoloStore)
  { ai: 'codex', title: 'cart.js 의 total 계산을 수량 기준으로 고치기', cwd: '/Users/me/real-shop', ago: 74 },
  { ai: 'claude', title: '결제 모듈 캐시 비우는 순서 정리', cwd: '/Users/me/real-shop', ago: 153, pin: true },
  { ai: 'kiro', title: '배포 스크립트에 롤백 단계 넣기', cwd: '/Users/me/infra', ago: 245, ask: '배포 스크립트에 실패하면 이전 버전으로 되돌리는 단계를 넣어 줘.' },
  { ai: 'claude', title: '만날 장소 비교하기', cwd: '/Users/me/memo', ago: 235 },
  { ai: 'gemini', title: '로그인 화면 접근성 점검', cwd: '/Users/me/ohabout', ago: 340 },
  { ai: 'claude', title: '알림 설정 화면 개편 계획', cwd: '/Users/me/ohabout', ago: 385 },
  { ai: 'cursor', title: 'API 응답 캐시 헤더 정리', cwd: '/Users/me/api-gateway', ago: 1257 },
  { ai: 'claude', title: '움직임 토큰 이름 정리', cwd: '/Users/me/ohabout', ago: 1345 },
  { ai: 'codex', title: '느린 회귀 시험 찾기', cwd: '/Users/me/real-shop', ago: 1840 },
  { ai: 'gemini', title: 'i18n 키가 빠진 곳 찾아서 목록으로 정리하고, 번역 파일에 빈 키를 채워 넣기', cwd: '/Users/me/ohabout', ago: 5760, pin: true },
  { ai: 'kiro', title: '데이터베이스 이전 스크립트 검토', cwd: '/Users/me/legacy-db', ago: 5800 },
  { ai: 'claude', title: '홈 폴더 정리 스크립트', cwd: '~', ago: 7200 },
  { ai: 'codex', title: '주문 내역 CSV 내보내기 추가', cwd: '/Users/me/real-shop', ago: 7100 },
  { ai: 'antigravity', title: 'README 영어 번역', cwd: '/Users/me/docs', ago: 21600 },
  { ai: 'grok', title: '로그 수집기 설정 비교', cwd: '/Users/me/infra', ago: 24500 },
  { ai: 'cursor', title: 'Storybook 스냅샷 갱신', cwd: '/Users/me/design-system', ago: 33000 },
  { ai: 'claude', title: '빌드 캐시 키 정리', cwd: '/Users/me/ohabout', ago: 46000, arch: true },
  { ai: 'codex', title: 'Sentry 오류 묶기 규칙', cwd: '/Users/me/real-shop', ago: 50000, arch: true },
  { ai: 'gemini', title: '회의 메모 요약 형식 정하기', cwd: '/Users/me/memo', ago: 56000 },
  // 끌어 놓기 장면(채널 줄을 에이전트 책상 위로)에서 열어 두는 작업(시안 목록 19개 밖의 하나)
  { ai: 'claude', title: '배포 체크리스트 작성', cwd: '/Users/me/real-shop', ago: 90 },
];
// 서비스 봇 7개(기준 이름·상태): st = 실행 상태 표지. 봇은 API 로 만들고, 실행 기록은 sqlite 에 직접 넣어요(fixSvcRuns).
export const SVC_BOTS = [
  { name: 'CI 지킴이', handle: 'ci-guard', runs: [['needs_owner', 'webhook', 3], ['done', 'webhook', 60]], asks: [['owner/api #812 · 빌드 실패 분석', '박서준'], ['owner/web #377 · 린트 규칙 변경', '최유나'], ['owner/api #815 · 배포 승인 요청', '김하늘'], ['owner/infra #91 · 롤백 확인', '이동료']] },
  { name: '릴리스 봇', handle: 'release', runs: [['running', 'mention', 3]] },
  { name: 'PR 리뷰 봇', handle: 'pr-review', runs: [['waiting_mac', 'mention', 2], ['done', 'mention', 3]] },
  { name: '주간 보고 봇', handle: 'weekly', runs: [], nextSchedule: true },
  { name: '이슈 정리 봇', handle: 'triage', runs: [['failed', 'webhook', 60]] },
  { name: '의존성 업데이트', handle: 'deps', runs: [], paused: true },
  { name: '배포 알림 봇', handle: 'deploy-note', runs: [['done', 'schedule', 180]] },
];
// 봇 실행 기록(시각은 NOW 에서 거꾸로, 분 단위)
export function fixSvcRuns(db) {
  const bots = db.prepare('SELECT id, owner_id, handle FROM svc_bots').all();
  for (const spec of SVC_BOTS) {
    const bot = bots.find((b) => b.handle === spec.handle);
    if (!bot) continue;
    for (const [state, kind, ago] of spec.runs) {
      const t = NOW - ago * 60e3;
      const ended = ['done', 'failed', 'cancelled'].includes(state) ? t + 120e3 : null;
      db.prepare('INSERT INTO svc_bot_runs (bot_id, owner_id, kind, state, error, created_at, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(bot.id, bot.owner_id, kind, state, state === 'failed' ? 'forbidden' : '', t, t, ended);
    }
    if (spec.paused) db.prepare("UPDATE svc_bots SET state = 'paused' WHERE id = ?").run(bot.id);
    // 내 확인 필요: 목록 밖 사람의 요청이 멈춰 선 줄(svc_ext_asks, 주인이 [이번만 실행]·[늘 허용]·[무시] 하기 전까지 대기)
    for (const [i, [title, who]] of (spec.asks || []).entries()) {
      db.prepare("INSERT INTO svc_ext_asks (id, bot_id, owner_id, provider, reason, ext_user, ext_ref, depth, sealed_payload, state, created_at, expires_at) VALUES (?, ?, ?, 'github', 'not_listed', ?, ?, 0, '', 'pending', ?, ?)")
        .run(`shotask${bot.id}x${i}`.padEnd(22, '0'), bot.id, bot.owner_id, JSON.stringify({ id: `ext-${i}`, name: who }), JSON.stringify({ thread: `gh-${812 + i}`, label: title }), NOW - (3 + i) * 60e3, NOW + 24 * 3600e3);
    }
    // 다음 예약: 주간 보고는 내일 오전 9시
    if (spec.nextSchedule) {
      const next = new Date(NOW + 24 * 3600e3); next.setHours(9, 0, 0, 0);
      db.prepare("INSERT INTO svc_bot_triggers (bot_id, owner_id, kind, action, state, origin, schedule, missed, next_at, target_room, sealed, rev, created_at, updated_at) VALUES (?, ?, 'schedule', 'ai', 'on', 'self', ?, 'once', ?, NULL, '', 0, ?, ?)")
        .run(bot.id, bot.owner_id, JSON.stringify({ every: 'week', day: 1, time: '09:00' }), next.getTime(), NOW, NOW);
    }
  }
}
export const GROUPS = [['출시', ['deploy', 'ops']], ['디자인', ['design']]];
// 기준에는 있지만 앱에서 만들 수 없어 넣지 못한 것(보고용)
export const GAPS = [
  '봇(에이전트) 글: 이동료님의 봇·하늘봇 답, 작업 넘기기 카드, 봇 생각 중·실패 표시(AI 를 실행하지 않아서)',
  '서비스 봇 글(배포 알리미, 경보): 임시 서버에서 서비스 봇을 켜고 연결해야 해서 아직 못 넣음',
  '게임 카드(돌림판·사다리)·첨부 파일·링크 미리보기 카드',
  '채널 진행 단계("구현") 흐름과 작업 목록',
  '기준의 접속 점(온라인·자리 비움): 실제 접속 상태는 앱을 켠 사람만 켜짐',
  '"입장했어요" 같은 시스템 안내 글의 시각(서버가 지금 시각으로 만듦)',
];

// fetch 는 Host 머리글을 바꾸지 못해서, 서버가 받는 Host 를 제한했을 때(allowedHosts)는 http 로 직접 보냅니다.
function sendAs(host, url, { method, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { ...headers, Host: host } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); resolve({ ok: res.statusCode < 400, status: res.statusCode, json: async () => JSON.parse(text) }); });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function makeUser(base, host = '') {
  const c = { token: '' };
  c.api = async (method, path, body) => {
    const res = await (host ? (u, o) => sendAs(host, u, o) : fetch)(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${json.error?.message || res.status}`), { status: res.status, code: json.error?.code });
    return json;
  };
  c.vault = new KeyVault({ api: c.api, delayMs: 0, jitterMs: 0 });
  c.vault.on('problem', () => {});
  c.vault.on('ask', () => {});
  c.content = new Content({ vault: c.vault, api: c.api, resyncGapMs: 0 });
  c.req = (method, path, body) => c.content.request(method, path, body);
  return c;
}
async function login(c, email, password) {
  c.token = '';
  const r = await account.login(c.api, { email, password });
  c.token = r.token;
  c.user = r.user;
  c.vault.open({ userId: r.user.id, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey });
  await c.vault.sync();
  return c;
}

// 설명: base 는 임시 서버 주소(http://127.0.0.1:포트), db 는 그 서버의 sqlite(첫 계정을 회사 관리자로 올림), clock 은 makeClock().
// 돌려주는 값: { password, me: { email }, ids, gaps, live() }. 이 뒤 화면(앱·폰)은 나주인 계정으로 로그인만 하면 됩니다.
// host: 서버가 받는 Host 를 제한했을 때(allowedHosts) 보낼 이름
// empty: 사람·워크스페이스만 만들고 채널·다이렉트 메시지·글은 넣지 않음(빈 화면 촬영)
export async function buildWorld({ base, db, clock, password, host = '', log = () => {}, empty = false }) {
  const P = {};
  const gaps = [];
  const soft = async (what, fn) => { try { return await fn(); } catch (e) { gaps.push(`${what}: ${String(e.message || e).slice(0, 120)}`); log('건너뜀', what, String(e.message || e)); return null; } };
  clock.set(at(12, 1, 8, 50));
  // 가입: 첫 계정(나주인)이 앱 관리자. 같은 회사(example.invalid) 계정은 회사 관리자가 승인합니다.
  for (const key of Object.keys(PEOPLE)) {
    const c = makeUser(base, host);
    const p = PEOPLE[key];
    const r = await account.signup(c.api, { email: p.mail, name: p.name, title: p.title, password });
    if (key === 'me') db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(r.user.id);
    P[key] = { c, id: r.user.id, pending: r.user.status === 'pending' };
    if (key === 'me') await login(c, p.mail, password);
    else {
      const path = `/api/org/users/${r.user.id}`;
      await P.me.c.api('PATCH', path, await P.me.c.vault.beforeApi('PATCH', path, { status: 'active' })); // 승인할 때 전체 공간 열쇠를 새 사람용으로 잠가 함께 보냄
      await login(c, p.mail, password);
    }
  }
  const me = P.me.c;
  // 팀 공간
  clock.set(at(12, 1, 8, 55));
  const space = (await me.req('POST', '/api/spaces', { name: '가나다 팀' })).space;
  for (const key of ['lee', 'kim', 'park', 'choi']) await me.req('POST', `/api/spaces/${space.id}/members`, { userId: P[key].id });
  for (const key of ['lee', 'kim', 'park', 'choi']) await P[key].c.vault.sync();
  const ids = { space: space.id, rooms: {}, dms: {} };

  // 서버는 만든 시각을 실제 시계로 적으므로, 다 넣은 뒤 DB 의 시각을 기준 날짜에 맞게 고칩니다(방·글·고친 시각).
  const stamps = []; // [글 번호, 시각(ms), 고친 시각 여부]
  const roomTimes = new Map(); // 방 번호 → { created, last }
  const isoOf = (ms) => new Date(ms).toISOString();
  const sendAll = async (roomId, list, roomKey, members) => {
    const sent = [];
    for (const [when, who, text, o = {}] of list) {
      clock.set(at(...when));
      const c = P[who].c;
      const body = { kind: 'chat', body: text };
      if (o.reply !== undefined && sent[o.reply]) body.meta = { replyTo: sent[o.reply].id };
      if (o.poll) { body.poll = { question: o.poll.question, options: o.poll.options }; body.body = text; }
      let kind = 'chat';
      if (o.ask) {
        kind = 'question';
        Object.assign(body, { kind, targetUserIds: o.ask.to.map((k) => P[k].id) });
        body.meta = { ...(body.meta || {}), ...(o.ask.judge ? { needsDecision: true } : {}) };
      }
      const made = await soft(`${roomKey} 글`, async () => (await c.req('POST', `/api/rooms/${roomId}/messages`, body)).messages?.[0]);
      sent.push(made);
      if (!made) continue;
      stamps.push([made.id, at(...when)]);
      roomTimes.get(roomId).last = Math.max(roomTimes.get(roomId).last, at(...when));
      made.who = who;
      if (who !== 'me') roomTimes.get(roomId).sent.push(made.id);
      for (const [emoji, names] of o.rx || []) for (const n of names.filter((k) => members.includes(k))) await soft(`${roomKey} 반응`, () => P[n].c.req('POST', `/api/rooms/${roomId}/messages/${made.id}/reactions`, { emoji, on: true }));
      if (o.pin) await soft(`${roomKey} 공지`, () => c.req('POST', `/api/rooms/${roomId}/messages/${made.id}/pin`, { on: true }));
      if (o.poll) for (const [n, i] of o.poll.votes || []) await soft(`${roomKey} 투표`, () => P[n].c.req('POST', `/api/rooms/${roomId}/messages/${made.id}/poll`, { choices: [i] }));
      if (o.thread) {
        let t = at(...when);
        for (const [n, line] of o.thread) { t += 3 * 60e3; clock.set(t); const c2 = await soft(`${roomKey} 댓글`, async () => (await P[n].c.req('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: line, threadId: made.id })).messages?.[0]); if (c2) stamps.push([c2.id, t]); }
      }
      if (o.edit) { clock.set(at(...when) + 60e3); await soft(`${roomKey} 고침`, () => c.req('PATCH', `/api/rooms/${roomId}/messages/${made.id}`, { body: o.edit })); stamps.push([made.id, at(...when), at(...when) + 60e3]); }
      if (o.del) { clock.set(at(...when) + 60e3); await soft(`${roomKey} 삭제`, () => c.req('DELETE', `/api/rooms/${roomId}/messages/${made.id}`)); }
    }
  };

  for (const ch of empty ? [] : CHANNELS) {
    clock.set(at(11, 25, 9, 0) + CHANNELS.indexOf(ch) * 60e3);
    const [owner, ...rest] = ch.who.includes('me') ? ['me', ...ch.who.filter((k) => k !== 'me')] : ch.who;
    const room = (await P[owner].c.req('POST', '/api/rooms', { title: ch.title, kind: 'discussion', ai: 'none', spaceId: space.id, role: PEOPLE[owner].title, invite: rest.map((k) => ({ userId: P[k].id })) })).room;
    ids.rooms[ch.key] = room.id;
    roomTimes.set(room.id, { created: at(11, 25, 9, 0) + CHANNELS.indexOf(ch) * 60e3, last: 0, key: ch.key, unread: ch.unread ?? 0, sent: [] });
    for (const k of rest) await P[k].c.vault.sync();
    for (const k of rest) await soft(`${ch.title} 입장`, () => P[k].c.req('POST', `/api/rooms/${room.id}/join`, { role: PEOPLE[k].title, ai: 'none' }));
    await me.vault.sync();
    await sendAll(room.id, ch.msgs, ch.title, ch.who);
    if (ch.favorite) await soft('즐겨찾기', () => me.api('PATCH', `/api/rooms/${room.id}/prefs`, { favorite: true }));
    if (ch.muted) await soft('알림 끔', () => me.api('PATCH', `/api/rooms/${room.id}/prefs`, { muted: true }));
  }
  for (const dm of empty ? [] : DMS) {
    clock.set(at(11, 20, 8, 0));
    const snap = await soft(`${dm.key} 다이렉트`, () => me.req('POST', '/api/dm', { userId: P[dm.with].id }));
    const roomId = snap?.room?.id;
    if (!roomId) continue;
    ids.dms[dm.key] = roomId;
    if (dm.muted) await soft('알림 끔', () => me.api('PATCH', `/api/rooms/${roomId}/prefs`, { muted: true }));
    roomTimes.set(roomId, { created: at(11, 20, 8, 0), last: 0, key: 'dm-' + dm.key, unread: dm.unread ?? 0, sent: [] });
    await P[dm.with].c.vault.sync();
    await me.vault.sync();
    await sendAll(roomId, dm.msgs, dm.key + ' 다이렉트', ['me', dm.with]);
  }
  await soft('묶음', () => me.api('PUT', '/api/me/settings/chatGroups', { value: GROUPS.map(([name, keys], i) => ({ id: 'g' + (i + 1), name, roomIds: keys.map((k) => ids.rooms[k]).filter(Boolean) })) }));
  // 알림 몇 개가 쌓이도록: 안 읽은 글은 이미 위에서 남은 상태. 읽음 처리는 하지 않음.
  // 안 읽은 수를 기준에 맞춤(나주인이 아닌 사람이 쓴 글 중 마지막 N개만 안 읽음)
  for (const [roomId, info] of roomTimes) {
    const keep = Math.max(0, info.sent.length - info.unread);
    if (!info.unread) await soft('읽음', () => me.api('POST', `/api/rooms/${roomId}/read`, { all: true }));
    else if (keep > 0) await soft('읽음', () => me.api('POST', `/api/rooms/${roomId}/read`, { lastId: info.sent[keep - 1] }));
  }
  for (const b of empty ? [] : SVC_BOTS) await soft('서비스 봇 ' + b.name, () => me.req('POST', '/api/svc-bots', { name: b.name, handle: b.handle, hostDevice: 'shot-mac' }));
  // 시각 고치기
  db.exec('BEGIN');
  for (const [id, ms, editedMs] of stamps) db.prepare('UPDATE messages SET created_at = ?, edited_at = COALESCE(?, edited_at) WHERE id = ?').run(isoOf(ms), editedMs ? isoOf(editedMs) : null, id);
  for (const [roomId, info] of roomTimes) {
    db.prepare('UPDATE rooms SET created_at = ?, updated_at = ? WHERE id = ?').run(isoOf(info.created), isoOf(info.last || info.created), roomId);
    db.prepare('UPDATE members SET joined_at = ? WHERE room_id = ?').run(isoOf(info.created), roomId);
  }
  db.exec('COMMIT');
  clock.live();
  for (const p of Object.values(P)) p.c.vault.lock?.();
  return { password, me: { email: PEOPLE.me.mail, name: PEOPLE.me.name }, ids, gaps, live: () => clock.live() };
}


// 지어낸 세션의 대화 기록(Claude: SDK 세션 메시지, Codex: turns). 작업을 열면 진행 표시·할 일·바뀐 파일이 보이게 시안(ag.session)의 내용과 맞춰요.
// id 는 harness.writeFakes 가 목록에 넣은 번호(Claude 00000000-…0001부터 순서대로, Codex …00a1부터).
const iso = (min) => new Date(NOW - min * 60e3).toISOString();
const claudeUser = (sid, n, text, min) => ({ type: 'user', uuid: `${sid.slice(-4)}-u${n}`, session_id: sid, parent_tool_use_id: null, timestamp: iso(min), message: { role: 'user', content: [{ type: 'text', text }] } });
const claudeAsk = (sid, n, blocks, min) => ({ type: 'assistant', uuid: `${sid.slice(-4)}-a${n}`, session_id: sid, parent_tool_use_id: null, timestamp: iso(min), message: { role: 'assistant', content: blocks } });
const claudeResult = (sid, n, id, content, min) => ({ type: 'user', uuid: `${sid.slice(-4)}-r${n}`, session_id: sid, parent_tool_use_id: null, timestamp: iso(min), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
export function claudeTranscript(session, sid) {
  const ask = session.ask || `${session.title}을(를) 정리해 줘`;
  const ago = session.ago;
  if (session.title === '배포 체크리스트 작성') {
    return [
      claudeUser(sid, 1, "'배포 준비' 채널에서 정한 대로 목요일 정기 배포 체크리스트를 써 줘. 결제 회귀 시험 결과와 롤백 담당(박서준 님)도 넣어 줘.", ago + 8),
      claudeAsk(sid, 1, [{ type: 'thinking', thinking: '채널에서 정한 순서와 지난 배포 기록을 먼저 읽어야 해요.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'docs/release-notes.md' } }, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'scripts/rollback.sh' } }], ago + 7),
      claudeResult(sid, 1, 't1', '# 릴리스 노트\n- 1.0.41 결제 모듈 캐시 정리', ago + 7),
      claudeResult(sid, 2, 't2', '#!/bin/sh\ngit revert --no-edit "$1"', ago + 7),
      claudeAsk(sid, 2, [{ type: 'tool_use', id: 't3', name: 'TodoWrite', input: { todos: [
        { content: '배포 문서와 지난 기록 읽기', status: 'completed', activeForm: '배포 문서와 지난 기록 읽는 중' },
        { content: '결제 회귀 시험 결과 붙이기', status: 'completed', activeForm: '결제 회귀 시험 결과 붙이는 중' },
        { content: '롤백 절차와 담당 적기', status: 'in_progress', activeForm: '롤백 절차와 담당 적는 중' },
        { content: '체크리스트 파일 쓰기', status: 'pending', activeForm: '체크리스트 파일 쓰는 중' }] } }], ago + 6),
      claudeResult(sid, 3, 't3', 'Todos have been modified successfully', ago + 6),
      claudeAsk(sid, 3, [{ type: 'text', text: '체크리스트 초안을 정리했어요. 롤백 담당은 박서준 님으로 적고, 결제 회귀 시험은 통과로 표시했어요.' }], ago + 5),
    ];
  }
  if (session.title === '결제 모듈 캐시 비우는 순서 정리') {
    const edit = (id, file, from, to) => ({ type: 'tool_use', id, name: 'Edit', input: { file_path: file, old_string: from, new_string: to } });
    return [
      claudeUser(sid, 1, '결제 모듈에서 캐시를 비우는 순서가 꼬여 있어요. 승인 → 정산 → 알림 순서로 정리하고 시험도 돌려 줘.', ago + 30),
      claudeAsk(sid, 1, [{ type: 'thinking', thinking: '캐시를 지우는 곳이 세 군데라 순서를 먼저 확인해야 해요.' }, { type: 'tool_use', id: 'c1', name: 'Read', input: { file_path: 'src/payment/cache.js' } }, { type: 'tool_use', id: 'c2', name: 'Read', input: { file_path: 'src/payment/settle.js' } }], ago + 28),
      claudeResult(sid, 1, 'c1', 'export function clear() {}', ago + 28),
      claudeResult(sid, 2, 'c2', 'export function settle() {}', ago + 28),
      claudeAsk(sid, 2, [{ type: 'tool_use', id: 'c3', name: 'Bash', input: { command: 'npm test -- payment', description: '결제 시험 실행' } }], ago + 26),
      { ...claudeResult(sid, 3, 'c3', 'FAIL payment/cache.test.js\n  expected clear() before settle()', ago + 26), toolUseResult: { is_error: true } },
      claudeAsk(sid, 3, [edit('c4', 'src/payment/cache.js', 'clear();\nsettle();', 'settle();\nclear();'), edit('c5', 'src/payment/settle.js', 'notify();', 'clear();\nnotify();'), { type: 'tool_use', id: 'c6', name: 'Bash', input: { command: 'npm test -- payment', description: '결제 시험 다시 실행' } }], ago + 24),
      claudeResult(sid, 4, 'c4', 'The file has been updated.', ago + 24),
      claudeResult(sid, 5, 'c5', 'The file has been updated.', ago + 24),
      claudeResult(sid, 6, 'c6', 'PASS payment/cache.test.js', ago + 23),
      claudeAsk(sid, 4, [{ type: 'text', text: '캐시를 비우는 순서를 승인 → 정산 → 알림으로 맞췄어요.\n\n- `settle()` 앞에서 비우던 것을 뒤로 옮겼어요.\n- 알림을 보내기 직전에 한 번 더 비워요.\n- 처음 시험은 순서 때문에 실패했고, 고친 뒤 통과했어요.' }], ago + 22),
    ];
  }
  return [
    claudeUser(sid, 1, ask, ago + 4),
    claudeAsk(sid, 1, [{ type: 'text', text: '확인했어요. 바꿀 곳과 이유를 짧게 정리해 두었어요.' }], ago + 3),
  ];
}
export function codexTurns(session) {
  const started = Math.floor((NOW - (session.ago + 4) * 60e3) / 1000);
  return [{ id: 'turn-1', status: 'completed', startedAt: started, items: [
    { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: session.ask || `${session.title}을(를) 정리해 줘`, text_elements: [] }] },
    { type: 'agentMessage', id: 'm1', text: '확인했어요. 바꿀 곳과 이유를 짧게 정리해 두었어요.' },
  ] }];
}
