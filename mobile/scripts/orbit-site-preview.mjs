// Capture Orbit in the real mobile debug renderer using an isolated local server and a simulated Mac.
// Usage: node mobile/scripts/orbit-site-preview.mjs [ko|en] [output directory]
// Without an output directory, the results replace orbit-phone-task* in server/src/ohabout-site/media.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describeApproval } from '../../app/electron/ai/codex.mjs';
import { askShown } from '../../app/electron/approvalParts.mjs';
import { RemoteAi } from '../../app/electron/remoteAi.mjs';
import * as preview from './site-preview.mjs';

const taskFile = 'docs/release/quick-start.md';
const sceneName = 'orbit-phone-task';
const cwd = '/Users/demo/orbit-app';
const themes = ['light', 'dark'];
const driver = new URL('./ui-shot.mjs', import.meta.url);
const media = fileURLToPath(new URL('../../server/src/ohabout-site/media/', import.meta.url));
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function fixtureFor(lang) {
  const t = (ko, en) => lang === 'en' ? en : ko;
  const team = [
    ['me', 'Alex', t('기획', 'Product')],
    ['lee', 'James', t('개발', 'Engineering')],
    ['kim', 'Daniel', 'QA'],
    ['park', 'Emma', t('디자인', 'Design')],
    ['choi', 'Sophia', t('개발', 'Engineering')],
  ];
  const members = team.map(([id]) => id);
  const channels = [
    ['engineering', 'lee', t('온보딩 체크리스트 수정본을 올렸어요.', 'The onboarding checklist update is up.'), 2],
    ['qa', 'kim', t('스테이징에서 온보딩 흐름을 확인했어요.', 'The onboarding flow passed on staging.'), 3],
    ['release', 'choi', t('빠른 시작 문서의 변경안을 확인해 주세요.', 'Please review the quick-start update.'), 4],
  ];
  return {
    spaceName: 'Orbit',
    PEOPLE: Object.fromEntries(team.map(([id, name, title]) => [id, { name, title, mail: `${name.toLowerCase()}@example.com` }])),
    CHANNELS: channels.map(([key, author, message, tone], i) => ({
      key, title: key, tone, who: members, favorite: i === 0, unread: 1,
      msgs: [[[12, 5, 14, 38 + i], author, message]],
    })),
    PHONE_DMS: [{
      key: 'park', with: 'park', unread: 1,
      msgs: [[[12, 5, 14, 21], 'park', t('첫 화면에 쓸 이미지 검토를 마쳤어요.', 'I reviewed the welcome screen image.')]],
    }],
    SVC_POSTERS: {}, FLOW: {}, GROUPS: [], BOT_ALIAS: {}, SVC_BOTS: [],
    memos: [{ text: t('Orbit 릴리스 전 빠른 시작 문서 확인', 'Review the quick-start guide before the Orbit release'), pinned: true }],
    title: t('빠른 시작 문서 검토', 'Review quick-start guide'),
    summary: t('첫 실행 안내를 업데이트해요. 변경 사항을 확인해 주세요.', 'The first-run guide is ready to update. Review the proposed changes.'),
    changes: t(
      ['-샘플 프로젝트를 열어요.', '+Orbit 워크스페이스에 참여해요.', '+팀에서 공유한 체크리스트를 열어요.'],
      ['-Open the sample project.', '+Join the Orbit workspace.', '+Open the checklist shared by your team.'],
    ),
  };
}

// The request takes the same path as in the Mac app, so the phone gets the shape it gets from a real Mac.
function approvalItem(fixture) {
  const change = { path: join(cwd, taskFile), kind: { type: 'update', move_path: null }, diff: `@@ -3,1 +3,2 @@\n${fixture.changes.join('\n')}\n` };
  const request = describeApproval('item/fileChange/requestApproval', { itemId: 'f1', reason: fixture.summary }, new Map([['f1', [change]]]), cwd);
  const item = {
    id: 17, roomId: 0, roomTitle: '', ai: 'codex', tool: request.tool, kind: request.kind, ...askShown({ ...request, cwd }).shown,
    cwd, reason: request.reason, context: { kind: 'chat' }, createdAt: new Date().toISOString(),
  };
  return RemoteAi.prototype.approvalView.call({ respondable: () => '' }, item);
}

export function macFixture(fixture) {
  return `(async () => {
    const { remote } = window.ohaboutShotSeed;
    const now = new Date().toISOString();
    const started = Date.now() - 60e3;
    const cwd = ${JSON.stringify(cwd)};
    const title = ${JSON.stringify(fixture.title)};
    const scope = { kind: 'solo', key: 'solo:codex:orbit-release' };
    const item = { ...${JSON.stringify(approvalItem(fixture))}, scope, roomTitle: title, createdAt: now };
    remote.request = async (op) => {
      if (op === 'approval.list') return { items: [item] };
      if (op === 'info') return { device: 'Orbit Mac', approvals: true, ais: [{ id: 'codex', name: 'Codex', connected: true, ok: true, available: true, choices: [] }], folders: [cwd], defaultFolder: cwd };
      if (op === 'solo.list') return { rows: [{ key: scope.key, name: title, ai: 'codex', cwd, at: started, sent: true, busy: true, busyAt: started }] };
      if (op === 'solo.history') return { entries: [{ id: 'm1', type: 'me', text: title, at: now, history: true }], cursor: null };
      if (op === 'solo.watch') return { scope, live: { streamId: 's1', kind: 'chat', startedAt: started, elapsed: Date.now() - started, parts: [] }, queued: 0, activity: null };
      if (op === 'solo.options') return { model: '', effort: '', mode: 'auto', setMode: true };
      if (op === 'svcBots.list') return { bots: [] };
      if (op === 'ask.status') return { enabled: false, ready: 'off' };
      if (op === 'solo.read' || op === 'unwatch') return {};
      throw new Error('No other Mac operations are available in this fixture');
    };
    remote.onMessage({ type: 'mac_status', macs: [{ sid: 'f'.repeat(24), device: 'Orbit Mac', online: true, lastSeen: now }] });
  })()`;
}

const waitingTask = '.tab-pane:not(.tab-pane-hidden) .side-row:has(.side-sub b.wait)';
const openTasks = [{ home: true }, { tab: 'ai' }, { has: waitingTask }];
// Recording takes screenshots nonstop, which can stretch a tap into a long press, so the row is clicked in the page.
const openReview = [{ eval: `document.querySelector(${JSON.stringify(waitingTask)}).click()` }, { has: '.ai-dock .ap-card .ap-btns .primary' }];

export async function capture(options) {
  const { scene, read, lang, out, steps } = options;
  const fixture = fixtureFor(lang);
  const card = await read("document.querySelector('.ai-dock .ap-card')?.innerText || ''");
  for (const text of [taskFile.split('/').pop(), ...fixture.changes.map((line) => line.slice(1))]) {
    if (!card.includes(text)) throw new Error(`Orbit scene did not render its expected content: ${text}`);
  }
  await preview.capture(options);

  // Save the approval as the poster, then record the user opening it from the task list.
  const videoDir = mkdtempSync(join(tmpdir(), 'ohabout-orbit-video-'));
  try {
    await steps(openTasks);
    await preview.capture({ ...options, out: videoDir, scene: { ...scene, record: [...openReview, { wait: 650 }] } });
    const suffix = (lang === 'en' ? '-en' : '') + (scene.theme === 'dark' ? '-dark' : '');
    const videoName = scene.name + suffix + '.mp4';
    copyFileSync(join(videoDir, videoName), join(out, videoName));
  } finally {
    rmSync(videoDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const languages = process.argv[2] ? [process.argv[2]] : ['ko', 'en'];
  if (languages.some((lang) => !['ko', 'en'].includes(lang))) throw new Error('Expected ko or en');

  const target = process.argv[3] ? resolve(process.argv[3]) : media;
  mkdirSync(target, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-orbit-shot-'));
  try {
    const scenesFile = join(dir, 'scenes.json');
    const browser = join(dir, 'chrome');
    // Chromium implicitly bypasses the proxy for loopback. All other requests hit a closed local port.
    writeFileSync(browser, '#!/bin/sh\nexec "$ORBIT_CHROME_BIN" --disable-background-networking --proxy-server=http://127.0.0.1:1 "$@"\n', { mode: 0o700 });
    writeFileSync(scenesFile, JSON.stringify(themes.map((theme) => (
      { name: sceneName, size: [390, 780], theme, steps: [...openTasks, ...openReview] }
    ))));
    for (const lang of languages) {
      const result = spawnSync(process.execPath, [
        fileURLToPath(driver), '--world', 'site', '--site-fixture', fileURLToPath(import.meta.url), '--lang', lang,
        '--scenes', scenesFile, '--out', dir,
      ], {
        stdio: 'inherit',
        env: { ...process.env, FAKE_MAC: '0', SHOT_ROOM_BOT: '', ORBIT_CHROME_BIN: process.env.CHROME_BIN || chrome, CHROME_BIN: browser },
      });
      if (result.status !== 0) throw result.error || new Error(`Capture failed for ${lang} (${result.signal || result.status})`);
      for (const theme of themes) {
        const suffix = (lang === 'en' ? '-en' : '') + (theme === 'dark' ? '-dark' : '');
        for (const filename of [`${sceneName}${suffix}.webp`, `${sceneName}${suffix}.mp4`]) {
          copyFileSync(join(dir, filename), join(target, filename));
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
