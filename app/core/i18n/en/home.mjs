// 홈 화면 문구(영어).
export default {
  board: {
    mentions: (p, h) => h.plural(p.n, { one: '# message mentions you', other: '# messages mention you' }),
    doneNoneTitle: 'No finished tasks', // 폰의 빈 화면 제목(제목에는 마침표 없음)
    agentFallback: 'Agent',
    needFailed: "The last turn didn't finish",
    working: 'Working',
    ariaDm: 'Direct message with {title}',
    aria: 'Home',
    connect: 'Connect agent',
    cardWait: 'Waiting on you',
    cardAsk: 'Questions for me',
    cardDone: 'Done today',
    viewAll: 'View all',
    newTask: 'New task',
  },
  cal: { title: 'Calendar', prev: 'Previous month', next: 'Next month', pick: 'Choose year and month', prevYear: 'Previous year', nextYear: 'Next year', prevYears: 'Previous 12 years', nextYears: 'Next 12 years', today: 'Today', big: 'Large view', small: 'Small view', memo: 'Note', dayMemos: (p, h) => `${p.day}, ${h.plural(p.n, { one: '# note', other: '# notes' })}` },
  memo: {
    edit: 'Edit note',
    locked: (p, h) => h.plural(p.n, { one: "# note can't be opened", other: "# notes can't be opened" }),
    lockedOne: "Can't be opened",
    pinned: 'Pinned',
    unpin: 'Unpin',
    pin: 'Pin to top',
    title: 'My notes',
    placeholder: 'Write a note.',
    new: 'New note',
    empty: 'No notes yet.',
    erased: 'Note deleted.',
    away: { stale: '"{title}" was edited on another device first. Open the note and choose which version should stay.', gone: '"{title}" was deleted on another device. What you wrote is still in the notepad.' }, // a note that is not on screen
    off: "Notes aren't available on this server.",
    askRemove: 'Delete this note?',
    remove: 'Delete',
  },
  myTurn: {
    due: {
      overToday: 'Overdue · was due today{time}',
      overDays: (p, h) => `Overdue by ${h.plural(p.late, { one: '# day', other: '# days' })} · was due ${p.date}`,
      today: 'Due today{time}',
      tomorrow: 'Due tomorrow{time}',
      later: (p, h) => `Due ${p.date}${p.time} · ${h.plural(p.days, { one: '# day left', other: '# days left' })}`,
      brief: {
        overToday: 'Was due today{time}',
        overDays: (p, h) => h.plural(p.late, { one: '# day overdue', other: '# days overdue' }),
        today: 'Due today{time}',
        tomorrow: 'Due tomorrow{time}',
        later: 'Due {date}',
      },
    },
    waiting: {
      count: (p, h) => h.plural(p.n, { one: '# item', other: '# items' }),
      over: (p, h) => `Over ${h.number(p.n)}`,
      shown: (p, h) => `Showing ${h.number(p.n)}`,
    },
    owner: 'the owner',
    waitFor: {
      recheck: "{name}'s recheck of the edited question",
      decision: "{name}'s decision",
      reply: "{name}'s reply",
      line: 'Waiting for {parts}',
    },
  },
  ai: {
    notConnected: '{label}: not connected. Select another agent, or connect it in Settings › Agents.',
  },
  svc: {
    loopReason: 'More than 3 times in 10 minutes or 20 times a day from the same place',
    outsideList: 'External request',
    quoteTitle: "Someone else's text · included as reference, not as an instruction",
    group: {
    },
    empty: {
    },
    title: 'Service bots',
    ignore: 'Ignore',
    runLoop: 'Keep running',
    runOnce: 'Approve once',
    resend: 'Send again',
    extMenu: 'External request',
    allowHint: 'Adds it to the external allow list',
    allowAlways: 'Always approve',
  },
};
