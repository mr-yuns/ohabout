// chat (en)
export default {
  search: {
    today: 'Today',
    week: 'Last 7 days',
    month: 'Last 30 days',
    question: 'Questions',
    decision: 'Decisions',
    file: 'Has attachment',
    ai: 'Bot replies',
  },
  group: {
    nameEmpty: 'Enter a group name.',
    nameMax: (p, h) => `Group names can be up to ${h.plural(p.max, { one: '# character', other: '# characters' })}.`,
    nameDup: 'A group with that name already exists.',
  },
  attachNotice: {
    big: "Couldn't attach {names}: over the {limit} limit.",
    over: (p, h) => `You can attach up to ${h.plural(p.max, { one: '# file', other: '# files' })} at a time, so ${p.names} couldn't be attached.`,
  },
  attach: {
    uploadFailed: "Couldn't upload the file.",
    pastedImage: 'Pasted image {time}.png',
    fileFallback: 'Attached file',
  },
  link: {
    full: (p, h) => `You can add up to ${h.plural(p.max, { one: '# link', other: '# links' })}.`,
    textFull: 'Links can be up to {max} characters in total.',
  },
  share: {
    closed: 'The share window was closed.',
    canceled: 'The attachment was canceled.',
  },
  find: {
    none: '0',
  },
  mention: {
    offline: 'Reconnect before calling a bot.',
    allRole: 'Everyone in this channel',
  },
};
