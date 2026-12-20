// Run after npm run build on macOS. Real server, profiles, UI and attachment
// transport. Only the final agent response is stubbed; inspect its actual input.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, until } from './electronHarness.mjs';
import { prepareCompany, SERVER_DOMAINS } from './sim/prepare.mjs';

const h = await createHarness({ prefix: 'ohabout-context-', allowedDomain: SERVER_DOMAINS, serverOptions: { rateLimit: false } });
const setter = { email: 'river@example.com', name: 'River' };
const peer = { email: 'sky@example.com', name: 'Sky' };
const api = (win, path, body) => win.read(`window.room.api('POST', ${JSON.stringify(path)}, ${JSON.stringify(body)})`);

async function open(person, password) {
  const folder = join(h.root, person.name + '-work');
  const tap = join(h.root, person.name + '.jsonl');
  await mkdir(folder);
  await writeFile(join(folder, 'summary.md'), 'original');
  const win = await h.openClient(person.name, {
    fillMode: 'replace', firstLine: true, ownGroup: true, cdpTimeout: 30000,
    extraEnv: { HOME: h.root, ROOM_TEST_PICK_FOLDER: folder, ROOM_TEST_PROMPT_TAP: tap },
  });
  await h.signin(win, person.email, password);
  await h.onboarding(win);
  await win.read(`(async () => {
    await window.room.connectLocalAgents('all');
    await window.room.setPrefs({ defaultAi: 'codex' });
    return true;
  })()`);
  await win.clickCss('.rail-btn', 1);
  const requests = () => existsSync(tap) ? readFileSync(tap, 'utf8').trim().split('\n').map(JSON.parse) : [];
  return { win, folder, requests };
}

async function openWorkspace(win) {
  await win.click('작업 공간 열기');
  await win.clickCss('.modal .btn.primary');
  await win.has('.pane-ai .channel-updates');
}

async function send(win, text) {
  await win.fill('.pane-ai textarea.composer-input', text);
  await win.clickCss('.pane-ai .send');
}

try {
  await h.writeFakes({ sessions: false });
  await h.startServer();
  const org = await prepareCompany({ serverUrl: h.serverUrl, setter, others: [peer] });
  const solo = await open(setter, org.passwords.get(setter.email));
  const qa = await open(peer, org.passwords.get(peer.email));
  const a = solo.win, b = qa.win;
  const create = async (title, invite) => {
    const { room } = await api(a, '/api/rooms', { title, invite, kind: 'feature', flow: false, ai: 'codex', role: 'Planning' });
    const path = '/api/rooms/' + room.id;
    await a.read(`window.room.api('PATCH', '${path}', { aiGuide: 'Review the ordering policy' })`);
    return path;
  };
  const single = await create('Solo review', []);
  const team = await create('Team review', [{ userId: org.ids.get(peer.email), role: 'QA' }]);
  const post = (path, body) => api(a, path + '/messages', { kind: 'chat', body });
  const choice = (await post(single, 'Keep the original order ID')).messages[0];
  await post(team, 'Unrelated note');
  for (const version of ['older', 'newer']) {
    const file = await a.read(`window.room.uploadFile(${Number(team.split('/').at(-1))}, {
      name: 'summary.md', mime: 'text/plain', bytes: new TextEncoder().encode('${version}')
    })`);
    await api(a, team + '/messages', { kind: 'chat', body: file.name, files: [file.id] });
  }
  await post(team, 'Only before payment');

  // The selection must survive the folder picker, before any workspace exists.
  await a.click('Solo review', '.room-row', true);
  const row = '[data-mid="' + choice.id + '"]';
  await a.has(row);
  const point = await a.read(`(() => {
    const r = document.querySelector('${row}').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await a.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await a.clickCss(row + ' [aria-label$="더 보기"]');
  await a.click('선택', '.menu-item');
  await a.click('작업 공간에 묻기');
  await openWorkspace(a);
  await a.has('.quote-fold-toggle');
  assert.equal(solo.requests().length, 0);
  await send(a, 'Check the policy');
  await until(() => solo.requests().length, 'selected request');
  assert.equal(solo.requests()[0].purpose, 'chat');
  assert.match(solo.requests()[0].prompt, /Keep the original order ID/);

  await b.click('Team review', '.room-row', true);
  // A QA member outside the planning role can nominate the planner, and
  // the planner can transfer back without starting either person's agent.
  await b.click('작업 공간·채널 정보', 'button', true);
  await b.click('채널 정보', 'button');
  await b.clickCss('.channel-work-details summary');
  await b.click('담당자 지정', '.stage-assignment button');
  await b.click(setter.name, '.menu-item', true);
  await b.shows('.stage-assignment', '지정 취소');
  assert.doesNotMatch(await b.read("document.querySelector('.stage-assignment').innerText"), /처음부터 시작|이어서 진행/);
  await a.click('Team review', '.room-row', true);
  await a.click('담당자 확인');
  await a.click('처음부터 시작', '.stage-assignment button');
  await a.shows('.stage-assignment', '단계 담당자 · River');
  assert.equal(await a.read("!!document.querySelector('.stage-handoff')"), false);
  await a.click('담당자 변경', '.stage-assignment button');
  await a.click(peer.name, '.menu-item', true);
  await b.click('이어서 진행', '.stage-assignment button');
  await b.shows('.stage-handoff', 'summary.md');
  await a.shows('.stage-assignment', '단계 담당자 · Sky');
  assert.equal(await a.read("!!document.querySelector('.stage-handoff')"), false);
  assert.equal(qa.requests().length, 0);
  assert.equal(solo.requests().length, 1);
  await b.clickCss('.side-tabs-close');
  await b.gone('.stage-assignment');
  await b.clickCss('.file-chip', 1);
  await b.click('작업 공간에 첨부');
  await openWorkspace(b);
  await b.has('.is-posted');
  assert.equal(qa.requests().length, 0);
  await b.clickCss('.channel-updates');
  await b.has('.update-files');
  assert.equal(await b.read("document.querySelectorAll('.update-files input').length"), 2);
  assert.equal(await b.read("document.querySelectorAll('label.update-item').length"), 4);
  await b.clickCss('label.update-item input', 2);
  await b.clickCss('.modal .btn.primary');
  await b.has('.quote-fold-toggle');
  await send(b, 'Compare the two');
  await until(() => qa.requests().length, 'request with channel file');
  const first = qa.requests()[0].prompt;
  assert.match(first, /Only before payment/);
  assert.doesNotMatch(first, /Unrelated note/);
  assert.match(first, /summary.md/);
  assert.equal(readFileSync(join(qa.folder, 'summary.md'), 'utf8'), 'original');
  await post(team, 'Revised: within ten minutes');
  await b.shows('.channel-updates', '1개');
  await b.clickCss('.channel-updates');
  await b.has('.update-item b');
  await b.clickCss('label.update-item input', 2);
  await b.clickCss('.modal .btn.primary');
  await b.has('.quote-fold-toggle');
  await send(b, 'Update the policy');
  await until(() => qa.requests().length === 2, 'follow-up');
  assert.match(qa.requests()[1].prompt, /within ten minutes/);
  console.log('PASS: stage assignment, directed first turn, same-name files, explicit selections, follow-up');
} finally {
  await h.cleanup();
}
