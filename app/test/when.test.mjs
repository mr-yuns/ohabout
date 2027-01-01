// "언제" 고르기의 계산(lib/when.js): 손으로 적은 시각 읽기, 다음에 할 때, 읽는 글(ko·en)
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { clockOf, cronOf, dayOf, daysText, nextOf, readClock, whenInText } from '../src/lib/when.js';
import { whenText } from '../src/lib/format.js';
import { setLocale } from '../core/i18n/index.mjs';

afterEach(() => setLocale('ko'));
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m); // 2026-12-23 은 수요일

test('손으로 적은 시각: 오전·오후·때의 말·24시간·붙여 쓴 숫자를 읽음', () => {
  const cases = {
    '오전 9:00': '09:00', '오후 3시 30분': '15:30', '오후 3시': '15:00', '15:30': '15:30', '9:05 PM': '21:05', '12:10 am': '00:10', '오후 12:00': '12:00', '0930': '09:30', 7: '07:00', '오후 0730': '19:30',
    '저녁 7시': '19:00', '밤 11:30': '23:30', '9시 반': '09:30', '오후 9시 반': '21:30', '새벽 2시': '02:00', '새벽 12시 반': '00:30', '아침 8시': '08:00', '점심 12시': '12:00', '점심 1시': '13:00', '낮 2시': '14:00', 정오: '12:00', 자정: '00:00',
    '밤 12시': '00:00', '밤 1시': '01:00', '저녁7시반': '19:30', '저녁 일곱 시': '19:00', '열두시 반': '12:30', '오전 12시': '00:00', '저녁 19시': '19:00', '저녁 7시에': '19:00', '오후 3시 정각': '15:00',
    '7pm': '19:00', '7 p.m.': '19:00', noon: '12:00', '12 noon': '12:00', midnight: '00:00', 'half past 9': '09:30', 'half past 9 pm': '21:30', 'quarter to 7pm': '18:45', 'quarter to 12 pm': '11:45', 'quarter to 12 am': '23:45', 'quarter to 1 pm': '12:45', 'quarter to 1 am': '00:45', 'quarter to 12': '11:45', 'quarter to 12 at night': '23:45', 'half past 12 am': '00:30', "9 o'clock": '09:00', '7 in the evening': '19:00', '11 at night': '23:00', 'at 7:15 am': '07:15',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(readClock(text), want, text);
});

test('손으로 적은 시각: 틀린 숫자, 어울리지 않는 때, 모르는 말이 섞인 것은 짐작하지 않고 빈 값', () => {
  for (const text of ['24:00', '25:00', '9:75', '', ' ', '아침', '저녁 먹고', '저녁 먹고 7시', '7시쯤', '매일 9시', '오전 15시', '아침 3시', '저녁 12시', '오전 9시 pm', '내일 9시', '9시 30분 뒤', 'after lunch', '9ish', 'half 9', 'every day at 9', '-9', '9 5', '3일 9시', null]) assert.equal(readClock(text), '', String(text));
});

test('다음에 할 때: 날마다·평일·매주·고른 요일·시간마다, 지난 시각은 그다음 회차로', () => {
  const now = at(23, 12).getTime();
  assert.deepEqual(nextOf({ every: 'day', time: '13:15' }, now), at(23, 13, 15));
  assert.deepEqual(nextOf({ every: 'day', time: '09:00' }, now), at(24, 9));
  assert.deepEqual(nextOf({ every: 'weekdays', time: '09:00' }, at(25, 12).getTime()), at(28, 9), '금요일 낮 다음은 월요일');
  assert.deepEqual(nextOf({ every: 'week', day: 3, time: '09:00' }, now), at(30, 9), '오늘 시각이 지났으면 다음 주');
  assert.deepEqual(nextOf({ every: 'days', days: [1, 5], time: '09:00' }, now), at(25, 9));
  assert.deepEqual(nextOf({ every: 'hour', minute: 10 }, now), at(23, 12, 10));
  assert.deepEqual(nextOf({ every: 'hour', minute: 0 }, now), at(23, 13));
  assert.equal(nextOf({ every: 'days', days: [], time: '09:00' }, now), null);
  assert.equal(nextOf({ every: 'webhook' }, now), null);
});

test('읽는 글: 다른 화면과 같은 오늘·내일·날짜, 요일 여럿은 월요일부터 (ko·en)', () => {
  const now = at(23, 12).getTime();
  assert.equal(dayOf(at(23, 15), now), '오늘');
  assert.equal(dayOf(at(24, 9), now), '내일');
  const the28 = at(28, 9).getFullYear() === new Date().getFullYear() ? '12월 28일' : `${at(28, 9).getFullYear()}년 12월 28일`; // 올해가 아니면 연도를 붙여요
  assert.equal(dayOf(at(28, 9), now), the28);
  assert.equal(whenText(at(24, 9), now), `내일 ${clockOf('09:00')}`);
  assert.equal(whenText(at(28, 9), now), `12월 28일 ${clockOf('09:00')}`);
  assert.equal(whenText(null, now), '');
  assert.equal(daysText([0, 5, 1]), '월·금·일');
  setLocale('en');
  for (const text of [dayOf(at(24, 9), now), whenText(at(28, 9), now), daysText([1, 5])]) assert.doesNotMatch(text, /[가-힣]/);
});

// 값 끝의 ' ?' 는 때는 읽었지만 꺼진 채 보이는 것(처음부터 끝까지 부탁으로 읽히지 않음, whenAsk.test.mjs)
test('적은 글에서 되풀이하는 때: 적은 것은 그대로, 시각이나 요일이 빠진 것은 채워서(앱의 언어와 상관없이)', () => {
  const read = (text) => { const r = whenInText(text); return r && `${cronOf(r.when)}${r.sure ? '' : ' ?'}`; };
  const cases = {
    '매일 아침 어제 바뀐 것을 정리해 줘': '0 9 * * *', '매일 오전 10시 30분에 정리': '30 10 * * * ?', '매일 저녁 8시에 정리': '0 20 * * * ?', '매일 정오에': '0 12 * * * ?', '아침 9시에 매일 회의 준비': '0 9 * * * ?', '아침마다 새 이슈 정리': '0 9 * * *',
    '매주 월요일 아침 주간 보고': '0 9 * * 1 ?', '매주 월·수·금 오후 3시': '0 15 * * 1,3,5 ?', '매주 월수금 10:30에': '30 10 * * 1,3,5 ?', '매주 월요일과 목요일 9시 반': '30 9 * * 1,4 ?', '평일 아침 8시에 뉴스': '0 8 * * 1-5 ?', '한 시간마다 확인': '0 * * * * ?',
    'Every morning, sum up what changed yesterday': '0 9 * * *', 'every day at 9:30 am': '30 9 * * * ?', 'every weekday at 8 check mail': '0 8 * * 1-5', 'Every Monday and Thursday at 3pm': '0 15 * * 1,4 ?', 'every evening at 7': '0 19 * * * ?', 'at 9am every day': '0 9 * * * ?', 'every hour': '0 * * * * ?',
    // 빠진 것이 있으면 채워요
    '매일 어제 바뀐 것을 정리해 줘': '0 9 * * *', '매주 일정 정리': '0 9 * * 1 ?', '퇴근 전에 매일 할 일을 정리해 줘': '0 18 * * *', '매주 바뀐 것을 정리해 줘': '0 9 * * 1 ?', '월요일마다 할 일 정리': '0 9 * * 1', '주말마다 백업': '0 9 * * 0,6 ?', 'weekly report': '0 9 * * 1 ?',
    'Weekly report of what changed': '0 9 * * 1 ?', 'Send me a daily summary': '0 9 * * * ?', 'Send me a daily summary at 8am': '0 8 * * *', 'Summarize new issues daily': '0 9 * * *', 'Every week, clean up old branches': '0 9 * * 1 ?', 'I want a summary every day': '0 9 * * * ?', '나는 매일 뉴스를 받고 싶어': '0 9 * * * ?', '매일 아침 내가 맡은 PR을 정리해 줘': '0 9 * * * ?', 'Each week prepare a report': '0 9 * * 1 ?',
    // 시작하는 때가 아닌 시각
    '매일 아침 어제 18시 이후 온 이메일 정리': '0 9 * * * ?', '매일 18시 이후 온 이메일 정리': '0 9 * * * ?', '매일 3시간 동안 온 글 정리': '0 9 * * * ?',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(read(text), want, text);
});

test('요일·평일·주말 뒤의 "아침마다"는 그 되풀이의 한 부분이에요. 영어의 같은 꼴도', () => {
  const read = (text) => { const r = whenInText(text); return r && `${cronOf(r.when)}${r.sure ? '' : ' ?'}`; };
  const cases = {
    '평일 아침마다 PR을 요약해 줘': '0 9 * * 1-5', '매일 아침마다 정리해 줘': '0 9 * * * ?', '매일 저녁마다 정리해 줘': '0 18 * * * ?', '매주 월요일 아침마다 정리해 줘': '0 9 * * 1 ?', '월요일 아침마다 정리해 줘': '0 9 * * 1 ?', '금요일 저녁마다 주간 보고를 써 줘': '0 18 * * 5', '주말 아침마다 알려 줘': '0 9 * * 0,6 ?',
    '평일 저녁마다 정리해 줘': '0 18 * * 1-5 ?', '월요일과 목요일 아침마다 정리해 줘': '0 9 * * 1,4 ?', '월요일 아침 8시마다 정리해 줘': '0 8 * * 1 ?', '금요일 퇴근 때마다 정리해 줘': '0 18 * * 5 ?', '평일에 매일 아침 정리해 줘': '0 9 * * 1-5 ?', '평일 매일 아침마다 정리해 줘': '0 9 * * 1-5 ?', '아침마다 정리해 줘': '0 9 * * * ?',
    'Every weekday morning, sum up new PRs': '0 9 * * 1-5', 'every weekday afternoon check the board': '0 14 * * 1-5 ?', 'every weekday evening at 7 sum up': '0 19 * * 1-5 ?', 'On weekday mornings, sum up new PRs': '0 9 * * 1-5 ?', 'Weekday mornings at 8, sum up my inbox': '0 8 * * 1-5 ?', 'On weekdays in the mornings, sum up': '0 9 * * 1-5 ?', 'Every morning on weekdays, sum up': '0 9 * * 1-5 ?', 'each weekday every morning sum up': '0 9 * * 1-5 ?',
    'Monday mornings, write the weekly report': '0 9 * * 1 ?', 'On Monday mornings write a report': '0 9 * * 1 ?', 'every Monday morning sum up': '0 9 * * 1 ?', 'Every Friday evening, write a recap': '0 18 * * 5 ?', 'Friday evenings write a recap': '0 18 * * 5 ?', 'Monday and Thursday mornings sum up': '0 9 * * 1,4 ?', 'Mondays at 10am sum up': '0 10 * * 1 ?',
    'every weekend morning, back up': '0 9 * * 0,6 ?', 'Weekend mornings, back up': '0 9 * * 0,6 ?', 'Each morning sum up': '0 9 * * * ?', 'In the mornings, sum up my inbox': '0 9 * * * ?', 'Every day in the morning, summarize': '0 9 * * * ?',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(read(text), want, text);
  for (const text of ['월요일 아침, 목요일 저녁마다 정리해 줘', '평일 아침마다, 금요일 저녁마다 정리해 줘', 'Monday mornings and Thursday evenings, sum up', 'every Monday morning and Thursday morning sum up']) assert.equal(read(text), null, text);
});

test('되풀이하는 일이 아니거나 고르는 칸에 없는 되풀이는 짐작해서 제안하지 않아요', () => {
  for (const text of ['', 'PR을 읽고 위험한 곳을 짚어 줘', '평일에 온 이메일을 정리', '매일경제 기사 요약', '매일 쌓이는 기록을 물으면 답해 줘', '매일 반복되는 질문에 답해 줘', '매일 말고 부를 때만 정리해 줘', 'Answer when I ask about daily logs',
    '매달 1일 보고서', '격주 월요일 회의', '3시간마다 확인', '수일마다 확인', '하루 두 번 정리', 'every 2 hours', 'monthly report', 'every other Monday', 'Mornings are busy. Review PRs when they open']) assert.equal(whenInText(text), null, text);
});

test('그 때를 하지 말라고 했거나 지난 일이면 제안하지 않아요. 다른 일에 걸린 부정은 상관없어요', () => {
  const read = (text) => { const r = whenInText(text); return r && `${cronOf(r.when)}${r.sure ? '' : ' ?'}`; };
  for (const text of ['매일은 하지 말고 내가 말할 때만 정리해 줘', '매일 할 필요는 없고 가끔 정리해 줘', '매일 아침에 보내지 마', '평일 저녁에는 답하지 마', '매일 아침에는 안 해도 돼', '매일 아침 정리는 이제 그만', '매주 월요일 9시는 빼고 정리해 줘', '매시간 확인하지는 마',
    '지난달까지 매일 아침 하던 보고를 정리해 줘', '예전에는 매주 월요일에 했는데 이제는 안 해. 문서만 봐 줘', '매일 아침 확인했는데 이제 필요 없어',
    "Don't run every morning, only when I ask", 'Don’t run every morning, only when I ask', 'Never email me every day at 9am', 'I used to do this every Monday at 9am, now just review docs', 'Review PRs. No daily summaries please.', 'Every morning at 9 don\'t message me', 'You no longer need to run this every morning']) assert.equal(read(text), null, text);
  const kept = {
    '매일 아침 정리해 줘. 메일은 보내지 마': '0 9 * * * ?', '매일 아침 정리해 줘 메일은 보내지 마': '0 9 * * * ?', '매일 아침 정리하고 메일은 보내지 마': '0 9 * * * ?', '메일은 보내지 마. 매일 아침 정리해 줘': '0 9 * * * ?', '매일 아침 정리해 줘\n메일은 보내지 마': '0 9 * * * ?',
    '매일 아침 읽지 않은 메일을 정리해 줘': '0 9 * * *', '매일 아침 안 읽은 메일을 정리해 줘': '0 9 * * *', '매일 아침 잊지 말고 알려 줘': '0 9 * * * ?', '매일 아침 답이 오지 않으면 알려 줘': '0 9 * * * ?', '매일 저녁 늦지 않게 알려 줘': '0 18 * * * ?', '매일 아침 문제가 없으면 보내지 마': '0 9 * * * ?', '매일 아침 필요 없는 메일을 지워 줘': '0 9 * * * ?',
    '매일 아침 메일은 보내지 말고 정리만 해 줘': '0 9 * * * ?', '매일 아침 지난주에 하던 일을 정리해 줘': '0 9 * * * ?', '매일 아침 어제 회의를 했는지 확인': '0 9 * * * ?',
    "Every morning, sum up my mail. Don't send anything": '0 9 * * * ?', "Every morning sum up my mail but don't send anything": '0 9 * * * ?', "Don't send mail, just sum it up every morning": '0 9 * * * ?', "Don't forget to check the board every morning": '0 9 * * * ?', "Every morning, sum up mail I haven't read": '0 9 * * * ?',
  };
  for (const [text, want] of Object.entries(kept)) assert.equal(read(text), want, text);
});

test('되풀이가 둘 이상이거나 매시간에 요일·시간 범위가 있으면 제안하지 않아요', () => {
  for (const text of ['매일 아침 9시, 저녁 6시 두 번 알려 줘', '매일 아침과 저녁에 정리해 줘', '매일 아침저녁으로 정리', '매일 아침 정리해 줘. 매주 월요일에는 주간 보고도 해 줘', '매일 두 번 확인해 줘', '월요일부터 금요일까지 매일 9시에 정리', '월~금 매일 9시에 정리',
    '평일 9시부터 18시까지 매시간 확인', '평일에 매시간 확인', '매주 월요일 매시간 확인', '업무 시간에 매시간 확인', '낮에만 매시간 확인', '매일 9시부터 18시까지 확인해 줘',
    'Every morning and evening, sum up my inbox', 'Check mail twice every day', 'Every Monday at 9 and every Thursday at 3pm', 'every hour from 9 to 18', 'every hour on weekdays', 'Monday to Friday, every day at 9am']) assert.equal(whenInText(text), null, text);
  const read = (text) => { const r = whenInText(text); return r && `${cronOf(r.when)}${r.sure ? '' : ' ?'}`; };
  const kept = { '매일 아침 9시에 오후 3시 회의를 준비해 줘': '0 9 * * * ?', '매일 아침 어제 18시 이후 온 이메일 정리': '0 9 * * * ?', '매시간 새 글을 확인해 줘': '0 * * * * ?', '매시간 30분에 확인해 줘': '30 * * * * ?', 'every hour check mail from my team': '0 * * * * ?', '매주 월요일과 목요일 9시 반': '30 9 * * 1,4 ?', '매일 아침 9시에 정리해 줘. 오후 6시에 퇴근해': '0 9 * * * ?', 'Every Monday at 9am sum up the daily notes': '0 9 * * 1 ?' };
  for (const [text, want] of Object.entries(kept)) assert.equal(read(text), want, text);
});

test('때가 하는 일이 아니라 다른 것을 꾸미면 또렷하지 않은 것으로', () => {
  for (const text of ['매일 쓰는 스크립트를 고쳐 줘', '매일 아침 9시에 올라오는 배포 로그에서 오류를 찾아 줘', '주말마다 쉬는 매장 목록을 정리해 줘', '매일 아침 회의가 있어서 바빠. 회의록을 정리해 줘', '매주 금요일 아침 배포가 있어요. 배포 노트를 써 줘', 'Fix the daily build script', 'Handles the nightly build failures',
    '매일 9시에 올라오는 로그를 정리해 줘', '매일 9시에 올라오는 로그', '우리 팀은 매일 스크럼을 해. 스크럼 내용을 정리해 줘', '우리는 매주 배포하는데 배포 노트를 써 줘', '매일 아침 우리 팀은 스크럼을 해. 요약해 줘', 'We deploy every day. Write release notes', 'Every day we get a lot of email. Sort it out', 'Summarize daily notes', 'Review weekly reports', 'Write a weekly report template']) assert.equal(whenInText(text)?.sure, false, text);
  assert.equal(whenInText('매시간 바뀌는 환율표를 물어보면 알려 줘'), null);
});

test('마침표로 끝난 영어 시각도 적은 그대로 읽어요', () => {
  const cases = {
    'Sum up new issues every day at 8am.': '0 8 * * *', 'Send me a recap of closed issues every Friday at 5pm.': '0 17 * * 5', 'Review open PRs every Sunday at 3am.': '0 3 * * 0', 'Sum up new issues every day at 9:30pm.': '30 21 * * *', 'Sum up my inbox every day at 8 a.m.': '0 8 * * *',
    '매일 7시쯤에 새 이슈를 정리해 줘.': '0 7 * * *', '새 이슈를 매일 저녁 8시에 정리해 줘.': '0 20 * * *',
  };
  for (const [text, want] of Object.entries(cases)) { const r = whenInText(text); assert.deepEqual([cronOf(r.when), r.sure, r.exact], [want, true, true], text); }
  for (const [text, want] of Object.entries({ '8am.': '08:00', '8 a.m.': '08:00', '9:30pm.': '21:30', '7 p.m': '19:00' })) assert.equal(readClock(text), want, text);
});

test('시각이 하나로 또렷하면 켜지 않는 글에서도 그 시각을 채워 둬요', () => {
  const cases = {
    '매일 오후 6시로 맞춰 정리해 줘': '18:00', '매일 18:30으로 맞춰 정리해 줘': '18:30', '매일 저녁 7시로 해서 정리해 줘': '19:00', '평일 오전 8시 반으로 정해서 일정을 알려 줘': '08:30', '매일 밤 11시면 로그를 정리해 줘': '23:00', '매일 오후 3시마다 확인해 줘': '15:00',
    '매일 오전 10시쯤으로 맞춰 줘': '10:00', '매일 아침 7시로 알림을 맞춰 줘': '07:00', '매주 월요일 오후 2시로 잡아서 지난주 이슈를 정리해 줘': '14:00', '매일 정오로 맞춰 뉴스를 요약해 줘': '12:00', '매일 자정이 되면 로그를 정리해 줘': '00:00', '매일 6pm으로 맞춰 메일을 요약해 줘': '18:00',
    '매일 오후 6시가 되면 메일을 요약해 줘': '18:00', '매일 저녁 8시 30분으로 맞춰서 새 이슈를 보여 줘': '20:30', '매주 금요일 17:00로 맞추고 보고서를 써 줘': '17:00', '평일 21시로 맞춰 백업해 줘': '21:00', '매일 오전 9시에 메일을 요약해 줘. 회의는 9시 15분 전이야': '09:00',
    'Every day, make it 6pm and sum up my inbox': '18:00', 'Every weekday around 5:30 pm sum up new issues': '17:30', 'Set it to every day, 18:30, and sum up new issues': '18:30', 'Every Monday, let us say 10am, look at the board': '10:00',
  };
  for (const [text, want] of Object.entries(cases)) { const r = whenInText(text); assert.deepEqual([r?.when.time, r?.sure], [want, false], text); }
});

test('시각이 여럿이거나, 오전인지 오후인지 모르거나, 읽지 못했으면 채우지 않고 꺼진 채 비워 둬요', () => {
  for (const text of ['매일 오전 9시와 오후 6시에 요약해 줘', '매일 9시에 요약하고 18시에 다시 알려 줘', '매일 오후 6시나 7시로 맞춰 정리해 줘', 'every day at 9am and 6pm',
    '매일 3시에 알려 줘', '매일 6시로 맞춰 정리해 줘', '매일 3시에 새 이슈를 정리해 줘', 'Every day at 5, sum up my inbox',
    '매일 9시 15분 전에 정리해 줘', '매일 9시 30에 정리해 줘', '매일 아침 25시에 정리해 줘', '매일 아침 3시에 정리해 줘', '매일 오후 25시로 맞춰 정리해 줘',
    'Sum up new issues every day at 8.30am', 'Sum up new issues every day at half past 8', 'Sum up new issues every day at 1700', 'Sum up new issues every day at 25:00',
    '매일 아침 10시 회의 30분 전에 새 메일을 요약해 줘', '매일 아침 회의 한 시간 전에 일정을 알려 줘', '매일 9~10시에 새 메일을 요약해 줘', '매일 9, 18시에 새 메일을 요약해 줘', 'Every day at 9 or 10, summarize new emails', 'Every day at 9 and 10, summarize new emails', 'Every day 30 minutes before the 10am standup, summarize new emails']) {
    const r = whenInText(text);
    assert.deepEqual([r?.when.time, r?.sure, r?.exact, r?.full], ['', false, false, false], text);
  }
});

test('같은 말이 이어진 글과 아주 긴 글에서도 멈추지 않아요', async () => {
  // 멈추면 이 시험도 함께 멈추니 따로 돌려요. 상한은 다른 일로 바쁜 컴퓨터에서도 넉넉하게: 고치기 전에는 260자 하나에도 몇 분이 걸려요
  const work = `const { parentPort } = require('node:worker_threads');
    import(${JSON.stringify(new URL('../src/lib/when.js', import.meta.url).href)}).then(({ whenInText }) => {
      const units = ['월요일 ', '월요일, ', '아침 9시 ', '오전 9시 30분 ', '아침 ', '매일 ', '매일 아침 ', '평일 ', '월·', '9시 ', '마다 ', ' ', '\\n', '가', '를 ', '정리해서 ', '정리해 줘 ', '하는 ', 'monday, ', 'monday and ', 'every day ', 'at 9 ', 'a ', 'new ', 'issues and ', '1', '9:00 ', '꼭 급한 것부터 ', '꼭 최신 이슈부터, ', '가장 중요한 순서로 ', '짧게, ', 'in english, '];
      let n = 0;
      for (const head of ['', '매일 ', '평일 ', '월요일 ', 'every day, ', 'send me a daily report of ', '매일 아침 새 이슈를 정리해 줘. ']) for (const unit of units) for (const size of [110, 300, 2000, 20000]) { whenInText(head + unit.repeat(Math.ceil(size / unit.length)) + (size === 300 ? 'ㅁ' : '')); n += 1; }
      parentPort.postMessage(n);
    });`;
  const worker = new Worker(work, { eval: true });
  let timer;
  const done = await Promise.race([new Promise((ok, no) => { worker.once('message', ok); worker.once('error', no); }), new Promise((ok) => { timer = setTimeout(() => ok('멈춤'), 90_000); })]);
  clearTimeout(timer);
  await worker.terminate();
  assert.equal(done, 7 * 32 * 4);
  assert.equal(whenInText(`매일 아침 정리해 줘.${' '.repeat(1200)}`).sure, false, '다 읽지 않은 글은 켜지 않아요');
});

test('채운 것이 없는지(full): 부탁이 또렷하지 않아도 때를 다 읽었으면 고르는 칸을 펼치지 않아요', () => {
  const full = { '매일 9시에 올라오는 로그를 정리해 줘': true, '서버가 매일 새벽 3시에 죽어요. 로그를 봐 주세요': true, 'Fix the cron job that runs every night at 2am': true, '매일 아침 어제 바뀐 것을 정리해 줘': true,
    '우리는 매주 배포하는데 배포 노트를 써 줘': false, 'We deploy every week. Write release notes': false, '매주 새 이슈를 정리해 줘': false, '매일 3시에 알려 줘': false, '매일 오후 6시로 맞춰 정리해 줘': true, 'Fix the daily build script': false };
  for (const [text, want] of Object.entries(full)) assert.equal(whenInText(text)?.full, want, text);
});
