// Codex 질문 카드에 쓴 답(askRef)이 든 기록: 차례가 끝나는 모양마다. Mac 화면(aiChatLive)과 폰 화면(aiThread)이 같은 줄로 "답이 한 번 보임"을 봐요.
// inCard: 이 표시만 믿던 판의 기록에도 남아 있는 칸이에요. 화면은 카드가 실제로 보일 때만 말풍선을 빼야 해요.
export const ANSWER = '연두색이 좋아요';
const at = (n) => new Date(Date.now() - n * 60e3).toISOString();
export const askCard = { id: 'ask:q', kind: 'question', title: '', state: 'answered', later: true, questions: [{ id: 'q:0', question: '색은 무엇으로 할까요?', options: [{ label: '빨강' }, { label: '파랑' }] }], answers: { 'q:0': ANSWER } };
const read = { id: 'r1', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'a.js', status: 'done' };
const parts = [{ id: 't0', kind: 'text', text: '먼저 물어볼게요' }, read, askCard, { ...read, id: 'r2', target: 'b.js' }];
const me = { id: 'm1', type: 'me', text: '물어봐', at: at(9) };
const answer = { id: 'm2', type: 'me', text: ANSWER, inCard: true, askRef: askCard.id, at: at(8) };
const steered = { ...answer, steered: true, streamId: 's1', afterPart: 'r2', userEntryId: 'm1' };
const end = (more) => ({ id: 'e1', type: 'error', streamId: 's1', userEntryId: 'm1', took: 5000, at: at(7), parts, ...more });
const next = [{ id: 'm3', type: 'me', text: '이어서 해 줘', at: at(6) }, { id: 'a3', type: 'ai', text: '이어서 했어요', streamId: 's3', at: at(5), parts: [] }];
const asked = { id: 'a1', type: 'ai', text: '기다릴게요', streamId: 's1', at: at(8.5), took: 5000, parts };
const taken = { id: 'a2', type: 'ai', text: '연두로 했어요', streamId: 's2', at: at(7), parts: [] };

/** 이름 → 기록 줄(Mac 의 모양) */
export const cardEndings = {
  '끝남(도는 중에 답함)': [me, steered, { ...end({ text: '연두로 했어요' }), type: 'ai' }],
  '끝남(끝난 뒤에 답함)': [me, asked, answer, taken],
  멈춤: [me, steered, end({ stopped: true, text: '작업을 멈췄어요.' })],
  오류: [me, steered, end({ text: '연결이 끊겼어요.' })],
  '오류 뒤에 이어 감': [me, steered, end({ text: '연결이 끊겼어요.' }), ...next],
  한도: [me, steered, end({ limit: { resetAt: Date.now() + 36e5 }, text: '사용 한도에 닿았어요.' })],
  '한도 뒤에 이어 감': [me, steered, end({ limit: { resetAt: Date.now() - 6e4 }, text: '사용 한도에 닿았어요.' }), ...next],
  '앱을 끄며 멈춤': [me, steered, end({ stopped: true, quit: true, text: '앱을 꺼서 멈췄어요.' })],
  '앱이 갑자기 꺼져 차례의 줄이 없음': [me, steered, ...next],
  '질문이 앞쪽 기록에 있음(다른 쪽·가져올 때 잘림)': [answer, taken, ...next],
  '답하지 않음으로 닫힌 카드만 남음': [me, steered, end({ text: '연결이 끊겼어요.', parts: [read, { ...askCard, state: 'stopped', answers: null }] })],
};
/** 도는 중: 진행 조각에 카드가 있을 때와 (앞을 뺀 폰처럼) 없을 때 */
export const cardLive = (withCard) => ({ entries: [me, steered], parts: withCard ? [...parts, { id: 'p', kind: 'text', text: '바꾸는 중' }] : [read, { id: 'p', kind: 'text', text: '바꾸는 중' }] });
/** 한 대화에 모두 이어 붙여도 섞이지 않게 번호를 붙인 줄. 답은 "연두색이 좋아요 n번" */
export const numbered = (rows, n) => JSON.parse(JSON.stringify(rows).replace(/"(ask:q|[amers]\d)"/g, `"$1-${n}"`).replaceAll(ANSWER, `${ANSWER} ${n}번`));
