// Scripted click check (pieces 1-4): the six fixed steps, clicked through the real app windows by the names a person sees.
// Names come from the app's dictionary (uiLabel); only data the run itself made (people, the channel title) is matched as written.
// A step is an async function(ctx, c): `ctx` clicks, fills and waits through the bridge (scripted.mjs createBridge); `c` records the step's
// checks. A control or text that never shows up makes a check unchecked (with the reason), never a pass. Nothing here calls an app function.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { uiLabel, findControl, redact } from './scripted.mjs';
import { AGENT_PLATFORMS } from '../../electron/agentPlatforms.mjs';

const LANG = 'ko';
const esc = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const t = (key, params) => uiLabel(LANG, key, params);
const starts = (text) => new RegExp(`^${esc(String(text).trim())}`);
const has = (text, needle) => (needle instanceof RegExp ? needle.test(text) : String(text).includes(needle));
/** The text around a marker (a short window for the record). */
const around = (text, marker, n = 700) => { const s = String(text ?? ''); const i = marker instanceof RegExp ? s.search(marker) : s.indexOf(marker); return i < 0 ? s.slice(0, n) : s.slice(Math.max(0, i - 40), i + n); };
const label = (ctx, who) => (who === ctx.names.A ? 'A' : 'B');
const first = (v) => String(Array.isArray(v) ? v[0] : v).slice(0, 60);

/** Thrown inside a step when something the step needs never showed up: the step ends unchecked with this reason. */
export class Unchecked extends Error {}

/** What a step checked: { name, status, seen, reason }. The step's status: any fail -> fail; else all pass -> pass; else unchecked. */
export function checks() {
  const list = [];
  const add = (name, status, seen = '', reason = '') => { list.push({ name, status, seen, ...(reason ? { reason } : {}) }); };
  return {
    list,
    pass: (name, seen) => add(name, 'pass', seen),
    fail: (name, seen, reason) => add(name, 'fail', seen, reason),
    unchecked: (name, reason, seen) => add(name, 'unchecked', seen, reason),
    status: () => (list.some((x) => x.status === 'fail') ? 'fail' : list.length && list.every((x) => x.status === 'pass') ? 'pass' : 'unchecked'),
  };
}

export function makeCtx({ bridge, scenario, runOut, left, log = () => {}, fileName = (n) => n, screensDir = '' }) {
  const [pa, pb] = scenario.people;
  const names = { A: pa.name, B: pb.name };
  const platformLabel = AGENT_PLATFORMS.find((x) => x.id === pa.platform)?.label || pa.platform;
  const ctx = {
    bridge, names, scenario, platform: pa.platform, platformLabel, sc: scenario.scripted, roles: { A: pa.role, B: pb.role }, left,
    sleep: (ms) => delay(Math.max(0, Math.min(ms, left()))),
    text: (who) => String(bridge.latest(who)?.text ?? ''),
    /** Waits for the check on a person's screen; null at the limit. */
    async waitScreen(who, check, ms = 60000) {
      const cap = Math.min(ms, left());
      if (cap <= 0) throw new Unchecked('time cap of the run reached');
      return bridge.waitFor(who, check, { timeoutMs: cap, pollMs: 300 });
    },
    waitText: (who, needle, ms = 60000) => ctx.waitScreen(who, (s) => has(String(s.text), needle), ms),
    waitControl: (who, n, o = {}, ms = 30000) => ctx.waitScreen(who, (s) => !!findControl(s, n, o), ms),
    hasControl: (who, n, o = {}) => !!findControl(bridge.latest(who), n, o),
    /** Clicks a control by name; throws Unchecked when it never shows up or the click failed. */
    async click(who, n, { nth = 0, role = '', waitMs = 30000, why = '' } = {}) {
      if (left() <= 0) throw new Unchecked('time cap of the run reached');
      const r = await bridge.act(who, { type: 'click', name: n, nth, role }, { waitMs: Math.min(waitMs, left()) });
      log(`click ${label(ctx, who)} ${first(n)} -> ${r.ok ? 'ok' : r.error}`);
      if (!r.ok) throw new Unchecked(`${why || `click ${first(n)}`}: ${r.error}`);
      await delay(700);
      return r;
    },
    async tryClick(who, n, o = {}) { try { await ctx.click(who, n, { waitMs: 8000, ...o }); return true; } catch (e) { if (e instanceof Unchecked) return false; throw e; } },
    async fill(who, n, text, { role = 'textbox', nth = 0, waitMs = 30000 } = {}) {
      const r = await bridge.act(who, { type: 'fill', name: n, text, role, nth }, { waitMs: Math.min(waitMs, Math.max(1, left())) });
      log(`fill ${label(ctx, who)} ${first(n)} -> ${r.ok ? 'ok' : r.error}`);
      if (!r.ok) throw new Unchecked(`fill ${first(n)}: ${r.error}`);
      return r;
    },
    async send(who, text) {
      const r = await bridge.act(who, { type: 'send', text }, { waitMs: 15000 });
      log(`send ${label(ctx, who)} -> ${r.ok ? 'ok' : r.error}`);
      if (!r.ok) throw new Unchecked(`send a message: ${r.error}`);
      await delay(700);
      return r;
    },
    key: (who, k) => bridge.act(who, { type: 'key', key: k }, { waitMs: 8000 }),
    /** Keeps both people's current screen text (redacted) under a name, for a step that is about to leave the screen it needs to show. */
    snap(name) {
      if (!screensDir) return;
      mkdirSync(screensDir, { recursive: true });
      for (const [w, n] of Object.entries(names)) writeFileSync(join(screensDir, `${name}-${w}.txt`), `${redact(ctx.text(n))}\n`);
    },
    /** The prompt tap lines of a person (the prompts that person's app AI got): [{ purpose, roomId, prompt }]. */
    prompts(who) {
      const f = join(runOut, 'prompts', `${fileName(who)}.jsonl`);
      if (!existsSync(f)) return [];
      return readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    },
    async waitPrompt(who, purpose, ms = 240000, pred = () => true) {
      const end = Date.now() + Math.min(ms, left());
      for (;;) {
        const hit = ctx.prompts(who).find((p) => p.purpose === purpose && pred(p));
        if (hit) return hit;
        if (Date.now() >= end) return null;
        await delay(1000);
      }
    },
    async dismissOnboarding(who) {
      if (ctx.hasControl(who, t('onboarding.skipAll'))) await ctx.tryClick(who, t('onboarding.skipAll'));
    },
    /** Opens the flow panel's side column when it is closed. */
    async openFlowPanel(who) {
      if (ctx.hasControl(who, starts(t('chat.room.viewStages')))) await ctx.tryClick(who, starts(t('chat.room.viewStages')));
      await ctx.sleep(800);
      // The direction card sits on the channel info tab; a panel opened on the work area tab does not show it.
      const info = new RegExp(`^${esc(t('mobile.details.infoChannel'))}$`);
      const unselected = (bridge.latest(who)?.controls || []).find((x) => x.role === 'tab' && info.test(String(x.name).trim()) && x.value !== 'selected');
      if (unselected) await ctx.tryClick(who, info, { role: 'tab' });
    },
    /** Makes the channel's tab the selected one (several channels can have a tab open at once). */
    async openChannel(who, title) {
      await ctx.dismissOnboarding(who);
      const tab = new RegExp(`^.\\s${esc(title)}$`);
      const selected = () => (bridge.latest(who)?.controls || []).some((x) => x.role === 'tab' && tab.test(String(x.name).trim()) && x.value === 'selected');
      if (selected()) return;
      if (ctx.hasControl(who, tab, { role: 'tab' })) { await ctx.click(who, tab, { role: 'tab', why: `select the tab of ${title}` }); await ctx.waitScreen(who, () => selected(), 8000); return; }
      const ok = await ctx.tryClick(who, [new RegExp(`^채널 ${esc(title)}`), tab], { waitMs: 10000 });
      if (!ok) await ctx.tryClick(who, t('nav.lists.channel'));
      if (!selected()) await ctx.click(who, [tab, new RegExp(`^채널 ${esc(title)}`)], { waitMs: 15000, why: `open channel ${title}` });
      await ctx.waitScreen(who, () => selected(), 8000);
    },
  };
  return ctx;
}

// The "connect" button of one platform on the agent settings page: the button right before "<label> menu".
const connectFinder = (platformLabel) => (screen) => {
  const cs = screen?.controls || [];
  const i = cs.findIndex((c) => new RegExp(`^${esc(platformLabel)}\\s`).test(String(c.name).trim()) && String(c.name).trim().endsWith(t('mobile.parts.menu')));
  const b = i > 0 ? cs[i - 1] : null;
  return b && String(b.name).trim() === t('settings.agents.connect') && b.enabled !== false ? b : null;
};

/** Connects the platform for one person on the agent settings page, then goes back to the app. */
async function connect(ctx, who) {
  await ctx.dismissOnboarding(who);
  await ctx.click(who, [t('home.board.connect'), t('agent.foot.connect')], { why: 'open agent connections' });
  const screen = await ctx.waitScreen(who, (s) => (s.controls || []).some((x) => new RegExp(`^${esc(ctx.platformLabel)}\\s`).test(String(x.name))), 25000);
  if (!screen) throw new Unchecked(`the agent list never showed ${ctx.platformLabel}`);
  if (connectFinder(ctx.platformLabel)(screen)) {
    const r = await ctx.bridge.act(who, { type: 'click', find: connectFinder(ctx.platformLabel) }, { waitMs: 15000 });
    if (!r.ok) throw new Unchecked(`connect ${ctx.platformLabel}: ${r.error}`);
    await ctx.sleep(3500);
  }
  await ctx.key(who, 'Escape');
  await ctx.sleep(1500);
}

/** The folder part of the flow start dialog and of a person's own bot popover: choose, confirm. */
async function chooseFolder(ctx, who) {
  await ctx.click(who, t('flow.startDialog.choose'), { why: 'choose the work folder' });
  await ctx.click(who, t('settings.agents.connect'), { role: 'button', why: 'confirm the work folder' });
}

/** Makes a channel in the create dialog (steps 1 and 5), starts its flow and posts the bot guide. */
async function makeChannel(ctx, { title, guide, withPerson }) {
  const { A, B } = ctx.names;
  await ctx.click(A, [t('nav.newChannel'), t('room.dlg.newTitle')], { why: 'open the new channel dialog' });
  if (withPerson) await ctx.click(A, new RegExp(esc(B)), { role: 'option', why: 'pick the colleague' });
  await ctx.fill(A, starts(t('room.dlg.channelName')), title);
  await ctx.click(A, starts(t('presets.builtin.collaboration')), { role: 'radio', why: 'pick the stages' });
  await ctx.click(A, ctx.roles.A, { role: 'button', why: 'own role' });
  if (withPerson) await ctx.fill(A, new RegExp(esc(B)), ctx.roles.B, { role: 'textbox' });
  await ctx.click(A, t('room.dlg.create'), { why: 'create the channel' });
  await ctx.click(A, t('flow.startDialog.choose'), { why: 'choose the work folder' });
  await ctx.click(A, t('settings.agents.connect'), { role: 'button', why: 'confirm the work folder' });
  await ctx.click(A, t('flow.startDialog.start'), { why: 'start the flow' });
  await ctx.click(A, t('flow.line.addGuideButton'), { why: 'open the bot guide' });
  await ctx.fill(A, starts(t('room.dlg.botGuide')), guide);
  await ctx.click(A, t('common.save'), { why: 'save the bot guide' });
}

// ── step 1: make the channel, both people connect the same platform
async function step1(ctx, c) {
  const { A, B } = ctx.names;
  const { title, guide } = ctx.sc;
  for (const who of [A, B]) await connect(ctx, who);
  await makeChannel(ctx, { title, guide, withPerson: true });
  await ctx.openChannel(B, title);
  await ctx.click(B, starts(t('chat.room.botChip', { name: '' })), { why: 'open B bot settings' });
  await chooseFolder(ctx, B);
  await ctx.key(B, 'Escape');
  // With two bots the header chip "my bot · platform" is gone, so the count is the evidence; the platform is the one both people connected.
  const members = await ctx.waitText(A, /구성원 2명 · 봇 2/, 40000);
  const seenA = around(ctx.text(A), /구성원/, 120);
  if (members) c.pass('two members and two bots on A', seenA);
  else c.fail('two members and two bots on A', seenA, 'the header never showed two members and two bots');
  const chip = (who) => findControl(ctx.bridge.latest(who), starts(t('chat.room.botChip', { name: '' })))?.name ?? '';
  const chips = `A: ${chip(A) || '-'} | B: ${chip(B) || '-'}`;
  if (members && [chip(A), chip(B)].every((x) => !x || x.includes(ctx.platformLabel.split(' ')[0]))) c.pass(`both people connected ${ctx.platformLabel} and have a bot`, chips);
  else c.fail(`both people connected ${ctx.platformLabel} and have a bot`, chips, 'a person has a bot of another platform or none');
  if (ctx.hasControl(B, new RegExp(`^.\\s${esc(title)}$`), { role: 'tab' })) c.pass('B sees the channel', title);
  else c.fail('B sees the channel', ctx.text(B).slice(0, 200), 'the channel is not open on B');
}

// ── step 2: direction
async function step2(ctx, c) {
  const { A, B } = ctx.names;
  const { title } = ctx.sc;
  await ctx.openChannel(A, title);
  await ctx.openFlowPanel(A);
  const draft = await ctx.waitText(A, t('flow.direction.draft'), 300000);
  if (!draft) throw new Unchecked('no direction draft appeared on A (time)');
  c.pass('a direction draft appears', around(ctx.text(A), t('flow.direction.draft'), 500));
  const rev1 = t('flow.direction.version', { rev: 1 });
  await ctx.click(A, t('flow.direction.post'), { why: 'post the direction' });
  if (await ctx.waitText(A, rev1, 30000)) c.pass('A posts the direction (agrees by posting)', around(ctx.text(A), t('flow.direction.title'), 300));
  else c.fail('A posts the direction (agrees by posting)', around(ctx.text(A), t('flow.direction.title'), 300), 'no version appeared after posting');
  // B sees it and agrees on the own line
  await ctx.openChannel(B, title);
  await ctx.openFlowPanel(B);
  if (!await ctx.waitText(B, rev1, 60000)) { c.fail('B sees the direction', ctx.text(B).slice(0, 300), 'B never saw the posted direction'); return; }
  c.pass('B sees the direction', around(ctx.text(B), t('flow.direction.title'), 400));
  // B objects to the own line with a reason (the line has both buttons), then the objection must stay and A must see it.
  if (ctx.hasControl(B, t('flow.direction.object'), { role: 'button' })) {
    await ctx.click(B, t('flow.direction.object'), { role: 'button', why: 'B objects' });
    await ctx.fill(B, starts(t('flow.direction.objectReason')), ctx.sc.objection);
    await ctx.click(B, t('flow.direction.object'), { role: 'button', nth: -1, why: 'B sends the objection' });
    const split = await ctx.waitText(B, t('flow.direction.split'), 30000);
    const onA = await ctx.waitText(A, ctx.sc.objection, 60000);
    if (split && onA) c.pass('B objects with a reason; the objection stays and A sees it', around(ctx.text(A), ctx.sc.objection, 300));
    else c.fail('B objects with a reason; the objection stays and A sees it', around(ctx.text(B), t('flow.direction.title'), 300), `split on B: ${!!split}, reason on A: ${!!onA}`);
  } else c.unchecked('B objects to a line with a reason', 'B had no object button (no line of B waits for B)', around(ctx.text(B), t('flow.direction.title'), 300));
  // B agrees on the own line (when the button is still there after the objection)
  if (ctx.hasControl(B, t('flow.direction.agree'), { role: 'button' })) {
    await ctx.click(B, t('flow.direction.agree'), { role: 'button', why: 'B agrees on the own line' });
    await ctx.sleep(4000);
    if (await ctx.waitText(B, t('flow.direction.agreed'), 20000)) c.pass('B agrees on the own line', around(ctx.text(B), t('flow.direction.title'), 300));
    else c.fail('B agrees on the own line', around(ctx.text(B), t('flow.direction.title'), 300), 'no line turned agreed after the click');
  } else c.unchecked('B agrees on the own line', 'B had no agree button left', around(ctx.text(B), t('flow.direction.title'), 300));
  // the next prompt of the plan run holds the direction line
  await ctx.tryClick(A, t('flow.briefUi.confirm'), { waitMs: 15000 });
  const plan = await ctx.waitPrompt(A, 'plan', 240000);
  if (!plan) c.unchecked('the plan prompt holds the direction line', 'no plan prompt appeared (time)');
  else if (plan.prompt.includes('이 채널의 방향(')) c.pass('the plan prompt holds the direction line', around(plan.prompt, '이 채널의 방향(', 500));
  else c.fail('the plan prompt holds the direction line', plan.prompt.slice(0, 300), 'the plan prompt has no direction section');
}

// ── step 5: a channel with only A
async function step5(ctx, c) {
  const { A } = ctx.names;
  const { soloTitle, soloGuide, title } = ctx.sc;
  await makeChannel(ctx, { title: soloTitle, guide: soloGuide, withPerson: false });
  await ctx.openFlowPanel(A);
  try {
    // With only one person the channel summary holds the rows and the "yes, go ahead" button (the direction is decided alone by it).
    if (!await ctx.waitControl(A, t('flow.direction.soloConfirm'), {}, 300000)) throw new Unchecked('no direction draft (confirm button) appeared in the solo channel (time)');
    const draftText = ctx.text(A);
    await ctx.click(A, t('flow.direction.soloConfirm'), { why: 'confirm the direction alone' });
    const solo = await ctx.waitText(A, t('flow.direction.solo'), 30000);
    const seen = around(ctx.text(A), t('flow.direction.title'), 600);
    if (solo) c.pass('the direction shows decided alone', seen); else c.fail('the direction shows decided alone', seen, 'no "decided alone" text after the confirm click');
    // every decider line is A
    const lines = draftText.split('\n').map((x) => x.trim());
    const deciders = lines.flatMap((x, i) => (x === t('flow.direction.decider') ? [lines[i + 1]] : []));
    if (!deciders.length) c.unchecked('the decider of every line is A', 'no decider lines were read', around(draftText, t('flow.direction.draft'), 300));
    else if (deciders.every((d) => d === A)) c.pass('the decider of every line is A', deciders.join(', '));
    else c.fail('the decider of every line is A', deciders.join(', '), 'a line has a decider that is not A');
    // a consult draft in the solo channel, when one appears
    const consult = await ctx.waitText(A, t('flow.consult.draftTitle'), 120000);
    if (!consult) c.unchecked('a solo consult goes to A and is answered', 'no consult draft appeared (nothing was forced)');
    else {
      try {
        await ctx.click(A, t('flow.consult.send'), { why: 'send the consult' });
        const card = await ctx.waitControl(A, t('flow.panel.result.answerSave'), {}, 60000);
        if (!card) throw new Unchecked('no "leave an answer" card appeared after sending');
        c.pass('a solo consult shows as a card for A', around(ctx.text(A), t('flow.panel.result.decideQuestions'), 300));
        await ctx.fill(A, starts(t('flow.panel.result.decideAnswerLabel')), ctx.sc.soloAnswer);
        await ctx.click(A, t('flow.panel.result.answerSave'), { why: 'leave the answer' });
        const next = await ctx.waitPrompt(A, 'plan', 240000, (p) => p.prompt.includes('내가 직접 정한 것'));
        if (next) c.pass('the next plan prompt holds the self-decided line', around(next.prompt, '내가 직접 정한 것', 300));
        else c.unchecked('the next plan prompt holds the self-decided line', 'no later plan prompt with that line appeared (time)');
      } catch (e) { if (e instanceof Unchecked) c.unchecked('a solo consult goes to A and is answered', e.message, around(ctx.text(A), t('flow.consult.draftTitle'), 300)); else throw e; }
    }
  } finally { ctx.snap('step5-solo'); await ctx.openChannel(A, title).catch(() => {}); } // back to the shared channel for the next steps
}

// ── step 4: a consult in the shared channel
async function step4(ctx, c) {
  const { A, B } = ctx.names;
  const { title } = ctx.sc;
  await ctx.openChannel(A, title);
  await ctx.openChannel(B, title);
  await ctx.openFlowPanel(A);
  await ctx.openFlowPanel(B);
  const hit = await ctx.waitScreen(B, (s) => String(s.text).includes(t('flow.consult.draftTitle')), 150000);
  const authorIsB = !!hit;
  const author = authorIsB ? B : A;
  const other = authorIsB ? A : B;
  if (!hit && !await ctx.waitText(A, t('flow.consult.draftTitle'), 5000)) {
    c.unchecked('a consult draft appears and is sent to the decider', 'no consult draft appeared (nothing was forced)', around(ctx.text(B), t('flow.panel.flow'), 200));
    return;
  }
  const to = t('flow.consult.to', { name: other });
  c.pass('a consult draft appears', around(ctx.text(author), t('flow.consult.draftTitle'), 500));
  if (!has(ctx.text(author), to)) c.unchecked('the draft is addressed to the other person', `the draft did not show "${to}"`, around(ctx.text(author), t('flow.consult.draftTitle'), 300));
  await ctx.click(author, t('flow.consult.send'), { why: 'send the consult' });
  if (!await ctx.waitControl(other, t('flow.consult.sendAnswer'), {}, 90000) && !await ctx.waitText(other, t('flow.consult.answerPick'), 5000)) {
    c.fail('the receiver sees the consult', around(ctx.text(other), t('flow.consult.waiting', { name: other }), 300), 'the consult never reached the other person');
    return;
  }
  c.pass('the receiver sees the consult', around(ctx.text(other), t('flow.consult.answerPick'), 400));
  const option = new RegExp(`^${esc(t('flow.consult.option', { label: '' }).replace(/안$/, ''))}.{1,2}안`);
  if (!await ctx.tryClick(other, option, { role: 'radio' }) && !await ctx.tryClick(other, option)) { c.unchecked('the receiver answers', 'no option control found to pick', around(ctx.text(other), t('flow.consult.answerPick'), 300)); return; }
  await ctx.click(other, t('flow.consult.sendAnswer'), { why: 'send the answer' });
  // The decision shows on the consult card as "<label> chosen" (and, with the name, as the chosen line).
  const [pre, post] = t('chat.fmt.chosen', { label: '\u0001' }).split('\u0001');
  const back = await ctx.waitText(author, new RegExp(`${esc(pre)}.{1,3}${esc(post)}`), 90000);
  if (back) c.pass('the author sees the chosen option', around(ctx.text(author), new RegExp(`${esc(pre)}.{1,3}${esc(post)}`), 300));
  else c.unchecked('the author sees the chosen option', 'no chosen-option text reached the author (time)', around(ctx.text(author), t('flow.consult.waiting', { name: other }), 300));
}

// ── step 3: re-review of the picked messages
async function step3(ctx, c) {
  const { A, B } = ctx.names;
  const { title, planChange, newLink } = ctx.sc;
  await ctx.openChannel(A, title);
  await ctx.openChannel(B, title);
  await ctx.send(A, planChange);
  await ctx.send(A, newLink);
  const pick = (text) => new RegExp(`^${esc(t('misc.msg.pick'))} · ${esc(A)}: ${esc(text.slice(0, 12))}`);
  if (!await ctx.waitControl(B, pick(planChange), {}, 30000)) throw new Unchecked('B never saw the plan-change message');
  await ctx.click(B, pick(planChange), { why: 'select the first message' });
  await ctx.click(B, /메시지 선택 안 됨$/, { role: 'checkbox', why: 'select the second message' });
  await ctx.click(B, t('flow.review.pickAction'), { why: 'start the re-review' });
  const done = await ctx.waitText(B, t('flow.review.title'), 300000);
  const seen = around(ctx.text(B), t('flow.review.title'), 700);
  if (!done) { c.unchecked('the re-review of the picked messages appears', 'no re-review result appeared (time)', around(ctx.text(B), t('flow.review.running'), 300)); return; }
  c.pass('the re-review of the picked messages appears', seen);
  const [pre, post] = t('flow.review.compared', { time: '\u0001' }).split('\u0001');
  if (new RegExp(`${esc(pre)}.+${esc(post)}`, 's').test(ctx.text(B))) c.pass('a comparison with the last review shows', seen);
  else c.fail('a comparison with the last review shows', seen, 'the re-review card had no comparison with the last review');
}

// ── step 6: my style (needs a finished result the person fixes twice; reached only when the plan and work run through)
async function step6(ctx, c) {
  const { A, B } = ctx.names;
  const { title } = ctx.sc;
  await ctx.openChannel(A, title);
  await ctx.openFlowPanel(A);
  await ctx.tryClick(A, t('flow.panel.stage.askBot'), { waitMs: 10000 });
  const approve = await ctx.waitControl(A, t('flow.panel.approve'), {}, 180000);
  if (!approve) throw new Unchecked('no task proposal reached A, so the path to fixing a result twice was not reached');
  await ctx.click(A, t('flow.panel.approve'), { why: 'A approves the proposed task' });
  const fix = await ctx.waitControl(A, [t('flow.briefUi.fix'), starts(t('flow.panel.result.kindDone'))], {}, 300000);
  if (!fix) throw new Unchecked('no finished result reached A to fix (time)');
  c.unchecked('A fixes the result twice the same way', 'the fix path of a finished result is not scripted yet', around(ctx.text(A), t('flow.panel.result.kindDone'), 300));
  const style = await ctx.waitText(A, t('flow.myStyle.ask'), 10000);
  if (style) c.pass('the my-style ask appears', around(ctx.text(A), t('flow.myStyle.ask'), 300));
  if (ctx.text(B).includes(t('flow.myStyle.ask'))) c.fail('B never sees A my-style ask', around(ctx.text(B), t('flow.myStyle.ask'), 200), 'B screen shows the ask');
}

export const STEP_FNS = { 1: step1, 2: step2, 5: step5, 4: step4, 3: step3, 6: step6 };
