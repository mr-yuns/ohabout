// Cards that service bots and webhooks post to a channel (GitHub, GitLab, Jira, Slack, Gmail and Calendar notices).
// core/hookPresets/* builds the Korean text with koT and seals the same key and params as the message's l10n (core/l10n.mjs),
// so each viewer reads the card in their own language. Params are raw values (names, titles, URLs, numbers, codes, times in
// milliseconds); titles and bodies are the author's own words. Functions here never loop or size anything by a numeric param (app/test/l10n.test.mjs).

// Join lines: drop empty ones and trailing spaces (so an empty title leaves no "repo#1 " tail)
const lines = (...parts) => parts.filter(Boolean).map((s) => String(s).trimEnd()).join('\n');
const own = (table, code) => (Object.hasOwn(table, code) ? table[code] : String(code));
const after = (who) => (who ? ` · ${who}` : '');
// "Mona opened it" / "Opened it" when nobody is named
const say = (who, verb) => (who ? `${who} ${verb}` : `${verb.charAt(0).toUpperCase()}${verb.slice(1)}`);

const GH_PR = { opened: 'opened it', closed: 'closed it', merged: 'merged it', reopened: 'reopened it', review_requested: 'requested a review', ready_for_review: 'marked it ready for review' };
const GH_ISSUE = { opened: 'opened it', closed: 'closed it', reopened: 'reopened it', assigned: 'assigned it' };
const GL_MR = { open: 'opened it', close: 'closed it', merge: 'merged it', reopen: 'reopened it', approved: 'approved it' };
const GL_ISSUE = { open: 'opened it', close: 'closed it', reopen: 'reopened it' };

// Event names on the raw cards (same events as core/hookPresets GH_EVENT_LABEL, GL_EVENT_LABEL and JIRA_EVENT_LABEL)
const GH_EVENT = {
  'issue.opened': 'New issue', 'pr.opened': 'New PR', 'pr.ready': 'PR ready for review', 'issue.closed': 'Issue closed', 'pr.closed': 'PR closed', 'issue.assigned': 'Assigned',
  push: 'push', tag: 'Tag', release: 'Release', comment: 'Reply', 'review.approved': 'Review approved', 'review.changes_requested': 'Changes requested', 'review.commented': 'Review comment',
  'pr.review_requested': 'Review requested', 'label.added': 'Label added', 'ci.failed': 'CI failed', 'ci.passed': 'CI passed', 'workflow.completed': 'Workflow finished',
  'pr.conflict': 'Merge conflict', 'pr.merged': 'Merged', 'deploy.started': 'Deployment started', 'deploy.succeeded': 'Deployment succeeded', 'deploy.failed': 'Deployment failed', 'security.alert': 'Security alert',
};
const GL_EVENT = {
  'issue.opened': 'New issue', 'pr.opened': 'New MR', 'pr.ready': 'MR ready for review', 'issue.closed': 'Issue closed', 'pr.closed': 'MR closed', 'issue.assigned': 'Assigned',
  push: 'push', tag: 'Tag', release: 'Release', comment: 'Reply', 'review.approved': 'MR approved', 'review.changes_requested': 'Approval withdrawn', 'review.commented': 'Review comment',
  'pr.review_requested': 'Reviewer assigned', 'label.added': 'Label added', 'ci.failed': 'Pipeline failed', 'ci.passed': 'Pipeline passed', 'workflow.completed': 'Pipeline finished',
  'pr.conflict': 'Merge conflict', 'pr.merged': 'Merged', 'deploy.started': 'Deployment started', 'deploy.succeeded': 'Deployment succeeded', 'deploy.failed': 'Deployment failed', 'security.alert': 'Security job failed',
};
const JIRA_EVENT = { 'issue.opened': 'New issue', 'issue.updated': 'Issue updated', 'issue.transitioned': 'Status changed', 'issue.assigned': 'Assignee changed', comment: 'Reply', 'label.added': 'Label added' };
// Slack, Gmail and Calendar event names (same events as core/hookPresets SLACK_EVENT_LABEL, GMAIL_EVENT_LABEL and CALENDAR_EVENT_LABEL)
const SLACK_EVENT = { mention: 'Mention', dm: 'Direct message', thread: 'Thread reply', message: 'New channel message' };
const GMAIL_EVENT = { mail: 'New email' };
const CAL_EVENT = { soon: 'Starting soon', invite: 'New invitation' };

// What a card is about: a plain name (label), or a word plus a value (lk: tag, release, deploy, security; tail: the value after it)
const GH_LK = { tag: (p) => `${p.repo} tag ${p.tail}`, release: (p) => `${p.repo} release ${p.tail}`, deploy: (p) => `${p.repo} deployment ${p.tail}`, security: (p) => (p.tail === 'null' ? `${p.repo} security alert` : `${p.repo} security alert #${p.tail}`) };
const GL_LK = { tag: (p) => `${p.repo} tag ${p.tail}`, release: (p) => `${p.repo} release ${p.tail}`, deploy: (p) => `${p.repo} deployment ${p.tail}`, security: (p) => `${p.repo} security job ${p.tail}` };
const ghLabel = (p) => (Object.hasOwn(GH_LK, p.lk) ? GH_LK[p.lk](p) : p.label);
// Whether the label material (lk, repo, tail) is all there (hooks.extLabel)
const lkFull = (p) => typeof p.repo === 'string' && ['string', 'number'].includes(typeof p.tail);
const lkLabel = (p) => (typeof p.label === 'string' ? p.label : '');
const glLabel = (p) => (Object.hasOwn(GL_LK, p.lk) ? GL_LK[p.lk](p) : p.label);
const eventHead = (name, label, what, p) => `[${name}] ${label} ${what}${p.title ? ` · ${p.title}` : ''}${p.workflow ? ` · ${p.workflow}` : ''}${p.environment ? ` · ${p.environment}` : ''}${p.labelName ? ` · ${p.labelName}` : ''}${after(p.who)}`;
const raw = (head, url) => [head, url].filter(Boolean).join('\n');

// When an event starts, in the viewer's language and time zone (the zone name is shown). The Korean text uses the bot owner's Mac zone (p.tz).
// All-day events show the date; no time at all shows nothing.
const when = (p, h) => {
  const ms = Number(p.ms);
  if (!(ms > 0)) return p.day ? `${p.day} (all day)` : '';
  try {
    return h.date(ms, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  } catch { return new Date(ms).toISOString(); }
};

export default {
  when,
  hook: {
    github: {
      pr: (p) => lines(`🔀 ${p.repo}#${p.number} ${p.title}`, `${say(p.who, own(GH_PR, p.action))}${p.reviewer ? ` · reviewer ${p.reviewer}` : ''}${p.base ? ` · → ${p.base}` : ''}`, p.url),
      issue: (p) => lines(`📌 ${p.repo}#${p.number} ${p.title}`, `${say(p.who, own(GH_ISSUE, p.action))}${p.assignee ? ` · assignee ${p.assignee}` : ''}`, p.url),
      workflow: (p) => lines(`❌ ${p.repo} ${p.name} failed${p.branch ? ` · ${p.branch}` : ''}`, p.url),
    },
    gitlab: {
      mr: (p) => lines(`🔀 ${p.project}!${p.iid} ${p.title}`, `${say(p.who, own(GL_MR, p.action))}${p.base ? ` · → ${p.base}` : ''}`, p.url),
      reviewers: (p) => lines(`🔀 ${p.project}!${p.iid} ${p.title}`, p.names ? `Reviewers assigned · ${p.names}` : 'Reviewers assigned', p.url),
      pipeline: (p) => lines(`❌ ${p.project} pipeline #${p.id} failed${p.ref ? ` · ${p.ref}` : ''}`, p.mr ? `!${p.mr} ${p.mrTitle}`.trim() : '', p.url),
      note: (p) => lines(`💬 ${p.project}${p.mark}${p.iid} ${p.title}`, say(p.who, 'commented'), p.url),
      issue: (p) => lines(`📌 ${p.project}#${p.iid} ${p.title}`, say(p.who, own(GL_ISSUE, p.action)), p.url),
    },
    jira: {
      created: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, `${say(p.who, 'created it')}${p.people ? ` · assignee ${p.assignee || 'none'}` : ''} · status ${p.status || '-'}`, p.url),
      status: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, `Status ${p.from || '-'} → ${p.to || '-'}${after(p.who)}`, p.url),
      assignee: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, p.people ? `Assignee ${p.from || 'none'} → ${p.to || 'none'}${after(p.who)}` : 'The assignee changed', p.url),
      comment: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, say(p.who, 'commented'), p.url),
    },
  },
  event: {
    github: (p) => raw(eventHead('GitHub', ghLabel(p), own(GH_EVENT, p.event), p), p.url),
    gitlab: (p) => raw(eventHead('GitLab', glLabel(p), own(GL_EVENT, p.event), p), p.url),
    jira: (p) => raw(`[Jira] ${p.key}${p.type ? ` [${p.type}]` : ''} ${own(JIRA_EVENT, p.event)}${p.title ? ` · ${p.title}` : ''}${p.event === 'issue.transitioned' ? ` · ${p.from || '-'} → ${p.to || '-'}` : p.labelName ? ` · ${p.labelName}` : ''}${after(p.who)}`, p.url),
    slack: (p) => [`[Slack] ${p.where} New message${after(p.who)}`, p.text, p.url].filter(Boolean).join('\n'),
    gmail: (p) => [`[Gmail] New email · ${p.from}`, `Subject: ${p.none ? '(no subject)' : p.subject}`, p.url].filter(Boolean).join('\n'),
    calendar: (p, h) => [`[Google Calendar] ${p.kind === 'invite' ? 'New invitation' : p.minutes ? `Starts in ${h.plural(p.minutes, { one: '# minute', other: '# minutes' })}` : 'Starting soon'} · ${p.none ? '(no title)' : p.title}`, when(p, h), p.url].filter(Boolean).join('\n'),
  },
  // One event name (the service bot's PC-work approval and needs-review lines, electron/serviceBots/policy.mjs sourceWhere). Unknown codes stay as is
  eventName: {
    github: (p) => own(GH_EVENT, p.event),
    gitlab: (p) => own(GL_EVENT, p.event),
    jira: (p) => own(JIRA_EVENT, p.event),
    slack: (p) => own(SLACK_EVENT, p.event),
    gmail: (p) => own(GMAIL_EVENT, p.event),
    calendar: (p) => own(CAL_EVENT, p.event),
  },
  // Names of outside sources (the redraw material ref.l10n for ref.label, core/serviceBotText.mjs extLabelText)
  extLabel: {
    // Missing material gives the label param (if any) or an empty string (the caller falls back to the stored label instead of drawing 'undefined')
    github: (p) => (Object.hasOwn(GH_LK, p.lk) && lkFull(p) ? GH_LK[p.lk](p) : lkLabel(p)),
    gitlab: (p) => (Object.hasOwn(GL_LK, p.lk) && lkFull(p) ? GL_LK[p.lk](p) : lkLabel(p)),
    gmail: (p) => (p.none || typeof p.subject === 'string' ? `Email ‘${p.none ? 'No subject' : p.subject}’` : ''),
    calendar: (p, h) => (p.none || typeof p.title === 'string' ? `Event ‘${p.none ? 'No title' : p.title}’ ${when(p, h)}`.trim() : ''),
    mailThread: 'Mail thread',
    calendarItem: 'Event',
  },
};
