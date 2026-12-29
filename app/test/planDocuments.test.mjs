import test from 'node:test';
import assert from 'node:assert/strict';
import { readPlanDocument } from '../electron/linkPreview.mjs';

const url='https://documents.example.test/policy.md';
function network(content, type='text/markdown', address='93.184.216.34') {
  const requests=[];
  return { requests, lookup:async()=>[{address,family:4}], fetchImpl: async (target, options) => {
    requests.push({target,options});
    return new Response(content,{headers:{'content-type':type}});
  } };
}

test('명시한 Markdown 본문을 계정 정보 없이 읽고 URL을 원문 발췌에 연결한다', async () => {
  const client=network('지원 정책을 확정한다.');
  assert.deepEqual(await readPlanDocument(url,client),{url,text:'지원 정책을 확정한다.'});
  assert.equal(client.requests.length,1);
  assert.equal(client.requests[0].options.credentials,'omit');
  assert.equal(client.requests[0].options.pin.address,'93.184.216.34');
});

test('원문이 아닌 미리보기·일부 받은 본문·한도 초과 파일을 업무 근거로 사용하지 않는다',async()=>{
  assert.equal(await readPlanDocument(url,network('<title>정책</title>','text/html')),null);
  assert.equal(await readPlanDocument(url,network('a'.repeat(65537))),null);
  const client=network('');
  assert.equal(await readPlanDocument(url,{...client,fetchImpl:async()=>new Response('일부분',{status:206,headers:{'content-type':'text/plain'}})}),null);
  assert.equal(await readPlanDocument(url,network(new Uint8Array([0xff]))),null);
});

test('공개 문서 읽기는 내부 주소와 그쪽으로 향하는 리다이렉트에 접속하지 않는다',async()=>{
  for(const addr of ['127.0.0.1','10.0.0.9','169.254.169.254','::ffff:a00:1','fd00::1']){
    const client=network('hidden','text/plain',addr);
    assert.equal(await readPlanDocument(url,client),null);
    assert.equal(client.requests.length,0);
  }
  let reads=0;
  const client=network('');
  const got=await readPlanDocument(url,{...client,fetchImpl:async()=>{reads++;return new Response(null,{status:302,headers:{location:'https://127.0.0.1/private.md'}});}});
  assert.equal(got,null);
  assert.equal(reads,1);
});

test('설정한 링크의 읽기 응답만 원문 근거로 연결한다',async()=>{
  const {connectorDocuments}=await import('../electron/referenceDocuments.mjs');
  const read={kind:'tool',group:'mcp',tool:'mcp',target:'get_document',status:'done',input:JSON.stringify({url}),output:'공지 조건'};
  assert.deepEqual(connectorDocuments([url],[read,{...read,status:'denied'},{...read,target:'set_document'},{...read,input:url+'1'},{...read,input:'another-document',output:'관련 자료 '+url}]),[{url,text:'공지 조건',fromTool:true}]);
});

test('문서 링크가 특정 제목을 가리키면 그 절과 하위 제목만 근거로 전달한다',async()=>{
  const spec='# 안내\n## 지원 조건\n첫째 정책\n### 부록\n부록 내용\n## 영업 기준\n타 부서의 일\n## 지원 조건\n둘째 정책';
  const get=hash=>readPlanDocument(url+hash,network(spec));
  assert.equal((await get('#'+encodeURIComponent('지원-조건'))).text,'## 지원 조건\n첫째 정책\n### 부록\n부록 내용');
  assert.equal((await get('#'+encodeURIComponent('지원-조건-1'))).text,'## 지원 조건\n둘째 정책');
  assert.equal(await get('#없는-제목'),null);
});

test('이슈 키로 읽은 도구 결과는 겹치지 않는 Jira 링크 한 곳에만 연결한다',async()=>{
  const {connectorDocuments}=await import('../electron/referenceDocuments.mjs');
  const issue='https://team.example.test/browse/OPS-120';
  const tool={kind:'tool',group:'mcp',tool:'mcp__jira__getJiraIssue',status:'done',input:'{"issueIdOrKey":"OPS-120"}',output:'이슈에 적힌 기한'};
  assert.equal(connectorDocuments([issue],[tool])[0]?.url,issue);
  assert.deepEqual(connectorDocuments([issue,'https://other.example.test/browse/OPS-120'],[tool]),[]);
});

test('GitHub에서 복사한 파일 링크로 밑줄 제목의 Markdown 절만 읽고 출처 주소를 보존한다', async () => {
  const source = 'https://github.com/example/team/blob/main/docs/notice.md#deadlines';
  const client = network('Policy\n======\nIntro\n\nDeadlines\n---------\nFriday noon.\n\nExceptions\n----------\nMonday.');
  const doc = await readPlanDocument(source,client);
  assert.deepEqual(doc, {url:source, text:'Deadlines\n---------\nFriday noon.'});
  assert.equal(client.requests[0].target.hostname, 'raw.githubusercontent.com');
  assert.equal(client.requests[0].target.pathname, '/example/team/main/docs/notice.md');
  assert.equal(client.requests[0].options.credentials,'omit');
});

test('채널 링크에서 이어 읽은 문서도 도구 출력 그대로 모은다', async () => {
  const { followedDocuments } = await import('../electron/referenceDocuments.mjs');
  const jira = 'https://team.example.test/browse/OPS-1';
  const policy = 'https://design.example.test/policy/restore';
  const parts = [
    { kind:'tool', group:'mcp', tool:'mcp__jira__getJiraIssue', status:'done', input:'{"issueIdOrKey":"OPS-1"}', output:'정책서: ' + policy },
    { kind:'tool', tool:'WebFetch', status:'done', input:JSON.stringify({ url: policy }), output:'복원 옵션 3개를 받는다.' },
    { kind:'tool', group:'mcp', tool:'mcp__wiki__getPage', status:'done', input:'{"pageId":"42"}', output:'운영 공지 문안' },
    { kind:'tool', group:'mcp', tool:'mcp__wiki__getPage', status:'denied', input:'{"pageId":"43"}', output:'x' },
  ];
  const got = followedDocuments([jira], parts);
  assert.deepEqual(got.map(d => [d.url, d.text]), [[policy, '복원 옵션 3개를 받는다.'], ['tool:getPage {"pageId":"42"}', '운영 공지 문안']]);
  assert.ok(got.every(d => d.fromTool && d.followed));
});

test('비밀값처럼 보이는 도구 출력은 이어 읽은 문서로 쓰지 않는다', async () => {
  const { followedDocuments } = await import('../electron/referenceDocuments.mjs');
  const part = { kind:'tool', tool:'WebFetch', status:'done', input:'https://x.example.test/a', output:'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
  assert.deepEqual(followedDocuments([], [part]), []);
});

test('도구 출력이 입력을 되풀이한 문장은 이어 읽은 문서의 근거로 쓰지 않는다', async () => {
  const { followedDocuments } = await import('../electron/referenceDocuments.mjs');
  const { planGrounds } = await import('../electron/flow.mjs');
  const jira = 'https://team.example.test/browse/OPS-1';
  const claim = '복원 화면은 옵션 5개를 받는다';
  const parts = [{ kind:'tool', group:'mcp', tool:'mcp__wiki__getPage', status:'done', input:JSON.stringify({ title: claim }), output:`No page titled "${claim}" was found.` }];
  const docs = followedDocuments([jira], parts);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].input, JSON.stringify({ title: claim }));
  const room = { link: jira, aiGuide: '' };
  const unread = '\n[못 읽은 것]\n- 본문 확인이 필요한 링크: ' + jira;
  const brief = `[빈칸]\n- 복원 옵션 | 원문: "${claim}"` + unread;
  assert.deepEqual(planGrounds(brief, room, docs), []);
  // 말줄임 조각 하나가 입력에서 온 것이어도 근거로 쓰지 않는다
  const fetch = [{ kind:'tool', tool:'WebFetch', status:'done', input:JSON.stringify({ url:'https://x.example.test/p', prompt:'결제 모듈을 유지하는지' }),
    output:'질문: 결제 모듈을 유지하는지. 답: 이전 화면은 삭제한다.' }];
  const echoed = followedDocuments([jira], fetch);
  assert.deepEqual(planGrounds('[빈칸]\n- 결제 | 원문: "결제 모듈을 유지하는지 ... 이전 화면은 삭제한다"' + unread, room, echoed), []);
  // 입력에 없는 출력 문장은 그대로 근거로 쓴다
  assert.equal(planGrounds('[빈칸]\n- 화면 | 원문: "이전 화면은 삭제한다"' + unread, room, echoed)[0].sourceUrl, 'https://x.example.test/p');
});

// 플랫폼마다 도구 칸 모양이 다릅니다. ACP 칸은 실제 번역기(updateTranslator)로 만들고, Claude·Codex 칸은 각 실행부가 만드는 모양 그대로 씁니다.
async function acpParts(updates) {
  const { liveFeed } = await import('../electron/ai/feed.mjs');
  const { updateTranslator } = await import('../electron/ai/acp.mjs');
  const feed = liveFeed(null);
  const route = updateTranslator(feed, { cwd: '/w' });
  for (const u of updates) route(u);
  return feed.parts();
}
const said = text => [{ type:'content', content:{ type:'text', text } }];

test('모든 플랫폼에서 실제로 읽은 웹 페이지·연결 문서를 이어 읽은 문서로 센다', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  const jira = 'https://team.example.test/browse/OPS-1';
  const policy = 'https://design.example.test/policy/restore';
  const acp = await acpParts([
    { sessionUpdate:'tool_call', toolCallId:'f', kind:'fetch', title:'Fetch ' + policy, name:'read_url_content', status:'in_progress', rawInput:{ url: policy, prompt:'옵션 개수' } },
    { sessionUpdate:'tool_call_update', toolCallId:'f', status:'completed', content: said('복원 옵션 3개를 받는다.') },
    { sessionUpdate:'tool_call', toolCallId:'m', kind:'other', title:'getConfluencePage (atlassian MCP Server)', status:'in_progress', rawInput:{ pageId:'42' } },
    { sessionUpdate:'tool_call_update', toolCallId:'m', status:'completed', content: said('운영 공지 문안') },
    { sessionUpdate:'tool_call', toolCallId:'n', kind:'other', title:'Wiki page', name:'mcp_wiki_get_page', status:'in_progress', rawInput:{ pageId:'7' } },
    { sessionUpdate:'tool_call_update', toolCallId:'n', status:'completed', content: said('배포 절차') },
  ]);
  const codexMcp = { kind:'tool', tool:'mcp', label:'MCP', target:'get_document', group:'mcp', input:JSON.stringify({ id:'9' }, null, 2), status:'done', output:'점검 공지' };
  const claudeFetch = { kind:'tool', tool:'WebFetch', label:'웹', target: policy + '/v2', group:'web', url: policy + '/v2', input:JSON.stringify({ url: policy + '/v2', prompt:'요약' }, null, 2), status:'done', output:'옵션은 4개다.' };
  const got = followedDocuments([jira], [...acp, codexMcp, claudeFetch]);
  assert.deepEqual(got.map(d => [d.url, d.text]), [
    [policy, '복원 옵션 3개를 받는다.'],
    ['tool:getConfluencePage (atlassian MCP Server) { "pageId": "42" }', '운영 공지 문안'],
    ['tool:mcp_wiki_get_page { "pageId": "7" }', '배포 절차'],
    ['tool:get_document { "id": "9" }', '점검 공지'],
    [policy + '/v2', '옵션은 4개다.'],
  ]);
  assert.ok(got.every(d => d.fromTool && d.followed));
  // 도구 입력(ACP rawInput 의 질문)은 되풀이 확인용으로 함께 둡니다.
  assert.match(got[0].input, /옵션 개수/);
  // ACP 로 채널 링크 자체를 읽었으면 그 링크를 읽은 것으로 셉니다.
  assert.deepEqual(connectorDocuments([policy], acp).map(d => d.url), [policy]);
});

test('웹 찾기와 이 Mac 파일 읽기는 어느 플랫폼에서도 이어 읽은 문서로 세지 않는다', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  const policy = 'https://design.example.test/policy/restore';
  const list = '- 복원 정책 ' + policy;
  const acp = await acpParts([
    { sessionUpdate:'tool_call', toolCallId:'s', kind:'search', title:'Search web: 복원 정책', name:'google_web_search', status:'in_progress', rawInput:{ query:'복원 정책 ' + policy } },
    { sessionUpdate:'tool_call_update', toolCallId:'s', status:'completed', content: said(list) },
    { sessionUpdate:'tool_call', toolCallId:'r', kind:'read', title:'File notes.txt', name:'read_file', status:'in_progress', rawInput:{ Path:'/w/notes.txt' }, locations:[{ path:'/w/notes.txt' }] },
    { sessionUpdate:'tool_call_update', toolCallId:'r', status:'completed', content: said('메모 ' + policy) },
    { sessionUpdate:'tool_call', toolCallId:'o', kind:'other', title:'spec.md', name:'read_file', status:'in_progress', rawInput:{ path:'/w/spec.md' }, locations:[{ path:'/w/spec.md' }] },
    { sessionUpdate:'tool_call_update', toolCallId:'o', status:'completed', content: said('명세 ' + policy) },
  ]);
  assert.equal(acp.length, 3);
  const codexSearch = { kind:'tool', tool:'web', label:'웹', target:'복원 정책', group:'web', input:'복원 정책', status:'done', output:list };
  const codexOpen = { kind:'tool', tool:'web', label:'웹', target:'', group:'web', input:'', url:policy, status:'done', output:list };
  const claudeSearch = { kind:'tool', tool:'WebSearch', label:'웹', target:'복원 정책', group:'web', input:JSON.stringify({ query:'복원 정책 ' + policy }, null, 2), status:'done', output:list };
  const claudeRead = { kind:'tool', tool:'Read', label:'읽기', target:'notes.txt', group:'read', input:'/w/notes.txt', path:'/w/notes.txt', line:0, status:'done', output:'메모 ' + policy };
  const parts = [...acp, codexSearch, codexOpen, claudeSearch, claudeRead];
  assert.deepEqual(followedDocuments([], parts), []);
  assert.deepEqual(connectorDocuments([policy], parts), []);
});

// 실제 ACP 녹화(test/fixtures/acp-reads, 2026-12-08). 권한은 모두 거절됐으므로 "끝났다면" 경우는 마지막 알림만 완료로 바꿉니다.
import { readFileSync } from 'node:fs';
const acpRead = name => JSON.parse(readFileSync(new URL(`./fixtures/acp-reads/${name}.json`, import.meta.url), 'utf8'));
const succeed = (updates, text) => { const last = updates.at(-1); return [...updates.slice(0, -1), { sessionUpdate:'tool_call_update', toolCallId:last.toolCallId, status:'completed', content: said(text) }]; };

test('ACP 녹화: 거절된 웹 읽기는 읽은 문서가 아니고, 끝까지 읽은 것만 센다(Cursor·Kiro·Grok)', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  for (const name of ['cursor-fetch', 'kiro-fetch', 'grok-fetch', 'cursor-search', 'grok-search', 'antigravity-search']) {
    const parts = await acpParts(acpRead(name).toolUpdates);
    assert.deepEqual(followedDocuments([], parts), [], name);
    assert.deepEqual(connectorDocuments(['https://example.com'], parts), [], name);
  }
  for (const name of ['kiro-fetch', 'grok-fetch']) {
    const parts = await acpParts(succeed(acpRead(name).toolUpdates, '# Example Domain'));
    assert.deepEqual(followedDocuments([], parts).map(d => [d.url, d.text]), [['https://example.com', '# Example Domain']], name);
  }
  const cursor = acpRead('cursor-fetch').toolUpdates.slice(0, 3);
  const done = await acpParts([...cursor, { sessionUpdate:'tool_call_update', toolCallId:cursor[0].toolCallId, status:'completed', content: said('# Example Domain') }]);
  assert.deepEqual(followedDocuments([], done).map(d => d.url), ['https://example.com']);
});

test('찾기 결과 페이지를 웹 읽기로 연 것(Grok 의 DuckDuckGo 등)과 찾을 말만 넘긴 웹 읽기는 문서로 세지 않는다', async () => {
  const { followedDocuments } = await import('../electron/referenceDocuments.mjs');
  const ddg = await acpParts(succeed(acpRead('grok-search').toolUpdates.slice(3), '1. Example Domain https://example.com'));
  assert.deepEqual(followedDocuments([], ddg), []);
  const claude = url => ({ kind:'tool', tool:'WebFetch', group:'web', target:url, url, input:JSON.stringify({ url, prompt:'첫 결과' }), status:'done', output:'첫 결과는 Example Domain' });
  for (const url of ['https://www.google.com/search?q=example', 'https://www.bing.com/search?q=example', 'https://search.yahoo.com/search?p=example',
    'https://duckduckgo.com/?q=example', 'https://lite.duckduckgo.com/lite/?q=example', 'https://search.naver.com/search.naver?query=example'])
    assert.deepEqual(followedDocuments([], [claude(url)]), [], url);
  assert.equal(followedDocuments([], [claude('https://docs.example.test/search/guide')]).length, 1, '주소에 search 가 든 보통 문서');
  const parts = await acpParts([
    { sessionUpdate:'tool_call', toolCallId:'s', kind:'fetch', title:'"site:https://docs.example.test 복원"', status:'in_progress', rawInput:{ query:'site:https://docs.example.test 복원' } },
    { sessionUpdate:'tool_call_update', toolCallId:'s', status:'completed', content: said('- 검색 결과 스니펫') },
    { sessionUpdate:'tool_call', toolCallId:'t', kind:'fetch', title:'Search https://docs.example.test 복원', status:'in_progress', rawInput:{} },
    { sessionUpdate:'tool_call_update', toolCallId:'t', status:'completed', content: said('- 검색 결과 스니펫 2') },
  ]);
  assert.deepEqual(followedDocuments([], parts), []);
});

test('늦게 온 ACP 입력(rawInput.prompt)을 되풀이한 출력 문장은 근거가 아니다', async () => {
  const { followedDocuments } = await import('../electron/referenceDocuments.mjs');
  const { planGrounds } = await import('../electron/flow.mjs');
  const policy = 'https://design.example.test/p';
  const parts = await acpParts([
    { sessionUpdate:'tool_call', toolCallId:'f', kind:'fetch', title:'Web Fetch', status:'pending', rawInput:{} },
    { sessionUpdate:'tool_call_update', toolCallId:'f', title:'Web Fetch: ' + policy, rawInput:{ url: policy, prompt:'결제 모듈을 유지하는지 확인' } },
    { sessionUpdate:'tool_call_update', toolCallId:'f', status:'completed', content: said('질문: 결제 모듈을 유지하는지 확인. 답: 모름.') },
  ]);
  const docs = followedDocuments([], parts);
  assert.deepEqual(docs.map(d => d.url), [policy]);
  const room = { link: '', aiGuide: '' }, unread = '\n[못 읽은 것]\n- 화면 명세 열지 못함';
  assert.deepEqual(planGrounds('[빈칸]\n- 결제 | 원문: "결제 모듈을 유지하는지 확인"' + unread, room, docs), []);
  assert.equal(planGrounds('[빈칸]\n- 답 | 원문: "답: 모름"' + unread, room, docs)[0]?.sourceUrl, policy);
});

test('ACP 의 other·모르는 종류 도구는 위치가 있거나 이 Mac·자기 출력 이름이면 문서로 세지 않는다', async () => {
  const { followedDocuments } = await import('../electron/referenceDocuments.mjs');
  const call = (id, o, text = '출력 ' + id) => [
    { sessionUpdate:'tool_call', toolCallId:id, status:'in_progress', rawInput:{}, ...o },
    { sessionUpdate:'tool_call_update', toolCallId:id, status:'completed', content: said(text) },
  ];
  const excluded = await acpParts([
    ...call('rel', { kind:'other', title:'Read notes.md', rawInput:{ path:'notes.md' }, locations:[{ path:'notes.md' }] }),
    ...call('file', { kind:'other', title:'Read file' }),
    ...call('term', { kind:'other', name:'read_terminal_output', title:'Terminal' }),
    ...call('todo', { kind:'other', name:'get_todos', title:'Todos' }),
    ...call('mem', { kind:'other', name:'read_memory', title:'Memory' }),
    ...call('task', { kind:'other', name:'get_task_output', title:'Task' }),
    ...call('thread', { kind:'other', name:'read_thread', title:'Thread' }),
    ...call('sess', { kind:'other', name:'get_session', title:'Session' }),
    ...call('note', { kind:'other', name:'read_note', title:'Note' }),
    ...call('dir', { kind:'other', name:'get_directory', title:'Dir' }),
    ...call('cmd', { kind:'other', name:'get_command_result', title:'Cmd' }),
    { sessionUpdate:'tool_call', toolCallId:'late', kind:'other', title:'Tool', status:'pending', rawInput:{} },
    { sessionUpdate:'tool_call_update', toolCallId:'late', title:'read_file', rawInput:{ path:'/w/x.md' }, locations:[{ path:'/w/x.md' }] },
    { sessionUpdate:'tool_call_update', toolCallId:'late', status:'completed', content: said('늦게 온 위치') },
  ]);
  assert.deepEqual(followedDocuments([], excluded).map(d => d.url), []);
  const kept = await acpParts([
    ...call('page', { kind:'other', name:'get_page', title:'Wiki', rawInput:{ pageId:'1' } }, '위키 본문'),
    ...call('odd', { kind:'browse', title:'Get page title', rawInput:{ pageId:'2' } }, '알 수 없는 종류의 읽기'),
  ]);
  assert.deepEqual(followedDocuments([], kept).map(d => [d.url, d.text]), [
    ['tool:get_page { "pageId": "1" }', '위키 본문'],
    ['tool:Get page title { "pageId": "2" }', '알 수 없는 종류의 읽기'],
  ]);
});

test('M-R2-2: 합친 입력에도 찾을 말만 있으면 웹 페이지 읽기가 아니다', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  // 합쳐진 입력({..}\n{..})에도 찾을 말만 있으면 웹 페이지 읽기가 아닙니다.
  const merged = await acpParts([
    { sessionUpdate:'tool_call', toolCallId:'c', kind:'fetch', title:'Fetch', status:'in_progress', rawInput:{ limit:3 } },
    { sessionUpdate:'tool_call_update', toolCallId:'c', rawInput:{ query:'site:https://docs.example/x release' } },
    { sessionUpdate:'tool_call_update', toolCallId:'c', status:'completed', content: said('results') },
  ]);
  assert.deepEqual(followedDocuments([], merged), [], '합친 입력의 query');
});

test('M-R2-3: 찾기 결과 페이지는 하위 도메인·끝 점·다른 엔진·감싼 주소도 뺀다', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  // 찾기 결과 페이지: 하위 도메인·끝 점·다른 엔진·감싼 주소
  for (const url of ['https://cn.bing.com/search?q=a', 'https://google.com./search?q=a', 'https://www.google.com/webhp?q=a', 'https://news.google.com/search?q=a',
    'https://m.baidu.com/s?wd=a', 'https://r.jina.ai/https://html.duckduckgo.com/html/?q=a', 'https://you.com/search?q=a', 'https://html.duckduckgo.com/html/?q=a']) {
    const parts = await acpParts([
      { sessionUpdate:'tool_call', toolCallId:'s', kind:'fetch', title:'Fetch', status:'in_progress', rawInput:{ url } },
      { sessionUpdate:'tool_call_update', toolCallId:'s', status:'completed', content: said('results list') },
    ]);
    assert.deepEqual(followedDocuments([], parts), [], url);
  }
});

test('M-R2-4: ACP 도구 이름이 있으면 제목의 낱말로 빼지 않는다', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  // 도구 이름이 있으면 제목의 낱말로 빼지 않습니다(이름에 이 Mac 낱말이 있으면 뺌).
  const named = async (name, title) => followedDocuments([], await acpParts([
    { sessionUpdate:'tool_call', toolCallId:'m', kind:'other', title, name, status:'in_progress', rawInput:{ id:'1' } },
    { sessionUpdate:'tool_call_update', toolCallId:'m', status:'completed', content: said('doc body') },
  ])).length;
  assert.equal(await named('get_page', 'Get page: Release notes'), 1);
  assert.equal(await named('getConfluencePage', 'Get page "Session timeout task"'), 1);
  assert.equal(await named('get_file_contents', 'get_file_contents'), 0);
  assert.equal(await named('', 'Read file'), 0);
});

test('M-R2-5: WebFetch 는 가져온 주소로 찾기 결과 페이지를 가린다', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  // WebFetch 는 가져온 주소(url)로 봅니다: 질문에 먼저 적힌 다른 주소로 찾기 결과 페이지 검사를 비켜 가지 않습니다.
  const google = 'https://www.google.com/search?q=restore';
  const claude = { kind:'tool', tool:'WebFetch', group:'web', target:google, url:google, status:'done', output:'첫 결과 요약',
    input:JSON.stringify({ prompt:'https://docs.example.test/a 와 비교', url:google }, null, 2) };
  assert.deepEqual(followedDocuments([], [claude]), []);
});

test('U-R2-1: 질문·입력 글에 적기만 한 채널 링크는 읽은 것으로 세지 않는다', async () => {
  const { followedDocuments, connectorDocuments } = await import('../electron/referenceDocuments.mjs');
  // 질문·입력 글에 적기만 한 채널 링크는 읽은 것으로 세지 않습니다(가져온 주소·주소 값만).
  const link = 'https://team.example.test/browse/OPS-1';
  const fetched = { kind:'tool', tool:'WebFetch', group:'web', target:'https://other.example.test/p', url:'https://other.example.test/p', status:'done', output:'다른 문서',
    input:JSON.stringify({ url:'https://other.example.test/p', prompt:link + ' 와 같은지' }, null, 2) };
  assert.deepEqual(connectorDocuments([link], [fetched]), []);
  assert.deepEqual(followedDocuments([link], [fetched]).map(d => d.url), ['https://other.example.test/p']);
  const mcp = { kind:'tool', group:'mcp', tool:'mcp__wiki__getPage', status:'done', output:'위키 본문', input:JSON.stringify({ pageId:'42', note:'see ' + link }) };
  assert.deepEqual(connectorDocuments([link], [mcp]), []);
  assert.deepEqual(connectorDocuments([link], [{ ...mcp, input:JSON.stringify({ url:link }) }]).map(d => d.url), [link]);
});

test('M-R2-3: 종류가 끝내 오지 않은 웹 읽기(이름 규칙으로 센 것)도 찾기 결과 페이지면 뺀다', async () => {
  const { followedDocuments } = await import('../electron/referenceDocuments.mjs');
  const grok = acpRead('grok-search').toolUpdates[3]; // kind 없는 첫 tool_call(title web_fetch, DuckDuckGo 주소)
  const parts = await acpParts([grok, { sessionUpdate:'tool_call_update', toolCallId:grok.toolCallId, status:'completed', content: said('1. Example Domain') }]);
  assert.equal(parts[0].toolKind, 'other');
  assert.deepEqual(followedDocuments([], parts), []);
});
