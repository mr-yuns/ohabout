// 내 AI 명령 묶음(#13 /export, #14 Codex /review 대상, #15 내장 명령 연결)의 순수 로직
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chatMarkdown, exportEntries, exportFileName } from '../electron/exportChat.mjs';
import { claudeHistory } from '../electron/soloSessions.mjs';
import { channelPrompt, myFilesNote, roomInfoParts } from '../electron/prompts.mjs';
import { workPrompt } from '../electron/flow.mjs';
import { REVIEW_KINDS, reviewRequest } from '../src/lib/reviewTarget.js';
import { reviewTargetOf } from '../electron/ai/codex.mjs';
import { reviewTargetInput } from '../electron/ipcGuard.mjs';
import { parseRefs, parseLog, baseCandidates, gitRefs } from '../electron/gitInfo.mjs';
import { APP_COMMANDS, appSlashItems, claudeSlashItems, findAppCommand, mergeSlashItems } from '../electron/aiCommands.mjs';

const at = '2026-11-17T06:00:00.000Z';

test('/export: 내 말·답·도구·고친 파일·멈춤·세션 구분을 Markdown 으로', () => {
  const md = chatMarkdown([
    { type: 'me', text: '로그인 오류 고쳐 줘', at },
    { type: 'ai', text: '고쳤어요.', at, parts: [{ kind: 'tool', label: '명령 실행', target: 'npm test', status: 'done' }, { kind: 'diff', file: 'a.js', path: '/w/a.js', added: 3, removed: 1 }, { kind: 'tool', label: '파일 읽기', target: 'b.js', parent: 'task1' }, { kind: 'text', text: '고쳤어요.' }] },
    { type: 'error', text: '작업을 멈췄어요.', stopped: true },
    { type: 'session', text: '새 세션을 시작했어요.' },
  ], { title: '로그인 수정', ai: 'claude', exportedAt: at });
  assert.match(md, /^# 로그인 수정\n\n- 플랫폼: Claude Code\n- 내보낸 때: /);
  assert.match(md, /## 나 · .+\n\n로그인 오류 고쳐 줘/);
  assert.match(md, /## Claude Code · .+\n\n- 명령 실행: npm test\n- 파일 수정: \/w\/a\.js \(\+3 −1\)\n\n고쳤어요\./);
  assert.ok(!md.includes('b.js'), '보조 AI 안의 일은 넣지 않음');
  assert.match(md, /> 작업을 멈췄어요\./);
  assert.match(md, /---\n\n> 새 세션을 시작했어요\./);
  assert.match(chatMarkdown([], { ai: 'codex' }), /# 작업 공간 기록[\s\S]*- 플랫폼: Codex[\s\S]*아직 기록이 없어요/);
});

test('/export: 플랫폼 기록이 있으면 그것을, 없으면 이 Mac 의 기록(내 말·답·오류·구분 줄만)을 씀', () => {
  const local = [{ type: 'me', text: 'a' }, { type: 'task', text: 'x' }, { type: 'ai', text: 'b' }];
  assert.deepEqual(exportEntries([], local).map((e) => e.type), ['me', 'ai']);
  assert.deepEqual(exportEntries([{ type: 'session', text: 's' }], local).map((e) => e.text), ['a', 'b'], '구분 줄만 있으면 이 Mac 기록으로');
  const fromClaude = claudeHistory([
    { type: 'user', uuid: 'u1', timestamp: at, message: { role: 'user', content: '안녕' } },
    { type: 'assistant', uuid: 'a1', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: '반가워요' }] } },
  ]);
  assert.deepEqual(exportEntries(fromClaude, local).map((e) => e.text), ['안녕', '반가워요']);
});

test('/export 파일 이름: 세션 이름과 날짜, 파일 이름에 못 쓰는 글자는 _', () => {
  assert.equal(exportFileName('주문/취소: 개선', new Date(at)), '주문_취소_ 개선-2026-11-17.md');
  assert.equal(exportFileName('', new Date(at)), '작업 공간 기록-2026-11-17.md');
});

test('저장한 대화는 공개된 중간 설명·도구·최종 답을 화면 순서대로 한 번씩 보존한다', () => {
  const md = chatMarkdown([{type:'ai', text:'최종 결론', parts:[
    {kind:'text',text:'먼저 범위를 확인했습니다.'}, {kind:'thinking',text:'내부 생각'},
    {kind:'tool', label:'파일 읽기',target:'기획.md'},
    {kind:'text',text:'수정 범위를 정했습니다.'},
    {kind:'diff',file:'기획.md', added:3, removed:1},
    {kind:'text',text:'최종 결론'}, {kind:'notice',text:'작업 종료'},
  ]}], {ai:'codex'});
  const lines = ['먼저 범위를 확인했습니다.', '파일 읽기', '수정 범위를 정했습니다.', '파일 수정', '최종 결론', '작업 종료'];
  let previous = -1;
  for (const line of lines) {
    const i = md.indexOf(line);
    assert.ok(i > previous, line);
    assert.equal(md.split(line).length - 1, 1, line);
    previous = i;
  }
  assert.doesNotMatch(md,/내부 생각/);
});

test('중지 전까지 보였던 작업과 폴더 변경도 저장하고 프로젝트 안 파일은 상대 경로로 표시한다', () => {
  const rows = [{type:'error',text:'작업을 멈췄어요.',parts:[
    {kind:'text',text:'파일을 확인했습니다.'},
    {kind:'diff',path:'/tmp/검증프로젝트/docs/계획.md',file:'계획.md',added:1},
  ],changed:[{kind:'diff',path:'/tmp/검증프로젝트/src/정리.js',file:'src/정리.js',created:true}]}];
  const md = chatMarkdown(rows,{ai:'codex',cwd:'/tmp/검증프로젝트'});
  assert.match(md,/파일을 확인했습니다\.[\s\S]*docs\/계획\.md[\s\S]*src\/정리\.js[\s\S]*> 작업을 멈췄어요/);
  assert.doesNotMatch(md,/tmp\/검증프로젝트|아직 주고받은/);
});

test('같은 세션의 공식 차례와 로컬 질문을 대응시켜 원문·첨부·선택한 글·누락된 후속 차례를 저장한다', () => {
  const platform = [
    {type:'me', text:'터미널에서 쓴 질문', turnRef:'external'},
    {type:'ai', text:'외부 답', turnRef:'external'},
    {type:'me', text:'자동 지침 QA-999와 임시 파일 경로',turnRef:'t1'},
    {type:'ai', text:'맞습니다.',turnRef:'t1'},
  ];
  const local = [
    {type:'me', id:'m1',text:'검토해 줘',turnRef:'t1',files:[{name:'기획서.pdf',file:'/숨길-임시-경로'}],quotes:[{author:'동료',text:'확인할 문장'}]},
    {type:'ai', text:'맞습니다.',turnRef:'t1',rewind:{me:'m1',ref:'t1'}},
    {type:'me', id:'m2',text:'',turnRef:'t2',files:[{name:'설계안.txt'}]},
    {type:'ai', text:'두 번째 답',turnRef:'t2',rewind:{me:'m2',ref:'t2'}},
  ];
  const md = chatMarkdown(exportEntries(platform,local));
  assert.match(md,/터미널에서 쓴 질문[\s\S]*외부 답[\s\S]*검토해 줘[\s\S]*기획서\.pdf[\s\S]*확인할 문장[\s\S]*맞습니다\.[\s\S]*설계안\.txt[\s\S]*두 번째 답/);
  assert.doesNotMatch(md,/QA-999|숨길-임시-경로/);
  assert.equal(md.split('맞습니다.').length,2);
});

test('공식 저장이 중간 설명에서 멈춘 차례는 이미 수신한 마지막 답과 작업 내용을 한 번만 기록한다', () => {
  const saved = [
    {type:'me',id:'m1',text:'확인 요청',turnRef:'t1'},
    {type:'ai',text:'최종 확인 완료',turnRef:'t1',rewind:{ref:'t1',me:'m1'},parts:[
      {kind:'text',text:'첫 검토 중'}, {kind:'tool',label:'검토',target:'기획.md',status:'done'},
    ]},
  ];
  const question = {type:'me',text:'확인 요청',turnRef:'t1'};
  for (const partial of [
    [{type:'ai',turnRef:'t1',text:'첫 검토 중'}],
    [{type:'ai',turnRef:'t1',text:'',parts:[{kind:'tool',label:'검토',target:'기획.md'}]}],
    [],
  ]) {
    const md = chatMarkdown(exportEntries([question,...partial],saved));
    assert.match(md,/첫 검토 중[\s\S]*검토: 기획\.md[\s\S]*최종 확인 완료/);
    for (const token of ['첫 검토 중','검토: 기획.md','최종 확인 완료']) assert.equal(md.split(token).length,2,token);
  }
});

test('보충 입력의 공식 UUID가 다르거나 같은 경우에도 각 답과 질문이 한 번씩 남는다', () => {
  for (const steerRef of ['root-ref','steer-ref']) {
    const local = [
      {id:'root-msg',type:'me',text:'원 질문',turnRef:'root-ref'},
      {type:'me',text:'보충 질문',steered:true,userEntryId:'root-msg',turnRef:steerRef},
      {type:'ai',text:'첫 답\n\n마지막 답',answerTexts:['첫 답','마지막 답'],parts:[{kind:'text',text:'첫 답'}],rewind:{ref:'root-ref',me:'root-msg'}},
    ];
    const native = [
      {type:'me',text:'원 질문',turnRef:'root-ref'}, {type:'ai',text:'첫 답',turnRef:'root-ref'},
      {type:'me',text:'보충 질문',turnRef:steerRef}, {type:'ai',text:'마지막 답',turnRef:steerRef},
    ];
    for (const data of [native,native.slice(0,2),native.slice(0,3),[]]) {
      const md = chatMarkdown(exportEntries(data,local));
      for (const t of ['원 질문','첫 답','보충 질문','마지막 답']) assert.equal(md.split(t).length,2,t);
      if (data === native) assert.ok(md.indexOf('첫 답') < md.indexOf('보충 질문'));
    }
  }
});

test('로컬 원문이 보존되지 않은 공식 기록에서도 ohabout이 붙인 채널 문맥과 임시 첨부 경로를 저장하지 않는다', () => {
  const info = roomInfoParts({room:{title:'합성 채널', aiGuide:'비공개 지침-718'}}, {userId:1}, '담당자');
  const body = '여러 줄\n질문 본문 <room_info_abc>.';
  const note = myFilesNote('/임시/개인자료', [{file:'01-검토',name:'검토 자료.md'}]);
  const prompt = channelPrompt(info, null, [], body+'\n\n'+note, false);
  const said = (text, uuid) => claudeHistory([{ type:'user', uuid, message:{ content:text } }]);
  const md = chatMarkdown(exportEntries(said(prompt,'older'),[],{channel:true}));
  assert.match(md,/여러 줄\n질문 본문 <room_info_abc>\.[\s\S]*검토 자료\.md/);
  assert.doesNotMatch(md,/임시\/개인자료|비공개 지침-718|<my_files_|01-검토/);
  const exact = exportEntries(said(prompt,'current'),[{type:'me',text:prompt,turnRef:'current'}]);
  assert.equal(exact[0].text,prompt,'사용자가 직접 작성한 원문이 있으면 그대로 보존');
});

test('외부 보충 입력과 이전 공식 대화가 있는 세션의 전송 실패를 모두 보존한다', () => {
  const official = [
    {type:'me',turnRef:'t1',text:'첫 질문'}, {type:'me',turnRef:'t1',text:'밖에서 덧붙인 말'},
    {type:'me',turnRef:'t1',text:'내 보충'}, {type:'ai',turnRef:'t1',text:'최종 답'},
  ];
  const saved = [
    {type:'me',id:'m1',turnRef:'t1',text:'첫 질문'},
    {type:'me',steered:true,userEntryId:'m1',turnRef:'t1',text:'내 보충'},
    {type:'ai',turnRef:'t1',rewind:{ref:'t1',me:'m1'},text:'최종 답'},
    {type:'me',id:'not-started',text:'서버에 도착하기 전 실패',transcript:{sid:'s1',me:'not-started'}},
    {type:'error',userEntryId:'not-started',text:'연결 오류'},
  ];
  assert.deepEqual(exportEntries(official,saved).map(e=>e.text),['첫 질문','밖에서 덧붙인 말','내 보충','최종 답','서버에 도착하기 전 실패','연결 오류']);
});

test('이전 Claude 세션에 함께 남은 업무 실행은 개인 대화로 내보내지 않고, 사용자가 직접 인용한 원문은 보존한다', () => {
  const snap = {room:{kind:'feature',title:'업무',stage:'s1',stages:[{id:'s1',label:'검토'}]}, members:[{userId:1,name:'담당자',role:'개발'}], tasks:[], messages:[]};
  const body = workPrompt({ snap, meId:1, task:{id:2,stageId:'s1',title:'업무 초안'} });
  const input = channelPrompt(roomInfoParts(snap, snap.members[0], '담당자'), null, [], body, false);
  const says = (type, uuid, text) => ({ type, uuid, message:{ content:[{ type:'text', text }] } });
  const rows = claudeHistory([says('user','work',input), says('assistant','a1','업무 양식의 답'), says('user','mine','개인 질문'), says('assistant','a2','개인 답변')]);
  assert.deepEqual(exportEntries(rows, [], {channel:true}).map(e=>e.text),['개인 질문','개인 답변']);
  const original = {type:'me',text:body,turnRef:'work'};
  assert.equal(exportEntries(rows,[original],{channel:true})[0].text, body);
});

test('Codex /review 대상 메뉴: 세 가지 대상과 보낼 글·target', () => {
  assert.deepEqual(REVIEW_KINDS.map((k) => k.id), ['uncommitted', 'base', 'commit']);
  assert.deepEqual(reviewRequest('uncommitted'), { body: '/review 커밋하지 않은 변경', target: { type: 'uncommittedChanges' } });
  assert.deepEqual(reviewRequest('base', { branch: 'main' }), { body: '/review main 브랜치와 비교', target: { type: 'baseBranch', branch: 'main' } });
  assert.deepEqual(reviewRequest('commit', { sha: 'abcdef1234567', title: '로그인 고침' }), { body: '/review 커밋 abcdef1 로그인 고침', target: { type: 'commit', sha: 'abcdef1234567', title: '로그인 고침' } });
  assert.equal(reviewRequest('base', {}), null);
});

test('Codex /review: 고른 대상이 먼저, 없으면 인자를 지시로, 그것도 없으면 커밋하지 않은 변경(app-server ReviewTarget 모양)', () => {
  assert.deepEqual(reviewTargetOf('', { type: 'baseBranch', branch: 'main' }), { type: 'baseBranch', branch: 'main' });
  assert.deepEqual(reviewTargetOf('보안 위주로', null), { type: 'custom', instructions: '보안 위주로' });
  assert.deepEqual(reviewTargetOf('', null), { type: 'uncommittedChanges' });
});

test('메인: 검토 대상은 정해진 모양만(옵션처럼 보이는 브랜치·커밋 아닌 값은 거절)', () => {
  assert.equal(reviewTargetInput({}), null);
  assert.deepEqual(reviewTargetInput({ target: { type: 'baseBranch', branch: 'origin/main' } }), { type: 'baseBranch', branch: 'origin/main' });
  assert.deepEqual(reviewTargetInput({ target: { type: 'commit', sha: 'ABCDEF1', title: ' 고침\n ' } }), { type: 'commit', sha: 'ABCDEF1', title: '고침' });
  for (const bad of [{ type: 'baseBranch', branch: '--upload-pack=x' }, { type: 'baseBranch', branch: 'a..b' }, { type: 'commit', sha: 'xyz' }, { type: 'custom', instructions: 'x' }, 'main', []]) {
    assert.throws(() => reviewTargetInput({ target: bad }), /검토 대상이 맞지 않아요/);
  }
});

test('git: 브랜치(가리킴 빼고)·최근 커밋을 읽고, 기준 후보는 main·master 를 앞에 두고 지금 브랜치는 뺌', async () => {
  assert.deepEqual(parseRefs('feat/x\nmain\norigin/HEAD\norigin/main\nmain\n-bad\n'), ['feat/x', 'main', 'origin/main']);
  assert.deepEqual(parseLog('abcdef1234\t고침\nnot a line\n0123456789abcdef\t'), [{ sha: 'abcdef1234', title: '고침' }, { sha: '0123456789abcdef', title: '' }]);
  assert.deepEqual(baseCandidates(['feat/x', 'dev2', 'origin/main', 'main'], 'feat/x'), ['main', 'origin/main', 'dev2']);
  const calls = [];
  const run = async (_dir, args) => {
    calls.push(args[0]);
    if (args[0] === 'rev-parse') return args[1] === '--is-inside-work-tree' ? 'true\n' : 'feat/x\n';
    if (args[0] === 'for-each-ref') return 'feat/x\nmain\n';
    if (args[0] === 'log') return 'abcdef1\t첫 커밋\n';
    return null;
  };
  assert.deepEqual(await gitRefs('/w', { run }), { branch: 'feat/x', branches: ['main'], commits: [{ sha: 'abcdef1', title: '첫 커밋' }] });
  assert.ok(calls.every((c) => ['rev-parse', 'for-each-ref', 'log'].includes(c)), '읽기 명령만');
  assert.equal(await gitRefs('/w', { run: async () => 'false' }), null);
});

test('명령 목록(#15): Claude 는 /usage·/recap 을 Claude Code 로, /effort·/fast·/plan·/export 는 앱이 처리', () => {
  // SDK supportedCommands() 가 실제로 주는 모양(2026-11-17 빈 설정으로 조회): 내장 명령은 builtin
  const sdk = [{ name: 'usage', builtin: true, description: 'Show session cost, plan usage' }, { name: 'recap', builtin: true }, { name: 'effort', builtin: true, argumentHint: '<low|medium|high>' }, { name: 'fast', builtin: true }, { name: 'config', builtin: true }, { name: 'goal', builtin: true }];
  const merged = mergeSlashItems([], [...appSlashItems('claude'), ...claudeSlashItems(sdk, [])]);
  const names = merged.map((i) => `${i.kind}:${i.name}`);
  for (const n of ['command:usage', 'command:recap', 'app:effort', 'app:fast', 'app:plan', 'app:export']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('command:effort') && !names.includes('command:fast'), '같은 이름은 앱 명령만');
  assert.ok(names.includes('command:config'), '알려 준 명령은 숨기지 않음(숨기면 쳐도 말없이 보통 글이 됨)');
  assert.ok(names.includes('command:goal'), '/goal(#11)은 Claude Code 로 보냄(열어 둔 세션에 목표가 남음)');
  assert.equal(findAppCommand(appSlashItems('claude'), 'plan')?.act, 'plan');
});

test('명령 목록(#15): Codex 는 /fast·/export·/plan(#9 계획 모드, 실험 API)이 있고 /effort 는 없으며, /review 는 대상 고르기 칸', () => {
  const codex = appSlashItems('codex');
  const names = codex.map((i) => i.name);
  assert.ok(names.includes('fast') && names.includes('export') && names.includes('plan'));
  assert.ok(!names.includes('effort'));
  assert.equal(codex.find((i) => i.name === 'review').menu, 'review');
  assert.ok(APP_COMMANDS.claude.every((c) => !c.menu));
});

test('화면: 인자를 받는 Codex 명령만 이어 치게 채우고, /review 는 인자 없으면 대상 고르기 칸을 엶', () => {
  const src = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(src, /item\.kind === 'app' && !\(item\.hint && item\.op && !item\.menu && !rest\.trim\(\)\)/);
  assert.match(src, /if \(item\.menu === 'review' && !rest\.trim\(\)\) return setPanel\('review'\);/);
  assert.match(src, /chatWithSavedOptions\(ask, req\.body, \[\], \{ op: 'review', target: req\.target \}\)/);
});
