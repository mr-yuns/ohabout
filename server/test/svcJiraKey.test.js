// Jira Data Center 앞 경로(fix-review 12): 외부 계정 번호(<key>/<계정>)를 호스트만이 아니라 앞 경로까지 묶어요.
// 한 호스트 아래 다른 Jira(/jira-a·/jira-b)의 같은 사용자 이름이 서로의 이어진 사람으로 여겨지지 않게.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { jiraBase, jiraKey } from '../src/connectors/jira.js';
import { jiraClassify } from '../src/hookPresets/jira.mjs';

test('jiraBase: Data Center 는 key 에 앞 경로까지, Cloud 는 호스트만', () => {
  assert.equal(jiraBase('https://corp.example.com/jira-a/', 'dc').key, 'corp.example.com/jira-a');
  assert.equal(jiraBase('https://corp.example.com/jira-b', 'dc').key, 'corp.example.com/jira-b');
  assert.equal(jiraBase('https://Corp.Example.com', 'dc').key, 'corp.example.com');
  assert.equal(jiraBase('https://acme.atlassian.net', 'cloud').key, 'acme.atlassian.net');
  assert.equal(jiraBase('https://corp.example.com/jira-a', 'dc').host, 'corp.example.com', '보이는 이름(host)은 그대로');
});

test('jiraKey: 예전 연결 비밀값(key 없음)도 사이트 주소로 다시 셈, 두 Jira 의 같은 사람 이름은 다른 번호', () => {
  assert.equal(jiraKey({ site: 'https://corp.example.com/jira-a', host: 'corp.example.com', cloud: false }), 'corp.example.com/jira-a');
  assert.equal(jiraKey({ key: 'x.example/j' }), 'x.example/j');
  assert.equal(jiraKey({ site: 'https://acme.atlassian.net', host: 'acme.atlassian.net', cloud: true }), 'acme.atlassian.net');
  const body = { webhookEvent: 'comment_created', issue: { key: 'SHOP-1', fields: { summary: 's', project: { key: 'SHOP' } } }, comment: { id: '1', body: 'hi', author: { key: 'kim', name: 'kim', displayName: '김' } } };
  const a = jiraClassify(body, { host: jiraKey({ site: 'https://corp.example.com/jira-a' }), site: 'https://corp.example.com/jira-a' })[0];
  const b = jiraClassify(body, { host: jiraKey({ site: 'https://corp.example.com/jira-b' }), site: 'https://corp.example.com/jira-b' })[0];
  assert.ok(a?.sender?.id && b?.sender?.id);
  assert.notEqual(a.sender.id, b.sender.id);
  assert.equal(a.sender.id, 'corp.example.com/jira-a/kim');
  const src = readFileSync(new URL('../src/connectors/jira.js', import.meta.url), 'utf8');
  assert.match(src, /extId: `\$\{base\.key\}\/\$\{me\.id\}`/);
  assert.match(src, /jiraClassify\(b, \{ host: jiraKey\(s\), site: s\.site \}\)/);
  assert.doesNotMatch(src, /extId: `\$\{base\.host\}/);
});
