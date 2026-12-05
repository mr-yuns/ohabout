import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localTranscript, workTurnRefs } from '../electron/exportScope.mjs';

const selected = { ai: 'codex', sessionId: 'S2', channel: true };
const row = (id, type, extra = {}) => ({ id, type, text: id, ...extra });
const reply = (id, me, ai, sid, ref) => row(id, 'ai', { rewind: { ai, sid, ref, me } });
const ids = entries => entries.map(e => e.id);

test('기존 채널 기록은 현재 세션의 실제 질문·보충 입력·답만 남긴다', () => {
  const rows = [
    row('옛 질문','me'), reply('옛 답','옛 질문','codex','S1','t1'),
    row('다른 AI 질문','me'), reply('다른 AI 답','다른 AI 질문','claude','S2','q2'),
    row('조사 실패','error',{questionId:32}), row('이번 주를 정리해 줘','me'),
    row('주간 정리','ai',{summary:true,weekly:true}), row('새 질문','me',{text:'원래 입력 **그대로**'}),
    row('초안 판정','decision'), row('구체적 요청','me',{steered:true}), reply('새 답','새 질문','codex','S2','t3'),
    row('다음 흐름 요청','me',{steered:true}), row('다른 작업의 알림','ai',{auto:'edit'}),
    row('되감은 질문','me',{rewound:true}), {...reply('되감은 답','되감은 질문','codex','S2','t4'),rewound:true},
  ];
  const current = localTranscript(rows,selected);
  assert.deepEqual(ids(current),['새 질문','구체적 요청','새 답']);
  assert.deepEqual(current.map(e=>e.turnRef),['t3','t3','t3']);
  assert.equal(current[1].userEntryId,'새 질문');
  assert.equal(current[0].text,'원래 입력 **그대로**');
  assert.deepEqual(localTranscript(rows,{...selected,sessionId:''}),[]);
});

test('실패·중지한 요청과 임포트 기록은 해당 세션에서만 보이고, 세션 ID가 바뀐 개인 탭도 같은 기준으로 고른다', () => {
  const here = { ai:'codex', sid:'S2', me:'재시도한 질문' };
  const rows = [
    row('만료 전 질문','me'), reply('만료 전 답','만료 전 질문','codex','S1','old'),
    row('재시도한 질문','me',{transcript:here}), row('오류','error',{userEntryId:'재시도한 질문'}),
    row('터미널 질문','me',{transcript:{ai:'codex',sid:'S2'},terminalSourceId:'h-external'}),
    row('터미널 답','ai',{transcript:{ai:'codex',sid:'S2'},terminalSourceId:'h-answer',turnRef:'other'}),
    row('다른 스레드에서 가져온 것','me',{transcript:{ai:'codex',sid:'S3'}}),
    row('조사 오류','error',{questionId:3}), row('정체가 불확실한 레거시 알림','session'),
  ];
  for (const channel of [true,false]) {
    assert.deepEqual(ids(localTranscript(rows,{...selected,channel})),['재시도한 질문','오류','터미널 질문','터미널 답']);
  }
  const solo = [row('처음 시도','me'),row('폴더 오류','error'),row('무시할 작업','task')];
  assert.deepEqual(ids(localTranscript(solo,{ai:'claude',sessionId:'',channel:false})),['처음 시도','폴더 오류']);
});
test('같은 Claude 세션의 자동 업무 요청과 보충 지시는 개인 대화 내보내기 대상에서 제외된다', () => {
  const scope = {ai:'claude', sessionId:'S1', channel:true};
  const rows = [
    {id:'flow',type:'me',flowTaskId:3,transcript:{ai:'claude',sid:'S1',me:'flow',ref:'w1'}},
    {id:'more',type:'me',flowWork:true,userEntryId:'flow',turnRef:'w2'},
    {type:'me',id:'user',text:'내 대화'},
    {type:'ai',text:'개인 답',rewind:{ai:'claude',sid:'S1',ref:'p1',me:'user'}},
  ];
  assert.deepEqual([...workTurnRefs(rows, scope)], ['w1','w2']);
  assert.deepEqual(localTranscript(rows,scope).map(row=>row.text),['내 대화','개인 답']);
});
