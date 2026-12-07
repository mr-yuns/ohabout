// Channel notice lines (kind 'system'), English. Lines with a person come as a named and a plain whole sentence.
// The rules that pick the line live in core/systemText.mjs.

export default {
  memberJoin: { named: '{name} joined the channel.', plain: 'Joined the channel.' },
  memberLeave: { named: '{name} left the channel.', plain: 'Left the channel.' },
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
  flowOn: { named: '{name} turned on Flow.', plain: 'Turned on Flow.' },
  flowOff: { named: '{name} turned off Flow.', plain: 'Turned off Flow.' },
  botChainOn: { named: '{name} turned on bots calling each other.', plain: 'Turned on bots calling each other.' },
  botChainOff: { named: '{name} turned off bots calling each other.', plain: 'Turned off bots calling each other.' },
  historyOn: { named: '{name} turned on showing earlier messages to new members.', plain: 'Turned on showing earlier messages to new members.' },
  historyOff: { named: '{name} turned off showing earlier messages to new members.', plain: 'Turned off showing earlier messages to new members.' },
  questionContextOn: { named: '{name} turned on using recent messages when researching a question.', plain: 'Turned on using recent messages when researching a question.' },
  questionContextOff: { named: '{name} turned off using recent messages when researching a question.', plain: 'Turned off using recent messages when researching a question.' },
  questionContextAdmin: 'A server admin blocked this, so using recent messages was turned off.',
  // {label}: progress stage name (user data, shown as is). Stage names get translated at the stageLabel hook in core/systemText.mjs.
  stage: { named: '{name} moved the stage to “{label}”.', plain: 'Moved the stage to “{label}”.' },
  // {name}: the author of the line, the person who stopped the bots (same wording as the server's stored text in Korean).
  botChainStop: { stop: '{name} stopped the bots from talking to each other.', repeat: "{name}'s bot stopped the bot-to-bot conversation because the same content kept repeating." },
  // A line from an unknown version of the server, shown as stored. {text} is the stored body.
  unknown: { named: '{name}: {text}' },
};
