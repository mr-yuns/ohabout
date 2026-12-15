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
  tech: { approve: 'possible', conditional: 'possible with conditions', reject: 'not possible' },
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
  readLinks: 'Reading connections and repositories',
  pickSuggest: 'Looking around and selecting suggestions',
  tidyMemory: 'Tidying up memory',
  writeMemory: 'Saving the tidied memory',
  readMention: 'Reading the message that called the bot',
  readChat: 'Reading the earlier conversation',
  worktree: 'Creating a working folder (worktree)',
  allowed: 'Continuing with the owner\'s approval',
  resume: 'Continuing',
  safe: 'Looking around in safe mode',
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
  gmailSend: 'Send email (gmail_send)',
  prText: 'PR title and description',
  gmailDraft: 'Gmail reply draft',
  calNote: 'Calendar event note',
  permission: 'Confirm approval mode',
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
const failText = (code) => (typeof code === 'string' && Object.hasOwn(bots.fail, code) ? bots.fail[code] : bots.fail.run_error);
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
const WT = {
  // nProblem is the problem code (main.worktree.note.blocked*); old cards carry a Korean problem sentence instead, which every pack shows as it is
  blocked: (p) => (typeof p.nProblem === 'string' && /^blocked[A-Z]\w*$/.test(p.nProblem) && Object.hasOwn(main.worktree.note, p.nProblem) ? main.worktree.note[p.nProblem] : `${p.nProblem || 'Found a problem in the changes'}. Didn't commit or push.`),
  noRemote: (p) => `There's no remote (origin), so it was committed only to branch ${p.nBranch}.`,
  pushHeld: (p) => `The owner didn't allow push or PR, so it was committed only to branch ${p.nBranch}.`,
  pushFailed: (p) => `Couldn't push branch ${p.nBranch} (check the owner's git sign-in).`,
  notForge: (p) => `Pushed branch ${p.nBranch}. It's not a GitHub or GitLab repository, so no PR was made.`,
  noPrUrl: (p) => `Pushed branch ${p.nBranch}. Didn't get the ${p.nMr ? 'MR' : 'PR'} address.`,
  prFailed: (p) => `Pushed branch ${p.nBranch}. Couldn't make the ${p.nMr ? 'MR' : 'PR'} (${p.nMissing ? `couldn't find ${p.nMr ? 'glab' : 'gh'}` : 'check the owner\'s sign-in'}).`,
};
const wtNote = (p) => (typeof p.noteCode === 'string' && Object.hasOwn(WT, p.noteCode) ? WT[p.noteCode](p) : p.note);
const noteLine = (p, h) => [wtNote(p), replyLine(p, h)].filter(Boolean).join('\n');
const RESULT = {
  noLook: () => 'Nothing connected to look around, so the agent wasn\'t called.',
  suggested: (p, h) => h.plural(p.rN, { one: 'Left # suggestion.', other: 'Left # suggestions.' }),
  noSuggest: () => 'Nothing to suggest.',
  noMemory: () => 'There was no memory to tidy up.',
  sameMemory: () => 'Nothing to change.',
  tidied: () => 'Tidied up the memory.',
};
const TAIL = {
  acpSafe: '(Runs started by someone else\'s message don\'t continue on this Mac with an ACP agent. To allow this, switch the bot\'s platform to Claude or Codex.)',
  pcDenied: '(The bot\'s owner didn\'t allow the work on this Mac.)',
};
const resultText = (p, h) => (typeof p.result === 'string' && p.result.startsWith('@') && Object.hasOwn(RESULT, p.result.slice(1)) ? RESULT[p.result.slice(1)](p, h) : p.result == null ? '' : String(p.result));
const runText = (p, h) => (typeof p.tail === 'string' && Object.hasOwn(TAIL, p.tail) ? `${resultText(p, h)}\n\n${TAIL[p.tail]}`.trim() : resultText(p, h));
const here = (dm) => ({ dm: 'this direct message', channel: 'this channel' }[roomKind(dm)] || 'here');

export default {
  question: {
    limit: 'Too many questions, so {name}\'s agent is pausing research on {asker}\'s questions for now.',
    stopped: 'Research stopped. {name} will answer directly or research it again.',
    failed: 'Couldn\'t research the question. {name} will answer directly or research it again.',
    changed: 'The question was edited, so {name}\'s agent didn\'t post this research. The edited question can be researched again.',
    redraft: 'Asked to research the answer again.',
  },
  bot: {
    refereeOff: (p) => `Bot calls from others are off in ${here(p.dm)}, so I can't referee. Please ask someone else's bot.`,
    readBusy: 'Too many requests are waiting for {owner}\'s approval, so the files weren\'t read',
    readDenied: '{owner} didn\'t allow reading the files',
    // Why the sender's bot didn't take a channel bot agent macro (orchestrator answerMention). Shown in each viewer's language.
    macroGone: "This macro was deleted or turned off, so I didn't take it. Check Channel settings › Welcome message and macros.",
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
      failed: (p) => `❌ Couldn't run: ${failText(p.code)}`,
    },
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
      limited: 'Went over the hourly limit. Press again in a moment.',
      blockedResearch: 'Blocked something not approved during research. Check the suggestions.',
      recheckIncomplete: 'Couldn\'t finish the extra review of the other source items.',
      stageClosed: 'The stage changed, so this research was closed.',
      folderClosed: 'The reference folder changed, so this research was closed.',
      guideClosed: "The channel's bot instructions or reference links changed, so this research was closed.",
      conditionsClosed: 'The owner or the channel\'s work conditions changed, so this research was closed.',
      planFormat: 'The answer was in a different format. Check the to-dos.',
      missingSource: 'Some materials couldn\'t be read. Review the suggestions within the documents that were checked.',
      notRegistered: 'Not registered yet. Review it, then approve again.',
      ambiguousAsk: 'Several people have the same name or role. Choose who gets the question.',
      resultFormat: 'The answer was in a different format. Check the result to post to the channel.',
      noEvidence: 'This is a verification stage, but there\'s no run evidence. Check the result.',
      shownLatest: 'Showing the latest public version in the channel.',
      notPosted: 'Not posted yet. Check it and approve again.',
      answerChangedCompare: 'The answer you got changed. Compare the latest answer with the result.',
      autoJoined: "It's my turn, so my agent joins this channel's flow. To-dos, results and moving stages on need my approval. To stop, turn off auto progress in Progress stages.",
      questionGone: (p) => `The question "${p.title}" was waiting on can't be seen. Check it, then start again.`,
      questionUnanswered: (p) => `The to-do "${p.title}" got no answer to the question it was waiting on. Ask directly.`,
      advanceFailed: (p) => `Couldn't move to the next stage. ${p.error}`,
      answerHeld: 'Answer the current hold condition, or if the resources changed, select [Re-check conditions].',
      kept: 'The materials and progress are the same, so the earlier decision was kept.',
      planLimit: (p) => `Went over the hourly limit (${p.limit}), so to-do suggestions stopped.`,
      workLimit: (p) => `Went over the hourly limit (${p.limit}), so to-dos stopped. Press [Start] to do them again.`,
      planFailed: (p) => `Couldn't decide the to-dos for the "${p.stage}" stage. Select [Retry].`,
      advanceAsk: (p) => (p.unanswered
        ? `${p.judged ? `No one has responded in the "${p.from}" stage of the "${p.room}" channel.` : `The person in charge of the "${p.from}" stage of the "${p.room}" channel hasn't responded.`} Move it to the "${p.to}" stage?`
        : p.reviewer
          ? `${p.reviewer}${Number(p.reviewers) > 1 ? ` and ${Number(p.reviewers) - 1} ${Number(p.reviewers) - 1 === 1 ? 'other is' : 'others are'}` : ' is'} reviewing the suggestions in the "${p.room}" channel. Move it to the "${p.to}" stage?`
          : p.empty ? `Move the "${p.room}" channel to the "${p.to}" stage with no to-dos?` : `Move the "${p.room}" channel to the "${p.to}" stage?`),
      passed: (p) => `Your role has no to-dos in the "${p.stage}" stage.${p.why ? ` ${p.why}` : ''}`,
      dupDone: (p) => `Similar to finished to-dos: ${p.list}.`,
      dupOpen: (p) => `Similar to to-dos already posted: ${p.list}.`,
      joinAsk: (p) => `Should your work area join the flow in the "${p.room}" channel too?`,
      planSummary: (p, h) => {
        const items = Number(p.items) || 0;
        const questions = Number(p.questions) || 0;
        if (!items && !questions) return Number(p.held) > 0 ? `${h.plural(Number(p.held), { one: '# to-do is', other: '# to-dos are' })} on hold in the "${p.stage}" stage.` : 'No to-dos or questions to suggest right now.';
        const parts = [items ? h.plural(items, { one: '# to-do', other: '# to-dos' }) : '', questions ? h.plural(questions, { one: '# question', other: '# questions' }) : ''].filter(Boolean).join(' and ');
        return `Suggested ${parts} for the "${p.stage}" stage.\n${p.lines || ''}`.trim();
      },
      researchStopped: 'Stopped researching the materials.',
      briefFormat: 'The base document answer was in a different format, so no to-dos were suggested. Press "Again".',
      retryStopped: (p) => `Someone else changed the to-do "${p.title}", so automatic retries stopped.`,
      workStopped: 'Stopped working on the to-do.',
      ownerBusy: 'The owner is working, so the stage wasn\'t advanced.',
      serverPost: 'The server needs an update to post this.',
      accountOrChannel: 'The account or channel changed.',
      baseDocFailed: 'Researching the base document failed, so no to-dos were suggested. Select [Retry].',
      baseDocBlocked: "Couldn't suggest to-dos. {reason} Select another work area platform for this flow, or edit that platform's setup and try again.",
      baseDocBlockedWhy: "This work area platform can't do this flow's work right now.",
      doneCantHand: 'Some to-dos are done, so you can\'t hand them over. Mark the remaining to-dos \'Skipped\'.',
      onlyMine: 'Only to-dos you own can be worked on in the work area.',
      noOwnerToTake: 'There\'s no owner to take over from.',
      changedByOther: 'Someone else changed this to-do. Check the latest state.',
      ownerNotHere: 'Can\'t find the owner in this channel.',
      ownerStarted: 'The owner already started, so you can\'t take it over.',
      badFormat: 'The answer was in a different format, so it couldn\'t tell whether there are to-dos.',
      answerRequired: 'Enter an answer.',
      waitChanged: 'The wait condition changed. Check the current condition.',
      addRequired: 'Enter the instructions to add.',
      waitingMessages: 'Waiting for messages. They\'ll appear when another member comes online or approves.',
      unchecked: 'Unchecked material or questions remain. Check them, then ask for suggestions again.',
      guideChanged: 'Bot instructions, reference links or owners changed, so this suggestion was closed.',
      unverified: 'The agent\'s suggested to-dos couldn\'t be found in the source, so they were all removed.',
      onlySplitReturn: 'You can only send back to-dos split to you.',
      approveSplit: 'Approve the split request first.',
      pickSplit: 'Select who to split with again.',
      editRequired: 'Enter what to change.',
      approvalUnknown: 'Couldn\'t check the approval result.',
      onlyWithdraw: 'You can only withdraw your split requests that aren\'t approved yet.',
      cantOpenYet: 'The channel can\'t be opened yet. Check again in a moment.',
      emptyPost: 'There\'s nothing to post.',
      noQuestionDiscard: 'There\'s no question to post. Discard it if you don\'t need it.',
      noQuestion: 'There\'s no question to post.',
      noTodoReject: 'There are no to-dos to post. Reject it if you don\'t need it.',
      answerOrDiscard: 'Write an answer to continue this result, or discard it.',
      channelGone: 'This channel can\'t be opened anymore.',
      tooManyQuestions: 'Too many questions were posted for this to-do, so no more were posted.',
      alreadyDone: 'This to-do is already done.',
      duplicate: 'Some to-dos are already added. Remove the duplicates and approve.',
      startedNoReturn: 'A to-do that\'s already started can\'t be sent back.',
      alreadyHandling: 'It\'s already being handled.',
      resultHandled: 'This result was already handled.',
      handledPublic: 'Can\'t open the public post of a result that was already handled.',
      suggestionHandled: 'This suggestion was already handled.',
      todoHandled: 'This to-do was already handled.',
      staleBrief: 'This summary was already handled or is out of date.',
      notStopped: 'The work in the work area didn\'t stop. Try again in a moment.',
      serverSuggest: 'The server needs an update to add suggestions.',
      sourceMissing: 'Couldn\'t find the source the suggestion is based on. Research again.',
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
      pendingResult: 'There\'s a result to check. Approve or discard it first.',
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
      briefTask: (p) => `Organizing the base document for the '${p.stage}' stage (reading links, guide and folders)`,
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
      answerKept: (p) => `The answer for "${p.title}" is saved. Tap [Start] to continue.`,
      busyHere: 'Your agent is busy with something else in this channel.',
      askPostFailedTo: (p) => `Couldn't post the question to ${p.name}. ${p.error}`,
      // Heading for run evidence added to the end of the handoff (the next owner and their AI see it)
      proofHead: 'Run evidence:',
    },
    solo: {
      inUse: (p) => `It's in use in the work area of ${placeOf(p)}.`,
      inUseOpenThere: (p) => `It's in use in the work area of ${placeOf(p)}. Open it there.`,
      inUseContinueThere: (p) => `It's in use in the work area of ${placeOf(p)}. Continue there.`,
      inUseNoPin: (p) => `It's in use in the work area of ${placeOf(p)}, so it can't be pinned in Agents.`,
      inUseRename: (p) => `It's in use in the work area of ${placeOf(p)}, so rename it there.`,
      wsPlatformOnly: (p) => `${roomKind(p.room) ? `The work area of ${here(p.room)}` : 'This work area'} uses ${p.ai}. Only ${p.ai} tasks can be continued.`,
      otherRow: 'This task is in use on another row in Agents.',
      otherRowSendLater: 'This task is in use on another row in Agents. Send again after it finishes.',
      agentNotOnMac: (p) => `${p.name} can't be used on this Mac.`,
      cantRunNow: (p) => `${p.name} can't run on this Mac, so it can't be used right now.`,
      cantRunWork: (p) => `${p.name} can't run on this Mac, so the agent can't work.`,
      codexOnly: (p) => `The /${p.op} command only works in Codex.`,
      whyBusy: 'The agent is working.',
      whyElsewhere: 'It\'s open in another app (the Claude app or Claude Code).',
      whyLocked: 'It can\'t be continued in this folder.',
      openInClaudeCode: 'It\'s also open in Claude Code. Continue on your Mac.',
      sendOnMacFirst: 'Send this task once on your Mac, then you can use it on your phone.',
      cantImportAgent: 'This agent can\'t be imported.',
      importNotFound: 'Couldn\'t find the task to import. Open the list again.',
      accountChangedRequest: 'The account changed, so the request was cancelled.',
      accountChangedPin: 'The account changed, so pinning the task was cancelled.',
      badPin: 'The pin state isn\'t valid.',
      openElsewhere: 'It\'s open in another app. Close it there, then continue.',
      nothingToUndo: 'There are no changes to undo.',
      signInChanged: 'Your sign-in changed.',
      signInFirst: 'Sign in first.',
      newNotSent: 'A new task you haven\'t sent yet can\'t be continued.',
      agentViewBusy: 'This task is being worked on in Agents. Try again when it finishes.',
      busyTapAgain: 'The agent is working. Try again when it finishes.',
      busyTryAgain: 'The agent is working. Try again when it finishes.',
      busyBranch: 'The agent is working. Branch it when it finishes.',
      requestFailed: 'Couldn\'t handle the request. Try again in a moment.',
      noBranch: 'This agent doesn\'t support branching tasks.',
      connectToUse: 'Connect this agent first.',
      connectToStart: 'Connect this agent, then start the task.',
      connectToOpen: 'Connect this agent, then open the task.',
      sendOnceToOpen: 'Send something in this task once, then you can open it.',
      openAsOtherRow: 'This task is open as another row in the list. Select it again from the list.',
      archiving: 'This task is being archived or deleted. Send again when that finishes.',
      notContinued: 'This task wasn\'t continued.',
      wrongAgentCommand: 'This command doesn\'t match this task\'s agent.',
      folderNotOnMac: 'Couldn\'t find this task\'s folder on this Mac.',
      folderNotUsed: 'The agent wasn\'t used in this folder.',
      badTaskId: 'The task ID isn\'t valid.',
      nameRequired: 'Enter a task name.',
      pinFailed: 'Couldn\'t pin the task.',
      cleaningUp: 'Tasks are being cleaned up. Try again when it finishes.',
      notFoundSelect: 'Couldn\'t find the task. Select it again from the list.',
      notFoundRefresh: 'Couldn\'t find the task. Refresh the list.',
      notFoundNew: 'Couldn\'t find the task. Create a new task again.',
      nothingToClean: 'There are no tasks to clean up.',
      badPlatform: 'The platform name isn\'t valid.',
      sendOnceToBranch: 'Send something once, then you can branch it.',
      homeNoSecrets: 'Tasks in the home folder don\'t open files in sign-in or app data folders.',
      homeConfirmOpen: 'Select Continue in the confirmation window to open a task in the home folder.',
      homeConfirmContinue: 'Select Continue in the confirmation window to continue a task in the home folder.',
      homeNotContinued: 'The task in the home folder wasn\'t continued.',
      // Dialogs and notices (built when soloRunner uses them)
      homeAsk: "Use agents in your whole home folder? Approval follows each agent's settings.",
      narrowed: 'This task used full access, so it continues as read-only and asks every time.',
      deleteAsk: (p, h) => `${p.count === 1 ? 'Delete this task?' : `Delete ${h.plural(p.count, { one: '# task', other: '# tasks' })}?`} This can't be undone.${p.busy <= 0 ? '' : p.count === 1 ? " It's working right now, so it will be stopped and deleted." : ` ${h.plural(p.busy, { one: '# is working, so it will be stopped and deleted.', other: '# are working, so they will be stopped and deleted.' })}`}`,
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
        flowTask: 'Flow task',
        botRun: 'Run bot',
        botRead: 'Read files',
        shareAnswer: (p) => `Share answer in the ${kindOf(p.room)}`,
      },
      joinToOpen: (p) => `Join the ${kindOf(p.room)} to open the work area.`,
      handoffMembership: (p) => `Your ${kindOf(p.room)} membership changed, so it wasn't sent.`,
      botOff: (p) => `The bot is off in ${here(p.room)}. Pick a platform from My bot in the message box.`,
      agentOff: 'There\'s no work area platform. Select one in Settings under Default work area platform.',
      adoptNoWs: 'Open the work area first, then you can bring in an agent task.',
      adoptBranch: 'A branch work area can\'t continue a task from another folder. Close the work area, then bring it in.',
      adoptOtherFolder: 'This task is from a different folder than this work area. Close the work area, then bring it in.',
      adopted: (p) => `Continuing the ${p.name ? `'${p.name}' ` : ''}task from Agents in the work area of ${here(p.room)}.${p.earlier ? ' Above is that task\'s earlier history.' : ''}`,
      newSession: 'Started a new task.',
      folderNewTask: 'The reference folder changed, so the next request starts a new task.',
      flowPlatform: (p) => `Flow is on in this channel, so its bot platform was set to the default platform (${p.name}). To change it, select the bot name at the top of the channel.`,
      refereeBotOff: (p) => `The bot is off in ${here(p.room)}, so it can't referee.`,
      botRunReason: (p) => `${p.caller} called the bot. ${p.platform} hasn't confirmed safe run on this Mac. If it runs, it runs in safe run.`,
      botCallStopped: 'Stopped the bot call.',
      botReadReason: (p) => `Request from ${p.caller}${p.why ? ` · ${p.why}` : ''}`,
      botReadAs: (p) => `${p.path} (requested as: ${p.name})`,
      // Who asked, for question research (the research prompt and the approval window). bot means their bot asked
      asker: (p) => `${p.name}${p.bot ? "'s bot" : ''}${p.role ? ` (${p.role})` : ''}`,
      mentionReason: (p) => `Question from ${p.name || 'a member'} · ${p.question}`,
      secretWithheld: (p) => `The ${WHAT[p.what] || p.what} has something that looks like a secret (${p.kinds}) that couldn't all be hidden, so it isn't shown. Make it again.`,
      secretHidden: (p) => `Hid something that looks like a secret (${p.kinds}) in the ${WHAT[p.what] || p.what}.`,
      askNoIsolation: 'This Mac can\'t run it safely, so it isn\'t used for asking AI.',
      askNeedsCheck: (p) => `${p.name} needs a safe run check.`,
      decided: (p) => `${p.name} decided on "${p.title}": ${p.outcome === 'chosen' ? (p.label ? `chose option ${p.label}` : 'chose one option') : OUTCOME[p.kind]?.[p.outcome] || ''}.${p.note ? ` Note: ${p.note}` : ''}`,
      stuck: 'It didn\'t stop after the stop signal, so it was cleaned up.',
      stopped: 'Stopped.',
      timedOut: (p, h) => `Stopped because it took more than ${p.ms >= 3600000 && p.ms % 3600000 === 0 ? h.plural(p.ms / 3600000, { one: '# hour', other: '# hours' }) : h.plural(Math.round(p.ms / 60000), { one: '# minute', other: '# minutes' })}.`,
      quitStopped: (p) => `Stopped the task while quitting the app.${p.undo ? ' You can undo the files changed until then below.' : ''}`,
      taskStopped: 'Stopped the task.',
      taskFailed: 'Couldn\'t finish the task. {msg}',
      codexOnly: (p) => `The /${p.op} command is only for Codex.`,
      gateCard: 'This turn includes someone else\'s message. It runs only after the confirmation card.',
      gateStart: "This turn includes someone else's message. Select [Start] again to confirm.",
      agentUnavailable: (p) => `${p.name} can\'t be used on this Mac.`,
      attachFailed: 'Couldn\'t prepare the attachment.',
      attachment: 'attachment',
      unreadAttach: (p, h) => `${h.plural(p.n, { one: '# attachment wasn\'t', other: '# attachments weren\'t' })} checked (${p.names}${p.more ? ' and more' : ''}). Check the answer.`,
      questionTask: (p) => `Question from ${p.bot ? `${p.name}'s bot` : p.name}${p.role ? ` (${p.role})` : ''} · ${p.title}`,
      partial: 'The project research only partly finished. Review what was checked.',
      secretReview: (p) => `Hid something that looks like a secret (${p.kinds}) in the answer. Check it, then post.`,
      blockedSecret: 'Blocked reading a file with secrets during research. Check the answer.',
      blockedOther: 'Blocked something not approved during research. Check the answer.',
      missingLinks: (p, h) => `Couldn't check the content of ${h.plural(p.n, { one: '# reference link', other: '# reference links' })} named in the question. Check what the answer is based on.`,
      badFormat: 'The answer is in a different format. Check the part to share.',
      sensitive: (p) => `Part of it looks like a secret: ${p.kind}${p.hint ? ` — ${p.hint}` : ''}. If it isn't a secret, post it as is.`,
      recheckBeforePost: 'The current question is checked again before posting.',
      postFailed: (p) => `Couldn't post to the ${kindOf(p.room)} (${p.error}). Check the connection and post again.`,
      postedBeforeDelete: (p) => `This answer was posted to the ${kindOf(p.room)} before the question was deleted.`,
      changedQuestion: 'The question was edited, so the answer researched under the earlier version wasn\'t posted. Research the edited question again.',
      unknownBasis: 'The question was edited and it\'s unclear which version this draft was based on. Research the current question again.',
      questionDeleted: 'The original question was deleted, so the review ended.',
      reresearchEdited: 'Asked to research the edited question again.',
      answerChanged: (p) => `The ${kindOf(p.room)} or account changed, so handling the answer stopped.`,
      serverForResult: (p) => `Checking the send result needs a server update. Check the answer in the ${kindOf(p.room)}.`,
      alreadyPosted: (p) => `This answer was already posted to the ${kindOf(p.room)}.`,
      shownAsPosted: (p) => `Shown as what was posted to the ${kindOf(p.room)} first.`,
      postToChannelFailed: 'Couldn\'t post to the channel.',
      sideCantStart: (p) => `Can't start a side question in ${here(p.room)}.`,
      sideRoomChanged: (p) => `The ${kindOf(p.room)} or account changed, so the side question stopped.`,
      summaryAsk: (p, h) => `Summarize what I missed (${h.plural(p.n, { one: '# unread message', other: '# unread messages' })})`,
      polishStopped: 'Stopped polishing the text.',
      polishFailed: 'Couldn\'t polish the text. Try again in a moment.',
      requestDropped: 'Stopped the requested work.',
      noWorkspace: (p) => `There's no work area in ${here(p.room)}. Select [Open work area] in the work area panel.`,
      agentBusy: 'This task is being worked on in Agents. Try again when it finishes.',
      isolationFailed: (p) => `${p.owner ? 'My bot' : `The bot ${p.caller || 'a member'} called`} couldn't start a safe run. Check Settings › Bot › Safe run status.`,
      limitSkipped: (p, h) => `${p.asker ? `${p.asker} sent` : 'My agent got'} more than ${h.plural(p.n, { one: '# question', other: '# questions' })} in an hour, so this question wasn't researched. Select 'Research again' if needed.`,
      limitPaused: (p, h) => `${p.asker ? `${p.asker} sent` : 'My agent got'} more than ${h.plural(p.n, { one: '# question', other: '# questions' })} in an hour, so research is paused for now. You can change the limit in Settings › Work area.`,
      bgEdited: (p, h) => `A background run changed ${h.plural(p.n, { one: '# file', other: '# files' })}.`,
      unknownPlatform: 'Unknown platform.',
      pickFolder: 'Choose a work area folder first.',
      folderMissing: 'Couldn\'t find the folder. Choose it again.',
      signInFirst: 'Sign in first.',
      noHandoffEntry: 'Couldn\'t find the handed-off request to redo.',
      handoffDone: 'This request is already done.',
      noResumeEntry: 'Couldn\'t find the item to continue.',
      stillRunning: 'Still working on it. Continue after it finishes.',
      noResult: 'Couldn\'t find the result to post.',
      nameNeeded: 'Enter a task name.',
      noSessionYet: 'No task yet. Ask once, then rename it.',
      noSessionToResume: 'Couldn\'t find the task to continue.',
      refereeSecret: 'The referee\'s answer had something that looks like a secret, so it wasn\'t posted.',
      refereeNoAgent: 'This agent can\'t be used on this Mac, so it can\'t referee.',
      emptyBotAnswer: 'The bot sent an empty answer.',
      agentUnavailable: 'This agent can\'t be used on this Mac.',
      noAgent: 'No agent is connected on this Mac.',
      answerSecret: 'The answer had something that looks like a secret, so it isn\'t shown.',
      claimedElsewhere: 'Another device is researching this question.',
      requestGone: 'This request already started or no longer exists.',
      requestSending: 'This request is being sent now.',
      answerExists: 'There is already a researched answer. Check it in the work area.',
      badMode: "This approval mode isn't supported. Update the app.",
      requestStopped: 'Request stopped.',
      platformChanged: 'The platform changed, so the command wasn\'t sent. Choose again.',
      sessionInUse: 'This task is in use in Agents. Send again after it finishes.',
      sessionManaging: 'This task is being tidied up in Agents. Send again after it finishes.',
      foreignIsolated: 'Runs started by other people\'s messages only work as a safe run.',
      chatForeignTitle: 'Work area request that reads the channel guide or links',
      readNeedsCheck: 'To research with {name}, check it first in Settings › Bot › Safe run status.',
      readBlocked: "{name} can use the internet without asking, so it isn't used for research.",
      backgroundBusy: 'Start again after the work area task finishes running in the background.',
      accountChanged: 'The account changed.',
      questionLocked: 'Can\'t open the question.',
      messageWaiting: 'Waiting for the message. It appears when another member comes online or approves.',
      signInChanged: 'Your sign-in changed.',
      alreadyResearching: 'Already researching this question.',
      redraftExists: 'There is a re-researched answer. Check it in the work area.',
      answerAccountChanged: 'The account or channel changed, so handling the answer stopped.',
      questionDeleted: 'The original question was deleted, so the answer can\'t be posted.',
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
      workAreaBusy: 'The work area is busy. Try again after it finishes.',
      positionChanged: 'The task position changed before continuing.',
      pageFailed: 'Couldn\'t read the next page of the task history.',
      terminalUnknown: 'Can\'t tell whether a terminal is using this task.',
      sessionChanged: 'The task changed.',
      nothingToSummarize: 'No new messages to summarize.',
      rewindPlatform: 'Doesn\'t match this task\'s platform, so it can\'t be rewound.',
      rewindNotCurrent: 'This message isn\'t from the task being continued, so it can\'t be rewound.',
      sessionTidying: 'This task is being tidied up. Try again after it finishes.',
      rewindChanged: 'The account or task changed, so rewinding stopped.',
      rewindNotFound: 'Couldn\'t find this message in the task, so it can\'t be rewound.',
      nothingToUndo: 'No changes to undo.',
      polishBusy: 'The work area is busy. Polish again after it finishes.',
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
      modelMetadata: (p) => `Couldn't find info for the model ${p.model}, so it's continuing with default info. Some features may not work as expected.`,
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
        changed: 'Someone else changed this to-do. Check the latest state.',
        researchLimit: 'Stopped at the research limit. Partial results are in the work area.',
        unconfirmedStatus: 'The agent did not confirm completion. Its partial result is in your work area.',
        noAsker: 'Got stuck and couldn\'t find anyone to ask.',
        askPostFailed: 'Got stuck and couldn\'t post the question.',
        discarded: 'The result was discarded.',
      },
      retry: '"{title}": {why} Select [Start] to try again.',
      // Why a to-do suggestion can't be requested (flow.mjs planCheck why)
      planWhy: {
        not_feature: 'To-dos can only be suggested in feature development channels.',
        archived: 'This channel is archived.',
        no_stage: "Can't find the progress stages.",
        no_guide: "This channel doesn't have bot instructions (plan) or links yet. Add them first.",
        not_member: 'Only members of this channel can use this.',
        not_assignee: 'Only the owner of the current stage can ask for to-do suggestions.',
        busy: "The work area is working. Try again when it's done.",
        pending: 'There is already a suggestion to review. Approve or decline it first.',
        other: "To-do suggestions can't be requested right now.",
      },
      notReadyPlan: (p) => `${whyText(p)} Your agent can't work. Check it in the work area.`,
      // Notes from checking suggested to-dos against the source, and why questions weren't posted (flow.mjs). Questions and lines are cut to one line
      ungrounded: (p) => `Left out "${p.title}" because its basis couldn't be found in the documents.`,
      docSwap: (p) => `Left out "${p.title}" because it turned the result the source asked for into writing a document.`,
      ownerConflict: (p) => `Left out "${p.title}" because different owners were suggested for it.`,
      credential: 'Left out a question asking for credentials in plain text. For work that needs access, the owner should check permissions first.',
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
        purposeTooLong: 'The purpose text is too long.',
        memoryTooLong: 'The memory text is too long.',
        noRevision: 'There\'s no memory to restore.',
      },
      roomTitle: '{name} · Service bot',
      where: {
        chat: 'Bot chat',
        manual: 'Run now',
        webhook: 'Webhook',
        schedule: 'Schedule',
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
      pcWorkReason: (p) => `${p.who || 'Started by a webhook'}: "${p.bot}" wants to work on this Mac${p.why ? ` · ${p.why}` : ''}. If allowed, it continues with permission up to auto-accepting edits.`,
      pcWorkDetail: (p) => [p.plan, '', '**What the bot has written so far**', '', p.text || '(nothing)'].join('\n'),
      restored: '"{bot}" changed {files}, so it was put back.',
      memoryChanged: '"{bot}" memory changed after a run someone else started. Check it in Settings › Memory.',
      resaveSettings: '"{bot}" ran in read-only safe mode because this Mac couldn\'t confirm its settings. Save the bot settings once more on your Mac.',
      unsignedAsk: '"{bot}" ran in safe mode because this Mac couldn\'t confirm the request came from your devices. Update Oh! About on your phone and Mac.',
      permissionWider: (p) => `The approval mode of "${p.bot}" was widened to "${p.to}" on another device. Until now this Mac used "${p.from}". Run with this permission? If you don't allow it, this run uses "${p.from}".`,
      suggested: (p, h) => `"${p.bot}" looked around and left ${h.plural(p.n, { one: '# suggestion', other: '# suggestions' })}. Check them on the bot home.`,
      upkeepRestored: 'Tidying up "{bot}" memory changed {files}, so it was put back.',
      moreFiles: (p, h) => h.plural(p.n, { one: '...and # more', other: '...and # more' }),
      pushForeign: (p, h) => `A "${p.bot}" run started by someone else's message wants to push ${h.plural(p.n, { one: '# changed file', other: '# changed files' })} to the repository (branch ${p.branch}) and open a PR.`,
      pushCi: '"{bot}" changed CI, build script or repository settings files. Check before pushing to the repository.',
      pushCiFiles: (p) => `CI, build script or repository settings files changed: ${p.files}${p.more ? ' and more' : ''}. Pushing may run CI with the repository's secrets.`,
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
