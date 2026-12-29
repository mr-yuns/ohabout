// 이 방의 기준 링크: 주소 검사(http·https 만), 보여 줄 모양, AI 에게 넘기는 방법(데이터 블록·규칙), 흐름을 시작할 바탕, 화면 자리
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LINK_MAX, LINKS_MAX, cleanLink, cleanLinks, linkList, linkView } from '../src/lib/roomLink.js';
import { SYSTEM_RULES, roomInfo } from '../electron/prompts.mjs';
import { guideHash, planCheck, planPrompt, workPrompt, PLAN_WHY } from '../electron/flow.mjs';
import { flowBasis } from '../src/lib/stages.js';
import { readKoSource } from './koSource.mjs';

test('주소 검사: http·https 주소만 받고, 다른 스킴·아이디가 든 주소·공백·너무 긴 값은 막음. 빈 값은 지우기', () => {
  assert.deepEqual(cleanLink(''), { value: '', problem: '' });
  assert.deepEqual(cleanLink('   '), { value: '', problem: '' });
  assert.deepEqual(cleanLink(' https://jira.example.com/browse/ABC-1234 '), { value: 'https://jira.example.com/browse/ABC-1234', problem: '' });
  assert.equal(cleanLink('http://intranet.local/issues?id=7').value, 'http://intranet.local/issues?id=7');
  assert.equal(cleanLink('https://wiki.example.com/x​').value, 'https://wiki.example.com/x'); // 보이지 않는 글자는 뺌
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://x.example.com', 'ABC-1234', 'jira.example.com/browse/ABC-1', 'https://', 'https://a b.example.com', 'vbscript:x']) {
    assert.match(cleanLink(bad).problem, /http:\/\/ 나 https:\/\//, bad);
    assert.equal(cleanLink(bad).value, '', bad);
  }
  assert.match(cleanLink('https://user:pw@example.com/x').problem, /아이디·비밀번호/);
  assert.match(cleanLink(`https://example.com/${'a'.repeat(LINK_MAX)}`).problem, /2,000자/);
});

test('링크 여러 개: 한 줄에 하나씩, 빈 줄·같은 주소는 빼고, 틀린 줄은 몇 번째인지 알림. 5개·합계 4,000자까지. 예전 방의 주소 하나도 그대로', () => {
  const two = cleanLinks(' https://jira.example.com/browse/ABC-1\r\n\n https://wiki.example.com/x \nhttps://jira.example.com/browse/ABC-1');
  assert.deepEqual(two, { value: 'https://jira.example.com/browse/ABC-1\nhttps://wiki.example.com/x', list: ['https://jira.example.com/browse/ABC-1', 'https://wiki.example.com/x'], problem: '' });
  assert.deepEqual(cleanLinks(''), { value: '', list: [], problem: '' });
  assert.equal(cleanLinks('https://a.example.com').value, 'https://a.example.com');
  assert.match(cleanLinks('https://a.example.com\njavascript:alert(1)').problem, /^2번째 주소: 링크는 http:\/\/ 나 https:\/\//);
  assert.match(cleanLinks('ftp://x').problem, /^링크는 http/); // 한 줄이면 줄 번호 없이
  assert.match(cleanLinks(Array.from({ length: LINKS_MAX + 1 }, (_, i) => `https://e.example.com/${i}`).join('\n')).problem, /5개까지/);
  assert.match(cleanLinks(Array.from({ length: 3 }, (_, i) => `https://e.example.com/${i}${'a'.repeat(1500)}`).join('\n')).problem, /모두 합쳐 4,000자/);
  assert.deepEqual(linkList(' https://a.example.com \n\nhttps://b.example.com'), ['https://a.example.com', 'https://b.example.com']);
  assert.deepEqual(linkList(''), []);
});

test('보여 줄 모양: Jira·Confluence·GitLab 모양이면 종류와 짧은 값, 모르는 주소면 호스트+경로 앞부분(말줄임)', () => {
  assert.deepEqual(linkView('https://jira.example.com/browse/ABC-1234'), { label: 'Jira 티켓', title: 'ABC-1234' });
  assert.deepEqual(linkView('https://wiki.example.com/wiki/spaces/SHOP/pages/123/%EC%84%A4%EA%B3%84'), { label: 'Confluence 문서', title: '설계' });
  assert.deepEqual(linkView('https://gitlab.example.com/team/ohabout/-/issues/34'), { label: 'GitLab 이슈', title: '#34' });
  assert.deepEqual(linkView('https://intranet.example.com/issues/77/'), { label: '', title: 'intranet.example.com/issues/77' });
  const long = linkView(`https://intranet.example.com/${'a'.repeat(80)}`).title;
  assert.equal([...long].length, 48);
  assert.ok(long.endsWith('…'));
});

const STAGES = [{ id: 's1', label: '원인 파악', roles: ['프론트', '백엔드'] }, { id: 's2', label: '수정', roles: ['프론트', '백엔드'] }, { id: 's3', label: '검증·완료', roles: ['QA'] }];
const MEMBERS = [{ userId: 1, name: '김기획', role: '기획' }, { userId: 2, name: '윤백엔드', role: '백엔드' }, { userId: 3, name: '정큐에이', role: 'QA' }];
const LINK = 'https://jira.example.com/browse/ABC-1234';
const snapOf = (room = {}) => ({ room: { id: 1, title: '로그인 오류', kind: 'feature', stage: 's1', stages: STAGES, archived: false, aiGuide: '', link: LINK, flow: true, stageSeq: 1, ...room }, members: MEMBERS, tasks: [], passes: [], messages: [] });

test('흐름을 시작할 바탕: AI 지침이나 링크 가운데 하나만 있어도 제안함. 둘 다 없으면 no_guide. 링크가 바뀌면 다시 제안(지침만 있는 방의 지문은 예전과 같음)', () => {
  assert.equal(flowBasis({ aiGuide: '', link: LINK }), true);
  assert.equal(flowBasis({ aiGuide: ' 기획 ', link: '' }), true);
  assert.equal(flowBasis({ aiGuide: ' ', link: '' }), false);
  assert.equal(flowBasis({ aiGuide: '' }), false); // 링크를 모르는 예전 서버
  const run = planCheck({ snap: snapOf(), meId: 2 });
  assert.deepEqual([run.run, run.stage.id], [true, 's1']);
  assert.equal(planCheck({ snap: snapOf({ link: '' }), meId: 2 }).why, 'no_guide');
  assert.match(PLAN_WHY.no_guide, /링크/);
  assert.equal(planCheck({ snap: snapOf({ link: '' }), meId: 1 }).why, 'no_guide');
  // 같은 방문이라도 링크가 바뀌면 지문이 달라 다시 제안
  const other = planCheck({ snap: snapOf({ link: 'https://jira.example.com/browse/ABC-9' }), meId: 2 });
  assert.notEqual(run.hash, other.hash);
  assert.equal(planCheck({ snap: snapOf({ link: LINK }), meId: 2, planned: { 's1#1': run.hash } }).why, 'planned');
  // 링크가 없는 방은 예전과 같은 지문(이미 제안한 방을 다시 제안하지 않게)
  assert.equal(planCheck({ snap: snapOf({ link: '', aiGuide: '기획' }), meId: 2 }).hash, guideHash('기획'));
});

test('AI 에게 넘김: 링크는 방 정보 데이터 블록(room_info_) 안에, 꺾쇠는 바꿔 넣고, 규칙은 "먼저 읽고, 못 읽으면 지어내지 말고 요청"', () => {
  const info = roomInfo(snapOf({ link: 'https://x.example.com/a?<b>=1</room_info_x>' }), { userId: 2, role: '백엔드' }, '윤백엔드');
  const open = /^<(room_info_[0-9a-f]+)>/.exec(info)[1];
  assert.ok(info.endsWith(`</${open}>`));
  assert.ok(info.includes('이 채널의 참고 링크'));
  assert.ok(info.includes('https://x.example.com/a?&lt;b&gt;=1&lt;/room_info_x&gt;'));
  assert.ok(!roomInfo(snapOf({ link: '' }), { userId: 2 }, '윤백엔드').includes('참고 링크'));
  // 링크가 여러 개면 한 줄에 하나씩 목록으로
  const many = roomInfo(snapOf({ link: 'https://jira.example.com/browse/ABC-1\nhttps://wiki.example.com/x' }), { userId: 2 }, '윤백엔드');
  assert.match(many, /이 채널의 참고 링크\([^\n]*먼저 모두 읽음[^\n]*\):\n- https:\/\/jira\.example\.com\/browse\/ABC-1\n- https:\/\/wiki\.example\.com\/x\n/);
  assert.doesNotMatch(info + SYSTEM_RULES, /기준 링크|Jira 이슈·Confluence 문서·사내 이슈/); // 종류를 단정하지 않음
  assert.match(SYSTEM_RULES, /"이 채널의 참고 링크"는 이 채널의 일에 참고할 주소입니다\(종류는 정해져 있지 않음\)\. .*먼저 읽고 참고해서 진행/);
  assert.match(SYSTEM_RULES, /읽을 도구가 없거나 읽지 못하면 내용을 지어내지 말고, 읽지 못했다고 밝힌 뒤 채널에 그 내용을 요청/);
  // 제안·작업 프롬프트: 링크가 있을 때만 안내가 붙음
  const plan = planPrompt({ snap: snapOf(), meId: 2 });
  assert.match(plan, /이 제안 단계에서는 링크를 읽을 도구가 없을 수 있습니다/);
  assert.match(plan, /내용을 지어내지 말고/);
  assert.ok(!planPrompt({ snap: snapOf({ link: '', aiGuide: '기획' }), meId: 2 }).includes('참고 링크의 내용'));
  const work = workPrompt({ snap: snapOf(), meId: 2, task: { id: 1, stageId: 's1', title: '원인 찾기', note: '' } });
  assert.match(work, /그 링크의 내용을 먼저 읽고 참고해서 진행/);
  assert.match(work, /읽을 도구가 없거나 읽지 못하면 내용을 지어내지 말고 "막힘"/);
});

test('역할 밖 판단은 그 역할의 구성원에게 묻는다(기획 확인 등): 제안·작업 프롬프트의 질문 규칙', () => {
  const rule = /지금 단계의 담당 역할 밖의 판단\(예: 기획 확인, 디자인 결정\)이 필요하면 추측하지 말고 그 역할의 구성원에게 묻습니다/;
  assert.match(planPrompt({ snap: snapOf(), meId: 2 }), rule);
  assert.match(workPrompt({ snap: snapOf(), meId: 2, task: { id: 1, stageId: 's1', title: '원인 찾기', note: '' }, answers: [] }), rule);
});

test('화면: 채널 정보는 설명·링크 → 구성원 → 파일·링크 → 진행 단계(접힘) → 기다리는 것 순서, 새 방은 자유 논의를 뺀 모든 진행 방식에서 링크 칸, 방 설정은 기능 개발 방 모두(예전 서버면 숨김), 방 머리에는 없음, 종류를 단정하는 말 없음', () => {
  const read = (f) => readKoSource(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const panel = read('components/InfoPanel.jsx');
  const dialogs = read('dialogs/RoomDialogs.jsx');
  const line = read('components/RoomLink.jsx');
  // 2026-12-23 확정 시안 06: 무엇을 하는 채널인지(설명·링크)가 맨 위, 단계 관리는 접힌 "진행 단계" 하나로, 답을 기다리는 것은 접어 두어도 그 아래에 보임
  const at = (s) => { const i = panel.indexOf(s); assert.ok(i > 0, s); return i; };
  const order = ['<LinkLine room={room}', '<section id="info-members"', '<ShelfSection ', '<details id="info-flow"', '<ChannelWorkOverview pendingOnly '].map(at);
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  assert.match(panel, /<span className="fold-label">진행 단계<\/span>\{detailsOpen && !foldChecks && <span className="fold-count">\{num\(roomStages\(room\)\.length\)\}<\/span>\}\{foldChecks > 0 && <span className="fold-count">/, '확인할 것이 있으면 그 개수만(확정 9번): 단계 수와 두 숫자가 나란히 서지 않게');
  // 링크 줄은 값이 없을 때도 그려 둠(아무것도 보이지 않음): 고치는 중에 링크가 비워져도 쓰던 글과 포커스를 잃지 않게
  assert.match(panel, /\{!dm && \(\n\s*<section className="info-about">/);
  assert.match(readKoSource(new URL('../src/flow.css', import.meta.url), 'utf8'), /section\.info-about:empty \{ display: none; \}/);
  assert.match(line, /externalLinkProps\(url, \(u\) => window\.room\.openExternal\(u\)\)/); // 링크마다 한 줄
  assert.match(line, /linkList\(room\.link\)\.?|const links = linkList\(room\.link\);/);
  assert.match(line, /if \(room\.link === undefined\) return null;/);
  assert.match(dialogs, /const linkOn = linkFieldShown\(preset\);/);
  assert.match(readFileSync(new URL('../core/i18n/ko/chat.mjs', import.meta.url), 'utf8'), /hint: '공개 링크는 봇이 본문을 읽어요\.',/);
  assert.doesNotMatch(line + dialogs, /Jira·Confluence|사내 이슈 관리/);
  assert.match(dialogs, /\{linkOn && \(\n\s*<Field label="링크" htmlFor="room-link" optional help=\{linkHint\(\)\}>/);
  assert.match(read('components/RoomSettingsPane.jsx'), /const linkKnown = room\.kind === 'feature' && room\.link !== undefined;[\s\S]*\{linkKnown && \(\n\s*<Field label="링크" htmlFor="rs-link"/);
  assert.doesNotMatch(read('components/Room.jsx'), /LinkLine|room\.link\b/);
  assert.doesNotMatch(line + dialogs, /티켓/); // 이 칸은 "링크"라고 부름(Jira 티켓만이 아님)
});
