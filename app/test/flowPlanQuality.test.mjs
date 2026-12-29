import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRIEF, FakeServer, isBrief, settle, startApp, until } from './support/flowHarness.mjs';
import { groundedPlanItems } from '../electron/flow.mjs';

const self = { id: 1, name: '기획자', email: 'plan@example.test' };
const stages = [{ id: 'design', label: '디자인', roles: ['디자인'] }, { id: 'qa', label: '검증', roles: ['검증'] }];
const none = '[판단] 없음 — 이 단계에 해당하는 미완료 요구가 없습니다.\n[할 일] 없음\n[질문] 없음';
// 폴더 없이 문서만으로 계획하던 연결한 모델(llm) 시험(문서 전용 방의 보류·수신자·재사용)은 그 모델을 없애며 뺐어요.
const plan = rows => '[판단] 있음 — 문서에 명시된 미완료 결과물입니다.\n[할 일]\n' + rows.map(r => '- ' + r).join('\n') + '\n[질문] 없음';
function fixture(t, { guide = '배너 시안만 작성합니다.', link = '', answer = none, brief = BRIEF } = {}) {
  const server = new FakeServer({ stages, guide, link, flow: false, members: [
    { userId: 1, name: self.name, role: '디자인' }, { userId: 2, name: '개발자', role: '백엔드' },
  ] });
  const app = startApp(server, self, { ai: async call => isBrief(call) ? (typeof brief === 'function' ? brief() : brief) : (typeof answer === 'function' ? answer() : answer) });
  t.after(() => app.orch.stop());
  return { server, app };
}

test('명시한 타 역할과 없는 수신자의 일은 내 할 일로 바뀌지 않는다', async t => {
  const { app, server } = fixture(t, { answer: plan(['배너 시안 | 빈 화면 기준 | 시안 1장', 'API 추가 | 응답 구현 | 통과 @개발자', '통계표 | 집계 | 완료 @없는사람']) });
  await app.orch.flowPlan(1); await settle(app);
  const entry = app.state().plans[0];
  assert.deepEqual(entry.items.map(x=>x.title), ['배너 시안']);
  await app.orch.resolvePlan(1, entry.id, 'approve');
  assert.deepEqual(server.tasks.map(x=>x.title), ['배너 시안']);
});

test('조사 도중 단계 담당이 바뀌면 이전 역할로 자동 통과 처리하지 않는다', async t => {
  let resume;
  const { app, server } = fixture(t, { answer: () => new Promise(r=>{ resume = r; }) });
  await app.orch.flowPlan(1); await until(()=>!!resume, '계획 응답 대기');
  server.members[0].role = '기획'; server.members[1].role = '디자인';
  server.room.planRevision++;
  resume(none); await settle(app);
  assert.equal(server.passes.length, 0);
  assert.equal(app.state().plans.length, 0);
  assert.ok(app.disk.logs.readLog(1).some(e=>e.type==='plan' && e.status==='expired'));
});

test('이미 맡은 동일한 산출물은 다시 제안하지 않고 독립적인 업무만 남긴다', async t => {
  const { app, server } = fixture(t, { answer: plan(['배너 시안 | 지침 | 데스크톱 시안', '모바일 배너 | 지침 | 모바일 시안']) });
  server.tasks.push({ id: 1, ownerId: 1, stageId: 'design', stageSeq: 1, title: '배너 시안', status: 'doing', note: '지침\n완료 기준: 데스크톱 시안' });
  await app.orch.flowPlan(1); await settle(app);
  assert.deepEqual(app.state().plans[0].items.map(x=>x.title), ['모바일 배너']);
});

test('링크만 있고 조사에 실패하면 할 일·통과 표시를 만들지 않고 다시 조사할 수 있다', async t => {
  let readable = false;
  const { app, server } = fixture(t, { guide: '', link: 'https://docs.example.test/ux', brief: () => readable ? BRIEF : '원문을 읽지 못했습니다.' });
  await app.orch.flowPlan(1); await settle(app);
  assert.equal(server.passes.length, 0);
  assert.equal(app.calls.filter(c=>!isBrief(c)).length, 0);
  readable = true;
  app.orch.readDocument = async url => ({url,text:'확인한 기준 문서'});
  await app.orch.flowPlan(1); await settle(app);
  assert.equal(app.calls.filter(isBrief).length, 2);
  assert.equal(server.passes.length, 1);
});

test('기준 문서 모델이 500을 반환하면 AI 지침이 있어도 근거 없는 제안을 만들지 않고 수동 재시도한다', async t => {
  let failed = true;
  const { app, server } = fixture(t, {
    answer: plan(['운영 작업 | 임의 실행 | 성공']),
    brief: () => {
      if (failed) throw Object.assign(new Error('HTTP 500'), { status: 500 });
      return BRIEF;
    },
  });
  await app.orch.flowPlan(1); await settle(app);
  assert.equal(app.state().plans.length, 0);
  assert.equal(server.tasks.length, 0);
  assert.equal(server.passes.length, 0);
  failed = false;
  await app.orch.flowPlan(1); await settle(app);
  assert.equal(app.calls.filter(isBrief).length, 2);
  assert.equal(app.state().plans.length, 1);
});

test('명시된 근거 문서 일부가 잠기거나 읽히지 않으면 빈 응답이 자동 통과가 되지 않는다', async t => {
  const { app, server } = fixture(t, { link: 'https://docs.example.test/design', brief: BRIEF.replace('[못 읽은 것]\n없음','[못 읽은 것]\n- 디자인 문서 접근 거부') });
  await app.orch.flowPlan(1); await settle(app);
  assert.equal(server.passes.length, 0);
});

test('채널 링크 안에서 이어 읽은 정책서의 원문으로 제안한다', async t => {
  const jira = 'https://team.example.test/browse/OPS-1', policy = 'https://design.example.test/policy';
  const rule = '복원 화면은 옵션 3개를 받는다.';
  const brief = () => ({ text: '[요구사항] 복원\n[빈칸]\n- 복원 옵션 | 원문: “' + rule + '”\n[못 읽은 것]\n- 화면 명세(기획 폴더) 열지 못함',
    parts: [{ kind:'tool', tool:'WebFetch', status:'done', input: JSON.stringify({ url: policy }), output: '# 정책\n' + rule + '\n그 밖의 문단' }] });
  const { app } = fixture(t, { guide: '', link: jira, brief, answer: plan(['복원 옵션 | 옵션 받기 | 반영 | G1']) });
  app.orch.readDocument = async () => null;
  await app.orch.flowPlan(1); await settle(app);
  const [entry] = app.state().plans;
  assert.deepEqual(entry.items.map(x => [x.title, x.sourceUrl]), [['복원 옵션', policy]]);
  const briefLog = app.disk.logs.readLog(1).find(x => x.type === 'brief');
  assert.ok(briefLog.sourceTexts.every(s => !s.text.includes('그 밖의 문단')));
});

test('ACP 에이전트가 이어 읽은 웹 페이지의 원문으로도 제안하고, 웹 찾기 결과는 근거로 쓰지 않는다', async t => {
  const jira = 'https://team.example.test/browse/OPS-1', policy = 'https://design.example.test/policy';
  const rule = '복원 화면은 옵션 3개를 받는다.', hint = '검색 결과의 한 줄 요약이다';
  // updateTranslator 가 만드는 ACP 도구 칸 모양(fetch·search 종류)
  const acp = (id, toolKind, group, rawInput, output) => ({ id, kind:'tool', tool:toolKind, label:toolKind, target: rawInput.url || rawInput.query, group,
    input: JSON.stringify(rawInput, null, 2), ...(rawInput.url ? { url: rawInput.url } : {}), toolKind, status:'done', output });
  const brief = () => ({ text: '[요구사항] 복원\n[빈칸]\n- 복원 옵션 | 원문: “' + rule + '”\n- 검색 | 원문: “' + hint + '”\n[못 읽은 것]\n- 화면 명세(기획 폴더) 열지 못함',
    parts: [acp('s', 'search', 'search', { query: '복원 정책' }, '- ' + hint + ' ' + policy), acp('f', 'fetch', 'web', { url: policy }, '# 정책\n' + rule + '\n그 밖의 문단')] });
  const { app } = fixture(t, { guide: '', link: jira, brief, answer: plan(['복원 옵션 | 옵션 받기 | 반영 | G1']) });
  app.orch.readDocument = async () => null;
  await app.orch.flowPlan(1); await settle(app);
  const briefLog = app.disk.logs.readLog(1).find(x => x.type === 'brief');
  assert.deepEqual(briefLog.sourceTexts.filter(s => s.followed).map(s => [s.url, s.text]), [[policy, rule]]);
});

test('이어 읽은 문서는 일치한 발췌가 있을 때만 기준 문서 기록에 남기고 도구 입력은 남기지 않는다', async t => {
  const jira = 'https://team.example.test/browse/OPS-1', policy = 'https://design.example.test/policy';
  const rule = '복원 화면은 옵션 3개를 받는다.';
  const brief = () => ({ text: '[요구사항] 복원\n[빈칸]\n- 복원 옵션 | 원문: “' + rule + '”\n[못 읽은 것]\n- 화면 명세(기획 폴더) 열지 못함',
    parts: [{ kind:'tool', tool:'WebFetch', status:'done', input: JSON.stringify({ url: policy, prompt: '옵션 개수' }), output: '# 정책\n' + rule },
      { kind:'tool', group:'mcp', tool:'mcp__wiki__getPage', status:'done', input:'{"pageId":"42"}', output:'운영 공지 문안' }] });
  const { app } = fixture(t, { guide: '', link: jira, brief, answer: plan(['복원 옵션 | 옵션 받기 | 반영 | G1']) });
  app.orch.readDocument = async () => null;
  await app.orch.flowPlan(1); await settle(app);
  const briefLog = app.disk.logs.readLog(1).find(x => x.type === 'brief');
  assert.deepEqual(briefLog.sourceTexts.filter(s => s.followed).map(s => [s.url, s.text]), [[policy, rule]]);
  assert.ok(briefLog.sourceTexts.every(s => !('input' in s)), JSON.stringify(briefLog.sourceTexts));
});

test('근거를 하나도 확인하지 못하면 오류 대신 누구에게 무엇을 요청할지 보류로 남긴다', async t => {
  const jira = 'https://team.example.test/browse/OPS-1';
  const brief = '[요구사항] 복원\n[빈칸]\n- 복원 옵션 | 원문: “지어낸 문장”\n[외부 대기]\n- 화면 명세 원문 | 정다인(기획)에게 공유 요청\n[못 읽은 것]\n- 화면 명세(기획 폴더)';
  const { app, server } = fixture(t, { guide: '', link: jira, brief, answer: none });
  app.orch.readDocument = async () => null;
  await app.orch.flowPlan(1); await settle(app);
  const deferred = app.disk.logs.readLog(1).filter(x => x.type === 'plan' && x.status === 'deferred');
  assert.equal(deferred.length, 1);
  assert.ok(deferred[0].held.some(l => l.includes('정다인(기획)에게 공유 요청')));
  assert.equal(server.passes.length, 0);
  // 판단 실패로 멈추지 않음: 오류 기록도, 진행 현황의 [다시](planFailed)도 없음
  assert.equal(app.disk.logs.readLog(1).some(x => x.type === 'error'), false);
  assert.equal(app.state().planFailed, null);
});

test('자료를 못 읽고 지침도 없는데 빈칸에 인용이 없으면 지어낸 제안을 카드로 만들지 않고 보류로 남긴다', async t => {
  const jira = 'https://team.example.test/browse/OPS-1';
  const brief = '[요구사항] 복원\n[빈칸]\n- 화면 명세를 읽지 못해 빈칸을 정할 수 없음\n[못 읽은 것]\n- 화면 명세(기획 폴더)';
  const { app, server } = fixture(t, { guide: '', link: jira, brief, answer: plan(['지어낸 복원 화면 | 구현 | 화면 완성']) });
  app.orch.readDocument = async () => null;
  await app.orch.flowPlan(1).catch(() => {}); await settle(app);
  assert.equal(app.state().plans.length, 0);
  assert.equal(server.tasks.length, 0);
  assert.equal(server.passes.length, 0);
  const deferred = app.disk.logs.readLog(1).filter(x => x.type === 'plan' && x.status === 'deferred');
  assert.equal(deferred.length, 1);
  assert.ok(deferred[0].held.some(l => l.startsWith('화면 명세(기획 폴더) |')), JSON.stringify(deferred[0].held));
});

test('제안이 모두 원문 근거 확인에서 빠지면 기준 문서의 기다리는 것을 보류로 남긴다', async t => {
  const jira = 'https://team.example.test/browse/OPS-1';
  const brief = '[요구사항] 복원\n[빈칸]\n- 복원 옵션 | 원문: “지어낸 문장”\n[외부 대기]\n- 화면 명세 원문 | 정다인(기획)에게 공유 요청\n[못 읽은 것]\n- 화면 명세(기획 폴더)';
  const { app, server } = fixture(t, { guide: '', link: jira, brief, answer: plan(['복원 옵션 | 옵션 받기 | 반영 | G1']) });
  app.orch.readDocument = async () => null;
  await app.orch.flowPlan(1); await settle(app);
  assert.equal(app.state().plans.length, 0);
  const deferred = app.disk.logs.readLog(1).filter(x => x.type === 'plan' && x.status === 'deferred');
  assert.equal(deferred.length, 1);
  assert.ok(deferred[0].held.some(l => l.includes('정다인(기획)에게 공유 요청')));
  assert.equal(app.state().planFailed, null);
  assert.equal(server.passes.length, 0);
});

test('자료가 잠겼는데 기준 문서에 기다리는 것이 없으면 보류 대신 미확인 판단 실패로 멈춘다', async t => {
  const { app, server } = fixture(t);
  server.room.linkLocked = true;
  await app.orch.flowPlan(1).catch(() => {}); await settle(app);
  const logs = app.disk.logs.readLog(1);
  assert.equal(logs.some(x => x.type === 'plan' && x.status === 'deferred'), false);
  assert.ok(logs.some(x => x.type === 'error' && x.text.includes('미확인 자료')), JSON.stringify(logs.filter(x => x.type === 'error')));
  assert.equal(app.state().planFailed, 'design');
  assert.equal(server.passes.length, 0);
});

test('판단 답이 비었거나 형식이 어긋나면 기준 문서에 대기 줄이 있어도 보류가 아니라 판단 실패로 멈춘다', async t => {
  const jira = 'https://team.example.test/browse/OPS-1';
  const brief = '[요구사항] 복원\n[빈칸]\n- 복원 옵션 | 원문: “지어낸 문장”\n[외부 대기]\n- 화면 명세 원문 | 정다인(기획)에게 공유 요청\n[못 읽은 것]\n- 화면 명세(기획 폴더)';
  for (const answer of ['', '모델이 형식 없이 답한 아무 말']) {
    const { app, server } = fixture(t, { guide: '', link: jira, brief, answer });
    app.orch.readDocument = async () => null;
    await app.orch.flowPlan(1).catch(() => {}); await settle(app);
    const logs = app.disk.logs.readLog(1);
    assert.equal(logs.some(x => x.type === 'plan' && x.status === 'deferred'), false, JSON.stringify(answer));
    assert.ok(logs.some(x => x.type === 'error'), JSON.stringify(answer));
    assert.equal(app.state().planFailed, 'design', JSON.stringify(answer));
    assert.equal(server.passes.length, 0);
  }
});

test('같은 원문의 실행 단계를 나눈 제안은 한 카드, 서로 독립된 산출물은 각각 검토한다', async t => {
  const guide='배너 시안을 제작한다.\n아이콘 파일을 제작한다.';
  const brief='[요구사항] 디자인 납품\n[빈칸]\n- 배너 시안 | 원문: 배너 시안을 제작한다.\n- 아이콘 파일 | 원문: 아이콘 파일을 제작한다.\n- 원치 않는 작업 | 원문: 인증서를 신규 발급한다.\n[못 읽은 것] 없음';
  const {app,server}=fixture(t,{guide,brief,answer:plan([
    '배너 초안 | 제작 | 시안 | G1','배너 검수 | 비교 | 확인 | G1',
    '아이콘 내보내기 | 파일 생성 | 파일 | G2','인증서 발급 | 설정 | 발급 | G3',
  ])});
  await app.orch.flowPlan(1); await settle(app);
  const entry=app.state().plans[0];
  assert.deepEqual(entry.items.map(x=>x.title),['배너 시안','아이콘 내보내기']);
  assert.deepEqual(entry.items.map(x=>x.sourceQuote),['배너 시안을 제작한다.','아이콘 파일을 제작한다.']);
  await app.orch.resolvePlan(1,entry.id,'approve');
  assert.equal(server.tasks.length,2);
  assert.equal(server.tasks.some(x=>x.sourceQuote),false);
});

test('완료 기준만 재인용한 카드는 제거하고 명시적으로 요청한 독립 시험 산출물은 보존한다', async t => {
  const guide='조회 API를 구현한다. 완료 기준: 만료 사례 응답 확인. 시험 데이터 파일을 납품한다.';
  const brief='[요구사항] API와 시험 데이터\n[빈칸]\n- API | 원문: “조회 API를 구현한다.”\n- 테스트 | 원문: “완료 기준: 만료 사례 응답 확인.”\n- 시험 데이터 | 원문: “시험 데이터 파일을 납품한다.”\n[못 읽은 것] 없음';
  const {app}=fixture(t,{guide,brief,answer:plan(['API 구현 | 조회 | 응답 | G1','시험 데이터 | 파일 | 작동 | G2','근거 없는 문서 | 추가 | 문서 | G3'])});
  await app.orch.flowPlan(1);await settle(app);
  assert.deepEqual(app.state().plans[0].items.map(item=>item.title), ['API 구현','시험 데이터']);
});

test('Claude·Codex 는 같은 자료·역할·승인 규칙을 쓴다', async t => {
  const guide='# 백엔드 기능\n만료 조회는 EXPIRED를 반환한다.';
  const brief='[요구사항] 만료 상태\n[빈칸]\n- 만료 응답 | 원문: “만료 조회는 EXPIRED를 반환한다.”\n[못 읽은 것] 없음';
  const answer=plan(['만료 응답 | 상태 반환 | EXPIRED | G1']);
  // API 키로 연결한 모델(llm)을 없애 Claude·Codex 두 에이전트만 견줍니다.
  for (const provider of ['claude','codex']) {
    const {app,server}=fixture(t,{guide,brief,answer});
    server.members[0].ai=provider;
    await app.orch.flowPlan(1); await settle(app);
    const prompts=app.calls.map(call=>call.prompt);
    assert.equal(prompts.length,2,provider);
    assert.ok(prompts.every(prompt=>prompt.includes(guide)&&prompt.includes(self.name)&&prompt.includes('디자인')),provider);
    assert.deepEqual(server.tasks,[],provider);
    const [entry]=app.state().plans;
    assert.deepEqual(entry.items.map(item=>item.title),['만료 응답'],provider);
    await app.orch.resolvePlan(1,entry.id,'approve');
    assert.deepEqual(server.tasks.map(item=>item.ownerId),[self.id],provider);
  }
});

test('같은 내용의 할 일이 검토 도중 이미 등록됐으면 재승인으로 중복하지 않는다',async t=>{
  const {app,server}=fixture(t,{answer:plan(['배너 시안 | 제작 | 결과 확인'])});
  await app.orch.flowPlan(1);await settle(app);
  const [entry]=app.state().plans, item=entry.items[0];
  server.tasks.push({id:1,ownerId:self.id,stageId:'design',stageSeq:1,title:item.title,note:item.note,status:'todo'});
  await assert.rejects(app.orch.resolvePlan(1,entry.id,'approve'),{code:'duplicate_plan_task'});
  assert.equal(server.tasks.length,1);
});

test('같은 직무의 두 사람이 있으면 AI가 수신자를 추측하지 않고 한 번만 확인받는다', async t => {
  const { app, server } = fixture(t);
  server.members[1].role = '준법 검토';
  server.members.push({ ...server.members[1], userId: 3, name: '동료', online: true });
  const task = { id: 7, ownerId: 1, stageId: 'design', stageSeq: 1, title: '안내문 검수', note: '계약 문구', status: 'doing', revision: 0 };
  server.tasks.push(task);
  const snapshot = server.handle(self, 'GET', '/api/rooms/1');
  const parsed = { status:'blocked', share:'법정 공지 기한을 확인해야 합니다.', handoff:'', memo:'' };
  const {resolveQuestions}=await import('../electron/flow.mjs');
  const routed=resolveQuestions([{name:'준법 검토',text:'공지 기한은 언제인가요?'}], snapshot.members, 1, [], {askSelf:true, keepAmbiguous:true});
  await app.orch.flow.settle(1,snapshot,task,parsed,routed.ok,routed.notes,routed.self);
  assert.equal(server.messages.filter(m=>m.kind==='question').length,0);
  const [review] = app.state().results;
  assert.equal(review.questions[0].to,null);
  assert.equal(review.questions[0].text,'공지 기한은 언제인가요?');
  await assert.rejects(app.orch.resolveResult(1,review.id,'share'), /담당자|질문받을 사람/);
  await app.orch.resolveResult(1,review.id,'share',{questions:[{to:3,text:review.questions[0].text}]});
  assert.deepEqual(server.messages.filter(m=>m.kind==='question').map(m=>m.targetUserId),[3]);
});

test('읽힌 링크와 접근 불가 링크가 함께 있으면 실제 원문에 있는 업무만 승인 대상으로 남는다', async t => {
  const publicDoc='https://documents.example.test/policy.md', lockedDoc='https://wiki.example.test/locked';
  const policy='환불 안내문을 검수한다.';
  const brief='[요구사항] 고객지원\n[빈칸]\n- 안내문 검수 | 원문: “'+policy+'”\n- 교육 세션 | 원문: “교육 세션을 운영한다.”\n[못 읽은 것] '+lockedDoc;
  const {app,server}=fixture(t,{guide:'',link:publicDoc+'\n'+lockedDoc,brief,answer:plan(['안내문 검수 | 정책 일치 | 문안 | G1','교육 세션 | 운영 | 행사 | G2'])});
  const reads=[];
  app.orch.readDocument=async url=>{reads.push(url);return url===publicDoc?{url,text:'# 공지\n'+policy+'\n공개여도 불필요한 문구는 보관하지 않음.'}:null;};
  await app.orch.flowPlan(1);await settle(app);
  assert.deepEqual(reads,[publicDoc,lockedDoc]);
  const [entry]=app.state().plans;
  assert.deepEqual(entry.items.map(x=>[x.title,x.sourceUrl]),[['안내문 검수',publicDoc]]);
  assert.ok(app.calls[0].prompt.includes(policy));
  assert.equal(app.calls[1].prompt.includes('공개여도 불필요한 문구는 보관하지 않음.'),false);
  assert.equal(server.tasks.length,0);
  assert.match(entry.reason,/읽지 못한 자료/);
});

test('본문에서 찾을 수 없는 문장은 원문 근거로 인정하지 않는다',async t=>{
  const link='https://documents.example.test/handbook.txt';
  const brief='[요구사항] 고객 정책\n[빈칸]\n- 정해지지 않은 교육 | 원문: “월간 교육을 개최한다.”\n[못 읽은 것] 없음';
  const { app,server }=fixture(t,{guide:'',link,brief,answer:plan(['월간 교육 | 모두 참석 | 완료 | G1'])});
  app.orch.readDocument=async()=>({url:link,text:'상담용 안내문을 개정한다.'});
  await app.orch.flowPlan(1);await settle(app);
  assert.deepEqual(app.state().plans,[]);
  assert.equal(server.tasks.length,0);
  assert.equal(server.passes.length,0);
});

test('제안한 할 일이 모두 원문 근거 확인에서 빠지면 조용히 멈추지 않고 판단 실패로 다시 판단한다(진행 현황에 [다시])', async t => {
  const guide = '고객 안내문을 개정한다.';
  const brief = '[요구사항] 안내\n[빈칸]\n- 안내문 | 원문: “고객 안내문을 개정한다.”';
  const {app} = fixture(t, {guide, brief, answer:plan(['월간 교육 | 모두 참석 | 완료 | G9'])});
  await app.orch.flowPlan(1).catch(() => {}); await settle(app);
  assert.deepEqual(app.state().plans, []);
  assert.ok(app.orch.logs.readLog(1).some(e => e.type === 'plan' && e.status === 'empty'));
  assert.ok(app.orch.logs.readLog(1).some(e => e.type === 'error' && /원문에서 확인하지 못해 모두 뺐어요/.test(e.text)), '판단 실패로 기록');
  // 판단 실패로 한 번 셈(PLAN_TRIES_MAX 까지 다시 판단하고, 넘으면 진행 현황에 [다시])
  assert.deepEqual(Object.values(app.orch.flow.local(1).tries || {}), [1]);
});

test('이미 등록된 일과 같아서 모두 빠진 제안은 판단 실패가 아니다(기록만 남기고 끝냄)', async t => {
  const guide = '고객 안내문을 개정한다.';
  const brief = '[요구사항] 안내\n[빈칸]\n- 안내문 | 원문: “고객 안내문을 개정한다.”';
  const {app, server} = fixture(t, {guide, brief, answer:plan(['안내문 개정 | 개정 | 개정본 공유 | G1'])});
  server.tasks.push({ id: 90, stageId: 'design', stageSeq: server.room.stageSeq, title: '안내문 개정', note: '개정\n완료 기준: 개정본 공유', status: 'todo', ownerId: 1, createdBy: 1, revision: 1 });
  await app.orch.flowPlan(1).catch(() => {}); await settle(app);
  assert.ok(app.orch.logs.readLog(1).some(e => e.type === 'plan' && e.status === 'empty'));
  assert.ok(!app.orch.logs.readLog(1).some(e => e.type === 'error' && /원문에서 확인하지 못해/.test(e.text)));
  assert.equal(app.state().planFailed, null);
});

test('같은 문서 주소의 바뀐 조항은 [다시 조사]에서 이전 본문 대신 반영한다',async t=>{
  const link='https://docs.example.test/notice.md';
  let text='고객에게 이틀 전에 안내한다.';
  const brief=()=>'[요구사항] 사전 안내\n[빈칸]\n- 안내문 | 원문: “'+text+'”\n[못 읽은 것] 없음';
  const {app}=fixture(t,{guide:'',link,brief,answer:plan(['안내문 | 수정 | 고지 | G1'])});
  app.orch.readDocument=async()=>({url:link,text});
  await app.orch.flowPlan(1);await settle(app);
  const [first]=app.state().plans;
  assert.equal(first.items[0].sourceQuote,text);
  await app.orch.resolvePlan(1,first.id,'decline');
  text='고객에게 사흘 전에 안내한다.';
  await app.orch.flowPlan(1,true);await settle(app);
  assert.equal(app.state().plans[0].items[0].sourceQuote,text);
});

test('다시 제안받아도 같은 자료의 기준 문서를 재사용하고 [다시 조사]에서만 새로 읽는다',async t=>{
  const link='https://docs.example.test/notice.md';
  const text='고객에게 이틀 전에 안내한다.';
  const {app}=fixture(t,{guide:'',link,brief:()=>'[요구사항] 사전 안내\n[빈칸]\n- 안내문 | 원문: “'+text+'”\n[못 읽은 것] 없음',answer:plan(['안내문 | 수정 | 고지 | G1'])});
  app.orch.readDocument=async()=>({url:link,text});
  await app.orch.flowPlan(1);await settle(app);
  const [first]=app.state().plans;
  await app.orch.resolvePlan(1,first.id,'decline');
  await app.orch.flowPlan(1);await settle(app);
  assert.equal(app.calls.filter(isBrief).length,1);
  await app.orch.resolvePlan(1,app.state().plans[0].id,'decline');
  await app.orch.flowPlan(1,true);await settle(app);
  assert.equal(app.calls.filter(isBrief).length,2);
});

test('검토 중 동료 답이 바뀌면 이전 초안을 올리기 전에 변경을 알리고 최신 판으로 승인한다', async t => {
  const {answerBasis}=await import('../electron/flow.mjs');
  const {app,server}=fixture(t);
  const task={id:5,ownerId:self.id,stageId:'design',stageSeq:1,title:'고지 문안',note:'이용자 고지',status:'doing',revision:0};
  server.tasks.push(task);
  const question={id:21,body:'고지 기한은?',bodyRev:1,targetName:'준법 검토'};
  const reply={id:22,kind:'chat',authorName:'담당자',body:'이틀 전 고지',bodyRev:1};
  const group={question,replies:[reply]};
  const entry=app.disk.logs.appendLog(1,{type:'result',status:'pending',outcome:'done',taskId:task.id,title:task.title,
    stageId:task.stageId,stageSeq:task.stageSeq,revision:0,share:'이틀 전 발송',handoff:'',basis:{...answerBasis([group]),questionIds:[21]}});
  reply.body='사흘 전 고지';reply.bodyRev=2;
  app.orch.flow.collectAnswers=async()=>({answers:[group]});
  const shown=[];app.orch.on('flow',(_roomId,state)=>shown.push(state.results?.[0]?.basisChanged));
  await assert.rejects(app.orch.resolveResult(1,entry.id,'share'),{code:'answer_changed'});
  assert.equal(shown.at(-1),true); // 거절하면서 바뀐 답을 화면에도 바로 알려요(칸을 다시 열지 않아도 [확인하고 공유]가 바뀐 답 기준이 되게)
  assert.equal(task.status,'doing');assert.equal(server.messages.length,0);
  const [updated]=app.state().results;
  assert.equal(updated.basisChanged,true);assert.match(updated.basis.lines.join(' '),/사흘 전 고지/);
  await assert.rejects(app.orch.resolveResult(1,entry.id,'share',{share:'이틀 전 발송',basisStamp:entry.basis.stamp}),{code:'answer_changed'});
  await app.orch.resolveResult(1,entry.id,'share',{share:'사흘 전 발송',basisStamp:updated.basis.stamp});
  assert.equal(server.tasks[0].status,'done');
  assert.equal(server.messages.filter(msg=>msg.meta?.completedTaskId===task.id).length,1);
});

test('이어받는 답변은 예전 요약의 500자를 넘어선 조건도 문맥 예산 안에서 보존한다', async () => {
  const {answerBasis}=await import('../electron/flow.mjs');
  const group={question:{id:1,body:'기여자 공지 조건'},replies:[{id:2,kind:'chat',body:'경과 설명 '.repeat(125)+'끝 조건 D-7',authorName:'지원 담당'}]};
  assert.match(answerBasis([group]).lines.join(' '),/끝 조건 D-7/);
});

test('대기 조건이 섞인 제안을 닫아도 단계가 자동 통과되지 않는다',async t=>{
  const {app,server}=fixture(t,{answer:plan(['고객 안내문 | 작성 | 시안'])+'\n[보류]\n- 준법 부서의 고지 기한 확정'});
  await app.orch.flowPlan(1);await settle(app);
  const [entry]=app.state().plans;
  assert.equal(entry.held.length,1);
  await app.orch.resolvePlan(1,entry.id,'decline');
  assert.equal(server.passes.length,0);
  assert.deepEqual(app.state().plans,[]);
  assert.deepEqual(app.state().deferredPlan.held,entry.held);
});

test('동료에게 접속 비밀번호 원문을 요구하는 AI 질문은 내보내지 않고 정책 확인 질문은 유지한다', async t => {
  const answer = plan(['시안 | 작성 | 확인']) + '\n[질문]\n- @개발자: 테스트 계정 정보(사용자·비밀번호)와 적용 권한을 제공해 주실 수 있나요?\n- @개발자: 비밀번호 초기화 화면의 안내 문구를 알려 주세요.';
  const {app, server} = fixture(t, {answer});
  await app.orch.flowPlan(1); await settle(app);
  const [entry] = app.state().plans;
  assert.deepEqual(entry.questions.map(q => q.text), ['비밀번호 초기화 화면의 안내 문구를 알려 주세요.']);
  assert.ok(entry.notes.some(n => n.includes('인증 정보')));
  await app.orch.resolvePlan(1, entry.id, 'approve');
  assert.equal(server.messages.filter(m => m.kind === 'question').length, 1);
});

test('실제 반영·시험을 계획서 작성으로 대체하지 않고 원문에서 요청한 문서는 제안한다', async t => {
  const guide = '초안의 두 설정값을 서비스에 반영한다. 나머지 버전에서 호환성을 시험한다. 지원 안내서를 작성한다.';
  const brief = '[요구사항] 기능 인계\n[빈칸]\n- 서비스 설정 | 원문: 초안의 두 설정값을 서비스에 반영한다.\n- 호환성 | 원문: 나머지 버전에서 호환성을 시험한다.\n- 안내서 | 원문: 지원 안내서를 작성한다.';
  const {app} = fixture(t, {guide, brief, answer:plan([
    '설정값 추가 | 새 초안 작성 | 설정 초안이 완성되면 완료 | G1',
    '설정 적용 계획 | 배포 계획서 작성 | 문서 작성 및 검토 완료 | G1',
    '호환성 검증 체크리스트 | 검증 절차 정리 | 체크리스트 승인 | G2',
    '지원 안내서 작성 | 지원 정책 정리 | 안내서 작성 및 검토 완료 | G3',
  ])});
  await app.orch.flowPlan(1); await settle(app);
  assert.deepEqual(app.state().plans[0].items.map(i => i.title), ['지원 안내서 작성']);
});

test('검토 단계: 원문이 확인한 문제를 정리하라는 것이면 검토 결과 문서는 바꿔치기가 아니라 요구한 결과다(실제 Claude 흐름 시험에서 찾음)', async t => {
  const guide = '- 구현(백엔드): 요구사항을 구현하고 시험을 통과시킵니다.\n- 검토(QA): 구현 결과를 읽고 요구사항을 모두 지켰는지 확인해 문제를 정리합니다. 파일은 고치지 않습니다.';
  const brief = '[요구사항] 나눗셈\n[빈칸]\n- QA 검토 | 원문: 구현 결과를 읽고 요구사항을 모두 지켰는지 확인해 문제를 정리합니다.';
  const {app} = fixture(t, {guide, brief, answer:plan(['QA 검토 결과 문서 | 요구사항 대조와 문제 정리 | 검토 결과 문서 작성 완료 | G1'])});
  await app.orch.flowPlan(1); await settle(app);
  assert.deepEqual(app.state().plans[0].items.map(i => i.title), ['QA 검토 결과 문서']);
  // 실행을 요구한 원문을 검토 문서로 바꾼 것은 여전히 제외
  const notes = [];
  const grounds = [{ id:'G1', title:'적용', quote:'설정을 서비스에 적용하고 동작을 확인해 결과를 정리합니다.' }];
  assert.deepEqual(groundedPlanItems([{ title:'적용 검토 문서', note:'정리\n완료 기준: 검토 문서 작성', evidenceId:'G1' }], grounds, notes), []);
  assert.match(notes[0], /문서 작성으로 바꿔/);
  // 명사형·다른 동사로 실행을 요구한 원문도 검토 문서로 바꾸면 제외(검토 결과 예외를 쓰지 않음)
  for (const quote of ['로그인 기능 구현 및 검증 결과를 보고한다.', '결제 오류를 수정 후 동작을 확인하고 결과를 기록한다.', '버그를 고친 뒤 확인해 결과를 정리한다.']) {
    const out = [];
    assert.deepEqual(groundedPlanItems([{ title:'검증 결과 문서', note:'정리\n완료 기준: 검증 결과 문서 작성 완료', evidenceId:'G1' }], [{ id:'G1', title:'x', quote }], out), [], quote);
  }
});

test('지금 할 일 없이 동료의 결정을 기다리는 단계에서는 질문만 검토하고 자동 통과하지 않는다', async t => {
  const answer = '[판단] 없음 — 지원 범위 결정 대기\n[할 일] 없음\n[보류] 없음\n[질문]\n- @개발자: 이번 지원 범위를 확정해 주세요.';
  const {app, server} = fixture(t, {answer});
  await app.orch.flowPlan(1); await settle(app);
  const [entry] = app.state().plans;
  assert.equal(entry.questions[0].to, 2);
  assert.equal(entry.reason, '');
  assert.deepEqual(server.tasks, []);
  assert.deepEqual(server.passes, []);
  assert.equal(server.messages.filter(m => m.kind === 'question').length, 0);
  await app.orch.resolvePlan(1, entry.id, 'approve');
  assert.deepEqual(server.messages.filter(m=>m.kind==='question').map(m=>m.targetUserId), [2]);
});

test('같은 의존성의 보류와 질문은 표현이 달라도 한 번만 검토한다', async t => {
  const answer = '[판단] 없음 — 정책 결정 대기\n[할 일] 없음\n[보류]\n- 1.29~1.33 버전 처리 정책 확정 | 담당자 결정 대기\n- 1.29~1.33 버전 정책 확정 | 담당자의 결정이 필요해요.\n[질문]\n- @개발자: 1.29~1.33 정책을 확정해 주세요.\n- @개발자: 1.29~1.33 버전 처리 정책 결정을 알려 주세요.';
  const { app, server } = fixture(t, { answer });
  await app.orch.flowPlan(1); await settle(app);
  const [entry] = app.state().plans;
  assert.equal(entry.held.length, 1);
  assert.equal(entry.questions.length, 1);
  await app.orch.resolvePlan(1, entry.id, 'approve');
  assert.equal(server.messages.filter(m => m.kind === 'question').length, 1);
});

test('보류 대상이나 조건이 다르면 같은 주제여도 합치지 않는다', async t => {
  const answer = '[판단] 있음\n[할 일]\n- 문서 검토 | 기준 대조 | 결과 확인\n[보류]\n- 정책 결정 | 기획 담당자의 선택 대기\n- 정책 결정 | 보안팀의 인증 방식 회신 대기\n[질문] 없음';
  const { app } = fixture(t, { answer });
  await app.orch.flowPlan(1); await settle(app);
  assert.equal(app.state().plans[0].held.length, 2);
});

test('보류의 전체 조건과 숫자·부정 표현, 모호한 질문 역할을 보존한다', async t => {
  const answer = '[판단] 있음\n[할 일]\n- 문서 검토 | 기준 대조 | 결과 확인\n[보류]\n- DB 적용 권한 | DBA 승인 필요 | 1.29만 지원\n- DB 적용 권한 | DBA 승인 필요 | 1.39까지 지원\n- DB 적용 권한 | DBA 승인 불필요 | 1.29만 지원\n[질문]\n- @백엔드: 1.29는 지원하나요?\n- @백엔드: 1.39는 지원하나요?';
  const { app, server } = fixture(t, { answer });
  server.members.push({ userId: 3, name: '다른개발자', role: '백엔드', ai: 'claude', disabled: false });
  await app.orch.flowPlan(1); await settle(app);
  const entry = app.state().plans[0];
  assert.equal(entry.held.length, 3);
  assert.equal(entry.questions.length, 2);
  assert.ok(entry.held.every(line => line.includes('|')));
});

test('연결된 링크의 독립 산출물이 결정 대기에 묻히면 그 근거만 추가 판단한 뒤 검토 카드에 보존한다', async t => {
  const policy = '표시 정책은 아직 결정되지 않았다.';
  const work = '종료된 예약의 대기 알림을 삭제한다.';
  const link = 'https://docs.example.test/feature';
  const server = new FakeServer({stages:[{id:'build',label:'구현',roles:['백엔드']},{id:'end',label:'완료',roles:[]}],guide:policy,link,flow:false,
    members:[{userId:1,name:self.name,role:'백엔드',ai:'codex'}]});
  const prompts = [];
  const app = startApp(server,self,{ai:async call=>{
    prompts.push(call.prompt);
    if (isBrief(call)) return `[요구사항] 기능 인계\n[빈칸]\n- 표시 정책 | 원문: ${policy}\n- 알림 해제 | 원문: ${work}\n[못 읽은 것] 없음`;
    if (call.prompt.includes('누락 산출물만')) return plan(['예약 알림 해제 | 종료 처리에 반영 | 종료된 예약의 대기 알림 0건 | G2','없는 기능 | 추측 | 배포 | G7']);
    return '[판단] 없음 — 결정 대기\n[할 일] 없음\n[보류] 표시 정책 | 담당자 결정\n[질문] 없음';
  }});
  app.orch.readDocument=async url=>({url,text:work}); t.after(()=>app.quit());
  await app.orch.flowPlan(1);await settle(app);
  const [entry]=app.state().plans;
  assert.equal(prompts.length,3);
  assert.deepEqual(entry.items.map(i=>[i.title,i.sourceUrl,i.sourceQuote]),[['예약 알림 해제',link,work]]);
  assert.deepEqual(entry.held,['표시 정책 | 담당자 결정']);
  assert.equal(server.tasks.length,0);assert.equal(server.passes.length,0);
  await app.orch.resolvePlan(1,entry.id,'approve');
  assert.equal(server.tasks.length,1);
  assert.deepEqual(app.state().deferredPlan.held, ['표시 정책 | 담당자 결정']);
});

test('조건 대기에 입력한 내 답은 현재 단계의 새 제안에 쓰이고 승인하기 전에는 채널에 등록되지 않는다', async t => {
  const policy='안내문의 마감 표시 방식은 미정이다.';
  const answer='마감은 금요일 오후로 표기한 안내문을 작성한다.';
  const condition='안내문 마감 표기 | 담당자 선택';
  const server=new FakeServer({stages,guide:policy,flow:false,members:[{userId:1,name:self.name,role:'디자인'}]});
  const app=startApp(server,self,{ai:async call=>{
    const answered=call.prompt.includes(answer);
    if (isBrief(call)) return answered ? `[요구사항] 안내 갱신\n[빈칸]\n- 안내문 작성 | 원문: ${answer}` : '[요구사항] 마감 표기\n[빈칸] 없음';
    return answered ? plan(['안내문 작성 | 마감 기재 | 안내문 초안 | G1']) : '[판단] 없음\n[할 일] 없음\n[보류] '+condition+'\n[질문] 없음';
  }});t.after(()=>app.quit());
  await app.orch.flowPlan(1);await settle(app);const e=app.state().deferredPlan;
  assert.equal(e.held[0],condition);const reply={id:e.id,condition,answer};
  await assert.rejects(app.orch.flow.plan(1,false,{...reply,condition:'다른 조건'}),{code:'stale_condition'});
  await app.orch.flow.plan(1,false,reply);await settle(app);
  const [newPlan]=app.state().plans;assert.equal(newPlan.items[0].sourceAnswer,true);
  assert.equal(newPlan.items[0].sourceQuote,answer);assert.equal(server.tasks.length,0);
  assert.equal(server.messages.some(m=>m.body?.includes(answer)),false);
  assert.ok(!JSON.stringify(app.disk.store.room(1)).includes(answer));
  assert.ok(app.disk.logs.readLog(1).find(row=>row.id===e.id).conditionAnswers.some(row=>row.answer===answer));
  await app.orch.resolvePlan(1,newPlan.id,'approve');assert.equal(server.tasks[0].title,'안내문 작성');
  server.room.planRevision++;
  const snap=server.handle(self,'GET','/api/rooms/1');
  assert.equal(app.orch.flow.withConditionAnswers(1,snap).room.conditionAnswers,undefined);
});

// 2b 재검토 C: 보충 실행(누락 산출물)의 답에서 가린 것도 검토 카드의 까닭으로 주인에게 알려요.
test('보충 실행 답에서 비밀값 모양을 가렸으면 검토 카드에 가렸다는 까닭이 보여요', async t => {
  const policy = '표시 정책은 아직 결정되지 않았다.';
  const work = '종료된 예약의 대기 알림을 삭제한다.';
  const link = 'https://docs.example.test/feature';
  const server = new FakeServer({stages:[{id:'build',label:'구현',roles:['백엔드']},{id:'end',label:'완료',roles:[]}],guide:policy,link,flow:false,
    members:[{userId:1,name:self.name,role:'백엔드',ai:'codex'}]});
  const app = startApp(server,self,{ai:async call=>{
    if (isBrief(call)) return `[요구사항] 기능 인계\n[빈칸]\n- 표시 정책 | 원문: ${policy}\n- 알림 해제 | 원문: ${work}\n[못 읽은 것] 없음`;
    if (call.prompt.includes('누락 산출물만')) return plan(['예약 알림 해제 | 종료 처리에 반영(키 sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789) | 종료된 예약의 대기 알림 0건 | G2']);
    return '[판단] 없음 — 결정 대기\n[할 일] 없음\n[보류] 표시 정책 | 담당자 결정\n[질문] 없음';
  }});
  app.orch.readDocument=async url=>({url,text:work}); t.after(()=>app.quit());
  await app.orch.flowPlan(1);await settle(app);
  const [entry]=app.state().plans;
  assert.equal(entry.items.length, 1);
  assert.ok(!JSON.stringify(entry).includes('sk-ant-api03-abcdefghij'), '가린 글만 남아요');
  assert.match(entry.reason, /비밀값처럼 보이는 것.*가렸어요/);
});
