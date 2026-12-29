// Channel notice lines (kind 'system'), English. Lines with a person come as a named and a plain whole sentence.
// The rules that pick the line live in core/systemText.mjs.

const bot = (p) => String(p.bot || '').trim() || 'Service bot';
const prev = (p) => String(p.prev || '').trim() || 'Service bot';
const left = (p) => (p.owner ? `${p.owner} left, so the service bot "${bot(p)}" was removed too.` : `The service bot "${bot(p)}" was removed too.`);

// Channel bot posts (core/systemText.mjs roomBotParts): {bot} the bot name set by a manager (empty means 'Channel helper'), {name} the people who joined, left or called it, {text} the manager's message with the name and channel filled in.
// When the message can't be opened (text is empty), the default line for the event is shown.
const stageOwner = (p) => (p.owner ? ` ${p.owner} was the assignee of the "${p.from}" stage.` : '');
const acceptedTail = (p) => `${p.mode === 'handoff' ? ' (continuing)' : p.mode === 'fresh' ? ' (starting from scratch)' : ''}.${p.previous ? ` The previous assignee was ${p.previous}.` : ''}`;
const roomBotName = (p) => String(p.bot || '').trim() || 'Channel helper';
const roomBotWho = (p) => String(p.name || '').trim() || 'Someone';
const roomBotText = (p) => p.text || (p.event === 'join' ? `Welcome, ${roomBotWho(p)}!` : p.event === 'leave' ? `${roomBotWho(p)} left.` : "Couldn't open this macro's content.");

export default {
  memberJoin: { named: '{name} joined the channel.', plain: 'Joined the channel.' },
  memberLeave: { named: '{name} left the channel.', plain: 'Left the channel.' },
  memberRemoved: {
    named: (p) => (p.by ? `${p.by} removed ${p.name} from the channel.` : `${p.name} was removed from the channel.`),
    plain: (p) => (p.by ? `${p.by} removed someone from the channel.` : 'Removed from the channel.'),
  },
  aiGuide: {
    first: { named: '{name} added bot instructions for this channel.', plain: 'Added bot instructions for this channel.' },
    changed: { named: '{name} changed the bot instructions for this channel.', plain: 'Changed the bot instructions for this channel.' },
    cleared: { named: '{name} deleted the bot instructions for this channel.', plain: 'Deleted the bot instructions for this channel.' },
  },
  link: {
    put: { named: '{name} added a link for this channel.', plain: 'Added a link for this channel.' },
    changed: { named: '{name} changed the link for this channel.', plain: 'Changed the link for this channel.' },
    cleared: { named: '{name} deleted the link for this channel.', plain: 'Deleted the link for this channel.' },
  },
  flowOn: { named: '{name} turned on to-do and turn notifications.', plain: 'Turned on to-do and turn notifications.' },
  flowOff: { named: '{name} turned off to-do and turn notifications.', plain: 'Turned off to-do and turn notifications.' },
  direction: {
    proposed: { named: '{name} proposed a direction for this channel.', plain: 'Proposed a direction for this channel.' },
    changed: { named: "{name} changed this channel's direction.", plain: "Changed this channel's direction." },
    agreed: "This channel's direction is agreed.",
    see: 'View',
  },
  botChainOn: { named: '{name} turned on "Bots calling each other".', plain: 'Turned on "Bots calling each other".' },
  botChainOff: { named: '{name} turned off "Bots calling each other".', plain: 'Turned off "Bots calling each other".' },
  visibilityPublic: { named: '{name} made this channel public.', plain: 'Made this channel public.' },
  visibilityPrivate: { named: '{name} made this channel private.', plain: 'Made this channel private.' },
  settingsRun: (p, h) => `${p.name} changed ${h.plural(p.n, { one: '# channel setting', other: '# channel settings' })}`,
  historyOn: { named: '{name} turned on showing earlier messages to new members.', plain: 'Turned on showing earlier messages to new members.' },
  historyOff: { named: '{name} turned off showing earlier messages to new members.', plain: 'Turned off showing earlier messages to new members.' },
  questionContextOn: { named: '{name} turned on using recent messages when researching a question.', plain: 'Turned on using recent messages when researching a question.' },
  questionContextOff: { named: '{name} turned off using recent messages when researching a question.', plain: 'Turned off using recent messages when researching a question.' },
  questionContextAdmin: 'An app admin turned off using recent messages for question research.',
  // {label}: progress stage name (user data, shown as is). Stage names get translated at the stageLabel hook in core/systemText.mjs.
  // The second sentence is added only when the assignee of the stage that was left is not the person who advanced it.
  stage: { named: (p) => `${p.name} advanced the stage to "${p.label}".${stageOwner(p)}`, plain: (p) => `Advanced the stage to "${p.label}".${stageOwner(p)}` },
  // The nominee declined the stage assignment, or took it (with the chosen way to start and the previous assignee, if any).
  stageAssign: {
    declined: { named: '{name} declined the "{label}" stage assignment.', plain: 'Declined the "{label}" stage assignment.' },
    accepted: { named: (p) => `${p.name} took the "${p.label}" stage${acceptedTail(p)}`, plain: (p) => `Took the "${p.label}" stage${acceptedTail(p)}` },
  },
  // {name}: the author of the line, the person who stopped the bots (same wording as the server's stored text in Korean).
  botChainStop: { stop: '{name} stopped the bot-to-bot conversation.', repeat: "{name}'s bot stopped the bot-to-bot conversation because the same thing kept repeating." },
  // Service bot lines. {bot}, {prev}, {owner} are user data (names); an empty bot name reads "Service bot".
  serviceBot: {
    place: { named: (p) => `${p.name} added the service bot "${bot(p)}".`, plain: (p) => `Added the service bot "${bot(p)}".` },
    replace: { named: (p) => `${p.name} replaced the service bot "${prev(p)}" with "${bot(p)}".`, plain: (p) => `Replaced the service bot "${prev(p)}" with "${bot(p)}".` },
    removeOwn: { named: (p) => `${p.name} removed the service bot "${bot(p)}".`, plain: (p) => `Removed the service bot "${bot(p)}".` },
    removeOf: { named: (p) => `${p.name} removed ${p.owner}'s service bot "${bot(p)}".`, plain: (p) => `Removed ${p.owner}'s service bot "${bot(p)}".` },
    // The line already names the owner who left, so the person's name is not repeated.
    left: { named: left, plain: left },
  },
  roomBot: {
    name: 'Channel helper',
    names: (p, h) => h.list([].concat(p.names ?? [])),
    thisChannel: 'this channel',
    text: roomBotText,
    said: (p) => `${roomBotName(p)}: ${roomBotText(p)}`,
    macroBy: "{name}'s /{macro}",
  },
  // A line the app cannot match (another server version, or an event this app does not render yet), shown as stored; the stored body is not translated and gets no name glued on.
  unknown: { named: (p) => p.text },
};
