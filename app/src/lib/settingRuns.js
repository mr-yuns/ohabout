// 대화의 "설정을 바꿨어요" 줄 묶기(DM-131, Mac Room.jsx · 폰 RoomScreen.jsx 가 같이 써요).
// 설정 화면은 고르는 대로 바로 저장돼서 한 번 손보면 안내 줄이 여러 개 쌓여 대화가 밀려나요. 같은 사람이 5분 안에 이어서 바꾼 것은
// 한 줄("나주인 님이 채널 설정 5개를 바꿨어요 ›")로 보이고, 누르면 하나씩 펼쳐요. 모두가 알아야 하는 공개 범위만 늘 따로 한 줄이에요.
export const RUN_GAP = 5 * 60 * 1000;
const EVENTS = new Set(['ai_guide', 'link', 'flow', 'bot_chain', 'history_visible', 'question_context']);
const settingLine = (m) => m?.kind === 'system' && m.id != null && !!m.authorId && EVENTS.has(m.meta?.event) && m.meta.by !== 'admin';
const alone = (m) => m?.kind === 'system' && m.meta?.event === 'visibility'; // 묶이지 않지만, 앞뒤 설정 줄이 이어지는 것을 끊지도 않아요

/**
 * list: 그릴 차례의 메시지. null 은 날짜 줄·새 메시지 줄처럼 묶음을 끊는 자리예요.
 * → { heads: Map<첫 줄 id, { list: 메시지[], count: 바꾼 설정 수 }>, inside: Map<묶인 줄 id, 첫 줄 id> }
 */
export function settingRuns(list) {
  const heads = new Map();
  const inside = new Map();
  let run = [];
  const end = () => {
    if (run.length > 1) {
      const count = new Set(run.map((m) => m.meta.event)).size; // 같은 설정을 켰다 끈 것은 하나로 세요
      heads.set(run[0].id, { list: run, count });
      for (const m of run) inside.set(m.id, run[0].id);
    }
    run = [];
  };
  for (const m of list) {
    if (alone(m)) continue;
    if (!settingLine(m)) { end(); continue; }
    const last = run[run.length - 1];
    if (last && (last.authorId !== m.authorId || Math.abs(new Date(m.createdAt) - new Date(last.createdAt)) > RUN_GAP)) end();
    run.push(m);
  }
  end();
  return { heads, inside };
}
