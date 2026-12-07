// Notes the app posts to a channel on someone's behalf (bot, flow and service bot cards), and the main process's
// messages shown only to the person on this Mac (notes.local.*).
// Functions here never loop or size anything by a numeric param (app/test/l10n.test.mjs).
import { roomKind } from '../../roomTerms.mjs';
import bots from './bots.mjs';

// Service bot card steps: '@name' (or '@name:a:b') is an app step, anything else is an agent's own progress text.
const STEP = {
  prepare: 'Getting ready',
  readLinks: 'Reading connections and repositories',
  pickSuggest: 'Looking around and picking suggestions',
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
};
const WAIT = {
  pcWork: 'Service bot work on this Mac',
  push: 'Push and create PR',
  reply: 'Send reply to the source',
  gmailSend: 'Send email (gmail_send)',
  prText: 'PR title and description',
  gmailDraft: 'Gmail reply draft',
  calNote: 'Calendar event note',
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
const at = (p) => p.where || (Object.hasOwn(SRC, p.src) ? SRC[p.src] : 'the source');
const REPLY = {
  sent: (p) => `Replied on ${at(p)}.`,
  held: (p) => `Didn't reply on ${at(p)} (${p.reason === '@secret' ? 'couldn\'t hide the secrets' : p.reason || ''}).`,
  failed: (p) => `Couldn't reply on ${at(p)}. Tap [Send again] on the bot screen.`,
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
  googleError: (p) => `Couldn't reply on ${at(p)} (${p.error || 'Google error'}).`,
};
const replyLine = (p) => (typeof p.reply === 'string' && Object.hasOwn(REPLY, p.reply) ? REPLY[p.reply]({ where: p.rWhere, src: p.rSrc, reason: p.rReason, error: p.rError, sendOff: p.rSendOff }) : '');
const noteLine = (p) => [p.note, replyLine(p)].filter(Boolean).join('\n');
const here = (dm) => ({ dm: 'this direct message', channel: 'this channel' }[roomKind(dm)] || 'here');

export default {
  question: {
    limit: 'Too many questions, so {name}\'s bot is pausing research on {asker}\'s questions for now.',
    stopped: 'Research stopped. {name} will answer directly or research it again.',
    failed: 'Couldn\'t research the question. {name} will answer directly or research it again.',
    changed: 'The question was edited, so {name}\'s bot didn\'t post this research. The edited question can be researched again.',
    redraft: 'Asked to research the answer again.',
  },
  bot: {
    refereeOff: (p) => `Bot calls from others are off in ${here(p.dm)}, so I can't referee. Please ask someone else's bot.`,
    readBusy: 'Too many requests are waiting for {owner}\'s approval, so the files weren\'t read',
    readDenied: '{owner} didn\'t allow reading the files',
  },
  flow: {
    done: (p) => `Finished the to-do "${p.title}".\n\n${p.summary}${p.handoff ? `\n\n${HANDOFF_POINTER}` : ''}`.trim(),
    handoffPointer: HANDOFF_POINTER,
  },
  svc: {
    card: {
      running: (p) => [`⏳ Working · ${stepText(p.step) || STEP.prepare}`, ...[p.s1, p.s2, p.s3].map(stepText).filter(Boolean).map((s) => `· ${s}`)].join('\n'),
      needsOwner: (p) => `🟠 Waiting for the owner's approval${p.wait ? ` · ${waitText(p.wait)}` : ''}`,
      done: (p, h) => clip([p.result || 'Done.', noteLine(p) ? `(${noteLine(p)})` : '', chipLine(p, h) ? `— ${chipLine(p, h)}` : ''].filter(Boolean).join('\n\n')),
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
    acpSafe: '(Runs started by someone else\'s message don\'t continue on this Mac with an ACP agent. To do this on the PC, switch the bot\'s platform to Claude or Codex.)',
    pcDenied: '(The bot\'s owner didn\'t allow the work on this Mac.)',
    result: {
      noLook: 'Nothing connected to look around, so the agent wasn\'t called.',
      suggested: (p, h) => h.plural(p.n, { one: 'Left # suggestion.', other: 'Left # suggestions.' }),
      noSuggest: 'Nothing to suggest.',
      noMemory: 'There was no memory to tidy up.',
      sameMemory: 'Nothing to change.',
      tidied: 'Tidied up the memory.',
    },
    reply: REPLY,
    note: (p) => noteLine(p),
  },
  files: {
    count: (p, h) => h.plural(p.n, { one: '# file', other: '# files' }),
  },
  local: {
    orch: {
      agentBusy: 'This task is being worked on in the agent view. Try again when it finishes.',
      isolationFailed: (p) => `${p.owner ? 'My bot' : `The bot ${p.caller || 'a member'} called`} couldn't run in safe mode. Check Settings › Bots › Safe run.`,
      limitSkipped: (p, h) => `${p.asker ? `${p.asker} sent` : 'My bot got'} more than ${h.plural(p.n, { one: '# question', other: '# questions' })} in an hour, so this question wasn't researched. Tap 'Research again' if needed.`,
      limitPaused: (p, h) => `${p.asker ? `${p.asker} sent` : 'My bot got'} more than ${h.plural(p.n, { one: '# question', other: '# questions' })} in an hour, so research is paused for now. You can change the limit in Settings › Work area.`,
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
      badMode: 'Unknown run mode, so it didn\'t run.',
      requestStopped: 'Request stopped.',
      platformChanged: 'The platform changed, so the command wasn\'t sent. Choose again.',
      sessionInUse: 'This task is in use on the agent screen. Send again after it finishes.',
      sessionManaging: 'This task is being tidied up on the agent screen. Send again after it finishes.',
      foreignIsolated: 'Runs that handle other people\'s messages only run in safe mode.',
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
      answerOtherWindow: 'Another window is handling this answer.',
      researchHandled: 'This research was already handled.',
      researching: 'Researching this question.',
      answerHandled: 'This answer was already handled.',
      postEmpty: 'Nothing to post.',
      badCommand: 'The command doesn\'t look right.',
      sendEmpty: 'Nothing to send.',
      commandNeeded: 'Enter a command to run.',
      cwdNeeded: 'Set a work folder first.',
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
    },
    flow: {
      held: {
        stopped: 'Stopped.',
        timeout: 'Stopped after taking more than 20 minutes.',
        fails: 'Couldn\'t finish it twice in a row.',
        questionGone: 'The question it was waiting for is gone.',
        askFailed: 'The bot of the person asked couldn\'t research the question.',
        hourLimit: 'Stopped after going over the hourly limit.',
        changed: 'Someone else changed this to-do. Check the latest state.',
        researchLimit: 'Stopped at the research limit. Partial results are in the work area.',
        noAsker: 'Got stuck and couldn\'t find anyone to ask.',
        askPostFailed: 'Got stuck and couldn\'t post the question.',
        discarded: 'The result was discarded.',
      },
      retry: '"{title}": {why} Tap [Start] to try again.',
    },
    svc: {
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
      pcWorkReason: (p) => `${p.who ? `${p.who}: ` : ''}"${p.bot}" wants to work on this Mac${p.why ? ` · ${p.why}` : ''}. If allowed, it continues with permission up to auto-accepting edits.`,
      pcWorkDetail: (p) => [p.plan, '', '**What the bot has written so far**', '', p.text || '(nothing)'].join('\n'),
      restored: '"{bot}" changed {files}, so it was put back.',
      memoryChanged: '"{bot}" memory changed after a run someone else started. Check it in the Memory tab.',
      suggested: (p, h) => `"${p.bot}" looked around and left ${h.plural(p.n, { one: '# suggestion', other: '# suggestions' })}. Check them on the bot home.`,
      upkeepRestored: 'Tidying up "{bot}" memory changed {files}, so it was put back.',
      moreFiles: (p, h) => h.plural(p.n, { one: '...and # more', other: '...and # more' }),
      pushForeign: (p, h) => `A "${p.bot}" run started by someone else's message wants to push ${h.plural(p.n, { one: '# changed file', other: '# changed files' })} to the repository (branch ${p.branch}) and open a PR.`,
      pushCi: '"{bot}" changed CI, build script or repository settings files. Check before pushing to the repository.',
      pushCiFiles: (p) => `CI, build script or repository settings files changed: ${p.files}${p.more ? ' and more' : ''}. Pushing may run CI with the repository's secrets.`,
      pushBranchOnly: 'If not allowed, the changes are only committed to a branch on this Mac.',
      outboundAsk: '{what} contains {problems}. Use it anyway?',
      replyAsk: 'The reply to {where} contains {problems}. Send it anyway?',
      replyCheck: (p) => `Checking before sending the reply of a run ${p.mixed ? 'called in a thread with others\' messages' : 'started by someone else'} to ${p.where}. Make sure it doesn't include the bot's memory, instructions or contents of folders it reads (you can turn this off in rules or bot settings).`,
      that: {
        mail: 'that email',
        event: 'that event',
      },
      mailSendAsk: '"{bot}" wants to send a reply to {where}. If allowed, the draft just made is sent.',
    },
  },
};
