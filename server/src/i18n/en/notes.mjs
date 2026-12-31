// Notes the app posts to a channel on someone's behalf (bot, flow and service bot cards), and the main process's
// messages shown only to the person on this Mac (notes.local.*).
// Functions here never loop or size anything by a numeric param (app/test/l10n.test.mjs).
import { roomKind } from '../../roomTerms.mjs';
import bots from './bots.mjs';
import main from './main.mjs';
import hooks from './hooks.mjs';
import agents from './agents.mjs';

// The sentence for why this Mac can't work yet (empty when the code is missing or unknown)
const whyText = (p) => (p && Object.hasOwn(main.notReady, p.code) ? main.notReady[p.code](p) : '');

// Names of private safe-run results (notes.local.orch.secret*), decision labels (notes.local.orch.decided)
const WHAT = { summary: 'summary' };
const OUTCOME = {
  tech: { approve: 'feasible', conditional: 'feasible with conditions', reject: 'not feasible' },
  review: { approve: 'agree', conditional: 'agree with conditions', reject: 'disagree' },
};
const kindOf = (r) => ({ dm: 'direct message', channel: 'channel' }[roomKind(r)] || 'channel or direct message');

// Agent usage limit names (notes.local.status.limit*): unknown kinds go unnamed
const LIMIT = { five_hour: '5-hour', seven_day: 'Weekly', seven_day_opus: 'Weekly (Opus)', seven_day_sonnet: 'Weekly (Sonnet)', seven_day_overage_included: 'Weekly', overage: 'Extra usage' };
// When it resets (December 8 at 3:05 PM), in the sender's zone (p.tz, Asia/Seoul when missing or unknown, like ko), built here so the
// text does not depend on the reading device's zone or ICU version (same way as the hook calendar's when).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const resetAt = (p) => {
  const ms = Number(p.at);
  if (!(ms > 0)) return '';
  const zone = (z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch { return ''; } };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: (typeof p.tz === 'string' && zone(p.tz)) || 'Asia/Seoul', hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const hour = Number(parts.hour) % 24;
  return `${MONTHS[Number(parts.month) - 1]} ${Number(parts.day)} at ${hour % 12 || 12}:${String(parts.minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
};

// A place with a work area, by room name (title) and kind (room: 'dm' | 'channel' | '')
const placeOf = (p) => {
  const k = roomKind(p.room);
  if (!p.title) return k ? `the ${k === 'dm' ? 'direct message' : 'channel'}` : 'another place';
  return k === 'dm' ? `the direct message with ${p.title}` : k === 'channel' ? `the "${p.title}" channel` : `"${p.title}"`;
};

// Service bot card steps: '@name' (or '@name:a:b') is an app step, anything else is an agent's own progress text.
// An agent's own progress line (code '@pg:name:param'): drawn in the viewer's language; the param (tool or server name) is URI-encoded.
const safeDecode = (v) => { try { return decodeURIComponent(v); } catch { return String(v); } };
const STEP = {
  prepare: 'Getting ready',
  queued: bots.homeTab.queued,
  readLinks: 'Reading connections and repositories',
  pickSuggest: 'Looking around and selecting suggestions',
  tidyMemory: 'Tidying up memory',
  writeMemory: 'Saving the tidied memory',
  readMention: 'Reading the message that called the bot',
  readChat: 'Reading the earlier conversation',
  worktree: 'Creating a working folder',
  allowed: 'Continuing with the owner\'s approval',
  resume: 'Continuing',
  safe: 'Looking into it',
  work: 'Working',
  push: 'Pushing the changes',
  more: (a, b) => `Reading earlier messages (${a}/${b})`,
  pg: (a, b) => {
    const who = safeDecode(b);
    const line = Object.hasOwn(agents.progress, a) ? agents.progress[a] : null;
    return typeof line === 'function' ? line({ server: who, name: who }) : typeof line === 'string' ? line.replaceAll('{server}', () => who).replaceAll('{name}', () => who) : STEP.work;
  },
};
const WAIT = {
  pcWork: 'Service bot work on this Mac',
  push: 'Push and create PR',
  reply: 'Send reply to the source',
  gmailSend: 'Send email',
  prText: 'PR title and description',
  gmailDraft: 'Gmail reply draft',
  calNote: 'Calendar event note',
  permission: (what) => (what === 'gitConfig' ? 'Confirm git settings' : 'Confirm approval mode'),
  settings: 'Confirm bot settings',
  gitConfig: 'Confirm git settings',
};
const named = (table, v) => {
  if (typeof v !== 'string' || !v.startsWith('@')) return v == null ? '' : String(v);
  const [id, a = '', b = ''] = v.slice(1).split(':');
  if (!Object.hasOwn(table, id)) return v;
  const out = table[id];
  return typeof out === 'function' ? out(a, b) : out;
};
const stepText = (v) => named(STEP, v);
const waitText = (v) => named(WAIT, v);
const took = (ms) => {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) return `${s} sec`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
};
const CARD_TEXT_MAX = 12000;
const clip = (t) => (t.length > CARD_TEXT_MAX ? `${t.slice(0, CARD_TEXT_MAX)}\n...(see the rest in the bot's run history)` : t);
const failText = (code, branch) => {
  const text = typeof code === 'string' && Object.hasOwn(bots.fail, code) ? bots.fail[code] : bots.fail.run_error;
  return typeof text === 'function' ? text({ branch }) : text;
};
const filesChanged = (n, h) => h.plural(n, { one: '# file changed', other: '# files changed' });
const chipLine = (p, h) => [p.pr ? `PR #${p.pr} ${p.url}` : p.branch ? `Branch ${p.branch}` : '', p.files ? filesChanged(p.files, h) : '', p.ms ? took(p.ms) : ''].filter(Boolean).join(' · ');
const HANDOFF_POINTER = 'Handoff notes are in the progress stages.';
const SRC = { mail: 'that email', event: 'that event' };
const at = (p) => p.place || p.where || (Object.hasOwn(SRC, p.src) ? SRC[p.src] : 'the source');
// The source's name: rWhere is the stored label (in the writer's language), rWk + rW<name> are its redraw material (hooks.extLabel, electron/serviceBots/post.mjs).
// With material every language draws from it (ko gives the same text as the label). Without it (older cards) or with missing material the stored label shows.
const WHERE_PARAMS = ['lk', 'repo', 'tail', 'subject', 'title', 'none', 'ms', 'tz', 'day'];
const place = (p, h) => {
  const f = typeof p.rWk === 'string' && Object.hasOwn(hooks.extLabel, p.rWk) ? hooks.extLabel[p.rWk] : null;
  const s = typeof f === 'function' ? f(Object.fromEntries(WHERE_PARAMS.map((n) => [n, p[`rW${n}`]])), h) : f;
  return typeof s === 'string' ? s : '';
};
// What the outbound check found (codes joined by commas, names in main.extGuard.problem). Unknown entries (older cards hold Korean names) are
// shown as they are, like ko: every pack must show the same text params, or a sender could hide text from the stored copy (core/l10n.mjs l10nMatches).
const problemNames = (codes) => {
  const list = String(codes || '').split(',').map((c) => c.trim()).filter(Boolean);
  return list.length ? list.map((c) => (Object.hasOwn(main.extGuard.problem, c) ? main.extGuard.problem[c] : c)).join(', ') : 'something private';
};
const HELD = { secret: 'couldn\'t hide the secrets', owner: 'not confirmed by the owner', outbound: (p) => `it may share ${problemNames(p.problems)}` };
// The codes connectTools.replyBack sends (ownerCheck, outboundProblems) mean the same reasons.
const HELD_ALIAS = { ownerCheck: 'owner', outboundProblems: 'outbound' };
const heldWhy = (p) => {
  const raw = p.code || (typeof p.reason === 'string' && p.reason.startsWith('@') ? p.reason.slice(1) : '');
  const id = HELD_ALIAS[raw] || raw;
  if (!Object.hasOwn(HELD, id)) return p.reason || '';
  return typeof HELD[id] === 'function' ? HELD[id](p) : HELD[id];
};
// Why a Google reply failed: '@code' or '@code:status' (the Google API's HTTP status).
const GOOGLE = {
  google: (p, status) => (status ? `Google answered with ${status}` : 'couldn\'t reach Google'),
  network: (p) => `couldn't reach Google (${typeof p.detail === 'number' ? `${p.detail}s` : p.detail || 'network'})`, // detail: seconds on timeout (number), else the connection error code
  no_target: (p) => (p.src === 'mail' ? 'couldn\'t find the email to reply to' : 'couldn\'t find the event for the note'),
  scope: (p, status) => (status ? `Google answered with ${status}` : p.src === 'mail' ? 'the Google sign-in has no consent to send email' : 'the Google sign-in has no consent to edit events'),
  draft_scope: () => 'the Google sign-in has no consent to draft replies',
  not_connected: () => 'not signed in to Google',
  keychain: () => 'can\'t use this Mac\'s keychain, so Google can\'t be connected',
};
const googleWhy = (p) => {
  if (typeof p.error !== 'string' || !p.error.startsWith('@')) return '';
  const [id, status = ''] = p.error.slice(1).split(':');
  return Object.hasOwn(GOOGLE, id) ? GOOGLE[id](p, /^\d{3}$/.test(status) ? status : '') : '';
};
const REPLY = {
  sent: (p) => `Replied on ${at(p)}.`,
  held: (p) => `Didn't reply on ${at(p)} (${heldWhy(p)}).`,
  failed: (p) => `Couldn't reply on ${at(p)}. Select [Send again] on the bot screen.`,
  stopped: (p) => `Didn't reply on ${at(p)} (the run was stopped).`,
  unsure: (p) => (p.src === 'event' ? `Couldn't confirm whether the note was left on ${at(p)}.` : `Couldn't confirm the reply on ${at(p)}.`),
  noGoogle: (p) => `Couldn't reply on ${at(p)} (this Mac isn't connected to Google).`,
  mailEmpty: () => 'The bot didn\'t write a reply, so no draft was made.',
  mailOutbound: () => 'The reply draft had something like a path or internal address on this Mac, so the owner didn\'t make it.',
  mailSent: (p) => `Sent the reply on ${at(p)} (approved by the owner).`,
  mailNotSent: (p) => `Made a reply draft in the ${at(p)} thread. The owner didn't allow sending, so it wasn't sent.`,
  mailDraft: (p) => `Made a reply draft in the ${at(p)} thread (not sent).${p.sendOff ? ' [Allow sending] is off for the bot, so it wasn\'t sent.' : ''}`,
  writeOff: () => '[Allow editing events] is off, so no note was left on the event.',
  noteSecret: () => 'Couldn\'t hide all the secrets, so no note was left on the event.',
  noteOutbound: () => 'The event note had something like a path or internal address on this Mac, so the owner didn\'t leave it.',
  noteDone: (p) => `Left a note at the end of the ${at(p)} description.`,
  notOrganizer: (p) => `${at(p)} isn't an event I created, so no note was left.`,
  relogin: (p) => `Couldn't reply on ${at(p)}. Sign in to Google again.`,
  googleError: (p) => `Couldn't reply on ${at(p)} (${googleWhy(p) || p.reason || 'Google error'}).`, // reason: the provider's own message for an unknown code
};
const replyLine = (p, h) => (typeof p.reply === 'string' && Object.hasOwn(REPLY, p.reply) ? REPLY[p.reply]({ place: place(p, h), where: p.rWhere, src: p.rSrc, reason: p.rReason, code: p.rCode, problems: p.rProblems, error: p.rError, detail: p.rDetail, sendOff: p.rSendOff }) : '');
// Work kept on a branch because of a filter or LFS: same sentences as main. nFiles holds up to three file names, nMore how many more, nKept the working folder that was left
const same = (note) => (p) => note({ branch: p.nBranch, files: p.nFiles || '', more: p.nMore || 0, kept: p.nKept || '' });
const WT = {
  // nProblem is the problem code (main.worktree.note.blocked*); old cards carry a Korean problem sentence instead, which every pack shows as it is
  blocked: (p) => (typeof p.nProblem === 'string' && /^blocked[A-Z]\w*$/.test(p.nProblem) && Object.hasOwn(main.worktree.note, p.nProblem) ? main.worktree.note[p.nProblem] : /^blocked[A-Z]\w*$/.test(p.nProblem) ? p.note : `${p.nProblem || 'Found a problem in the changes'}. Didn't commit or push.`) + (p.nLeft ? ` Earlier commits are still on branch ${p.nLeft}.` : '') + (p.nKept ? ` The work wasn't deleted. It's in ${p.nKept} in the bot folder.` : ''),
  keptFolder: same(main.worktree.note.keptFolder),
  commitDeclined: (p) => main.worktree.note.commitDeclined({ kept: p.nKept, left: p.nLeft }),
  filterLeft: same(main.worktree.note.filterLeft),
  filterLeftLfs: same(main.worktree.note.filterLeftLfs),
  filterLeftOther: same(main.worktree.note.filterLeftOther),
  filterKept: same(main.worktree.note.filterKept),
  filterKeptLfs: same(main.worktree.note.filterKeptLfs),
  filterKeptOther: same(main.worktree.note.filterKeptOther),
  filterCommitted: same(main.worktree.note.filterCommitted),
  filterCommittedLfs: same(main.worktree.note.filterCommittedLfs),
  filterCommittedOther: same(main.worktree.note.filterCommittedOther),
  filterUnchecked: same(main.worktree.note.filterUnchecked),
  lfsNoTool: same(main.worktree.note.lfsNoTool),
  lfsMoved: same(main.worktree.note.lfsMoved),
  ownLeft: (p, h) => main.worktree.note.ownLeft({ branch: p.nBranch, own: p.nOwn }, h),
  apart: same(main.worktree.note.apart),
  noRemote: (p) => `There's no remote (origin), so it was committed only to branch ${p.nBranch}.`,
  pushStopped: (p) => `The git settings changed midway, so it was committed only to branch ${p.nBranch} and not pushed.`,
  prStopped: (p) => `Pushed branch ${p.nBranch}. The git settings changed midway, so no ${p.nMr ? 'MR' : 'PR'} was made.`,
  pushHeld: (p) => `The owner didn't allow push or PR, so it was committed only to branch ${p.nBranch}.`,
  pushFailed: (p) => `Couldn't push branch ${p.nBranch} (check the owner's git sign-in).`,
  pushLfs: (p) => `Couldn't push branch ${p.nBranch} because its Git LFS files aren't in the remote repository. Run git push origin ${p.nBranch} in the repository on this Mac to push them together.`,
  pushRefused: (p) => `The remote repository didn't accept branch ${p.nBranch} (check the repository rules).`,
  pushMoving: (p) => `What would be pushed kept changing during the check, so nothing was pushed. The changes are on branch ${p.nBranch} on this Mac.`,
  pushBehind: (p) => `The branch in the remote repository has other commits, so nothing was pushed. The changes are on branch ${p.nBranch} on this Mac.`,
  pushError: (p) => `Couldn't push branch ${p.nBranch} (check your internet connection and the remote repository address).`,
  notForge: (p) => `Pushed branch ${p.nBranch}. It's not a GitHub or GitLab repository, so no PR was made.`,
  noPrUrl: (p) => `Pushed branch ${p.nBranch}. Didn't get the ${p.nMr ? 'MR' : 'PR'} address.`,
  prFailed: (p) => `Pushed branch ${p.nBranch}. Couldn't make the ${p.nMr ? 'MR' : 'PR'} (${p.nMissing ? `couldn't find ${p.nMr ? 'glab' : 'gh'}` : 'check the owner\'s sign-in'}).`,
};
const wtNote = (p, h) => (typeof p.noteCode === 'string' && Object.hasOwn(WT, p.noteCode) ? WT[p.noteCode](p, h) : p.note);
// Why a follow-up went to a new branch: the earlier one is done (nOver). By PR number if known, otherwise by branch name. Also says how many unpushed commits stayed on it (nOverLeft)
const OVER = { merged: 'was merged', closed: 'was closed', deleted: 'was deleted' };
const overNote = (p, h) => (typeof p.nOver === 'string' && Object.hasOwn(OVER, p.nOver) ? `The earlier ${p.nOverPr ? (p.nOverMr ? `MR (!${p.nOverPr})` : `PR (#${p.nOverPr})`) : `branch (${p.nOverBranch})`} ${OVER[p.nOver]}, so this is on a new branch.${p.nOverLeft ? ` ${p.nOverLeft === 1 ? '1 unpushed commit is' : `${h.number(p.nOverLeft)} unpushed commits are`} still on branch ${p.nOverBranch}.` : ''}` : '');
const noteLine = (p, h) => [overNote(p, h), wtNote(p, h), replyLine(p, h)].filter(Boolean).join('\n');
const RESULT = {
  noLook: () => 'Nothing connected to look around, so the agent wasn\'t called.',
  suggested: (p, h) => h.plural(p.rN, { one: 'Left # suggestion.', other: 'Left # suggestions.' }),
  noSuggest: () => 'Nothing to suggest.',
  noMemory: () => 'There was no memory to tidy up.',
  sameMemory: () => 'Nothing to change.',
  keptMemory: () => 'Memory was left as it was.',
  tidied: () => 'Tidied up the memory.',
};
const TAIL = {
  acpSafe: '(Runs started by someone else\'s message don\'t continue on this Mac with an ACP agent. To allow this, switch the bot\'s platform to Claude Code or Codex.)',
  pcDenied: '(The bot\'s owner didn\'t allow the work on this Mac.)',
  memoryHeld: '(The bot can\'t do this yet because its memory changed after it read outside text. Check the change under "Needs your review", then ask again.)',
};
const resultText = (p, h) => (typeof p.result === 'string' && p.result.startsWith('@') && Object.hasOwn(RESULT, p.result.slice(1)) ? RESULT[p.result.slice(1)](p, h) : p.result == null ? '' : String(p.result));
const runText = (p, h) => (typeof p.tail === 'string' && Object.hasOwn(TAIL, p.tail) ? `${resultText(p, h)}\n\n${TAIL[p.tail]}`.trim() : resultText(p, h));
const here = (dm) => ({ dm: 'this direct message', channel: 'this channel' }[roomKind(dm)] || 'here');

export default {
  question: {
    limit: 'Too many questions, so {name}\'s agent is pausing research on {asker}\'s questions for now.',
    stopped: 'Research stopped. {name} will answer directly or research it again.',
    failed: "Couldn't research the question. {name} will answer directly or research it again.",
    changed: "The question was edited, so {name}'s agent didn't post this research. The edited question can be researched again.",
    redraft: 'Asked to research the answer again.',
  },
  bot: {
    // Why the sender's bot didn't take a channel bot agent macro (orchestrator answerMention). Shown in each viewer's language.
    macroGone: "This macro was deleted or turned off, so I didn't take it. Check Channel settings › Channel helper.",
    macroChanged: "The macro changed after it was sent, so I didn't take it. Select it again from the / list and send it.",
    macroLocked: "I couldn't open this macro, so I didn't take it. Try again in a moment.",
  },
  flow: {
    done: (p) => `Finished the to-do "${p.title}".\n\n${p.summary}${p.handoff ? `\n\n${HANDOFF_POINTER}` : ''}`.trim(),
    handoffPointer: HANDOFF_POINTER,
  },
  svc: {
    card: {
      running: (p) => [`⏳ Working · ${stepText(p.step) || STEP.prepare}`, ...[p.s1, p.s2, p.s3].map(stepText).filter(Boolean).map((s) => `· ${s}`)].join('\n'),
      needsOwner: (p) => `🟠 Waiting for the owner's approval${p.wait ? ` · ${waitText(p.wait)}` : ''}`,
      done: (p, h) => clip([runText(p, h) || 'Done.', noteLine(p, h) ? `(${noteLine(p, h)})` : '', chipLine(p, h) ? `— ${chipLine(p, h)}` : ''].filter(Boolean).join('\n\n')),
      cancelled: '⏹ Run stopped.',
      requeued: '⏸ The owner\'s Mac stopped the run. Waiting again.',
      failed: (p) => `❌ Couldn't run: ${failText(p.code, p.nBranch)}`,
    },
    cardFailed: (p) => `❌ ${failText(p.code, p.nBranch)}`, // how "failed" above is shown (core/l10n.mjs SHOWN)
    done: 'Done.',
    step: (p) => stepText(p.step),
    wait: (p) => waitText(p.wait),
    chips: (p, h) => chipLine(p, h),
    branchChip: 'Branch {branch}',
    filesChip: (p, h) => filesChanged(p.n, h),
    took: (p) => took(p.ms),
    runText: (p, h) => runText(p, h),
    tail: TAIL,
    reply: REPLY,
    note: (p, h) => noteLine(p, h),
  },
  files: {
    count: (p, h) => h.plural(p.n, { one: '# file', other: '# files' }),
  },
  local: {
    flowRun: {
      blockedResearch: 'Blocked something not approved during research.',
      recheckIncomplete: 'Couldn\'t finish the extra review of the other source items.',
      stageClosed: 'The stage changed, so this research was closed.',
      folderClosed: 'The reference folder changed, so this research was closed.',
      guideClosed: "The channel's bot instructions or reference links changed, so this research was closed.",
      conditionsClosed: 'The owner or the channel\'s work conditions changed, so this research was closed.',
      planFormat: 'The answer was in a different format. Check the to-dos.',
      missingSource: "Some materials couldn't be read.",
      notRegistered: 'Not registered yet.',
      ambiguousAsk: 'Several people have the same name or role. Choose who gets the question.',
      resultFormat: 'The answer was in a different format. Check the result to post to the channel.',
      noEvidence: "This is a verification stage, but there's no run evidence.",
      shownLatest: 'Showing the latest public version in the channel.',
      notPosted: 'Not posted yet.',
      answerChangedCompare: 'The answer you got changed.',
      autoJoined: "It's my turn, so my agent suggests to-dos in this channel.",
      autoLeft: "My agent no longer suggests to-dos in this channel.",
      questionGone: (p) => `The question "${p.title}" was waiting on can't be seen.`,
      questionUnanswered: (p) => `The to-do "${p.title}" got no answer to the question it was waiting on.`,
      advanceFailed: (p) => `Couldn't advance to the next stage. ${p.error}`,
      answerHeld: 'Answer the current hold condition, or if the resources changed, select [Re-check conditions].',
      kept: 'The materials and progress are the same, so the earlier decision was kept.',
      planLimit: (p, h) => `My agent suggests to-dos on its own up to ${h.plural(p.limit, { one: '# time', other: '# times' })} an hour. You can ask anytime.`,
      planFailed: (p) => `Couldn't decide the to-dos for the "${p.stage}" stage.`,
      advanceAsk: (p) => (p.unanswered
        ? `${p.judged ? `No to-dos are listed for the "${p.from}" stage of the "${p.room}" channel.` : `No to-dos are listed for the owner of the "${p.from}" stage in the "${p.room}" channel.`} Advance it to the "${p.to}" stage?`
        : p.reviewer
          ? `${p.reviewer}${Number(p.reviewers) > 1 ? ` and ${Number(p.reviewers) - 1} ${Number(p.reviewers) - 1 === 1 ? 'other is' : 'others are'}` : ' is'} reviewing the suggestions in the "${p.room}" channel. Advance it to the "${p.to}" stage?`
          : p.empty ? `Advance the "${p.room}" channel to the "${p.to}" stage with no to-dos?` : `Advance the "${p.room}" channel to the "${p.to}" stage?`),
      passed: (p) => `Your role has no to-dos in the "${p.stage}" stage.${p.why ? ` ${p.why}` : ''}`,
      dupDone: (p) => `Similar to finished to-dos: ${p.list}.`,
      dupOpen: (p) => `Similar to to-dos already posted: ${p.list}.`,
      joinAsk: (p) => `Should your agent suggest to-dos when your turn comes in the "${p.room}" channel?`,
      planSummary: (p, h) => {
        const items = Number(p.items) || 0;
        const questions = Number(p.questions) || 0;
        if (!items && !questions) return Number(p.held) > 0 ? `${h.plural(Number(p.held), { one: '# to-do is', other: '# to-dos are' })} on hold in the "${p.stage}" stage.` : 'No to-dos or questions to suggest right now.';
        const parts = [items ? h.plural(items, { one: '# to-do', other: '# to-dos' }) : '', questions ? h.plural(questions, { one: '# question', other: '# questions' }) : ''].filter(Boolean).join(' and ');
        return `Suggested ${parts} for the "${p.stage}" stage.\n${p.lines || ''}`.trim();
      },
      researchStopped: 'Stopped researching the materials.',
      briefFormat: "Couldn't read the agent's answer, so no to-dos were suggested. Select [Try again].",
      retryStopped: (p) => `Someone else changed the to-do "${p.title}", so automatic retries stopped.`,
      workStopped: 'Stopped working on the to-do.',
      ownerBusy: 'The owner is working, so the stage wasn\'t advanced.',
      serverPost: 'The server needs an update to post this.',
      accountOrChannel: 'The account or channel changed.',
      baseDocFailed: "Couldn't go through the bot instructions and links, so no to-dos were suggested. Select [Try again].",
      baseDocBlocked: "Couldn't suggest to-dos. {reason} Select another work area platform or check its settings.",
      baseDocBlockedWhy: "This work area platform can't do this stage's work right now.",
      doneCantHand: 'Some to-dos are done, so you can\'t hand them over. Mark the remaining to-dos \'Skipped\'.',
      onlyMine: 'Only to-dos you own can be worked on in the work area.',
      noOwnerToTake: 'There\'s no owner to take over from.',
      changedByOther: 'Someone else changed this to-do.',
      ownerNotHere: 'Can\'t find the owner in this channel.',
      ownerStarted: 'The owner already started, so you can\'t take it over.',
      badFormat: 'The answer was in a different format, so it couldn\'t tell whether there are to-dos.',
      answerRequired: 'Enter an answer.',
      waitChanged: 'The wait condition changed.',
      addRequired: 'Enter the instructions to add.',
      notesFull: 'Too many added instructions are waiting. Try again after the earlier ones are done.',
      waitingMessages: 'Waiting for messages. They\'ll appear when another member comes online.',
      unchecked: 'Unchecked material or questions remain.',
      guideChanged: 'Bot instructions, reference links or owners changed, so this suggestion was closed.',
      unverified: 'The agent\'s suggested to-dos couldn\'t be found in the source, so they were all removed.',
      onlySplitReturn: 'You can only send back to-dos split to you.',
      approveSplit: 'Approve the split request first.',
      pickSplit: 'Select who to split with again.',
      editRequired: 'Enter what to change.',
      approvalUnknown: 'Couldn\'t check the approval result.',
      onlyWithdraw: 'You can only withdraw your split requests that aren\'t approved yet.',
      cantOpenYet: "The channel can't be opened yet.",
      emptyPost: 'There\'s nothing to post.',
      noQuestionDiscard: "There's no question to post.",
      noQuestion: 'There\'s no question to post.',
      noTodoReject: 'There are no to-dos to post.',
      answerOrDiscard: 'Write an answer to continue this result, or discard it.',
      channelGone: 'This channel can\'t be opened anymore.',
      tooManyQuestions: 'Too many questions were posted for this to-do, so no more were posted.',
      alreadyDone: (p) => (p.title ? `The to-do "${p.title}" is already done.` : 'This to-do is already done.'),
      duplicate: 'Some to-dos are already added.',
      startedNoReturn: 'A to-do that\'s already started can\'t be sent back.',
      alreadyHandling: 'It\'s already being handled.',
      resultHandled: 'This result was already handled.',
      handledPublic: 'Can\'t open the public post of a result that was already handled.',
      suggestionHandled: 'This suggestion was already handled.',
      todoHandled: 'This to-do was already handled.',
      staleBrief: 'This summary was already handled or is out of date.',
      notStopped: "The work in the work area didn't stop.",
      serverSuggest: 'The server needs an update to add suggestions.',
      sourceMissing: "Couldn't find the source the suggestion is based on.",
      answerTooLong: 'Enter an answer to the condition in 4,000 characters or fewer.',
      noStage: 'Can\'t find the current stage.',
      stageChanged: 'The stage changed, so this suggestion was closed.',
      folderChanged: 'The reference folder changed, so this suggestion was closed.',
      membershipChanged: 'Your channel membership changed.',
      checkLatest: 'Check the latest answer, then approve.',
      mismatch: "The decision and the suggestion list don't match, so the work can't be confirmed.",
      titleRequired: 'Enter a to-do title.',
      todoRequired: 'Enter a to-do.',
      todoNotFound: 'Can\'t find the to-do.',
      todoGone: 'The to-do is gone or isn\'t yours.',
      pendingResult: "There's a result to check.",
      // Notes in the to-do suggestion review (flowRunner.mjs). Titles are shortened; titles lists the ones left out
      recipientUnknown: (p) => `Couldn't tell from the sources who in another stage should get "${p.question}". Choose a recipient.`,
      ownerUnknown: (p) => `Couldn't find the owner '${p.owner}' for "${p.title}", so it was left out of the suggestion.`,
      alreadyListed: (p) => `"${p.title}" is already listed for the same owner with the same done criteria.`,
      trimmed: (p, h) => `There were too many to-dos, so only ${h.plural(p.max, { one: 'the first one was', other: 'the first # were' })} kept: ${[].concat(p.titles ?? []).map((x) => `"${x}"`).join(', ')}.`,
      // The second column of a held line ("what | who or what it waits for")
      heldDecision: 'The owner needs to decide.',
      heldEnv: 'Needs the owner to connect a work environment or provide run results.',
      heldUnread: 'The source needs checking.',
      // Rows in the workspace log (research and planning turns, turns I asked for, result review)
      briefTask: (p) => `Going through the '${p.stage}' stage's sources (bot instructions, links, folders)`,
      planTask: (p) => `Organizing to-dos for the '${p.stage}' stage`,
      rowExtra: (p) => `Added instructions to the to-do "${p.title}". Please continue.`,
      rowAnswered: (p) => `An answer came in for the to-do "${p.title}". Please continue.`,
      rowStart: (p) => `Please work on the to-do "${p.title}".`,
      askSelf: (p) => `The to-do "${p.title}" is blocked and needs my answer.`,
      askSelfConsult: (p) => `"${p.title}" needs my decision.`,
      blockedNoAsker: (p) => `The to-do "${p.title}" is blocked, but no one could be found to ask.`,
      selfLater: (p) => `Questions for me will be asked again after the others answer: ${p.text}`,
      blockedAsk: (p) => `The to-do "${p.title}" is blocked, so I'll ask ${[].concat(p.names ?? []).join(', ')}.`,
      done: (p) => `Finished the to-do "${p.title}".`,
      answerKept: (p) => `The answer for "${p.title}" is saved.`,
      busyHere: 'Your agent is busy with something else in this channel.',
      askPostFailedTo: (p) => `Couldn't post the question to ${p.name}. ${p.error}`,
      // Heading for run evidence added to the end of the handoff (the next owner and their AI see it)
      proofHead: 'Run evidence:',
    },
    solo: {
      inUse: (p) => `It's in use in the work area of ${placeOf(p)}.`,
      inUseOpenThere: (p) => `It's in use in the work area of ${placeOf(p)}.`,
      inUseContinueThere: (p) => `It's in use in the work area of ${placeOf(p)}.`,
      wsPlatformOnly: (p) => `${roomKind(p.room) ? `The work area of ${here(p.room)}` : 'This work area'} can only continue ${p.ai} tasks.`,
      otherRow: 'This task is in use on another row in Agents.',
      otherRowSendLater: 'This task is in use on another row in Agents.',
      agentNotOnMac: (p) => `${p.name} can't be used on this Mac.`,
      cantRunNow: (p) => `${p.name} can't run on this Mac, so it can't be used right now.`,
      cantRunWork: (p) => `${p.name} can't run on this Mac, so the agent can't work.`,
      codexOnly: (p) => `The /${p.op} command only works in Codex.`,
      whyBusy: 'The agent is working.',
      whyElsewhere: 'It\'s open in another app (the Claude app or Claude Code).',
      whyLocked: 'It can\'t be continued in this folder.',
      openInClaudeCode: 'It\'s also open in Claude Code. Continue on your Mac.',
      sendOnMacFirst: 'Send from your Mac first to use this folder.',
      cantImportAgent: 'This agent can\'t be imported.',
      importNotFound: "Couldn't find the task to import.",
      accountChangedRequest: 'The account changed, so the request was cancelled.',
      accountChangedPin: 'The account changed, so pinning the task was cancelled.',
      badPin: 'The pin state isn\'t valid.',
      openElsewhere: 'Close it in the other app to continue.',
      nothingToUndo: 'There are no changes to undo.',
      signInChanged: 'Your sign-in changed.',
      signInFirst: 'Sign in first.',
      newNotSent: 'A new task you haven\'t sent yet can\'t be continued.',
      agentViewBusy: 'This task is being worked on in Agents.',
      busyTapAgain: 'The agent is working.',
      busyTryAgain: 'The agent is working.',
      busyBranch: 'The agent is working. Duplicate it when it finishes.',
      requestFailed: "Couldn't handle the request.",
      noBranch: 'This agent doesn\'t support duplicating tasks.',
      connectToUse: 'Connect this agent first.',
      connectToStart: 'Connect this agent, then start the task.',
      connectToOpen: 'Connect this agent, then open the task.',
      sendOnceToOpen: 'Send something in this task once, then you can open it.',
      openAsOtherRow: 'This task is open as another row in the list.',
      archiving: 'This task is being archived or deleted.',
      notContinued: 'This task wasn\'t continued.',
      wrongAgentCommand: 'This command doesn\'t match this task\'s agent.',
      folderNotOnMac: 'Couldn\'t find this task\'s folder on this Mac.',
      folderNotUsed: 'The agent wasn\'t used in this folder.',
      badTaskId: 'The task ID isn\'t valid.',
      nameRequired: 'Enter a task name.',
      pinFailed: 'Couldn\'t pin the task.',
      cleaningUp: 'Tasks are being cleaned up.',
      copiedFrom: 'Delete the duplicated task first.',
      notFoundSelect: "Couldn't find the task.",
      notFoundRefresh: "Couldn't find the task.",
      notFoundNew: "Couldn't find the task.",
      nothingToClean: 'There are no tasks to clean up.',
      badPlatform: 'The platform name isn\'t valid.',
      sendOnceToBranch: 'Send something once, then you can duplicate it.',
      homeNoSecrets: 'Tasks in the home folder don\'t open files in sign-in or app data folders.',
      homeConfirmOpen: 'Select Continue in the confirmation window to open a task in the home folder.',
      homeConfirmContinue: 'Select Continue in the confirmation window to continue a task in the home folder.',
      homeNotContinued: 'The task in the home folder wasn\'t continued.',
      // Dialogs and notices (built when soloRunner uses them)
      homeAsk: 'Use agents in your whole home folder?',
      narrowed: 'This task used full access, so it continues as read-only and asks every time.',
      deleteAsk: (p, h) => `${p.name ? `Delete "${p.name}"?` : p.count === 1 ? 'Delete this task?' : `Delete ${h.plural(p.count, { one: '# task', other: '# tasks' })}?`} This can't be undone.`,
      continueHere: "Continue this task here? It's also open in Claude Code.",
      // warn: '' fine | 'disk' whole disk | 'home' a broad home folder (dir) | 'other'
      folderAsk: (p) => `${p.terminal ? `Open a terminal in "${p.name}"?` : `Use agents in "${p.name}"?`}${p.warn === 'disk' ? ' This is an entire disk.' : p.warn === 'home' ? ` This is all of ~/${p.dir}.` : ''}`,
      // here: "this folder" instead of "this task's folder" (when creating a new task)
      folderUnknown: (p) => (p.here ? "Can't tell which folder this is." : "Can't tell which folder this task uses."),
      folderGone: (p) => (p.here ? "Can't find this folder (it was moved or deleted)." : "Can't find this task's folder (it was moved or deleted)."),
      folderBlocked: (p) => `Agents can't be used in ${p.here ? 'this folder' : "this task's folder"}. ${p.reason}`,
    },
    orch: {
      // This Mac isn't ready to work (code, name, room: main.notReady). The sentence that follows the reason
      notReadyCheck: (p) => `${whyText(p)} Check it in the work area.`,
      notReadyResearch: (p) => `${whyText(p)} ${p.again ? "It can't be researched again." : "It can't be researched."}`,
      notReadyWsUse: (p) => `${whyText(p)} The work area can't be used right now.`,
      notReadySummary: (p) => `${whyText(p)} It can't be summarized right now.`,
      tool: {
        handoff: 'Send to work area',
        flowTask: 'Stage to-do',
        shareAnswer: (p) => `Share answer in the ${kindOf(p.room)}`,
      },
      joinToOpen: (p) => `Join the ${kindOf(p.room)} to open the work area.`,
      handoffMembership: (p) => `Your ${kindOf(p.room)} membership changed, so it wasn't sent.`,
      botOff: (p) => `The bot is off in ${here(p.room)}.`,
      agentOff: 'There\'s no work area platform. Select one in Settings under Default work area platform.',
      adoptNoWs: 'Open the work area first, then you can bring in an agent task.',
      adoptOtherFolder: 'This task is from a different folder than this work area.',
      adopted: (p) => `Continuing the ${p.name ? `'${p.name}' ` : ''}task from Agents in the work area of ${here(p.room)}.`,
      newSession: 'Started a new task.',
      folderNewTask: 'The reference folder changed, so the next request starts a new task.',
      flowPlatform: "Changed this channel's bot platform so agents can suggest to-dos ({name}).",
      refereeBotOff: (p) => `The bot is off in ${here(p.room)}, so it can't referee.`,
      botCallStopped: 'Stopped the bot call.',
      // Who asked, for question research (the research prompt and the approval window). bot means their bot asked
      asker: (p) => `${p.alias || `${p.name}${p.bot ? "'s bot" : ''}`}${p.role ? ` (${p.role})` : ''}`,
      mentionReason: (p) => `Question from ${p.name || 'a member'} · ${p.question}`,
      secretWithheld: (p) => `The ${WHAT[p.what] || p.what} has something that looks like a secret (${p.kinds}) that couldn't all be hidden, so it isn't shown.`,
      secretHidden: (p) => `Hid something that looks like a secret (${p.kinds}) in the ${WHAT[p.what] || p.what}.`,
      askNoIsolation: 'This Mac can\'t run it safely, so it isn\'t used for asking AI.',
      askNeedsCheck: (p) => `${p.name} needs a safety check.`,
      decided: (p) => `${p.name} decided on "${p.title}": ${p.replied ? 'the reply is the decision' : p.outcome === 'chosen' ? (p.label ? `chose option ${p.label}` : 'chose one option') : OUTCOME[p.kind]?.[p.outcome] || ''}.${p.note ? ` Note: ${p.note}` : ''}`,
      stuck: 'It didn\'t stop after the stop signal, so it was cleaned up.',
      stopped: 'Stopped.',
      timedOut: (p, h) => `Stopped because it took more than ${p.ms >= 3600000 && p.ms % 3600000 === 0 ? h.plural(p.ms / 3600000, { one: '# hour', other: '# hours' }) : h.plural(Math.round(p.ms / 60000), { one: '# minute', other: '# minutes' })}.`,
      quitStopped: 'Stopped the task while quitting the app.',
      taskStopped: 'Stopped the task.',
      consentOff: 'Stopped because you revoked sending data to this agent.',
      taskFailed: 'Couldn\'t finish the task. {msg}',
      codexOnly: (p) => `The /${p.op} command is only for Codex.`,
      gateCard: 'This turn includes someone else\'s message. It runs only after the confirmation card.',
      gateStart: "This turn includes someone else's message. Select [Start] again to confirm.",
      agentUnavailable: (p) => `${p.name} can\'t be used on this Mac.`,
      attachFailed: 'Couldn\'t prepare the attachment.',
      attachment: 'attachment',
      unreadAttach: (p, h) => `${h.plural(p.n, { one: '# attachment wasn\'t', other: '# attachments weren\'t' })} checked (${p.names}${p.more ? ' and more' : ''}).`,
      questionTask: (p) => `Question from ${p.alias || (p.bot ? `${p.name}'s bot` : p.name)}${p.role ? ` (${p.role})` : ''} · ${p.title}`,
      partial: 'The project research only partly finished.',
      secretReview: (p) => `Hid something that looks like a secret (${p.kinds}) in the answer.`,
      blockedSecret: 'Blocked reading a file with secrets during research.',
      blockedOther: 'Blocked something not approved during research.',
      missingLinks: (p, h) => `Couldn't check the content of ${h.plural(p.n, { one: '# reference link', other: '# reference links' })} named in the question.`,
      badFormat: 'The answer is in a different format. Check the part to share.',
      sensitive: (p) => `Part of it looks like a secret: ${p.kind}${p.hint ? ` — ${p.hint}` : ''}. If it isn't a secret, post it as is.`,
      recheckBeforePost: 'The current question is checked again before posting.',
      postFailed: (p) => `Couldn't post to the ${kindOf(p.room)} (${p.error}).`,
      postedBeforeDelete: (p) => `This answer was posted to the ${kindOf(p.room)} before the question was deleted.`,
      changedQuestion: "The question was edited, so the answer researched under the earlier version wasn't posted.",
      unknownBasis: "The question was edited and it's unclear which version this draft was based on.",
      questionDeleted: 'The original question was deleted, so the review ended.',
      reresearchEdited: 'Asked to research the edited question again.',
      answerChanged: (p) => `The ${kindOf(p.room)} or account changed, so handling the answer stopped.`,
      serverForResult: 'Checking the send result needs a server update.',
      alreadyPosted: (p) => `This answer was already posted to the ${kindOf(p.room)}.`,
      shownAsPosted: (p) => `Shown as what was posted to the ${kindOf(p.room)} first.`,
      postToChannelFailed: 'Couldn\'t post to the channel.',
      sideCantStart: (p) => `Can't start a side question in ${here(p.room)}.`,
      sideRoomChanged: (p) => `The ${kindOf(p.room)} or account changed, so the side question stopped.`,
      summaryAsk: (p, h) => `Summarize what I missed (${h.plural(p.n, { one: '# unread message', other: '# unread messages' })})`,
      polishStopped: 'Stopped polishing the text.',
      polishFailed: "Couldn't polish the text.",
      requestDropped: 'Stopped the requested work.',
      noWorkspace: (p) => `There's no work area in ${here(p.room)}.`,
      agentBusy: 'This task is being worked on in Agents.',
      isolationFailed: (p) => `${p.owner ? 'My bot' : `The bot ${p.caller || 'a member'} called`} couldn't start a safe run. Check Settings › Bot › Safety check.`,
      limitSkipped: (p, h) => `${p.asker ? `${p.asker} sent` : 'My agent got'} more than ${h.plural(p.n, { one: '# question', other: '# questions' })} in an hour, so this question wasn't researched.`,
      limitPaused: (p, h) => `${p.asker ? `${p.asker} sent` : 'My agent got'} more than ${h.plural(p.n, { one: '# question', other: '# questions' })} in an hour, so research is paused for now.`,
      bgEdited: (p, h) => `A background task changed ${h.plural(p.n, { one: '# file', other: '# files' })}.`,
      unknownPlatform: 'Unknown platform.',
      pickFolder: 'Choose a work area folder first.',
      folderMissing: "Couldn't find the folder.",
      signInFirst: 'Sign in first.',
      noHandoffEntry: 'Couldn\'t find the handed-off request to redo.',
      handoffDone: 'This request is already done.',
      noResumeEntry: 'Couldn\'t find the item to continue.',
      stillRunning: 'Still working on it.',
      noResult: 'Couldn\'t find the result to post.',
      nameNeeded: 'Enter a task name.',
      noSessionYet: 'You can rename it after you ask once.',
      noSessionToResume: 'Couldn\'t find the task to continue.',
      refereeSecret: 'The referee\'s answer had something that looks like a secret, so it wasn\'t posted.',
      refereeNoAgent: 'This agent can\'t be used on this Mac, so it can\'t referee.',
      emptyBotAnswer: 'The bot sent an empty answer.',
      noAgent: 'No agent is connected on this Mac.',
      answerSecret: 'The answer had something that looks like a secret, so it isn\'t shown.',
      claimedElsewhere: 'Another device is researching this question.',
      requestGone: 'This request already started or no longer exists.',
      requestSending: 'This request is being sent now.',
      answerExists: 'There is already a researched answer.',
      badMode: "This approval mode isn't supported. Update the app.",
      requestStopped: 'Request stopped.',
      platformChanged: "The platform changed, so the command wasn't sent.",
      sessionInUse: 'This task is in use in Agents.',
      sessionManaging: 'This task is being tidied up in Agents.',
      foreignIsolated: 'Runs started by other people\'s messages only work as a safe run.',
      chatForeignTitle: 'Work area request that reads the channel guide or links',
      readNeedsCheck: 'To research with {name}, check it first in Settings › Bot › Safety check.',
      readBlocked: "{name} can use the internet without asking, so it isn't used for research.",
      backgroundBusy: 'Start again after the work area task finishes running in the background.',
      accountChanged: 'The account changed.',
      questionLocked: 'Can\'t open the question.',
      messageWaiting: 'Waiting for the message. It appears when another member comes online.',
      signInChanged: 'Your sign-in changed.',
      alreadyResearching: 'Already researching this question.',
      redraftExists: 'There is a re-researched answer.',
      answerAccountChanged: 'The account or channel changed, so handling the answer stopped.',
      answerQuestionGone: 'The original question was deleted, so the answer can\'t be posted.',
      shareUnknown: 'Can\'t check whether it was shared.',
      answerSources: 'Sources: {sources}',
      answerOtherWindow: 'Another window is handling this answer.',
      researchHandled: 'This research was already handled.',
      researching: 'Researching this question.',
      answerHandled: 'This answer was already handled.',
      postEmpty: 'Nothing to post.',
      badCommand: 'The command doesn\'t look right.',
      sendEmpty: 'Nothing to send.',
      commandNeeded: 'Enter a command to run.',
      cwdNeeded: 'Set a working folder first.',
      askNeeded: 'Enter what to ask.',
      connectAgent: 'Connect this agent on this Mac first.',
      sideOnlyCc: 'Side questions only work in Claude Code and Codex tasks.',
      sideChanged: 'The task or account changed, so the side question stopped.',
      sideStopped: 'Side question stopped.',
      sideClosed: 'Side question closed.',
      cantStop: 'Can\'t stop right now.',
      workAreaBusy: 'The work area is busy.',
      positionChanged: 'The task position changed before continuing.',
      pageFailed: 'Couldn\'t read the next page of the task history.',
      terminalUnknown: 'Can\'t tell whether a terminal is using this task.',
      sessionChanged: 'The task changed.',
      nothingToSummarize: 'No new messages to summarize.',
      summaryHeld: "Can't summarize because the people who wrote these messages haven't shared them with agents.",
      rewindPlatform: 'Doesn\'t match this task\'s platform, so it can\'t be rewound.',
      rewindNotCurrent: 'This message isn\'t from the task being continued, so it can\'t be rewound.',
      sessionTidying: 'This task is being tidied up.',
      rewindChanged: 'The account or task changed, so rewinding stopped.',
      rewindNotFound: 'Couldn\'t find this message in the task, so it can\'t be rewound.',
      rewindingNow: 'This task is being rewound.',
      rewindStuck: "Couldn't rewind because the current work didn't stop.",
      rewindUnchecked: "Couldn't check the running commands. Try again in a moment.",
      nothingToUndo: 'No changes to undo.',
      polishBusy: 'The work area is busy.',
      polishSignIn: 'Your sign-in changed, so polishing was cancelled.',
      polishSecret: 'The polished text had something that looks like a secret, so it wasn\'t used.',
      polishCancelled: 'Polishing was cancelled.',
      shareEmpty: 'Nothing to share.',
      sendFromCard: 'Send it from the review card.',
      taskRunning: 'The work area is doing this. Stop it first.',
      probeNoAgent: 'This agent can\'t be used on this Mac.',
      probeLimit: 'The test hit the Ask limit before it could finish.',
    },
    // One-line agent status notes (electron/ai/statusLine.mjs notice): limit is a limit-kind code, at is the reset time (ms)
    status: {
      retrying: 'Retrying',
      retryingN: (p, h) => `Retrying · attempt ${h.number(p.n)}`,
      compacting: 'Shortening the history',
      modelMetadata: (p) => `Couldn't find info for the model ${p.model}, so it's continuing with default info.`,
      configIgnored: (p, h) => `${h.plural(p.n, { one: '# unknown Codex setting', other: '# unknown Codex settings' })}${p.keys ? ` (${p.keys})` : ''} will be ignored.`,
      configDeprecated: (p) => `The Codex setting ${p.key} is no longer used.`,
      configWarning: (p) => `Codex settings warning: ${p.summary}`,
      rerouted: (p) => `Answering with ${p.to} instead of ${p.from || 'the chosen model'}.`,
      compactFailed: 'Couldn\'t shorten the history.',
      compactedAuto: 'The history got long, so the earlier part was summarized to shorten it.',
      compacted: 'Summarized the history to shorten it.',
      limitHit: (p, h) => `Reached the ${Object.hasOwn(LIMIT, p.limit) ? `${LIMIT[p.limit].toLowerCase()} ` : ''}usage limit.${resetAt(p, h) ? ` It resets ${resetAt(p, h)}.` : ''}`,
      limitWarn: (p, h) => `Used ${typeof p.pct === 'number' ? `${p.pct}% of` : 'almost all of'} the ${Object.hasOwn(LIMIT, p.limit) ? `${LIMIT[p.limit].toLowerCase()} ` : 'usage '}limit.${resetAt(p, h) ? ` It refills ${resetAt(p, h)}.` : ''}`,
    },
    flow: {
      held: {
        stopped: 'Stopped.',
        timeout: 'Stopped after taking more than 20 minutes.',
        fails: 'Couldn\'t finish it twice in a row.',
        questionGone: 'The question it was waiting for is gone.',
        askFailed: 'The agent of the person asked couldn\'t research the question.',
        hourLimit: 'Stopped after going over the hourly limit.',
        changed: 'Someone else changed this to-do.',
        researchLimit: 'Stopped at the research limit with partial results.',
        unconfirmedStatus: 'The agent did not confirm completion.',
        noAsker: 'Got stuck and couldn\'t find anyone to ask.',
        askPostFailed: 'Got stuck and couldn\'t post the question.',
        discarded: 'The result was discarded.',
      },
      retry: '"{title}": {why}',
      // Why a to-do suggestion can't be requested (flow.mjs planCheck why)
      planWhy: {
        not_feature: 'To-dos can only be suggested in feature development channels.',
        archived: 'This channel is archived.',
        no_stage: "Can't find the progress stages.",
        no_guide: 'Add bot instructions (plan) or links to this channel first.',
        not_member: 'Only members of this channel can use this.',
        not_assignee: 'Only the owner of the current stage can ask for to-do suggestions.',
        busy: 'The work area is working.',
        pending: 'There is already a suggestion to review.',
        other: "To-do suggestions can't be requested right now.",
      },
      notReadyPlan: (p) => `${whyText(p)} Your agent can't work. Check it in the work area.`,
      // Notes from checking suggested to-dos against the source, and why questions weren't posted (flow.mjs). Questions and lines are cut to one line
      ungrounded: (p) => `Left out "${p.title}" because its basis couldn't be found in the documents.`,
      docSwap: (p) => `Left out "${p.title}" because it turned the result the source asked for into writing a document.`,
      ownerConflict: (p) => `Left out "${p.title}" because different owners were suggested for it.`,
      credential: 'Left out a question asking for credentials in plain text.',
      askNone: (p) => `Couldn't find '${p.name}' in this channel, so the question wasn't posted. Question: ${p.text}`,
      askAmbiguous: (p) => `There's more than one '${p.name}' in this channel, so the question wasn't posted. Question: ${p.text}`,
      askMe: (p) => `The question was for me, so it wasn't posted. Question: ${p.text}`,
      askUnknown: (p) => `Couldn't tell who the question was for, so it wasn't posted: ${p.text}`,
      heldCredential: 'Check access | The person who manages credentials needs to confirm.',
    },
    svc: {
      home: {
        badBotId: "Couldn't find that bot.",
        signInFirst: 'Sign in to use this.',
        tidiedTooLong: 'The tidied memory is too long.',
        badRunId: "Couldn't find that run.",
        noFolder: 'There\'s no bot folder on this Mac.',
        noFolderRunFirst: 'There\'s no bot folder on this Mac. Run the bot on this Mac once, then you can edit it.',
        notLatest: 'Only the latest memory tidy-up can be undone.',
        reverted: 'This memory tidy-up was already undone.',
        noRevisionHere: 'There\'s no memory to restore on this Mac.',
        changedSince: 'The memory changed after it was tidied up. Undoing also removes what was added since.',
        changedMeanwhile: "The bot changed this while you were editing. Check the new text, then save again.",
        purposeTooLong: 'The purpose text is too long.',
        memoryTooLong: 'The memory text is too long.',
        noRevision: 'There\'s no memory to restore.',
        memoryHidden: 'The memory file can\'t be opened while the bot works on someone else\'s request. Open it after that\'s done.',
        memoryLocked: 'The bot\'s memory can\'t be opened right now. Try again in a moment.',
        noFile: 'That file doesn\'t exist yet. It\'s created the first time the bot works.',
      },
      roomTitle: '{name} · Service bot',
      where: {
        chat: 'Bot chat',
        manual: 'Run now',
        webhook: 'Webhook',
        schedule: 'Repeat',
        mention: 'Mention',
        email: 'Email',
        other: 'External',
        event: (p) => (p.event ? `${p.provider} event (${p.event})` : `${p.provider} event`),
      },
      who: {
        event: 'Started by {what}',
        asker: 'Called by {asker}',
        place: 'Called from {place}',
        webhook: 'Started by a webhook',
      },
      stopped: 'Stopped.',
      leaseLost: 'This Mac no longer holds the request.',
      notReady: 'Still getting ready. Please try again in a moment.',
      pcWorkReason: (p) => `${p.who || 'Started by a webhook'}: "${p.bot}" wants to work on this Mac${p.why ? ` · ${p.why}` : ''}`,
      pcWorkDetail: (p) => [p.plan, '', '**What the bot has written so far**', '', p.text || '(nothing)'].join('\n'),
      restored: '"{bot}" changed {files}, so it was put back.',
      soulKept: 'The personality and rules of "{bot}" changed. If you didn\'t change them, check them on the bot\'s home.',
      memoryChanged: '"{bot}" memory changed after it read outside text. Check it under "Needs your review" on the bot\'s home.',
      ownerCheckChanged: 'The settings of "{bot}" are different from what this Mac last confirmed. If you made the change, use these settings. You won\'t be asked again for the same settings. In safe mode, the bot only reads.',
      ownerCheckNew: 'This Mac hasn\'t confirmed the settings of "{bot}" yet. If these are the settings you saved, use them. You won\'t be asked again for the same settings. In safe mode, the bot only reads.',
      ownerCheckDetail: (p) => [
        p.permission && `Approval mode: ${p.permission}`,
        p.noConfirm && "Confirm before replying to others' calls: Off",
        p.platform && `Platform: ${p.platform}`,
        p.folder && `Folder: ${p.folder}`,
        p.repo && `Repository: ${p.repo}`,
        p.purpose && `Purpose: ${p.purpose}`,
        p.instructions && `Instructions:\n${p.instructions}`,
        p.trigger && `Trigger instructions:\n${p.trigger}`,
      ].filter(Boolean).join('\n\n'),
      resaveSettings: '"{bot}" ran in read-only safe mode because this Mac couldn\'t confirm its settings. Save the bot settings once more on your Mac.',
      resaveTrigger: '"{bot}" ran in read-only safe mode because this Mac couldn\'t confirm its trigger instructions. Save that trigger once more on your Mac.',
      unsignedAsk: '"{bot}" ran in safe mode because this Mac couldn\'t confirm the request came from your devices. Update Oh! About on your phone and Mac.',
      permissionWider: (p) => `The approval mode of "${p.bot}" was widened to "${p.to}" on another device. Until now this Mac used "${p.from}". Run with this permission? If you don't allow it, this run uses "${p.from}".`,
      suggested: (p, h) => `"${p.bot}" looked for things to do and left ${h.plural(p.n, { one: '# suggestion', other: '# suggestions' })}.`,
      upkeepRestored: 'Tidying up "{bot}" memory changed {files}, so it was put back.',
      moreFiles: (p, h) => h.plural(p.n, { one: '...and # more', other: '...and # more' }),
      gitConfig: 'The settings of "{repo}" changed while the bot was working.',
      gitConfigMine: 'Your git settings changed while the bot was working.',
      pushForeign: (p, h) => `A "${p.bot}" run started by someone else's message wants to push ${h.plural(p.n, { one: '# changed file', other: '# changed files' })} to the repository (branch ${p.branch}) and open a PR.`,
      pushCi: '"{bot}" changed CI, build script or repository settings files. Check before pushing to the repository.',
      pushCiFiles: (p) => `CI, build script or repository settings files changed: ${p.files}${p.more ? ' and more' : ''}. Pushing may run CI with the repository's secrets.`,
      pushOwn: (p, h) => `This also pushes ${h.plural(p.n, { one: '# commit', other: '# commits' })} "${p.bot}" didn't make.`,
      pushOwnUnsure: (p, h) => `This also pushes ${h.plural(p.n, { one: "# commit. Couldn't confirm who made it.", other: "# commits. Couldn't confirm who made them." })}`, // instead of pushOwn when some may be the bot's
      pushOwnUnseen: "Couldn't check every file those commits change. They may include CI or build scripts.",
      pushMoved: (p) => `Encrypted files were deleted, and new unencrypted files were added: ${p.files}${p.more ? ' and more' : ''}. Their contents will be readable once pushed.`,
      pushUnsure: (p) => `These files may have been committed without encryption: ${p.files}${p.more ? ' and more' : ''}. Their contents may be readable once pushed.`,
      pushUnfiltered: (p) => `Couldn't confirm that these files went through their git filter: ${p.files}${p.more ? ' and more' : ''}.`,
      pushBranchOnly: 'If not allowed, the changes are only committed to a branch on this Mac.',
      outboundAsk: (p) => `${p.what} contains ${problemNames(p.problems)}. Use it anyway?`,
      replyAsk: (p) => `The reply to ${p.where} contains ${problemNames(p.problems)}. Send it anyway?`,
      replyCheck: (p) => `Checking before sending the reply of a run ${p.mixed ? 'called in a thread with others\' messages' : 'started by someone else'} to ${p.where}. Make sure it doesn't include the bot's memory, instructions or contents of folders it reads (you can turn this off in rules or bot settings).`,
      that: {
        mail: 'that email',
        event: 'that event',
      },
      mailSendAsk: '"{bot}" wants to send a reply to {where}. If allowed, the draft just made is sent.',
    },
  },
};
