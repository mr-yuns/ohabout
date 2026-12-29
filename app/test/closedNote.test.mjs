// 워크스페이스에서 빠질 때 1:1 닫힘 알림이 떴다 바뀌는 깜박임, 초대 창의 어긋난 두 줄, 이름과 겹치는 "워크스페이스"(두 사람 실제 창 확인)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { closedNote } from '../src/lib/closedNote.js';
import { createI18n } from '../core/i18n/index.mjs';

const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('워크스페이스와 함께 닫힌 대화: 워크스페이스 알림이 말하면 까닭을 또 띄우지 않고, 말하지 않으면 꼭 한 번 띄운다', async () => {
  const said = [];
  const note = closedNote((text) => said.push(text), 20);
  note.hold('닫았어요');
  assert.deepEqual(said, [], '목록을 받기 전에는 띄우지 않음(깜박임)');
  note.settle(true);
  await sleep(40);
  assert.deepEqual(said, [], '워크스페이스 알림 하나만');
  note.hold('닫았어요');
  note.settle(false);
  assert.deepEqual(said, ['닫았어요'], '다른 곳을 보고 있어 워크스페이스 알림이 없으면 바로');
  await sleep(40);
  assert.equal(said.length, 1, '두 번 띄우지 않음');
  note.hold('목록을 받지 못함');
  await sleep(60);
  assert.deepEqual(said, ['닫았어요', '목록을 받지 못함'], '목록을 못 받아도 까닭은 남음');
  note.hold('로그아웃'); note.drop();
  await sleep(40);
  assert.equal(said.length, 2);
});

test('Mac 이 그 순서로 쓴다: 함께 사라진 대화는 쥐고, 목록을 받으면 맺고, 로그아웃하면 버린다', () => {
  assert.match(app, /if \(keep\) closed\.hold\(text\); else notify\(text, null, 'note'\);/);
  assert.match(app, /closed\.settle\(told\);\s+leftSpaces\.current\.seen\(r\.spaces\);/);
  assert.match(app, /leftSpaces\.current\.clear\(\);\s+closed\.drop\(\);/);
});

test('S2P-21 초대 창: 오류가 있으면 "참여할 수 있어요"를 함께 보이지 않는다', () => {
  assert.match(app, /desc=\{inviteError \|\| inviteTitle \? undefined : tNow\('nav\.app\.inviteDesc'\)\}/);
});

test('이름이 워크스페이스로 끝나면 같은 말을 겹치지 않는다', () => {
  const ko = createI18n('ko').t;
  const en = createI18n('en').t;
  assert.equal(ko('nav.app.spaceGone', { from: '전체 워크스페이스', to: '한빛팀' }), '‘전체 워크스페이스’를 더 볼 수 없어요. ‘한빛팀’으로 옮겼어요.');
  assert.equal(ko('nav.app.spaceGone', { from: '한빛팀', to: '전체 워크스페이스' }), '‘한빛팀’ 워크스페이스를 더 볼 수 없어요. ‘전체 워크스페이스’로 옮겼어요.');
  assert.match(ko('space.dlg.askDelete', { name: '디자인 워크스페이스' }), /^‘디자인 워크스페이스’를 삭제할까요/);
  assert.match(ko('space.dlg.askDelete', { name: '디자인' }), /^‘디자인’ 워크스페이스를 삭제할까요/);
  // 이름을 넣는 문장 모두: 두 언어에서 겹치지 않고, 다른 이름은 예전 그대로
  const keys = ['nav.app.spaceAdded', 'nav.app.spaceGone', 'space.dlg.askLeave', 'space.dlg.askDelete'];
  const audit = ['space_join_self', 'space_member_add', 'space_member_remove', 'space_leave_self', 'space_delete', 'space_restore', 'room_delete', 'room_purge_empty', 'room_reopen', 'room_member_remove', 'org_home_set'].map((k) => `server.audit.${k}`);
  const p = (name) => ({ name, space: name, from: name, label: name, to: 'A', actor: '김하나 님이', target: '이둘 님', detail: 'B' });
  for (const key of [...keys, ...audit, 'server.conn.slack.linked.text', 'server.conn.slack.otherWorkspace.text']) {
    const twice = ko(key, p('전체 워크스페이스'));
    assert.notEqual(twice, key, key);
    assert.doesNotMatch(twice, /워크스페이스’? 워크스페이스/, key);
    assert.match(ko(key, p('한빛팀')), /한빛팀(’ 워크스페이스| 워크스페이스)/, key);
    assert.doesNotMatch(en(key, p('Design workspace')), /workspace"? workspace|workspace "Design workspace/i, key);
  }
});
