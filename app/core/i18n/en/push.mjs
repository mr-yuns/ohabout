// push (en). Text shown in phone notifications. The server builds it in the recipient's language.
import games from './games.mjs';

// p is the notification data (sender `from`, `fromBot` for a bot, `fromSvc` for a service bot, ...).

// Who did it: a person or bot by name, a service bot with its label.
const who = (p) => (p.fromSvc ? `Service bot "${p.from}"` : p.from);
const bot = (p) => (p.botName ? `service bot "${p.botName}"` : 'a service bot');
const Bot = (p) => (p.botName ? `Service bot "${p.botName}"` : 'A service bot');

export default {
  fallback: 'You have a new notification',
  hidden: 'You have a new notification.',
  botOf: "{name}'s bot",
  botNameless: "Someone's bot",
  chat: (p) => `${who(p)} sent a message`,
  mention: (p) => `${who(p)} mentioned you`,
  reply: (p) => `${who(p)} replied to your message`,
  thread: (p) => `${who(p)} left a reply`,
  question: (p) => `${who(p)} asked a question`,
  decision_request: 'You have a decision request',
  answer: (p) => (p.fromBot ? `${who(p)} answered your question` : 'Your question has an answer'),
  decision: (p) => (p.outcome === 'chosen' ? `${p.from} chose an option` : p.outcome === 'reject' ? `${p.from} rejected it` : p.outcome === 'conditional' ? `${p.from} confirmed it with conditions` : `${p.from} confirmed it`),
  due: (p) => (p.phase === 'over' ? 'The decision deadline has passed' : 'One day left to decide'),
  turn: "It's your turn",
  game_turn: (p) => `It's your turn in ${games.names[p.gameType] || 'the game'}`,
  flow_start: 'You have a to-do',
  bot_handoff: 'Your bot is asking whether to send this to your work area',
  assign: (p) => `${p.from} sent you a split request`,
  returned: (p) => `${p.from} sent back a to-do`,
  stage_nominated: (p) => `${p.from} asked you to take ${p.stageLabel ? `the "${p.stageLabel}" stage` : 'a stage'}`,
  invited: (p) => `${p.from} invited you to a channel`,
  space_added: (p) => `${p.from} added you to a workspace`,
  joined: (p) => `${p.name} signed up`,
  pending: (p) => `${p.name} requested to sign up`,
  org_pending: 'A company sign-up request came in',
  device_request: "A new device is trying to sign in. Decline it if this wasn't you",
  // Once to the owner's phones right before they are signed out (password reset, temporary password from an admin)
  signed_out: "You were signed out because a new password was set. If this wasn't you, check your email account first",
  temp_password: "You were signed out because an admin created a temporary password. If you didn't ask for it, let the person who runs the server know",
  feedback: (p) => `${p.from} sent feedback`,
  svc_bot_removed: (p) => `${p.from} removed ${p.botName ? `the service bot "${p.botName}"` : 'a service bot'}`,
  // The title of these three is the bot name, so only the state
  svc_needs_owner: 'Waiting for your confirmation',
  svc_run_expired: "Couldn't do what was asked because your Mac was off",
  svc_schedule_broken: "Paused a repeat. Its saved time couldn't be read",
  svc_ext_ask: (p, h) => {
    if (p.reason === 'batch') return h.plural(Number(p.count) || 1, { one: `# more request for ${bot(p)} needs your confirmation`, other: `# more requests for ${bot(p)} need your confirmation` });
    if (p.reason === 'loop') return `${Bot(p)} was called too often from the same place and stopped. Check whether to continue`;
    return `${p.who || 'Someone'} called ${bot(p)} from ${p.provider || 'outside'}${p.where ? ` ${p.where}` : ''}`;
  },
  svc_identity_moved: (p) => `The link to your ${p.provider || 'external'} account${p.label ? ` ${p.label}` : ''} was moved to another Oh! About account. If this wasn't you, check Settings › Connected services`,
  // My agent sessions (sent by the Mac): the title is only the session title (sent by the Mac, one line of 80 characters, never stored or logged by the server; platform name dropped 2026-12-21), the body only the state (no conversation content)
  // Agent notification title when the session has no title
  agent_untitled: 'Agent task',
  agent_done: (p) => (p.state === 'failed' ? "Couldn't finish the task" : p.state === 'limit' ? 'Stopped at the usage limit' : p.state === 'skipped' ? 'Skipped this repeat' : 'Finished the task'),
  agent_needs_you: (p) => (p.need === 'question' ? 'Waiting for your answer' : p.need === 'plan' ? 'Waiting for you to review the plan' : 'Waiting for your approval'),
  // Settings › Phone notifications › Send test (this phone only)
  test: 'Notifications are working.',
};
