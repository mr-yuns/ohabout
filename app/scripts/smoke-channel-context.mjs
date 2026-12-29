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
const ok = (text) => console.log('ok - ' + text);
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

// The channel guide is someone else's text: a wide (or unreadable) approval mode asks before each turn that carries it.
async function untilAsked(win, done, label) {
  await until(async () => done() || (await win.read(`!![...document.querySelectorAll('button')].find((el) => el.innerText.trim() === '묻고 실행')?.click()`)), label);
}

async function openWorkspace(win) {
  await win.click('작업 공간 열기', '.ws-entry button');
  await win.shows('.modal.confirm', '작업 폴더로 연결할까요?'); // the folder comes from ROOM_TEST_PICK_FOLDER
  await win.click('연결', '.modal.confirm button');
  await win.has('.pane-ai textarea.composer-input:not(:disabled)');
}

// Message checkboxes: hover the row, open its menu, choose 선택, then ask the workspace.
async function pickAndAsk(win, id) {
  const row = `[data-mid="${id}"]`;
  await win.has(row);
  const point = await win.read(`(() => {
    const r = document.querySelector('${row}').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await win.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await win.clickCss(row + ' [aria-label$="더 보기"]');
  await win.click('선택', '.menu-item');
  await win.click('작업 공간에 묻기', '.pick-bar button');
}

async function openStages(win) {
  await win.has('.room-header .side-pane-btn');
  if (!(await win.read("!!document.querySelector('.compact-pane-switch')"))) await win.clickCss('.room-header .side-pane-btn'); // the button closes a pane that is already open
  await win.click('채널 정보', '.compact-pane-switch [role=tab]');
  if (!(await win.read("document.querySelector('.channel-work-details')?.open"))) await win.clickCss('.channel-work-details summary');
  await win.has('.stage-assignment');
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
  const policy = (await post(team, 'Only before payment')).messages[0];

  // The selection must survive the folder picker, before any workspace exists.
  await a.click('Solo review', '.room-row', true);
  await pickAndAsk(a, choice.id);
  await openWorkspace(a);
  await a.has('.quote-fold-toggle');
  assert.equal(solo.requests().length, 0);
  await send(a, 'Check the policy');
  await until(() => solo.requests().length, 'selected request');
  assert.equal(solo.requests()[0].purpose, 'chat');
  assert.match(solo.requests()[0].prompt, /Keep the original order ID/);
  assert.match(solo.requests()[0].prompt, /Check the policy/);
  ok('a selected message survives opening the workspace and reaches the first request');

  // A QA member outside the planning role can nominate the planner, and
  // the planner can hand over without starting either person's agent.
  await b.click('Team review', '.room-row', true);
  await openStages(b);
  await b.clickCss('.stage-assignment .stage-owner-value');
  await b.click(setter.name, '.menu-item', true);
  await b.shows('.stage-assignment', '지정 취소');
  assert.equal(await b.read("!!document.querySelector('.stage-ask')"), false);
  await a.click('Team review', '.room-row', true);
  await openStages(a);
  await a.shows('.stage-ask', peer.name);
  await a.click('수락', '.stage-ask button');
  await a.shows('.stage-assignment', setter.name);
  await a.gone('.stage-ask');
  assert.equal(await a.read("!!document.querySelector('.stage-handoff')"), false); // the first stage has nothing before it
  const { room: before } = await a.read(`window.room.api('GET', '${team}')`);
  await api(a, team + '/stage/advance', { from: before.stage });
  await until(async () => !(await a.read("document.querySelector('.stage-assignment .stage-owner-value')?.innerText || ''")).includes(setter.name), 'the next stage starts without an owner');
  await a.clickCss('.stage-assignment .stage-owner-value');
  await a.click(peer.name, '.menu-item', true);
  await b.shows('.stage-ask', setter.name);
  await b.click('수락', '.stage-ask button');
  await b.has('.stage-handoff');
  await b.clickCss('.stage-handoff summary');
  await b.shows('.stage-handoff', 'summary.md');
  await until(async () => (await a.read("document.querySelector('.stage-assignment .stage-owner-value')?.innerText || ''")).includes(peer.name), 'the setter sees the new owner');
  assert.equal(await a.read("!!document.querySelector('.stage-handoff')"), false);
  assert.equal(qa.requests().length, 0);
  assert.equal(solo.requests().length, 1);
  ok('stage owner: nominate, accept, hand over with what came before; no agent started');

  // Two channel files with the same name: attach the newer one, then pick the policy note.
  await b.clickCss('.side-tabs-close');
  await b.gone('.stage-assignment');
  await b.clickCss('.msg .file-chip', 1);
  await b.click('작업 공간에 첨부');
  await openWorkspace(b);
  await b.has('.attach-tile.is-posted');
  assert.equal(qa.requests().length, 0);
  await pickAndAsk(b, policy.id);
  await b.has('.quote-fold-toggle');
  await b.has('.attach-tile.is-posted');
  await send(b, 'Compare the two');
  await untilAsked(b, () => qa.requests().length === 1, 'request with channel file');
  const first = qa.requests()[0].prompt;
  assert.match(first, /Only before payment/);
  assert.doesNotMatch(first, /Unrelated note/);
  assert.match(first, /summary[^\/\n]*\.md/);
  assert.equal(readFileSync(join(qa.folder, 'summary.md'), 'utf8'), 'original');
  ok('the channel file and the selected note reach the request; the folder file of the same name is untouched');

  const revised = (await post(team, 'Revised: within ten minutes')).messages[0];
  await b.shows('.msg', 'Revised: within ten minutes');
  await pickAndAsk(b, revised.id);
  await b.has('.quote-fold-toggle');
  await send(b, 'Update the policy');
  await untilAsked(b, () => qa.requests().length === 2, 'follow-up');
  assert.match(qa.requests()[1].prompt, /within ten minutes/);
  assert.doesNotMatch(qa.requests()[1].prompt, /Unrelated note/);
  console.log('PASS: stage owner, first request with the selection, same-name files, follow-up selection');
} finally {
  await h.cleanup();
}
