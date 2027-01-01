// 촬영용 임시 서버에 넣는 견본 자료 한 벌(Mac·폰 촬영이 같은 것을 씁니다).
// 가상 이름과 example.com 메일만 씁니다. 사람마다 Node 에서 실제 앱 핵심(app/core 와 같은 코드)으로 가입·로그인해,
// 앱이 직접 잠가 보내는 것과 같은 방식으로 방·메시지·반응을 만듭니다(서버는 내용을 볼 수 없는 모양 그대로).
// 시각은 서버 시계를 장면마다 돌려서 정합니다: buildWorld 가 끝나면 world.live() 로 "지금"이 NOW 에서 이어서 흐르게 합니다.
//   const clock = makeClock();  createRoomServer({ ..., clock: clock.now })  →  const world = await buildWorld({ base, db, clock });
import http from 'node:http';
import { josa } from '../core/roomTerms.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const WS = createRequire(new URL('../../server/package.json', import.meta.url))('ws'); // 서버가 쓰는 ws 로 접속(Host 머리글을 바꿀 수 있어서)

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
  me: { name: '나주인', title: '백엔드', mail: 'me@example.com' },
  lee: { name: '이동료', title: '기획', mail: 'lee@example.com' },
  kim: { name: '김하늘', title: '프론트', mail: 'kim@example.com' },
  park: { name: '박서준', title: 'QA', mail: 'park@example.com' },
  choi: { name: '최유나', title: '디자인', mail: 'choi@example.com' },
};

// 채널: who 는 만든 사람(첫 번째)과 초대받는 사람들. 메시지는 [시각, 글쓴이, 글, 옵션].
//   옵션: reply(앞 글 번호), thread(댓글 [글쓴이, 글, [시, 분]]들, 시각을 안 쓰면 3분 간격), rx([[이모지, 누른 사람들]]), pin, poll({question, options, votes:[[사람, 번호]]}),
//         ask({to:[사람], judge, dueAt}) 판정·질문 카드, edit(고친 글), del(지운 글), mention(글 안 @이름은 본문에 그대로 씀)
//         calls([사람]) 그 사람의 봇을 부르는 글(callState: 'working' 조사 중 · 'failed' 답하지 못함 · 없으면 답을 기다림),
//         bot({to: 부른 글 번호, handoff: {title, summary}, by: 대신 부른 사람}) 글쓴이의 봇이 올리는 글, svc(서비스 봇 이름 키) 서비스 봇 글
const D = (h, m) => [12, 5, h, m]; // 오늘
const Y = (h, m) => [12, 4, h, m]; // 어제
export const CHANNELS = [
  { key: 'deploy', title: '배포 준비', tone: 0, description: '12월 3일 정기 배포', who: ['lee', 'kim', 'park', 'me'], favorite: true, msgs: [
    [[12, 1, 9, 10], 'lee', '이번 주 정기 배포는 목요일이에요. 체크리스트는 채널 정보 › 파일에 올려 둘게요.', { rx: [['👍', ['me', 'kim', 'park']]] }],
    [[12, 1, 9, 11], 'lee', '롤백 담당은 이번에도 서준 님이 맡아 주세요.'],
    [D(13, 40), 'park', '롤백 절차: 1) 트래픽 차단 2) 이전 이미지 태그로 재배포 3) DB 마이그레이션 down 실행'],
    [D(14, 8), 'kim', '결제 화면 회귀 시험 다 돌렸어요. **실패 0건**이에요.', { pin: true, rx: [['🎉', ['lee', 'park', 'choi']], ['✅', ['me']]], thread: [['lee', '고생했어요! 리포트 링크도 같이 올려 줄래요?', [14, 10]], ['kim', '채널 정보 › 파일에 올렸어요.', [14, 12]], ['park', '시험 서버에서도 한 번 더 돌려 볼게요.', [14, 14]]] }],
    [D(14, 11), 'lee', '@나주인 배포 시각을 목요일 오후 2시로 해도 될까요? 판정 부탁드려요.', { ask: { to: ['me'], judge: true } }],
    [D(14, 12), 'me', '@나주인님의 봇 배포 체크리스트 정리해 줘', { calls: ['me'] }],
    [D(14, 12), 'me', '체크리스트를 저장소 파일로 쓰려면 파일을 수정해야 해서 작업 공간에서 할게요.', { bot: { to: 5, handoff: { title: '배포 체크리스트 정리', summary: '저장소의 배포 절차(docs/deploy.md)와 지난 배포 기록 3건을 읽고, 이번 주 정기 배포 체크리스트를 docs/deploy-checklist.md 로 정리해요.' } } }],
    [D(14, 15), 'lee', '지난 3번의 배포 기록을 보면 결제 회귀 시험이 끝난 뒤 평균 40분 안에 배포했어요. 목요일 오후 2시면 여유가 있어요.', { bot: { by: 'park' }, rx: [['👀', ['park']]] }],
    [D(14, 20), 'lee', '**배포 파이프라인** · `release/1.0.41` 빌드가 끝났어요. 시험 서버에 올렸어요.', { svc: 'deploy-note' }],
    [D(14, 21), 'park', '@하늘봇 시험 서버 상태 확인해 줄래요?', { calls: ['kim'] }],
  ], phoneMsgs: [ // 폰 기준 화면은 같은 채널에 다른 글을 보여 줘요(폰 촬영에서만 씀)
    [[11, 30, 9, 12], 'lee', '오늘 배포 순서 정리해 볼게요. 체크리스트는 위키에 올려 두었어요.', { rx: [['👍', ['kim', 'me']]] }],
    [[11, 30, 9, 20], 'kim', '스테이징에서 결제 화면만 한 번 더 볼게요'],
    [D(10, 2), 'park', '어제 e2e 결과 공유드려요. 결제 2건 실패가 있었어요', { thread: [['lee', '2건 다 결제 승인 단계에서 멈췄네요', [10, 20]], ['kim', '스테이징 결제 모듈 타임아웃이 5초라 그런 것 같아요', [10, 31]], ['lee', '재시도 붙이면 될 것 같아요. 나주인님이 봐 주실래요?', [10, 40]]] }],
    [D(10, 15), 'me', '실패한 2건은 타임아웃이라 재시도 붙였어요'],
    [D(10, 15), 'me', '@이동료님의 봇 오늘 배포 전 확인할 것 정리해 줘', { calls: ['lee'] }],
    [D(10, 16), 'lee', '배포 전에 확인할 것을 정리했어요.\n1. 결제 재시도 3회가 스테이징에 올라갔는지\n2. 마이그레이션 `0042_cart_qty` 되돌리기 스크립트\n3. 배포 알림 채널에 담당자 지정', { bot: { to: 4 } }],
    [D(10, 16), 'lee', '결제 2건이 타임아웃으로 실패했어요. 재시도 3회로 운영에 올려도 될까요?', { bot: {}, ask: { to: ['me'], judge: true, due: [18, 0] }, draft: { by: 'me', title: '결제 재시도 3회로 충분한지 판정해 주세요', text: '재시도 3회로 충분해 보여요. 스테이징에서 한 번 더 확인한 뒤 운영에 올리면 됩니다.' } }],
    [D(16, 10), 'lee', '확인했어요. 재시도 붙인 거 스테이징에 올라갔나요?', { reply: 3 }],
    [D(16, 12), 'lee', '배포 체크리스트 3번까지 끝냈어요. 4번은 @김하늘 님이 봐 주세요', { rx: [['👀', ['kim']]] }],
  ], phoneUnread: 2 },
  { key: 'lunch', title: '점심방', tone: 2, who: ['lee', 'kim', 'choi', 'park', 'me'], unread: 2, msgs: [
    [D(12, 4), 'lee', '오늘 점심 어디로 갈까요?', { poll: { question: '점심 메뉴', options: ['쌀국수', '김치찌개', '샐러드'], votes: [['lee', 0], ['kim', 0], ['choi', 1], ['me', 1]] } }],
    [D(12, 5), 'kim', '저는 국물이 당겨요.', { rx: [['🍜', ['kim', 'lee']], ['👍', ['choi']]] }],
    [D(12, 6), 'me', '쌀국수에 한 표요'],
    [D(12, 8), 'choi', '정하기 어려우면 돌림판으로 정해요!'],
    [D(12, 10), 'lee', '@나주인 계산은 사다리로 해요 😄'],
    [D(12, 11), 'me', '좋아요, 저 지금 내려가요'],
  ], phoneUnread: 2, phoneMsgs: [
    [D(11, 40), 'lee', '@나주인 기다리는 동안 오목 한 판 해요'],
    [D(11, 48), 'choi', '오늘 점심 후보를 선택지로 정해 주세요.', { bot: {} }],
  ] },
  { key: 'design', title: '디자인 고도화', tone: 3, who: ['choi', 'kim', 'park', 'me'], msgs: [
    [Y(10, 20), 'choi', '버튼 눌림 크기 확인 부탁해요.', { thread: [['kim', '배포 전에 버튼 눌림 크기만 한 번 더 봐 주세요.']] }],
    [Y(10, 24), 'choi', '채널 목록 새 시안이에요. 선택 표시가 미끄러지게 바꿨어요.', { rx: [['😍', ['kim', 'lee']]], thread: [['kim', '움직임이 자연스러워요.'], ['me', '채널 목록에도 같은 움직임을 넣을게요'], ['choi', '좋아요!'], ['kim', '어두운 화면도 같이 봐요.'], ['choi', '네, 내일까지 올릴게요.']] }],
    [Y(10, 30), 'kim', '탭 표시가 미끄러지니까 어디로 옮겼는지 바로 보여요. 참고 글도 같이 봐 주세요.\nhttps://example.com/articles/sliding-tab-motion'],
    [Y(10, 32), 'me', '채널 목록에도 같은 움직임을 넣을게요', { rx: [['👍', ['choi', 'kim']]] }],
    [Y(10, 33), 'me', '시안 원본 파일도 받아 둘게요.'],
    [D(9, 41), 'choi', '@나주인님의 봇 어제 시안에서 바뀐 점을 세 줄로 정리해 줄래요?', { calls: ['me'], callState: 'working' }],
    [D(9, 50), 'kim', '앗 이 메시지는 잘못 올렸어요.', { del: true }],
    [D(9, 52), 'kim', '어두운 화면에서 탭 표시 대비가 조금 낮아요. 3:1 은 넘는지 봐야 해요.', { reply: 0, edit: '어두운 화면에서 탭 표시 대비가 조금 낮아요. 3:1 은 넘는지 봐야 해요.' }],
  ], phoneMsgs: [
    [Y(10, 20), 'choi', '버튼 눌림 크기 확인 부탁해요.'],
    [D(10, 20), 'kim', '사진 1장'],
  ] },
  { key: 'weekly', title: '주간 회의', tone: 4, who: ['lee', 'kim', 'park', 'choi', 'me'], msgs: [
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
  ], phoneMuted: true, phoneUnread: 4, phoneMsgs: [
    [Y(10, 0), 'lee', '주간 회의 자료 올렸어요.'],
    [Y(10, 5), 'kim', '확인했어요'],
    [Y(10, 10), 'choi', '저도 확인했어요'],
    [Y(18, 30), 'park', '다음 주 회의는 목요일로 옮겨요.'],
  ] },
  { key: 'ops', title: '운영 장애 대응', tone: 1, who: ['lee', 'park', 'me'], muted: true, msgs: [
    [[11, 30, 3, 12], 'lee', '**경보** · 결제 API 응답 시간이 2초를 넘었어요(5분 평균 2.4초).', { svc: 'deploy-note' }],
    [[11, 30, 3, 20], 'park', '@이동료님의 봇 최근 배포 중에 결제 쪽 바뀐 것 찾아 줘', { calls: ['lee'], callState: 'failed' }],
    [[12, 5, 9, 5], 'lee', '새벽 경보는 DB 연결 풀 문제였어요. 정리해서 공유할게요.'],
  ], phoneMsgs: [[[11, 26, 3, 20], 'park', '새벽에 결제 API 응답이 느렸어요.']] },
  { key: 'infra', title: '인프라 점검', tone: 5, who: ['lee', 'park', 'me'], msgs: [], phoneTitle: '인프라 알림', phoneMsgs: [[[11, 27, 18, 2], 'lee', '배포 파이프라인이 끝났어요 · 3분 12초']] },
  // 내가 아직 들어가지 않은 공개 채널: '채널 둘러보기'에 보임(내 채널 목록에는 없음)
  { key: 'notice', title: '사내 공지', public: true, description: '회사 소식과 행사 안내', who: ['lee', 'kim', 'park'], msgs: [[[12, 1, 9, 0], 'lee', '12월 송년회는 19일 금요일이에요.']] },
  // SHOT_LONG_NAMES=1: 긴 채널 이름·긴 설명·긴 메시지가 줄을 넘칠 때를 눌러 보는 점검용(폰 r8 점검). 평소 촬영에는 없어요.
  ...(process.env.SHOT_LONG_NAMES ? [{ key: 'long', title: '2026년 하반기 결제 시스템 개편과 배포 자동화 태스크포스 논의', tone: 4, description: '결제 재시도 정책, 배포 파이프라인 자동화, 장애 대응 순서를 한곳에서 정리하고 결정하는 채널이에요. 회의록과 체크리스트는 채널 정보의 파일에 모아 둬요.', who: ['lee', 'kim', 'me'], unread: 1, msgs: [
    [D(15, 30), 'lee', '긴 글 점검: 다음 주 화요일 오후 2시 배포 전에 결제 재시도 3회 정책, 마이그레이션 0042_cart_qty 되돌리기 스크립트, 배포 알림 채널 담당자 지정, 시험 서버 결제 모듈 타임아웃 5초→10초 변경, 알림 문구 검수, 롤백 리허설 일정까지 모두 확인해 주세요. 아주긴영문없는한단어처럼붙여쓴문장이줄끝을넘어갈때도화면밖으로밀리지않는지확인해요https://example.com/a/very/long/path/that/keeps/going/without/any/break/release-checklist-2026-12'],
  ] }] : []),
];
// 폰 기준 화면의 다이렉트 메시지: 세 사람만, 마지막 글이 다름
export const PHONE_DMS = [
  { key: 'lee', with: 'lee', unread: 1, msgs: [[D(14, 58), 'lee', '오늘 배포 끝나고 시간 괜찮아요?'], [D(15, 0), 'me', '네, 5시 이후면 괜찮아요'], [D(15, 2), 'lee', '내일 오전에 잠깐 얘기할 수 있어요?']] },
  { key: 'kim', with: 'kim', msgs: [[[11, 30, 9, 50], 'kim', '시안 파일 올렸어요'], [[11, 30, 10, 0], 'me', '확인했어요, 고마워요']] },
  { key: 'park', with: 'park', msgs: [[[11, 26, 17, 0], 'park', '테스트 결과 공유드려요. 결제 2건이 실패했어요']] },
];
export const DMS = [
  { key: 'lee', with: 'lee', favorite: true, msgs: [
    [D(15, 38), 'lee', '나주인 님, 배포 공지 초안 봐 주실 수 있어요?'],
    [D(15, 39), 'lee', '회의실 예약했어요. 4시에 봬요.'],
    [D(15, 41), 'me', '네, 지금 볼게요'],
  ] },
  { key: 'kim', with: 'kim', msgs: [[Y(18, 2), 'kim', '시안 링크 보냈어요. 내일 같이 봐요.', { rx: [['👀', ['me']]] }]] },
  { key: 'choi', with: 'choi', unread: 2, msgs: [[[11, 27, 16, 10], 'choi', '아이콘 묶음 정리해서 올렸어요.'], [[11, 27, 16, 12], 'choi', '확인 부탁해요']] },
  { key: 'park', with: 'park', muted: true, msgs: [[[11, 20, 11, 0], 'park', '시험 계정 비밀번호 바꿨어요. 설정 › 계정에서 확인해 주세요.']] },
];
// 즐겨찾는 대화 묶음(제목, 안에 넣을 채널 key)
// 내 메모(오래된 것부터 넣음). ago 는 지금(NOW)으로부터 몇 시간 전으로 보일지.
// day: 찍는 날에서 며칠 뒤의 메모인지(없으면 날짜를 정하지 않은 메모, 목록에만 있어요)
export const MEMOS = [
  { text: '디자인 고도화 정리\n- 홈은 날짜 제목과 숫자 카드로\n- 알림은 처리할 것만\n- 설정에 연결 탭이 생김\n- 접속자 창은 열린 채로 바뀜\n- 계정 전환 전에 확인 창이 떠요\n마지막으로 밝은 화면과 어두운 화면, 강조색 다섯 가지를 모두 눌러 보기', ago: 3, day: 0 },
  { text: '점심 예약: 12시 30분, 4명', ago: 3, day: 0 },
  { text: '금요일 회고 때 이야기할 것: 롤백 절차, 알림 소리 크기', ago: 24, day: -1 },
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
// SHOT_LONG=1: 긴 기록을 보이는 줄만 그리는 모습(PR 5)을 찍으려는 때만 아주 긴 세션 하나를 더합니다.
export const LONG_TITLE = '긴 기록 살펴보기';
export const COMPACT_TITLE = '장바구니 합계 고치고 이어서 시험';
// SHOT_WIDE=1: 채널 작업 공간의 가짜 세션(shot-ws-1)이 에이전트 목록에도 있게 해서 [넓게 보기]가 열 줄을 찾게 합니다.
export const SESSIONS = [
  ...(process.env.SHOT_WIDE ? [{ ai: 'claude', title: '배포 체크리스트 정리', cwd: '/Users/me/real-shop', ago: 5, fixedId: 'shot-ws-1' }] : []),
  ...(process.env.SHOT_LONG ? [{ ai: 'claude', title: LONG_TITLE, cwd: '/Users/me/real-shop', ago: 20 }] : []),
  // SHOT_COMPACT: 대화 요약본(isCompactSummary)이 든 Claude 지난 대화(지난 대화 화면의 접힌 '기록을 요약하고 이어 감' 줄 촬영용)
  ...(process.env.SHOT_COMPACT ? [{ ai: 'claude', title: COMPACT_TITLE, cwd: '/Users/me/real-shop', ago: 2 }] : []),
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
// 봇 대화(촬영): 릴리스 봇에 플랫폼(Claude)을 정하고, 주인 열쇠로 잠근 대화 요약 두 개(마크다운 답 · 설정 카드 둘)를 넣어요.
// hangul-ok-start: 촬영 견본 글(사람·봇이 쓴 글)
export const SVC_CHAT = {
  handle: 'release',
  settings: { platform: 'claude', permission: 'ask', model: '', effort: '' },
  runs: [
    { ago: 40, ask: '지난주 릴리스에서 바뀐 것을 정리해 줘', text: '지난주 릴리스(`1.0.40` → `1.0.41`)에서 바뀐 것이에요.\n\n- **결제**: 카드 결제 재시도 간격을 3초로 늘렸어요.\n- **알림**: 푸시 알림 묶음 보내기를 켰어요.\n- **버그 수정**: 장바구니 합계가 0원으로 보이던 문제\n\n```sh\ngit log v1.0.40..v1.0.41 --oneline\n```' },
    { ago: 12, ask: '매일 아침 9시에 CI 실패를 요약해서 #배포 채널에 올려 줘', text: '평일 오전 9시에 어제 CI 실패를 모아 요약하고 #배포 채널에 올릴게요. 아래 카드에서 [켜기]를 누르면 바로 시작해요. 결과를 올리려면 저를 #배포 채널에 두어야 해서 그 카드도 함께 드려요.',
      setups: (room) => [
        { type: 'schedule', title: '평일 아침 CI 실패 요약', schedule: { every: 'weekdays', time: '09:00', tz: 'Asia/Seoul' }, room, instructions: '어제 CI 실패를 저장소별로 묶어 원인 한 줄과 함께 요약해 줘' },
        { type: 'place', room },
        { type: 'settings', effort: 'high' },
      ] },
  ],
};
// hangul-ok-end
export function fixSvcChat(db, keys, { seal, roomId = null } = {}) {
  if (!keys || typeof seal !== 'function') return;
  const bot = db.prepare('SELECT id, owner_id, rev FROM svc_bots WHERE handle = ? AND owner_id = ?').get(SVC_CHAT.handle, keys.userId);
  if (!bot) return;
  const rev = (bot.rev || 0) + 1;
  db.prepare('UPDATE svc_bots SET sealed = ?, rev = ? WHERE id = ?').run(seal(SVC_CHAT.settings, keys, { key: `svcbot:${bot.id}`, rev }), rev, bot.id);
  for (const r of SVC_CHAT.runs) {
    const t = NOW - r.ago * 60e3;
    const id = Number(db.prepare("INSERT INTO svc_bot_runs (bot_id, owner_id, kind, state, asker_id, platform, created_at, started_at, ended_at) VALUES (?, ?, 'chat', 'done', ?, 'claude', ?, ?, ?)").run(bot.id, bot.owner_id, bot.owner_id, t, t, t + 60e3).lastInsertRowid);
    const summary = { ask: r.ask, text: r.text, ...(r.setups ? { setups: r.setups(roomId) } : {}) };
    db.prepare('UPDATE svc_bot_runs SET sealed_summary = ? WHERE id = ?').run(seal(summary, keys, { key: `svcrun:${id}`, rev: 1 }), id);
  }
}
// 봇 실행 기록(시각은 NOW 에서 거꾸로, 분 단위)
export function fixSvcRuns(db, specs = SVC_BOTS) {
  const bots = db.prepare('SELECT id, owner_id, handle FROM svc_bots').all();
  for (const spec of specs) {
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
        .run(bot.id, bot.owner_id, JSON.stringify({ cron: '0 9 * * 1', tz: 'Asia/Seoul' }), next.getTime(), NOW, NOW);
    }
  }
}
// 채널마다 봇을 켠 사람과 그 플랫폼(사람의 봇은 방에서 고른 플랫폼으로 일해요). 이 밖의 사람·채널은 봇을 쓰지 않음.
export const BOT_AI = { deploy: { me: 'claude', lee: 'kiro', kim: 'codex' }, design: { me: 'claude' }, ops: { lee: 'kiro' } };
export const BOT_AI_PHONE = { deploy: { me: 'claude', lee: 'claude' }, lunch: { choi: 'codex' } }; // 폰 기준 화면의 채널은 이동료님의 봇이 Claude 로 일해요
export const BOT_ALIAS = { kim: '하늘봇' };
// 접속 표시: 이 사람들만 앱을 켠 것처럼 임시 서버에 접속해 둡니다(김하늘은 자리 비움, 박서준은 접속하지 않음). 봇을 부를 때만 잠깐 접속했다가 끊어요.
export const ONLINE = ['lee', 'choi'];
// 진행 단계가 있는 채널(기능 개발 채널): 단계 이름·지금 단계 번호(0부터)·할 일(상태: done · doing · todo)
export const FLOW = {
  deploy: {
    stages: ['기획(기술검토 포함)', '디자인 결정', '프론트 전달', '구현', '검증·확정'], at: 3,
    tasks: [['배포 절차 문서 읽기', 'done'], ['지난 배포 기록 3건 정리', 'done'], ['롤백 절차 확인', 'done'], ['체크리스트 파일 쓰기', 'doing'], ['배포 공지 초안', 'todo']],
    workAgo: 9, // 분 단위: 내 봇이 '작업 중'이 된 때(화면은 몇 분째로 보임)
  },
};
// 서비스 봇 글을 올리는 봇(주인: lee). 채널에 붙여 두고 글을 올려요.
export const SVC_POSTERS = { 'deploy-note': { name: '배포 알리미', handle: 'deploy-alert', owner: 'lee', rooms: ['deploy', 'ops'] } };
export const GROUPS = [['출시', ['deploy', 'ops']], ['디자인', ['design', 'dm-choi']], ['자주 연락', ['dm-lee', 'dm-kim']]]; // dm- 으로 시작하는 것은 다이렉트 메시지
// 기준에는 있지만 앱에서 만들 수 없어 넣지 못한 것(보고용)
export const GAPS = [
  '봇 글은 봇 주인 계정이 올리고 호출 상태는 서버 표에 직접 적었어요(AI 를 실행하지 않음). 봇이 "생각 중"인 줄은 앱이 봇을 부른 글 아래에 보이는 "조사하고 있어요" 줄로 나옴',
  '게임 카드(돌림판·사다리)·첨부 파일·링크 미리보기 카드',
  '진행 줄의 "확인할 것 N"과 "N분째": 확인할 것은 이 Mac 의 흐름 실행 기록에서만 생기고, 분째는 서버가 접속 시각을 실제 시계로 적어서 기준 날짜와 맞지 않음',
  '"기억했어요" 카드·보내는 중 표시: 방 기억은 봇이 답할 때만 글 번호와 함께 저장되고, 보내는 중은 연결이 끊긴 앱에서만 생김',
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
  c.content = new Content({ vault: c.vault, api: c.api, resyncGapMs: 0, liveNames: () => true });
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

// 임시 서버에 앱을 켠 사람처럼 접속합니다(접속 점·봇 준비 상태·진행 줄). 사람마다 소켓 하나, 주소에 Host 제한이 있으면(host) 만들지 않아요.
async function openSocket(base, user, device, host = '') {
  const ws = new WS(base.replace(/^http/, 'ws') + '/ws', { headers: host ? { Host: host } : {} });
  const sock = { ws, device, send: (msg) => ws.send(JSON.stringify(msg)), timer: null };
  await new Promise((resolve, reject) => {
    ws.on('error', () => reject(new Error('접속하지 못했어요')));
    ws.on('message', (data) => { try { if (JSON.parse(String(data)).type === 'hello') resolve(); } catch {} });
    ws.on('open', () => sock.send({ type: 'auth', token: user.c.token, proto: Number(ROOM_PROTO), client: 'mac', device }));
  });
  sock.send({ type: 'flow_capable' });
  sock.timer = setInterval(() => { try { sock.send({ type: 'ping', away: false }); sock.send({ type: 'active' }); } catch {} }, 15e3);
  sock.timer.unref?.();
  sock.close = () => { clearInterval(sock.timer); try { ws.close(); } catch {} };
  return sock;
}

// 설명: base 는 임시 서버 주소(http://127.0.0.1:포트), db 는 그 서버의 sqlite(첫 계정을 회사 관리자로 올림), clock 은 makeClock().
// 돌려주는 값: { password, me: { email }, ids, gaps, live() }. 이 뒤 화면(앱·폰)은 나주인 계정으로 로그인만 하면 됩니다.
// host: 서버가 받는 Host 를 제한했을 때(allowedHosts) 보낼 이름
// empty: 사람·워크스페이스만 만들고 채널·다이렉트 메시지·글은 넣지 않음(빈 화면 촬영)
const DEFAULT_WORLD = { PEOPLE, CHANNELS, SVC_BOTS, PHONE_DMS, SVC_POSTERS, FLOW, GROUPS, BOT_ALIAS };
export async function buildWorld({ base, db, clock, password, host = '', log = () => {}, empty = false, phone = false, fixture = {} }) {
  const { PEOPLE, CHANNELS, SVC_BOTS, PHONE_DMS, SVC_POSTERS, FLOW, GROUPS, BOT_ALIAS } = { ...DEFAULT_WORLD, ...fixture };
  const BOTS = phone ? { ...BOT_AI, ...BOT_AI_PHONE } : BOT_AI;
  const P = {};
  const gaps = [];
  const soft = async (what, fn) => { try { return await fn(); } catch (e) { gaps.push(`${what}: ${String(e.message || e).slice(0, 120)}`); log('건너뜀', what, String(e.message || e)); return null; } };
  clock.set(at(12, 1, 8, 50));
  // 가입: 첫 계정(나주인)이 앱 관리자. 같은 회사(example.com) 계정은 회사 관리자가 승인합니다.
  for (const key of Object.keys(PEOPLE)) {
    if (key === 'choi') db.prepare("UPDATE sqlite_sequence SET seq = 5 WHERE name = 'users'").run(); // 사람 얼굴 색은 번호를 6으로 나눈 나머지(최유나는 기준과 같은 0번 색)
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
  // 봇 별칭(하늘봇)·접속: 봇 호출에 필요한 "봇 주인이 준비됨" 표시를 위해 봇을 쓰는 사람이 접속해 둠
  for (const [key, alias] of Object.entries(BOT_ALIAS)) await soft('봇 별칭', () => P[key].c.api('PUT', '/api/me/bot', { alias }));
  const socks = {};
  for (const key of new Set([...ONLINE, ...Object.values(BOTS).flatMap((m) => Object.keys(m))])) socks[key] = await soft('접속 ' + key, () => openSocket(base, P[key], 'shot-' + key, host));
  // 팀 공간
  clock.set(at(12, 1, 8, 55));
  const space = (await me.req('POST', '/api/spaces', { name: fixture.spaceName || '가나다 팀' })).space;
  for (const key of ['lee', 'kim', 'park', 'choi']) await me.req('POST', `/api/spaces/${space.id}/members`, { userId: P[key].id });
  for (const key of ['lee', 'kim', 'park', 'choi']) await P[key].c.vault.sync();
  const ids = { space: space.id, rooms: {}, dms: {} };

  // 서버는 만든 시각을 실제 시계로 적으므로, 다 넣은 뒤 DB 의 시각을 기준 날짜에 맞게 고칩니다(방·글·고친 시각).
  const stamps = []; // [글 번호, 시각(ms), 고친 시각 여부]
  const roomTimes = new Map(); // 방 번호 → { created, last }
  const isoOf = (ms) => new Date(ms).toISOString();
  const sendAll = async (roomId, list, roomLabel, members, roomKey) => {
    const patchMeta = (id, fn) => { const meta = JSON.parse(db.prepare('SELECT meta FROM messages WHERE id = ?').get(id).meta || '{}'); fn(meta); db.prepare('UPDATE messages SET meta = ? WHERE id = ?').run(JSON.stringify(meta), id); };
    const sent = [];
    for (const [when, who, text, o = {}] of list) {
      clock.set(at(...when));
      const c = P[who].c;
      const body = { kind: 'chat', body: text };
      if (o.reply !== undefined && sent[o.reply]) body.meta = { replyTo: sent[o.reply].id };
      if (o.calls) body.meta = { ...(body.meta || {}), aiMentions: o.calls.map((k) => P[k].id) };
      if (o.bot || o.svc) body.asAi = true;
      if (o.svc) body.meta = { svcBot: { id: svcIds[o.svc] } };
      const src = o.bot?.to !== undefined ? sent[o.bot.to] : null;
      if (src) { // 부른 글에 답하는 봇 글: 봇 주인이 호출을 맡은 상태로 만들어야 서버가 받아요(맡은 기기 표시는 실제 시각으로)
        const row = db.prepare('SELECT meta, body_rev FROM messages WHERE id = ?').get(src.id);
        const meta = JSON.parse(row.meta || '{}');
        const owner = String(P[who].id);
        meta.aiMentionClaims = { ...(meta.aiMentionClaims || {}), [owner]: { device: 'shot-' + who, ai: BOTS[roomKey]?.[who], at: new Date().toISOString() } };
        meta.aiMentionStates = { ...(meta.aiMentionStates || {}), [owner]: 'working' };
        db.prepare('UPDATE messages SET meta = ? WHERE id = ?').run(JSON.stringify(meta), src.id);
        body.meta = { ...(body.meta || {}), aiMentionReplyTo: src.id, replyTo: src.id, ...(src.who !== who ? { botRequestBy: P[src.who].id } : {}) };
        body.aiMentionDevice = 'shot-' + who;
        body.aiMentionRevision = row.body_rev;
        body.clientId = `ai-mention-${src.id}-${P[who].id}`;
        if (o.bot.handoff) body.meta.botHandoff = { state: 'ask', title: o.bot.handoff.title, summary: o.bot.handoff.summary };
      }
      if (o.poll) { body.poll = { question: o.poll.question, options: o.poll.options }; body.body = text; }
      let kind = 'chat';
      if (o.ask) {
        kind = 'question';
        Object.assign(body, { kind, targetUserIds: o.ask.to.map((k) => P[k].id) });
        body.meta = { ...(body.meta || {}), ...(o.ask.judge ? { needsDecision: true } : {}) };
      }
      const made = await soft(`${roomLabel} 글`, async () => (await c.req('POST', `/api/rooms/${roomId}/messages`, body)).messages?.[0]);
      sent.push(made);
      if (!made) continue;
      if (o.bot?.handoff) patchMeta(made.id, (meta) => { meta.botHandoff = { ...meta.botHandoff, state: o.bot.handoff.state || 'accepted', acceptedAt: new Date().toISOString() }; }); // 주인이 이미 넘긴 카드
      if (o.bot?.by) patchMeta(made.id, (meta) => { meta.botRequestBy = P[o.bot.by].id; });
      if (o.callState) patchMeta(made.id, (meta) => { // 호출한 글의 봇 진행 표시: 조사 중이거나 답하지 못함
        const owner = String(P[o.calls[0]].id);
        meta.aiMentionStates = { ...(meta.aiMentionStates || {}), [owner]: o.callState };
        if (o.callState === 'working') meta.aiMentionClaims = { ...(meta.aiMentionClaims || {}), [owner]: { device: 'shot-' + o.calls[0], ai: BOTS[roomKey]?.[o.calls[0]], at: new Date().toISOString() } };
      });
      if (o.ask?.due) patchMeta(made.id, (meta) => { meta.dueAt = new Date(at(12, 5, ...o.ask.due)).toISOString(); }); // 판정 기한(서버 시계와 달라 표에 직접 적음)
      stamps.push([made.id, at(...when)]);
      if (o.draft) { // 질문을 받은 사람의 봇이 초안을 올리면 서버가 그 사람에게 판정 요청 카드를 만들어요
        clock.set(at(...when) + 60e3);
        const made2 = await soft(`${roomLabel} 판정 요청`, async () => (await P[o.draft.by].c.req('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_draft', asAi: true, parentId: made.id, body: o.draft.text, meta: { title: o.draft.title } })).messages);
        for (const m2 of made2 || []) stamps.push([m2.id, at(...when) + 60e3]);
      }
      roomTimes.get(roomId).last = Math.max(roomTimes.get(roomId).last, at(...when));
      made.who = who;
      if (who !== 'me') roomTimes.get(roomId).sent.push(made.id);
      for (const [emoji, names] of o.rx || []) for (const n of names.filter((k) => members.includes(k))) await soft(`${roomLabel} 반응`, () => P[n].c.req('POST', `/api/rooms/${roomId}/messages/${made.id}/reactions`, { emoji, on: true }));
      if (o.pin) await soft(`${roomLabel} 공지`, () => c.req('POST', `/api/rooms/${roomId}/messages/${made.id}/pin`, { on: true }));
      if (o.poll) for (const [n, i] of o.poll.votes || []) await soft(`${roomLabel} 투표`, () => P[n].c.req('POST', `/api/rooms/${roomId}/messages/${made.id}/poll`, { choices: [i] }));
      if (o.thread) {
        let t = at(...when);
        for (const [n, line, hm] of o.thread) { t = hm ? at(...when.slice(0, 2), ...hm) : t + 3 * 60e3; clock.set(t); const c2 = await soft(`${roomLabel} 댓글`, async () => (await P[n].c.req('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: line, threadId: made.id })).messages?.[0]); if (c2) stamps.push([c2.id, t]); }
      }
      if (o.edit) { clock.set(at(...when) + 60e3); await soft(`${roomLabel} 고침`, () => c.req('PATCH', `/api/rooms/${roomId}/messages/${made.id}`, { body: o.edit })); stamps.push([made.id, at(...when), at(...when) + 60e3]); }
      if (o.del) { clock.set(at(...when) + 60e3); await soft(`${roomLabel} 삭제`, () => c.req('DELETE', `/api/rooms/${roomId}/messages/${made.id}`)); }
    }
  };

  // 서비스 봇 글을 올리는 봇: 주인이 만들고 채널에 붙여 둠(글은 채널을 만든 뒤 올림)
  const svcIds = {};
  if (!empty) for (const [key, b] of Object.entries(SVC_POSTERS)) svcIds[key] = (await soft('서비스 봇 ' + b.name, () => P[b.owner].c.req('POST', '/api/svc-bots', { name: b.name, handle: b.handle, hostDevice: 'shot-' + b.owner })))?.bot?.id;
  for (const ch of empty ? [] : CHANNELS) {
    clock.set(at(11, 25, 9, 0) + CHANNELS.indexOf(ch) * 60e3);
    const [owner, ...rest] = ch.who.includes('me') ? ['me', ...ch.who.filter((k) => k !== 'me')] : ch.who;
    if (ch.tone !== undefined) { // 방 타일 색은 방 번호를 6으로 나눈 나머지: 번호를 건너뛰어 기준과 같은 색으로
      let next = (db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'rooms'").get()?.seq || 0) + 1;
      while (next % 6 !== ch.tone) next++;
      if (db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'rooms'").run(next - 1).changes === 0) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('rooms', ?)").run(next - 1);
    }
    const flow = FLOW[ch.key];
    const botAi = (k) => BOTS[ch.key]?.[k] || 'none';
    const room = (await P[owner].c.req('POST', '/api/rooms', { title: (phone && ch.phoneTitle) || ch.title, kind: flow ? 'feature' : 'discussion', ...(ch.description ? { description: ch.description } : {}), ...(flow ? { stages: flow.stages.map((label) => ({ label })) } : {}), ai: botAi(owner), spaceId: space.id, ...(ch.public ? { visibility: 'public' } : {}), role: PEOPLE[owner].title, invite: rest.map((k) => ({ userId: P[k].id })) })).room;
    ids.rooms[ch.key] = room.id;
    roomTimes.set(room.id, { created: at(11, 25, 9, 0) + CHANNELS.indexOf(ch) * 60e3, last: 0, key: ch.key, unread: (phone && ch.phoneUnread !== undefined ? ch.phoneUnread : ch.unread) ?? 0, sent: [], notMine: !ch.who.includes('me') });
    for (const k of rest) await P[k].c.vault.sync();
    for (const k of rest) await soft(`${ch.title} 입장`, () => P[k].c.req('POST', `/api/rooms/${room.id}/join`, { role: PEOPLE[k].title, ai: botAi(k) }));
    await me.vault.sync();
    for (const [k, ai] of Object.entries(BOTS[ch.key] || {})) socks[k]?.send({ type: 'ai_status', roomId: room.id, status: 'online', mentionProvider: ai, mentionStatus: 'online', mentionDevice: 'shot-' + k, botMention: true, botChain: true });
    for (const [key, b] of Object.entries(SVC_POSTERS)) if (b.rooms.includes(ch.key) && svcIds[key]) await soft('서비스 봇 붙이기', () => P[b.owner].c.api('PUT', `/api/rooms/${room.id}/svc-bots/mine`, { botId: svcIds[key] }));
    await delay(200);
    // SHOT_FULL_MSGS=1: 폰 촬영에서도 Mac 견본 글 전부(투표·스레드·링크·지운 글·고친 글·봇 호출)를 넣어 눌러 보는 점검에 써요(평소 폰 촬영은 phoneMsgs).
    await sendAll(room.id, phone && ch.phoneMsgs && !process.env.SHOT_FULL_MSGS ? ch.phoneMsgs : ch.msgs, ch.title, ch.who, ch.key);
    if (flow) await soft('진행 단계', async () => { // 지금 단계를 정하고 할 일을 올려 일부는 끝냄, 하나는 내 봇이 작업 중
      const stages = JSON.parse(db.prepare('SELECT stages FROM rooms WHERE id = ?').get(room.id).stages);
      const stageId = stages[flow.at].id;
      db.prepare('UPDATE rooms SET stage = ? WHERE id = ?').run(stageId, room.id);
      const list = await me.content.addTasks(room.id, flow.tasks.map(([title]) => ({ stageId, title })));
      const mine = list.filter((t) => t.stageId === stageId);
      for (const [i, [, status]] of flow.tasks.entries()) if (status !== 'todo') await me.content.updateTask(room.id, mine[i].id, { status });
      const doing = flow.tasks.findIndex(([, status]) => status === 'doing');
      if (doing >= 0 && socks.me) { // 내 봇이 작업 중(몇 분째로 보이게 시작 시각을 앞으로 당겨 둠)
        clock.set(NOW - flow.workAgo * 60e3);
        socks.me.send({ type: 'flow_status', roomId: room.id, flow: 'working', taskId: mine[doing].id, auto: 'on' });
        await delay(300);
      }
    });
    if (ch.favorite) await soft('즐겨찾기', () => me.api('PATCH', `/api/rooms/${room.id}/prefs`, { favorite: true }));
    if (ch.muted || (phone && ch.phoneMuted)) await soft('알림 끔', () => me.api('PATCH', `/api/rooms/${room.id}/prefs`, { muted: true }));
  }
  for (const dm of empty ? [] : phone ? PHONE_DMS : DMS) {
    clock.set(at(11, 20, 8, 0));
    const snap = await soft(`${dm.key} 다이렉트`, () => me.req('POST', '/api/dm', { userId: P[dm.with].id }));
    const roomId = snap?.room?.id;
    if (!roomId) continue;
    ids.dms[dm.key] = roomId;
    if (dm.muted) await soft('알림 끔', () => me.api('PATCH', `/api/rooms/${roomId}/prefs`, { muted: true }));
    if (dm.favorite) await soft('즐겨찾기', () => me.api('PATCH', `/api/rooms/${roomId}/prefs`, { favorite: true }));
    roomTimes.set(roomId, { created: at(11, 20, 8, 0), last: 0, key: 'dm-' + dm.key, unread: dm.unread ?? 0, sent: [] });
    // 다이렉트 메시지 구성원의 역할(글 머리의 "역할 · 시각"): 채널은 입장할 때 정해지지만 다이렉트는 비어 있어 프로필 직함으로 채워요
    for (const k of ['me', dm.with]) db.prepare('UPDATE members SET role = ? WHERE room_id = ? AND user_id = ?').run(PEOPLE[k].title, roomId, P[k].id);
    await P[dm.with].c.vault.sync();
    await me.vault.sync();
    await sendAll(roomId, dm.msgs, dm.key + ' 다이렉트', ['me', dm.with], 'dm-' + dm.key);
  }
  // 채널 봇 견본(SHOT_ROOM_BOT=1 일 때만, 채널 봇 화면 촬영): '배포 준비' 채널에 봇을 켜고 입장 인사·나감 문구·매크로 셋을 둔 뒤,
  // 최유나님을 초대해 입장 인사가 올라오고, 내가 /배포체크 를 보내 채널 봇이 답한 모습. 다른 촬영의 기준 화면은 그대로예요.
  if (process.env.SHOT_ROOM_BOT && ids.rooms.deploy) await soft('채널 봇', async () => {
    const rid = ids.rooms.deploy;
    const path = `/api/rooms/${rid}/bot`;
    clock.set(at(...D(14, 25)));
    await me.req('PATCH', path, { on: true, name: '배포 도우미' });
    await me.req('POST', `${path}/items`, { kind: 'join', on: true, text: '{name}님, {channel} 채널에 오신 걸 환영해요! 배포 체크리스트는 채널 정보 › 파일에 있어요.' });
    await me.req('POST', `${path}/items`, { kind: 'leave', on: true, text: '{name}님이 나갔어요.' });
    const check = (await me.req('POST', `${path}/items`, { kind: 'macro', mode: 'text', name: '배포체크', desc: '배포 전 점검 목록', text: '**배포 전 점검**\n1. 결제 회귀 시험 통과\n2. 롤백 담당 확인(박서준 님)\n3. 마이그레이션 되돌리기 스크립트 준비' })).item;
    await me.req('POST', `${path}/items`, { kind: 'macro', mode: 'agent', name: '요약', desc: '최근 메시지를 세 줄로 요약', text: '이 채널의 최근 메시지를 세 줄로 요약해 주세요.' });
    await me.req('POST', `${path}/items`, { kind: 'macro', mode: 'text', name: '롤백', desc: '롤백 절차 안내', text: '롤백 절차: 1) 트래픽 차단 2) 이전 이미지 태그로 재배포 3) DB 마이그레이션 down 실행' });
    const before = db.prepare('SELECT MAX(id) id FROM messages WHERE room_id = ?').get(rid).id;
    clock.set(at(...D(14, 30)));
    await me.req('POST', `/api/rooms/${rid}/members`, { userId: P.choi.id, role: PEOPLE.choi.title });
    clock.set(at(...D(14, 32)));
    await me.req('POST', `/api/rooms/${rid}/messages`, { kind: 'chat', body: '/배포체크', meta: { roomMacro: { item: check.id } } });
    const rows = db.prepare('SELECT id, kind FROM messages WHERE room_id = ? AND id > ? ORDER BY id').all(rid, before);
    rows.forEach((r, i) => stamps.push([r.id, at(...D(14, 30)) + i * 60e3]));
    roomTimes.get(rid).last = Math.max(roomTimes.get(rid).last, at(...D(14, 30)) + rows.length * 60e3);
  });
  await soft('묶음', () => me.api('PUT', '/api/me/settings/chatGroups', { value: GROUPS.map(([name, keys], i) => ({ id: 'g' + (i + 1), name, roomIds: keys.map((k) => (k.startsWith('dm-') ? ids.dms[k.slice(3)] : ids.rooms[k])).filter(Boolean) })) }));
  // 알림 몇 개가 쌓이도록: 안 읽은 글은 이미 위에서 남은 상태. 읽음 처리는 하지 않음.
  // 안 읽은 수를 기준에 맞춤(나주인이 아닌 사람이 쓴 글 중 마지막 N개만 안 읽음)
  for (const [roomId, info] of roomTimes) {
    if (info.notMine) continue; // 내가 들어가지 않은 공개 채널(채널 둘러보기 견본)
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
  // 접속: 봇을 부르려고만 접속한 사람은 끊고(김하늘·박서준은 꺼진 모습), 내 봇 준비 표시는 거둬요(실제 앱이 알려 줌)
  for (const [k, sock] of Object.entries(socks)) if (sock && !ONLINE.includes(k) && k !== 'me') { sock.close(); delete socks[k]; }
  for (const key of Object.keys(BOTS)) if (BOTS[key].me && ids.rooms[key]) socks.me?.send({ type: 'ai_status', roomId: ids.rooms[key], status: 'offline' });
  clock.live();
  const meKeys = P.me?.c.vault.me ? { ...P.me.c.vault.me } : null; // 봇 대화 견본(fixSvcChat)을 잠글 주인 열쇠: 잠그기 전에 베껴 둠
  for (const p of Object.values(P)) p.c.vault.lock?.();
  return { password, me: { email: PEOPLE.me.mail, name: PEOPLE.me.name }, meKeys, ids, gaps, live: () => clock.live(), close: () => Object.values(socks).forEach((sock) => sock?.close()) };
}


// 지어낸 세션의 대화 기록(Claude: SDK 세션 메시지, Codex: turns). 작업을 열면 진행 표시·할 일·바뀐 파일이 보이게 시안(ag.session)의 내용과 맞춰요.
// id 는 harness.writeFakes 가 목록에 넣은 번호(Claude 00000000-…0001부터 순서대로, Codex …00a1부터).
const iso = (min) => new Date(NOW - min * 60e3).toISOString();
const claudeUser = (sid, n, text, min) => ({ type: 'user', uuid: `${sid.slice(-4)}-u${n}`, session_id: sid, parent_tool_use_id: null, timestamp: iso(min), message: { role: 'user', content: [{ type: 'text', text }] } });
const claudeAsk = (sid, n, blocks, min) => ({ type: 'assistant', uuid: `${sid.slice(-4)}-a${n}`, session_id: sid, parent_tool_use_id: null, timestamp: iso(min), message: { role: 'assistant', content: blocks } });
const claudeResult = (sid, n, id, content, min) => ({ type: 'user', uuid: `${sid.slice(-4)}-r${n}`, session_id: sid, parent_tool_use_id: null, timestamp: iso(min), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
export function claudeTranscript(session, sid) {
  const ask = session.ask || `${session.title}${josa(session.title, '을/를')} 정리해 줘`;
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
  if (session.title === COMPACT_TITLE) {
    const ago = session.ago;
    // 대화 요약본: Claude Code 가 쓰는 줄과 같은 표시(isCompactSummary, SDK 는 is_meta 도 붙임)
    const summary = { ...claudeUser(sid, 2, 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\n1. 장바구니 합계를 가격 × 수량으로 고쳤어요(cart.js).\n2. 단위 시험 12개가 통과했어요.\n3. 남은 일: 결제 화면의 합계 표시 확인.', ago + 6), isCompactSummary: true, is_meta: true };
    return [
      claudeUser(sid, 1, '장바구니 합계가 수량을 곱하지 않아요. cart.js 를 고쳐 줘.', ago + 10),
      claudeAsk(sid, 1, [{ type: 'text', text: 'cart.js 의 합계를 가격 × 수량으로 고쳤어요. 단위 시험 12개가 통과했어요.' }], ago + 8),
      summary,
      claudeAsk(sid, 2, [{ type: 'text', text: '이어서 결제 화면의 합계 표시를 확인했어요. 수량 2개일 때 24,000원으로 맞게 보여요.' }], ago + 5),
      claudeUser(sid, 3, '좋아요, 고마워요.', ago + 3),
      claudeAsk(sid, 3, [{ type: 'text', text: '네, 더 볼 곳이 있으면 알려 주세요.' }], ago + 2),
    ];
  }
  if (session.title === LONG_TITLE) {
    const out = [];
    for (let n = 1; n <= 90; n += 1) {
      out.push(claudeUser(sid, n, n === 12 ? '결제 재시도 3회가 스테이징에 올라갔는지 확인해 줘.' : `${n}번째 확인: 장바구니 합계가 수량을 곱한 값인지 봐 줘.`, ago + 200 - n * 2));
      out.push(claudeAsk(sid, n, [{ type: 'text', text: n === 12 ? '결제 재시도 3회는 스테이징에 올라가 있어요. 배포 기록에서 확인했어요.' : `${n}번째 확인을 마쳤어요. 합계는 가격 × 수량으로 맞게 계산돼요.` }], ago + 199 - n * 2));
    }
    return out;
  }
  if (session.title === '결제 모듈 캐시 비우는 순서 정리') return []; // 일하는 중 모습은 촬영 중에 보낸 요청으로 그려요(ui-shot SEED)
  return [
    claudeUser(sid, 1, ask, ago + 4),
    claudeAsk(sid, 1, [{ type: 'text', text: `${session.title}${josa(session.title, '을/를')} 확인했어요. 바꿀 곳과 이유를 짧게 정리해 두었어요.` }], ago + 3),
  ];
}
export function codexTurns(session) {
  if (session.title === 'cart.js 의 total 계산을 수량 기준으로 고치기') return []; // 요청은 촬영 중에 보내서 실행 중 모습(승인 대기)을 그려요
  const started = Math.floor((NOW - (session.ago + 4) * 60e3) / 1000);
  return [{ id: 'turn-1', status: 'completed', startedAt: started, items: [
    { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: session.ask || `${session.title}${josa(session.title, '을/를')} 정리해 줘`, text_elements: [] }] },
    { type: 'agentMessage', id: 'm1', text: `${session.title}${josa(session.title, '을/를')} 확인했어요. 배포 전에 볼 항목을 정리해 두었어요.` },
  ] }];
}
