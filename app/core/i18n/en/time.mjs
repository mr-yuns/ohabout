// 날짜·시각 문구(영어). 영어 날짜·시각은 Intl 이 만들고, 여기엔 ko 와 짝을 맞춘 낱말만 둬요.
import { mid } from '../mid.mjs';

export default {
  when: {
    every: {
      day: 'Every day',
      weekdays: 'Weekdays',
      week: 'Weekly',
      days: 'Pick days',
      hour: 'Hourly',
    },
    repeat: 'How often',
    weekday: 'Day of the week',
    time: 'Time',
    minute: 'Minute',
    minuteOf: 'minutes past the hour',
    sep: ', ',
    next: (p) => `Next run: ${mid(p.when)}.`,
    minuteAt: 'At',
    unread: "Couldn't read that time. Type it like 7:30 PM or pick one.",
    pick: 'Choose a time.',
  },
  am: 'AM',
  pm: 'PM',
  year: '{y}',
  monthDay: '{m}/{d}',
  justNow: 'Just now',
  minutesAgo: '{n} min ago',
  deleted: 'This message was deleted.',
  weekday: {
    0: 'Sunday',
    1: 'Monday',
    2: 'Tuesday',
    3: 'Wednesday',
    4: 'Thursday',
    5: 'Friday',
    6: 'Saturday',
  },
};
