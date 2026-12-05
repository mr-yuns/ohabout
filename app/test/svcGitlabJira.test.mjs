// 서비스 봇 v2 PR 10(서비스 봇 설계안 9절): GitLab·Jira 연결의 Mac 쪽.
//   대화 설정 카드 [연결]·[규칙 켜기](GitLab 프로젝트 경로·Jira 키, 묶음은 방 핵심 프리셋과 같음) · 지침에 GitLab·Jira 알림 · 트리거 이름·카드 글
//   · GitLab 답에는 "요청" 줄이 없고 Jira 답에는 붙음 · Jira 이슈 지우기·전환·GitLab MR 병합은 권한 방식과 상관없이 강제 승인(명령·REST·MCP 도구)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETUP_GL_GROUPS, SETUP_JIRA_GROUPS, cleanSetup, ruleEvents, setupDone, setupRules } from '../core/serviceBotSetup.mjs';
import { GL_GROUPS, isGlProject } from '../core/hookPresets/gitlab.mjs';
import { JIRA_GROUPS, isJiraKey } from '../core/hookPresets/jira.mjs';
import { setupCard, triggerTitle } from '../src/lib/serviceBots.js';
import { replyText } from '../electron/serviceBots/connectTools.mjs';
import { forcedApproval, forcedCommand } from '../electron/serviceBots/extGuard.mjs';
import { GUARD_PREFIXES } from '../electron/serviceBots/codexGuard.mjs';

test('설정 카드의 GitLab·Jira 묶음·범위 모양이 방 핵심 프리셋과 같아요', () => {
  assert.deepEqual(SETUP_GL_GROUPS, GL_GROUPS.map((g) => [g.id, g.label]));
  assert.deepEqual(SETUP_JIRA_GROUPS, JIRA_GROUPS.map((g) => [g.id, g.label]));
  for (const p of ['a/b', 'group/sub/proj', 'x.y/z_1']) assert.deepEqual(cleanSetup({ type: 'connect', provider: 'gitlab', repos: [p] }).repos, [p], p);
  for (const p of ['bad', '../x', 'a/..']) assert.equal(isGlProject(p), false, p);
  assert.deepEqual(cleanSetup({ type: 'connect', provider: 'gitlab', repos: ['bad', 'a/b'] }).repos, ['a/b']);
  assert.deepEqual(cleanSetup({ type: 'connect', provider: 'jira', projects: ['SHOP', 'vio', 'PPP'] }).repos, ['SHOP', 'PPP'], 'Jira 는 projects 로 와도 받음');
  assert.equal(isJiraKey('vio'), false);
});

test('[규칙 켜기] 제안: GitLab 은 GitHub 와 같은 묶음, Jira 는 자기 묶음과 바뀐 상태, 서버 events 모양으로 바꿈', () => {
  const gl = cleanSetup({ type: 'rule', provider: 'gitlab', groups: ['ci_failed', 'updated'], repos: ['g/p'], branches: ['main'], replySource: true });
  assert.deepEqual(gl.groups, ['ci_failed'], 'Jira 묶음은 버림');
  assert.deepEqual(ruleEvents(gl), { groups: ['ci_failed'], repos: ['g/p'], branches: ['main'] });
  const jr = cleanSetup({ type: 'rule', provider: 'jira', groups: ['status', 'ci_failed'], projects: ['SHOP'], statuses: ['완료'], branches: ['main'] });
  assert.deepEqual(jr.groups, ['status']);
  assert.deepEqual(jr.branches, [], 'Jira 는 브랜치 없음');
  assert.deepEqual(ruleEvents(jr), { groups: ['status'], projects: ['SHOP'], statuses: ['완료'] });
  assert.equal(cleanSetup({ type: 'rule', provider: 'jira', groups: ['ci_failed'] }), null);
  const state = { triggers: [{ kind: 'jira', events: { groups: ['status'], projects: ['SHOP'] }, targetRoom: null }], connectors: [{ provider: 'gitlab', state: 'on', scopes: ['g/p'] }] };
  assert.equal(setupDone(jr, state), true, '폼에서 먼저 만든 규칙이면 이미 바뀌었어요');
  assert.equal(setupDone(cleanSetup({ type: 'connect', provider: 'gitlab', repos: ['g/p'] }), state), true);
  assert.equal(setupDone(cleanSetup({ type: 'connect', provider: 'gitlab', repos: ['g/q'] }), state), false);
});

test('지침: 서버에 GitLab·Jira 가 있을 때만 [연결]·[규칙 켜기]를 알리고 부르는 법(바꾼 Jira 접두어)을 적어요', () => {
  const none = setupRules({});
  assert.doesNotMatch(none, /"provider":"gitlab"/);
  const both = setupRules({ gitlab: { connections: 1, connected: true, repos: ['g/p'] }, jira: { connections: 1, connected: false, repos: [], prefix: '!bot' } });
  assert.match(both, /"provider":"gitlab"/);
  assert.match(both, /지금 연결된 프로젝트: g\/p/);
  assert.match(both, /Jira 이슈 댓글의 !bot <핸들> 할 말/);
  assert.match(both, /아직 이 봇에 Jira 연결이 없으니 connect 제안도/);
  assert.match(both, /Slack·Google·GitHub 같은 다른 외부 연결/);
});

test('카드 글·트리거 이름: GitLab 은 MR·파이프라인 낱말, Jira 는 접두어·바뀐 상태', () => {
  const c = setupCard(cleanSetup({ type: 'connect', provider: 'jira', repos: ['SHOP'] }), { handle: 'ci-guard', jiraPrefix: '!bot' });
  assert.equal(c.title, 'Jira SHOP를 연결할게요');
  assert.match(c.rows[0][1], /^!bot ci-guard 할 말/);
  const r = setupCard(cleanSetup({ type: 'rule', provider: 'gitlab', groups: ['ci_failed'], repos: ['g/p'], replySource: true }), {});
  assert.match(r.title, /g\/p에서 파이프라인 실패 이벤트가 오면/);
  assert.match(r.title, /그 이슈·MR에도 답글/);
  assert.equal(triggerTitle({ kind: 'gitlab', events: { groups: ['ci_failed', 'conflict'], repos: ['g/p'] }, replySource: true }), '파이프라인 실패·병합 충돌 · g/p · GitLab에도 답');
  assert.equal(triggerTitle({ kind: 'jira', events: { groups: ['status'], statuses: ['완료'], projects: ['SHOP'] } }), '상태 바뀜(전환) → 완료 · SHOP');
});

test('원본 답의 "요청" 줄: GitLab 토론 답글은 붙이지 않고, Jira 댓글은 붙여요(4.4)', () => {
  assert.equal(replyText('결과', { botName: 'CI 지킴이', asker: '@octo', ownerAsked: false, source: 'gitlab' }), '결과');
  assert.equal(replyText('결과', { botName: 'CI 지킴이', asker: '옥토', ownerAsked: false, source: 'jira' }), '결과\n\n— 옥토님 요청 · CI 지킴이');
});

test('강제 승인: Jira 이슈 지우기·상태 바꾸기·GitLab MR 병합은 명령·REST·MCP 도구 모두, 읽기·댓글은 그대로', () => {
  const yes = ['jira issue delete SHOP-1', 'jira issue move SHOP-1 "완료"', 'jira issue transition SHOP-1 Done', 'acli jira workitem delete --key SHOP-1', 'acli jira workitem transition --key SHOP-1 --status Done',
    'curl -X DELETE https://x.atlassian.net/rest/api/3/issue/SHOP-1', 'curl -s -u a:b -X POST https://x.atlassian.net/rest/api/3/issue/SHOP-1/transitions -d @t.json', 'curl -d x https://jira.example.com/rest/api/2/issue/SHOP-1/transitions',
    'curl --request PUT https://gitlab.com/api/v4/projects/7/merge_requests/3/merge', 'bash -c "jira issue delete SHOP-2"', 'glab mr merge 3'];
  const no = ['jira issue list', 'jira issue view SHOP-1', 'curl https://x.atlassian.net/rest/api/3/issue/SHOP-1', 'curl -X POST https://x/rest/api/3/issue/SHOP-1/comment -d x', 'acli jira workitem view SHOP-1', 'curl https://gitlab.com/api/v4/projects/7/merge_requests/3'];
  for (const c of yes) assert.ok(forcedCommand(c), c);
  for (const c of no) assert.equal(forcedCommand(c), '', c);
  assert.equal(forcedApproval('mcp__atlassian__transitionJiraIssue', {}).what, 'Jira 이슈 상태 바꾸기·지우기');
  assert.equal(forcedApproval('mcp__jira__jira_delete_issue', {}).what, 'Jira 이슈 상태 바꾸기·지우기');
  assert.equal(forcedApproval('mcp__gitlab__merge_merge_request', {}).what, 'GitLab MR 병합');
  assert.equal(forcedApproval('mcp__claude_ai_Atlassian__getJiraIssue', {}), null, '읽기 도구는 그대로');
  assert.equal(forcedApproval('mcp__atlassian__addCommentToJiraIssue', {}), null, '댓글은 그대로');
  assert.ok(GUARD_PREFIXES.some(([p]) => p.join(' ') === 'jira issue delete'), 'Codex 규칙에도');
  assert.ok(GUARD_PREFIXES.some(([p]) => p.join(' ') === 'acli jira workitem transition'));
});
