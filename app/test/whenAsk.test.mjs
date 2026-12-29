// 맡길 일을 적은 글에서 자동 실행을 켠 채 제안해도 되는지. 부탁하지 않은 일이 날마다 도는 것이 못 켜는 것보다 훨씬 나빠서, 꺼져야 하는 글은 하나도 켜지면 안 돼요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cronOf, whenInText } from '../src/lib/when.js';
import { TEMPLATES } from '../src/lib/serviceBots.js';
import { setLocale } from '../core/i18n/index.mjs';

const on = (text) => !!whenInText(text)?.sure;

// 검토(2026-12-24)가 지은 글 62개: 되풀이해 달라는 부탁이 아니거나 애매해요
const REVIEWED = [
  '매일 먹는 약 목록을 표로 만들어 줘', '매일 받는 메일을 분류하는 규칙을 만들어 줘', '팀원들이 매일 보내는 보고를 번역해 줘', '내가 매일 보내는 링크를 요약해 줘', '매주 읽는 책 목록을 정리해 줘', '매일 듣는 팟캐스트를 추천해 줘',
  '매일 적는 일지에서 오타를 고쳐 줘', '매일 만드는 빌드의 오류를 찾아 줘', '매일 일기 쓰는 법을 알려 줘', '매일 운동하는 습관을 만드는 법을 알려 줘', '매일 운동할 수 있는 계획을 짜 줘', '매일 1시간씩 공부하는 계획표를 만들어 줘',
  '평일 점심 메뉴를 골라 줘', '평일 저녁 약속 장소를 추천해 줘', '매일 9시에 실행할 스크립트를 짜 줘', '사용자가 매일 로그인하면 포인트를 주는 기능을 만들어 줘', '앱에서 매일 아침 알림을 보내는 기능을 만들어 줘', '매일 자정에 데이터를 지우는 크론을 짜 줘',
  '고객이 매일 보낸 문의에 답장 초안을 써 줘', '매일 매출을 적은 표를 분석해 줘', '매주 금요일 배포 체크리스트를 만들어 줘', '매일 저녁 8시에 문을 닫는 가게 소개 글을 써 줘', '매일 아침 9시에 여는 카페 소개 글을 써 줘', '회의는 매주 월요일 10시야. 회의록을 줄 때 정리해 줘',
  '매주 월요일 오전 10시에 회의해. 회의록을 정리해 줘', '매일 아침 9시에 서버가 멈춰. 원인을 찾아 줘', '매일 밤 서버가 느려져. 왜 그런지 봐 줘', '서버가 매일 새벽 3시에 죽어요. 로그를 봐 주세요', '매일 아침 기분이 안 좋아. 위로해 줘', '매주 금요일마다 야근해. 메일 답장을 도와줘',
  '매일 백업이 도는지 물으면 알려 줘', '매일 아침 9시 회의가 끝나면 회의록을 정리해 줘', '매일 다른 말투로 답장해 줘', '매일유업 기사를 요약해 줘', '한 시간마다 도는 배치의 로그를 봐 줘', '매시간 쌓이는 로그에서 오류를 찾아 줘',
  'Write a script that runs every day at 9am', 'Explain how to back up a database every night', 'Add a button that sends an email every Monday', 'Translate the newsletter we get every week', 'Fix the job that runs every hour', 'Fix the cron job that runs every night at 2am',
  'My team meets every Monday at 10am. Prepare talking points', 'The standup is every weekday at 9am. Write the notes', 'Plan a workout for every day of the week', 'Write a cron expression for every weekday at 9am', 'Give me a weekly meal plan', 'Make a weekly schedule for my team',
  'Backups run nightly. Explain the errors I paste', 'Is it safe to run migrations every night?', 'Create a daily planner page', 'The server restarts every Sunday at 3am. Look into why', 'The build breaks every morning. Find out why', 'Review the PRs I open every day', 'Summarize the emails customers send every day',
  'Help me build a habit I do every day', 'Users log in every day. Write tests for the streak feature', 'Implement a feature where users get a reminder every morning at 8', 'Reply to the report Sam sends every Friday', 'Sales drop every weekend. Tell me why', 'Our store opens every day at 10am. Answer customer emails', 'Write a poem about what happens every morning',
];
// 규칙을 만들기 전에 지어 둔 다른 글 60개: 꺼져야 하는 것 40, 켜져야 하는 것 20
const OFF = [
  '매일 입는 옷을 기록하는 앱을 만들어 줘', '매일 아침 9시에 메일을 보내는 봇을 개발해 줘', '매주 바뀌는 당번표를 보기 좋게 정리해 줘', '매일 할 일을 적는 양식을 만들어 줘', '평일 오전 회의 시간을 알려 줘', '매일 밤 11시에 꺼지는 조명 코드를 고쳐 줘', '이 글을 영어로 번역해 줘: 매일 아침 이슈를 정리해 줘',
  '매일 아침 인사말을 열 개 지어 줘', '매주 월요일 회의 안건을 짜 줘', '아내가 매일 저녁 물어보는 질문에 답할 말을 알려 줘', '매일 영어 단어를 외우는 방법을 정리해 줘', '매일 아침 알려 줘라는 글을 누르면 알림이 뜨는 버튼을 만들어 줘', '매일 쓸 인사말을 골라 줘', '고객에게 매주 보낼 소식지 제목을 지어 줘',
  '매일 오전 9시 정각에 시작하던 회의를 옮기는 메일을 써 줘', '매주 회의 시간을 알려 줘', '매일 아침 이메일을 확인해 주는 스크립트를 짜 줘', '우리 회사는 매일 아침 9시에 회의를 시작해요. 회의실 예약 규칙을 정리해 줘', '매일 운동 방법을 알려 줘', '하루에 한 번 실행되는 함수의 시험을 써 줘',
  'Write a function that returns every Monday in a given month', 'Build a dashboard we can check every morning', 'Summarize the report I get every Monday at 9am', 'Explain what a daily standup is', 'Draft an announcement for our weekly all-hands', 'Rename the job that sends a daily summary', 'Create a habit tracker app for things I do every day',
  'Translate this sentence: send me a report every day', 'Every morning our cron job fails. Find the bug', 'Check the script that emails customers every night', 'Give me ideas for a daily newsletter', 'Every day feels the same. Suggest something new', 'Review the checklist we use every Friday afternoon', 'Make a calendar with a quote for every day',
  'List the meetings I have every week', 'How much would it cost to send an email every hour?', 'Write a test for the scheduler that runs daily at 6am', 'Convert "every day at 9am" to a cron expression', 'Send me the template we use for the weekly report', 'Check every day in the calendar for conflicts',
];
const ON = {
  '매일 아침 9시에 새 메일을 요약해 줘': '0 9 * * *', '평일 오후 6시에 오늘 올라온 PR을 정리해서 알려 줘': '0 18 * * 1-5', '매주 금요일 오후 5시에 이번 주 이슈를 정리해 줘': '0 17 * * 5', '매일 저녁 결제 오류를 확인하고 알려 줘': '0 18 * * *', '월요일마다 지난주 일정을 정리해 줘': '0 9 * * 1',
  '매시간 새 문의를 확인해 줘': '0 * * * *', '우리 팀 캘린더를 매일 아침 확인해 줘': '0 9 * * *', '매일 뉴스를 요약해서 보내 줘': '0 9 * * *', '매주 월요일 오전 10시에 주간 보고서를 써 주세요': '0 10 * * 1', '매일 아침 날씨를 알려 주세요': '0 9 * * *',
  'Every weekday at 9am, summarize my unread emails': '0 9 * * 1-5', 'Send me a daily digest of new issues at 8am': '0 8 * * *', 'Every Friday afternoon, write a recap of merged pull requests': '0 14 * * 5', 'Please check my inbox every hour': '0 * * * *', 'Summarize new support tickets every evening': '0 18 * * *',
  'Every day at noon, tell me what changed in the repo': '0 12 * * *', "On Mondays at 10am, send me last week's closed issues": '0 10 * * 1', 'Remind me every day at 6pm to log my hours': '0 18 * * *', 'Each morning, give me a summary of overnight alerts': '0 9 * * *', 'Could you review new pull requests every weekday at 5pm?': '0 17 * * 1-5',
};
// 켜져야 하지만 꺼진 채 보이는 글: 알고 둔 것이에요. 여기 없는 글이 꺼지거나, 여기 있는 글이 켜지면 시험이 알려요
const STILL_OFF = ['매일 저녁 결제 오류를 확인하고 알려 줘', 'Every day at noon, tell me what changed in the repo', 'Remind me every day at 6pm to log my hours', 'Remind me every weekday at 5pm to submit my timesheet', 'On weekdays at 9am, tell me what is on my calendar',
  'Show me the weather at night every day', '매일 아침 출근하면 볼 수 있게 일정을 정리해 줘', '평일 오후 6시에 하루 요약을 올려 줘'];

// 규칙을 만든 뒤에 규칙을 속이려고 지은 글
const TRICKY = [
  '매일 하는 운동을 정리해 줘', '매일 업무를 정리해 줘', '매일 업무 목록을 정리해 줘', '매일 약 목록을 정리해 줘', '매일 할 일을 정리해 줘', '매일 할 일 목록을 알려 줘',
  '매일 저녁 식사 메뉴를 알려 줘', '매일 아침 식단을 알려 줘', '매주 월요일 회의 일정을 정리해 줘', '매주 월요일 회의록을 요약해 줘', '매주 금요일 배포 일정을 알려 줘', '매일 아침 회의 일정을 정리해 줘',
  '매일 9시 회의 일정을 정리해 줘', '매일 아침 8시 뉴스를 요약해 줘', '평일 아침 뉴스를 요약해 줘', '매일 보고 양식을 정리해 줘', '매일 보고서를 써 줘', '매일 업무 보고를 써 줘',
  '매주 보고서를 만들어 줘', '매일 업무 일지 정리', '매일 쓰는 표현 정리', '매주 회의 정리', '주말마다 가는 곳을 정리해 줘', '매일 바뀌는 환율을 알려 줘',
  '매일 바뀐 것을 정리해 줘', '매주 바뀐 것을 정리해 줘', '매일 올라온 이슈를 정리해 줘', '매일 아침 올라온 이슈를 정리해 줘', '매일 아침 정리해 줘. 이 문장을 영어로 번역해 줘', '매일 아침 알려 줘라고 말하는 봇을 만들어 줘',
  '"매일 아침 알려 줘"를 영어로', '매일 아침 알려 줘 이 말을 번역해 줘', '매일 알려 주는 앱', '매일 메일 보내 줘 버튼을 고쳐 줘', '매일 메일을 보내 줘야 하는 이유를 알려 줘', '매일 아침 9시에 새 메일을 요약해 줘야 하는 까닭',
  '매일 아침 메일을 확인하고 싶어 하는 고객에게 답해 줘', '서버를 매일 재시작해 주는 스크립트를 확인해 줘', '매일 메일 요약 봇 코드를 고쳐 줘', '매일 메일 정리하는 법을 알려 줘', '매일 일정 잡는 법을 알려 줘', '매일 9시 정각에 오는 메일을 분류해 줘',
  '매일 9시에 온 메일을 정리해 줘', '매일 9시에 보낼 메일을 정리해 줘', '매일 9시에 여는 상점을 알려 줘', '매일 밤 자는 시간을 정리해 줘', '매일 물 마시기 계획을 알려 줘', '매주 읽을 책을 뽑아 줘',
  '매주 토요일 영업 매장을 알려 줘', '매주 토요일마다 문 여는 병원을 알려 줘', '매주 월요일마다 회의가 있어. 일정을 정리해 줘', '날마다 새로운 사람들이 와. 인사말을 써 줘', '매일 정리해 줘야 할까요?', '매일 3시에 알려 줘',
  '매일 오후 6시로 맞춰 정리해 줘', '매시간 바뀌는 환율을 알려 줘', '한 시간마다 쉬는 계획을 정리해 줘', '매일 우리 팀이 올린 글을 정리해 줘', '매일 내가 쓴 글을 정리해 줘', '매일 새로 만드는 파일을 정리해 줘',
  '매일 새 글을 쓰는 사람을 알려 줘', '매일 어제 먹은 약을 알려 줘', 'Summarize the notes I take every day', 'Summarize the issues opened every day', 'Review the pull requests merged every Friday', 'Summarize the emails sent every Monday',
  'Check the emails that arrive every morning', 'Check the backup job that runs every night', 'Check the errors users see every day', 'Read the news site I open every day', 'Sum up what changed every day', 'Tell me what happens every Monday',
  'Tell me every day in March that has a holiday', 'List every day we missed', 'List every Monday in May', 'Write a report every manager reads every Monday', 'Write a report template for every Monday', 'Write a daily report template',
  'Write a weekly report', 'Prepare a weekly report template', 'Send me a weekly report template', 'Send me a daily summary script', 'Send me the daily report from yesterday', 'Send me an example of a daily report',
  'Send me a daily schedule', 'Give me a daily routine', 'Give me a daily workout plan', 'Give me a weekly summary template', 'Make a weekly report', 'Create a page that shows a daily summary',
  'Every day is a good day. Write a quote', 'Every day users report bugs. Sum them up', 'Every day users report bugs', 'Every morning I check my email. Suggest a better routine', 'Every morning emails pile up. Sort them', 'Every Monday report due. Help me write it',
  'Every week we ship a release. Write the notes', 'Every Friday review meeting notes template', 'Every day at 9am the server restarts. Check the logs', 'Every hour the job fails, tell me why', 'Every weekday check-in template', 'Remind me what I do every Monday',
  'Remind me to review the report Sam sends every Friday', 'Explain every day at 9am in cron', 'Say "send me a report every day" in Korean', 'Translate: every morning, sum up my inbox', 'Every morning, sum up my inbox. Translate this to Korean', 'Can you explain how to check email every morning?',
  'Should I check my inbox every hour?', 'Do people check email every hour?', 'Stop checking my inbox every hour', 'Draft a policy to back up every night', 'Write tests for the daily digest at 8am', 'Fix the weekly summary email',
  'Rewrite my daily update', 'Improve our weekly newsletter', 'Send me a list of things to do every morning', 'Post a poll every team member can answer', 'Daily standup notes. Clean them up', 'Weekly report',
  'Share the calendar we use every week', 'Check mail customers send every day', 'Check the calendar every day we have meetings',
];

// 둘째 검토가 지은 글 60개와, 거기서 켜진 글의 이웃 25개(증상·코드·방법을 묻는 글, 뒤 문장이 거둔 부탁, 한 번 써 달라는 글)
const REVIEWED_2 = [
  '매일 자정에 백업 스크립트를 검토해 줘', '매일 새벽 3시에 재시작 코드를 리뷰해 줘', '매시간 도는 워커의 메모리 누수를 찾아 줘', 'cron 표현식 0 9 * * * 이 매일 아침 9시가 맞는지 확인해 줘', '매일 0시에 초기화되는 카운터 로직을 점검해 줘', '스케줄러가 매주 월요일마다 실행되게 고쳐 줘',
  'Review the function that sends mail every day', 'Check my crontab entry: every day at 9am run backup.sh', 'Refactor the every-hour sync loop', 'Every night at 2am the ETL runs, check the SQL',
  '밤마다 기침 대처법을 알려 줘', '매일 아침에 두통 이유를 알려 줘', '매주 월요일에 배포 실패 이유를 알려 줘', '새벽마다 서버 재부팅 이유를 확인해 줘', '매일 밤 11시쯤 와이파이가 끊겨. 원인을 알려 줘', '한 시간마다 로그아웃돼요. 확인해 주세요',
  '매일 오후에 앱이 느려지는데 점검해 줘', 'Every Monday our site slows down, please check the logs', 'I get a headache every evening. Tell me why', 'My laptop reboots every night, look at the logs',
  '팀장이 "매일 아침 새 이슈를 정리해 줘"라고 했어. 답장을 써 줘', '고객 요청: 매일 아침 9시에 보고서를 보내 주세요', '친구가 매주 금요일마다 메일을 정리해 달래. 거절하는 말을 알려 줘', '아래 문장을 다듬어 줘\n매일 아침 9시에 새 메일을 요약해 줘', '매일 아침 메일을 요약해 줘, 라는 요청이 왔어',
  'Boss said: every morning, send me a report', 'He asked "check my inbox every hour". What should I say?', 'Every morning, sum up my inbox. That is what the client wrote', 'Rewrite this request: summarize new issues every day',
  '예전에는 매일 아침 메일을 정리했어', '지난달에 매일 아침 보낸 알림을 정리해 줘', '작년에 매주 월요일마다 쓴 회고를 요약해 줘', '어제까지 매일 9시에 보고를 받았어. 요약해 줘', 'Last year I checked my inbox every hour', 'Summarize what I wrote every Friday in October', 'We used to send a report every Monday. Find them', 'List the backups we made every night last week',
  '메일이 매일 100통 넘게 오면 정리해 줘', '매일 아침 비가 오면 알려 줘', '매주 월요일이 휴일이면 알려 줘', '서버가 매시간 멈추면 로그를 확인해 줘', '회의가 매일 있으면 일정을 정리해 줘', 'If I get mail every day, sort it', 'When the build fails every night, tell me', 'Unless it is a holiday, we meet every Monday. List the dates',
  '매일 아침 새 메일을 요약해 줘. 아직 켜지 마', '매일 알려 주지 마', '매일 아침 정리해 줄 필요는 없어', '매주 월요일에 새 이슈를 정리해 줘. 이제 이건 하지 마', 'Do not send me a report every day', 'Every morning, sum up my inbox. Never mind', "Every morning, sum up my inbox. Don't start yet", 'Stop sending me a daily report',
  '매주 금요일에 release 절차를 정리해 줘', '평일 9시에 standup 규칙을 정리해 줘', 'daily standup 노트를 요약해 줘', 'every day 쓰는 영어 표현을 알려 줘', 'weekly report 양식을 보내 줘', 'Every Monday 라는 노래 가사를 알려 줘',
  '매일 새벽에 복통 이유를 알려 줘', '밤마다 층간 소음 대처법을 알려 줘', '아침마다 코피 이유를 알려 줘', '매주 월요일에 휴무 식당을 알려 줘', '매일 자정에 삭제 쿼리를 검토해 줘', '매일 9시에 알림 코드를 리뷰해 줘', '매주 금요일에 회식 장소를 추려 줘', '매시간에 재시도 로직을 점검해 줘', '주말마다 부부 싸움 이유를 알려 줘', '새벽마다 서버 다운 원인을 알려 줘', '매일 아침에 스트레칭 순서를 알려 줘', '밤마다 아기 울음 이유를 알려 줘',
  '매일 아침 새 메일을 요약해 줘. 지금은 하지 마', '매일 아침 새 메일을 요약해 줘. 자동으로 돌리지 마', '매일 아침 새 메일을 요약해 줘. 매일 하지는 마', "Every morning, sum up my inbox. Don't run it daily", 'Every morning, sum up my inbox. Do not schedule this', "Every morning, sum up my inbox. Don't do it every day",
  'Give me a daily report of a fictional police station', 'Give me a weekly recap of season two', 'Send me a daily report for my novel', 'Every night, show me how to fall asleep', 'Every Monday, tell me why I feel tired', 'Every morning, tell me why my back hurts',
];
const ON_2 = ['매일 아침 8시에 읽지 않은 메일을 요약해서 보내 줘', '평일 오전 9시에 오늘 일정을 알려 줘', '매주 월요일 오전 9시에 지난주 커밋을 정리해 줘', '매일 오후 5시에 새 문의를 모아서 메일로 보내 줘', '한 시간마다 새 알림을 확인해 줘', '새 댓글을 매일 저녁 7시에 정리해 줘', '금요일마다 이번 주 이슈를 요약해 줘', '매일 아침 깃허브 이슈를 정리해 줘', '매주 금요일 오후 4시에 주간 보고서를 작성해 주세요', '매일 밤 10시에 오늘 받은 메시지를 짧게 요약해 줘', '평일마다 날씨를 알려 줘', '매일 정오에 뉴스를 세 줄로 요약해 줘',
  'Every morning at 8, summarize unread Slack messages', 'Send me a weekly summary of closed issues', 'Check the error logs every hour', 'Every Friday at 4pm, write a weekly report', 'Remind me every weekday at 5pm to submit my timesheet', 'List new pull requests every morning', 'Please send me a daily report at 7am', 'On weekdays at 9am, tell me what is on my calendar'];
// 처음부터 끝까지 읽는 규칙으로 바꾸기 전에 지은 글 60개: 아는 자료 이름을 넣어 속이는 글, 뒤 문장, 정해 둔 동안만, 남이 하는 일
const FRESH = [
  '매일 아침 새 이슈를 정리해 줘. 이번 주만', '매일 아침 새 이슈를 정리해 줘. 내일부터 휴가야', '매일 아침 새 메일을 요약해 줘? 이게 되나요', '매일 아침 새 메일을 요약해 줘. 라고 적힌 쪽지가 있어', '매일 아침 새 메일을 요약해 줘\n(예시 문장)', '예: 매일 아침 새 메일을 요약해 줘',
  '매일 아침 새 메일을 요약해 줘 같은 부탁을 잘 적는 요령을 알려 줘', '매일 아침 메일 제목 짓는 요령을 알려 줘', '매일 아침에 이슈 템플릿을 정리해 줘', '매주 월요일에 메일 서식을 정리해 줘', '매주 금요일에 PR 규칙을 요약해 줘', '매일 9시에 로그 보관 정책을 검토해 줘',
  '매일 밤 10시에 오류 재현 방법을 알려 줘', '매시간 알림 설정을 확인해 줘', '매주 월요일에 일정 앱을 추천해 줘', '매일 아침 뉴스 앵커 이름을 알려 줘', '매일 아침에 메일 서버 이전 계획을 정리해 줘', '매일 저녁 7시에 날씨 위젯 코드를 리뷰해 줘',
  '매일 새벽에 로그 수집기를 점검해 줘', '매일 아침에 이슈 번호 붙이는 법을 정리해 줘', '매일 아침 새 이슈를 정리해 주던 봇을 고쳐 줘', '매일 아침 새 이슈를 정리해 줬으면 좋았을 텐데', '매일 아침 새 이슈를 정리해 줘도 될까', '매일 아침 새 이슈를 정리해 줘서 고마워',
  '매일 아침 새 이슈를 정리해 줄 사람을 찾아 줘', '오늘만 매일 아침 하던 대로 새 이슈를 정리해 줘', '내일 아침 9시에 새 이슈를 정리해 줘', '이번 주 평일 아침에 새 이슈를 정리해 줘', '휴가 동안 매일 아침 새 메일을 요약해 줘', '12월까지 매주 월요일에 새 이슈를 정리해 줘',
  '매일 아침 새 이슈를 정리해 줘야 해서 힘들어', '매주 월요일에 새 이슈 세 개를 만들어 줘', '매일 아침 새 메일을 요약해 줘와 비슷한 예문을 보내 줘', '매일 아침 고객에게 보낼 메일을 읽어 줘', '팀장님은 매일 아침 새 이슈를 정리해 줘요', '김 대리가 매주 월요일에 지난주 PR을 요약해 줘요',
  '매일 아침 일정을 정리해 주세요라고 쓰인 문구를 다듬어 줘', '매주 월요일에 지난달 커밋을 모두 지워 줘',
  'Every morning, summarize new issues. Just this week', 'Every morning, summarize new issues. Is that a good prompt?', 'Every morning, summarize new issues is what the ticket says', 'Every morning, summarize the chapter I paste', 'Every Monday, review my essay draft', 'Every weekday at 9am, check the code in my calendar app',
  'Every morning, check issues in my marriage', 'Every evening, read the news anchor script', 'Every Friday, summarize the rules for pull requests', 'Every night, back up script review', 'Each morning, tell me how email works', 'Daily at 9am, summarize new issues until Friday',
  'Example: every morning, summarize new issues', 'Every morning summarize new issues for one week', 'Should you check new emails every morning?', 'Who can check my inbox every morning?', 'Every morning I summarize new issues', 'My bot: summarize new issues every morning',
  'Summarize new issues every morning, or maybe not', 'Summarize new issues every morning except when I am away', 'Show me issues with running email jobs every night', 'Send me a daily report of my dreams',
];

// 셋째 검토가 지은 글: 자료의 날이 되풀이보다 길어 꺼져야 하는 것 26, 둘로 읽히지만 맡길 일을 적는 칸이라 켜는 것 28, 흔한 부탁 40
const LONGER = [
  '어제 날씨를 매시간 보여 줘', '어제 로그를 매시간 정리해 줘', '어제 서버 로그를 한 시간마다 요약해 줘', '어제 오류를 매시간 정리해 줘', '지난주 커밋을 매일 정리해 줘', '지난주 이슈를 매일 요약해 줘', '지난주 날씨를 매일 보여 줘', '어제 온 메일을 매시간 정리해 줘',
  '지난주에 들어온 문의를 매일 분류해 줘', '지난 주 배포 결과를 매일 보여 줘', '오늘 날씨를 매시간 알려 줘', '오늘 일정을 매시간 보여 줘', '어제 서버 오류를 1시간마다 보여 줘', '지난주 서버 로그를 매일 요약해 줘', '어제 고객 문의를 한 시간마다 분류해 줘', "Show me yesterday's weather every hour",
  "Show me yesterday's error logs hourly", "List last week's commits every day", "Summarize yesterday's errors hourly", "Show me today's weather hourly", "Show me last week's weather daily", "Collect yesterday's alerts every hour", "Give me a daily summary of last week's commits", "Send me a daily report of last week's errors",
  "Show me last week's tickets every day", "Show me yesterday's server logs every hour",
];
const BOTH_WAYS = [
  '매시간 날씨를 보여 줘', '매주 일정을 보여 줘', '매일 일정을 보여 줘', '매주 일정을 정리해 줘', '매주 뉴스를 보여 줘', '매일 알림을 보여 줘', '매일 로그를 보여 줘', '매일 커밋을 보여 줘',
  '매시간 로그를 보여 줘', '매일 아침 일정을 보여 줘', '매주 알림을 보여 줘', '매일 저녁 일정을 보여 줘', '매 저녁 일정을 정리해 줘', '매일 밤 일정을 보여 줘', '평일 아침에 일정을 보여 줘', '매주 토요일에 날씨를 알려 줘',
  'Show me the weather on weekends', 'Show me my calendar on weekdays', 'List all commits on Fridays', 'Show me the weather hourly', 'Show me my calendar on Mondays', 'Check my calendar on Fridays', 'Show me the news on Sundays', 'Show me our calendar every weekend',
  'Tell me the weather every weekend', 'List my messages on Sundays', 'Show me all emails on weekends', 'Show me the weather at night every day',
];
const COMMON = [
  '매일 아침 할 일을 정리해 줘', '매일 아침 뉴스를 요약해 줘', '매일 아침 날씨와 일정을 알려 줘', '매일 아침 날씨랑 일정 알려줘', '매일 아침 9시에 어제 온 메일을 정리해 줘', '매일 아침 주요 뉴스를 알려 줘', '매일 아침 IT 뉴스 요약해줘', '매일 아침 이슈 정리',
  '매일 아침 새 PR 목록을 보내 줘', '매일 아침 어제 한 일을 정리해 줘', '매일 아침 안 읽은 메일 요약해서 슬랙으로 보내줘', '매일 아침 팀 채널에 오늘 일정을 올려 줘', '매일 아침 8시 반에 일정을 알려줘', '매일 아침 GitHub 이슈를 확인해줘', '매일 아침 중요한 메일만 골라서 알려줘', '매일 아침 밀린 리뷰를 알려 줘',
  '매일 아침 어제 병합된 PR을 요약해 줘', '매일 아침 서버 상태를 확인해 줘', '매일 아침 매출을 정리해 줘', '매일 아침 어제 회의록을 요약해 줘', '매일 저녁 오늘 한 일을 정리해 줘', '매주 금요일에 주간 보고를 써 줘', '매주 월요일 아침 주간 보고서를 만들어 줘', '매주 월요일 오전 9시에 이번 주 일정을 알려줘',
  '평일 아침마다 새 이슈를 정리해줘', '매시간 서버 로그를 확인하고 문제가 있으면 알려 줘', '퇴근 전에 매일 할 일을 정리해 줘', '매일 오후 6시에 오늘 커밋을 정리해서 채널에 올려 줘', '매일 아침 채널 대화를 요약해 줘', '매일 아침 읽지 않은 메시지를 정리해 주세요', 'Every morning, summarize my unread emails', 'Every morning, give me the top news',
  'Every day at 9am, send me the weather', 'Summarize my inbox every morning', 'Every Monday, list open pull requests', 'Every morning, tell me what changed yesterday', 'Every Friday, write a weekly report', 'Every morning, check my calendar and email', 'Every weekday morning, post open issues to the channel', "Each morning, send me a summary of yesterday's commits",
];
// 표를 넓히기 전에 지은 글: 꺼져야 하는 것 100, 흔한 부탁 60
const FRESH_2 = [
  '어제 매출을 매시간 알려 줘', '어제 회의록을 한 시간마다 요약해 줘', '지난주 매출을 매일 정리해 줘', '지난주 회의록을 매일 아침 요약해 줘', '매시간 어제 한 일을 정리해 줘', '매일 지난주에 온 메일을 요약해 줘', '평일 아침에 지난주 리뷰를 정리해 줘', '매시간 오늘 매출을 보여 줘',
  '매일 할 일을 표로 보여 줘', '매일 할 일 앱을 추천해 줘', '매일 한 일을 정리해 줘', '매일 아침 할 일 적는 법을 알려 줘', '매주 할 일을 정리해 줘', '매일 회의록 양식을 보내 줘', '매주 금요일에 주간 보고 양식을 올려 줘', '매주 금요일에 주간 보고 쓰는 법을 알려 줘',
  '매일 리뷰 답글 예시를 보여 줘', '매일 아침 상태 메시지를 정리해 줘', '매일 아침 대화 주제를 알려 줘', '매일 아침 매출을 올려 줘', '매일 알림 소리를 올려 줘', '매일 아침 가격을 올려 줘', '매일 아침 온라인 상태를 바꿔 줘', '매일 아침 할 일을 대신해 줘',
  '매주 월요일에 매출을 두 배로 만들어 줘', '매일 아침 이슈를 모두 닫아 줘', '매일 아침 매출이 떨어져', '매일 서버 상태가 이상해', '매시간 서버 상태를 확인하느라 힘들어', '매일 회의록을 쓰는 게 귀찮아', '매주 금요일에 주간 보고를 써야 해', '매일 아침 밀린 리뷰가 쌓여 있어',
  '매일 밀린 메일 때문에 스트레스야. 방법을 알려 줘', '매시간 서버 상태를 확인하는 코드를 짜 줘', '매일 매출을 집계하는 쿼리를 확인해 줘', '매일 아침 할 일을 보내는 봇을 만들어 줘', '매시간 서버 로그를 확인하고 문제가 있으면 알려 주는 스크립트를 짜 줘', '매일 리뷰를 모아 주는 크롤러를 고쳐 줘', '"매일 아침 할 일을 정리해 줘"를 영어로', '매일 아침 주요 뉴스를 알려 줘라고 쓴 글을 고쳐 줘',
  '예시: 매주 금요일에 주간 보고를 써 줘', '매일 아침 이슈 정리라는 제목을 지어 줘', '매일 아침 이슈 정리 표', '매일 아침 이슈 정리 방법', '지난달까지 매일 아침 매출을 정리해 줬어', '어제까지 매일 할 일을 알려 줬지', '매일 아침 매출을 정리해 줘. 이번 달만', '매출이 떨어지면 매일 아침 알려 줘',
  '매일 아침 할 일을 알려 줘. 주말은 빼고', '매일 아침 대화를 요약하지 마', '매일 서버 상태를 확인해 줘. 농담이야', '매일 아침 주요 뉴스를 알려 줘 말고 날씨만', '매일 아침 리뷰를 알려 줄 필요 없어', '동료가 매일 아침 할 일을 정리해 줘', '팀장님이 매주 금요일에 주간 보고를 써 줘', '우리 팀은 매일 회의록을 정리해',
  '매일 아침 어머니에게 할 일을 알려 줘야 하나', '매일 아침 할 일을 정리해 줘도 소용없어', '매일 저녁 리뷰를 써 줘', '매일 아침 대화를 나눠 줘', "Give me yesterday's sales every hour", "Summarize yesterday's meeting notes hourly", "Show me last week's sales every day", "Every hour, list last week's tasks",
  "Every day, send me last week's reviews", "Send me a daily summary of last week's tickets", 'Give me a to-do list template for every morning', 'Every Friday, write a weekly report template', 'Write a weekly report on penguins', 'Write a weekly report about our dog every Friday', 'Every morning, raise sales', 'Every morning, boost my reviews',
  'Every day, post a status', 'Every hour, change the server status', 'Sales drop every morning', 'The server status page breaks every hour', 'My tasks pile up every Monday', 'I write a weekly report every Friday', 'We review sales every Monday', 'Every Friday I post open issues to the channel',
  'Write a script that checks the server status every hour', 'Build a bot that posts the top news every morning', 'Fix the query that counts sales every night', 'Review the code that posts to the channel every morning', '"Every Friday, write a weekly report"', 'Translate: every morning, give me the top news', 'Every morning, give me the top news is my prompt', 'Every morning, give me the top news. Only in January',
  'Every morning, give me the top news unless I am on vacation', 'Every Friday, write a weekly report. Not now', "Don't post open issues to the channel every morning", 'Stop giving me the top news every morning', 'You gave me the top news every morning', 'Last month, every Friday, write a weekly report', 'Kim posts open issues to the channel every morning', 'What is a good to-do list for every morning?',
  'How do I check the server status every hour?', 'Top news sites to read every morning', 'Every morning to-do list template', 'Every morning, post a review of my restaurant',
];
const ASKED = [
  '매일 아침 안 읽은 메일을 정리해 줘', '매일 아침 8시에 오늘 할 일을 알려 줘', '매일 아침 밀린 이슈 목록을 보여 줘', '매일 아침 중요한 알림만 추려서 보내 줘', '매일 저녁 6시에 오늘 한 일을 정리해서 올려 줘', '매일 아침 날씨 알려줘', '매일 오전 9시 30분에 새 문의 목록을 채널에 올려 줘', '평일 아침 9시에 밀린 PR을 알려 줘',
  '매주 월요일 아침 지난주 매출을 정리해 줘', '매주 금요일 오후 5시에 주간 보고를 작성해 줘', '매일 아침 고객 리뷰를 요약해 줘', '매일 아침 어제 채널 대화를 세 줄로 요약해 줘', '매일 밤 11시에 오늘 커밋 목록을 정리해 줘', '매시간 서버 상태를 확인해 줘', '매시간 새 문의가 있는지 확인해 줘', '매일 아침 일정이랑 할 일을 알려 줘',
  '매일 아침 뉴스랑 날씨를 요약해서 보내 줘', '매주 수요일에 밀린 리뷰 목록을 보내 줘', '매일 아침 경제 뉴스를 요약해 줘', '매일 아침 AI 뉴스 세 개만 알려 줘', '매일 퇴근 전에 오늘 커밋을 정리해 줘', '매주 월요일 오전 10시에 이번 주 할 일을 정리해 줘', '매일 아침 주요 이슈랑 PR을 정리해 줘', '매일 오후 2시에 배포 상태를 확인해 줘',
  '매일 아침 어제 매출을 알려 줘', '매일 저녁 회의록을 정리해서 슬랙으로 보내 줘', '매일 아침 실패한 배포를 알려 줘', '매일 아침 새 댓글 확인해 줘', '매주 금요일에 이번 주 한 일을 정리해 줘', '매일 점심에 새 메일 있으면 알려 줘', '매일 아침 출근하면 볼 수 있게 일정을 정리해 줘', '평일 오후 6시에 하루 요약을 올려 줘',
  '매일 아침 GitHub 알림을 모아 줘', '한 시간마다 중요한 메일을 확인하고 알려 줘', '매일 아침 팀 일정을 채널에 공유해 줘', 'Every morning, send me my to-do list', 'Every day at 8am, give me my schedule', 'Every morning, post the top news to the channel', 'Every Friday at 5pm, write a weekly report', 'Every weekday at 9am, list open issues',
  'Check the server status every hour', "Every morning, summarize yesterday's meeting notes", "Every Monday, send me last week's sales", 'Summarize new reviews every evening', 'Every morning, send me a list of open pull requests', 'Every evening, summarize what I did today', 'Every morning, give me the weather and my calendar', 'Send me the latest tech news every morning',
  "Every day at 6pm, post today's commits to the channel", 'Every morning, show me important emails', 'Every weekday morning, check for new tickets', 'Remind me of my tasks every morning', "Every Monday morning, send me this week's schedule", 'Every hour, check the error logs and tell me if something is wrong', 'Every night, summarize the channel conversation', 'Every Friday, send me a weekly summary of merged PRs',
  'Each morning, list overdue tasks', 'Every Thursday at 3pm, summarize open reviews', 'Every morning, tell me about new comments', 'Please summarize my inbox every weekday at 8am',
];

// 덧붙임까지 읽게 바꾸기 전에 지은 글: 꺼져야 하는 것 100, 흔한 부탁 40
const FRESH_3 = Object.values({
'한 번 보는 통계': ['매일 매출을 알려 줘', '매주 매출을 정리해 줘', '한 시간마다 매출을 보여 줘', '일요일마다 매출을 정리해 줘', '매주 리뷰를 모아 줘', '매일 리뷰를 요약해 줘', '토요일마다 리뷰를 보여 줘', '매일 회의록을 보여 줘', '매주 회의록을 정리해 줘', '날마다 매출을 요약해 줘', '매일 고객 리뷰를 분류해 줘', '매출을 매주 보여 줘',
 'Show me sales on Sundays', 'Summarize reviews on weekdays', 'List meeting notes on Thursdays', 'Show me sales every day', 'Show me reviews daily', 'Give me sales weekly', 'Show me our sales on weekdays', 'Collect customer reviews on Saturdays'],
'때가 자료를 꾸밈': ['매일 회의록을 하나로 합쳐 줘', '매일 받은 메일을 정리해 줘', '매주 받은 문의를 분류해 줘', '매일 새로 올라온 이슈 정리', '매주 월요일 회의록을 정리해 줘', '매일 아침 회의의 회의록을 요약해 줘', '금요일 회의록을 매주 정리해 줘', '매일 9시 뉴스를 요약해 줘', '평일 아침 뉴스를 보여 줘', '매주 받은 메일 목록을 보여 줘', '매일 업계 뉴스 정리', '매일 밤 방송 뉴스를 요약해 줘',
 'Summarize our Monday meeting notes', 'Summarize my daily tasks', 'Show me the weekly schedule', 'Review the Friday meeting notes', 'Summarize the morning news', 'List weekend sales', 'Check the hourly logs', 'Summarize the nightly errors'],
'다른 뜻': ['매일 아침 업계 사람을 소개해 줘', '매일 아침 배포를 해 줘', '매일 아침 배포를 확인해 줘', '매일 아침 브리핑 자료를 만들어 줘', '매일 아침 새 이슈 세 개를 닫아 줘', '매일 아침 메일 세 통을 써 줘', '매일 아침 실패한 사업 이야기를 알려 줘', '매일 아침 새 메일이 오게 해 줘', '매일 아침 새 옷이 있는지 확인해 줘', '매일 아침 받은 선물을 정리해 줘', '매일 아침 새 친구가 있으면 알려 줘', '매일 아침 브리핑해 줘',
 'Every morning, remind me to check my tasks', 'Every morning, tell me about penguins', 'Every morning, check for ghosts', 'Every morning, let me know about your day', 'Every day, remind me of my mother', 'Every morning, check for a new job', 'Every morning, deploy the app', 'Every hour, remind me to drink water'],
'지난 자료': ['지난주 회의록을 매일 아침 9시에 정리해 줘', '어제 매출을 한 시간마다 확인해 줘', '지난주에 받은 메일을 매일 요약해 줘', '오늘 매출을 매시간 알려 줘', '어제 실패한 배포를 매시간 알려 줘', '지난달 회의록을 매일 아침 요약해 줘', '작년 리뷰를 매일 아침 보여 줘', '지난주 업계 뉴스를 매일 아침 알려 줘', '2024년 매출을 매일 아침 알려 줘', '지난 분기 리뷰를 매주 월요일에 정리해 줘', '이번 주 새 문의가 있는지 매시간 확인해 줘', '어제 온 리뷰를 매시간 정리해 줘',
 "Every hour, check for yesterday's errors", "Every day, remind me of last week's tasks", "Tell me about last week's comments every day", "Every morning, show me last month's sales", "Let me know about yesterday's alerts hourly", "Every weekday morning, summarize last week's reviews", "Every morning, list last year's meeting notes", "Every hour, show me today's sales"],
'덧말·조건·인용': ['매일 아침 새 이슈를 정리해 줘. 오늘은 쉬고', '매일 아침 새 이슈를 정리해 줘. 그런데 이게 맞는 문장이야?', '매일 아침 새 메일이 있으면 알려 줘. 나 휴가일 때만', '매일 아침 실패한 배포를 알려 줘. 테스트니까 켜 두지는 마', '매일 아침 업계 뉴스를 요약해 줘. 이걸 영어로 옮겨 줘', '매일 아침 할 일을 알려 줘. 3월까지만', '매일 아침 새 문의가 있는지 확인해 줘 라고 시켰어', '아래처럼 말하는 봇이 필요해. 매일 아침 새 메일을 요약해 줘', '매일 아침 매출을 알려 줘. 아니다 됐어', '매일 아침 일정을 알려 줘, 출장 중일 때는 말고', '매일 아침 새 이슈를 정리해 줘. 이 부탁에 맞는 이름을 지어 줘', '매일 아침 날씨를 알려 줘. 비 오는 날만',
 'Every morning, summarize new issues. Hold off for now', 'Every morning, check for new tickets. Only while I travel', 'Every morning, list my tasks. Is this phrased well?', 'Every morning, summarize my inbox. Turn this into a poem', 'Every morning, check for new tickets until March', 'Every morning, tell me about new comments. Actually, forget it', 'Every morning, summarize new issues. This is an example', 'Here is a prompt: every morning, summarize new issues'],
}).flat();
const ASKED_3 = ['매일 아침 새 문의가 있는지 확인해 줘', '매시간 새 오류가 있는지 확인해서 알려 줘', '매일 아침 안 읽은 메일 있으면 알려 줘', '한 시간마다 새 메시지가 있으면 알려 줘', '매일 아침 경제 뉴스 다섯 개만 알려 줘', '매일 아침 주요 뉴스 3개만 요약해 줘', '매일 아침 실패한 배포를 정리해 줘', '매일 저녁 실패한 배포 목록을 보여 줘', '매일 아침 업계 뉴스를 알려 줘', '매일 아침 새로 들어온 문의를 분류해 줘', '매일 아침 9시에 오늘 일정을 브리핑해 줘', '매일 저녁 받은 메일을 정리해 줘', '매일 아침 매출을 알려 줘', '매주 월요일 9시에 매출을 정리해 줘', '매일 저녁 새 리뷰를 모아 줘', '매주 금요일 오후 5시에 회의록을 정리해 줘', '매일 아침 새 이슈를 정리해 줘. 짧게 써 줘', '매일 아침 새 이슈를 정리해 줘. 담당자도 적어 줘', '매일 아침 주요 뉴스를 요약해 줘. 영어로', '매일 아침 할 일을 알려 줘. 급한 것부터', '안녕하세요. 매일 아침 일정을 알려 주세요', '매일 아침 메일을 요약해 줘, 세 줄로', '매일 아침 새 PR을 알려 줘. 링크도 붙여 줘. 고마워', '매일 아침 날씨를 알려 줘. 이모지는 쓰지 마',
 'Every morning, check for new issues', 'Check for failed deployments every hour', 'Every morning, let me know about new tickets', 'Every evening, tell me about new reviews', 'Remind me of my schedule every morning', 'Every Monday morning, show me sales', 'Every Monday at 9am, summarize reviews', 'Every morning, summarize new issues. Keep it short', 'Every morning, summarize my inbox. Write in Korean', 'Every morning, list my tasks. Most urgent first', "Every day at 6pm, summarize today's commits. Include links", 'Summarize new issues every morning, in three bullets', 'Every morning, give me the top news. Thanks!', 'Every morning, summarize new issues. No emojis please', 'Hi, please send me my schedule every morning', "Every Friday at 4pm, summarize this week's sales"];
// 켜질 글에 이어 적거나 앞에 붙인 말. 꺼져야 하는 것은 거둠·기간·예외·조건·인용이에요
const KO = '매일 아침 새 이슈를 정리해 줘';
const EN = 'Summarize new issues every morning';
const ADD_OFF = [...['. 근데 아직은 켜지 말아 줘', '. 일단 꺼 둬', '. 나중에 켤게', '. 지금 말고 내가 말하면', '. 없던 일로 해 줘', '. 됐어', '. 그만할래', '. 하지 말아 줘', ', 아니 하지 마', '. 자동 실행은 필요 없어', '. 직접 부를 테니 자동으로는 하지 마', '. 딱 한 번만 해 줘', '. 오늘만', '. 내일 하루만 해 줘', '. 이달 말까지', '. 1월부터 해 줘', '. 휴가 끝나면 시작해 줘', '. 월요일은 빼 줘', '. 공휴일에는 쉬어 줘', '. 주말 제외', '. 평일에만', '. 바쁜 날만 해 줘', '. 이슈가 열 개 넘으면', '. 내가 자리에 없을 때만', '. 필요할 때만 해 줘', '. 라고 팀장이 말했어', '라고 적힌 메모를 다듬어 줘', '. 이 문장을 자연스럽게 고쳐 줘', '. 위 글을 영어로 번역해 줘', '. 이렇게 말하면 되나?', '. 이런 봇을 만드는 코드를 짜 줘', '. 예전에 쓰던 글이야'].map((x) => KO + x),
 ...['지금은 말고, ', '금요일까지만 ', '비가 오면 ', '"', '예) ', '팀장이 보낸 글: ', '아래 글의 맞춤법을 봐 줘. ', '하지 말라고 했던 일: '].map((x) => x + KO),
 ...['. Not yet', ". Don't start this", '. Cancel that', '. On second thought, no', '. Leave it off for now', '. Do it just this once', ' for two weeks', ' starting next Monday', '. Skip weekends', ' except on holidays', ' when I am away', ' only if I ask', ' in case I forget', '. Is this a good prompt?', '. Translate that into Korean', '. This is what my boss wrote', ' is an example prompt'].map((x) => EN + x),
 ...['If it rains, ', 'Rewrite this: ', 'For this month only, '].map((x) => x + EN.toLowerCase())];
const ADD_ON = [...['. 짧게 써 줘', '. 영어로', '. 영어로 써 줘', '. 이모지는 쓰지 마', '. 급한 것부터', '. 급한 것부터 봐 줘', '. 세 줄로 요약해 줘', '. 다섯 줄 이내로', '. 표로 정리해 줘', '. 담당자랑 마감일도 적어 줘', '. 링크도 같이 넣어 줘', '. 제목은 굵게 해 줘', '. 담당자별로 묶어 줘', '. 중요한 것은 맨 위에 올려 줘', '. 닫힌 이슈는 빼 줘', '. 너무 길게 쓰지 마', '. 어려운 말은 쓰지 말아 줘', '. 쉽게 설명해 줘', '. 존댓말로 써 줘', '. 결과는 채널에 올려 줘', '. 슬랙으로 보내 줘', '. 최신 순으로', '. 고마워', '. 부탁해요', ', 간단하게', ' 짧게', '\n목록으로 써 줘', '. 짧게. 영어로. 링크도 붙여 줘', '. 한국어로 답해 줘', '. 제목만 보여 줘'].map((x) => KO + x),
 ...['안녕. ', '짧게 써 줘. ', '부탁이 있어요. '].map((x) => x + KO),
 ...['. Keep it brief', '. Write in Korean', '. In English please', '. Use bullet points', '. Three lines max', '. Include links', '. Also add the assignee', '. Group them by assignee', '. Sort by priority', '. Urgent ones first', '. No emojis', ". Don't use emojis", '. Skip closed issues', '. Send it to Slack', '. Thank you', ', briefly'].map((x) => EN + x), 'Hello! ' + EN];
const ADD_OFF_2 = [...['. 테스트용이라 돌아가면 안 돼', '. 당분간은 멈춰 줘', '. 이건 취소할게요', '. 근데 필요 없을 것 같아', '. 사흘만 해 줘', '. 연말까지만 부탁해', '. 새해부터 해 주세요', '. 설 연휴는 빼 줘', '. 토요일은 건너뛰어 줘', '. 회사 안 가는 날은 쉬어 줘', '. 메일이 많으면 해 줘', '. 급할 때만 알려 줘', '. 내가 휴가 갔을 때 해 줘', '. 단 팀장님이 원하시면', '. 이런 식으로 말하면 알아들어?', '. 이 말을 영어로 어떻게 해?', '. 이걸 표어로 바꿔 줘', '. 위 문장 맞춤법 봐 줘', '. 이 부탁을 세 가지로 다시 써 줘', '. 이 일을 하는 프로그램을 짜 줘', '. 이걸 엑셀 함수로 만들어 줘', '. 김 대리가 한 말이야', '. 작년에 쓰던 문구야', ' 이거 말고 다른 거', '. 아냐 관두자', '. 관둬 줘', '. 돌아가지 않게 해 줘', '. 알림 오지 않게 해 줘', '. 승인하기 전에는 돌지 마', '. 내 허락을 받고 해 줘', '. 메일 쓰지 마', '. 아무것도 하지 마', '. 매일은 너무 잦아', '. 격일로 해 줘', '. 저녁에도 해 줘', '. 시간은 8시로 해 줘', '. 두 번씩 해 줘'].map((x) => KO + x),
 ...['. Scratch that', '. Ignore this', '. Disregard the above', '. Wait for my go-ahead', '. Hold on', '. Just kidding', '. Do this for three days', '. Not on Fridays', '. Skip Sundays', '. Ask me first', '. Send it at 8 instead', '. Make this sound nicer', '. Put this in French'].map((x) => EN + x)];
const ADD_OFF_3 = [...['. 겨울에만 보내 줘', '. 회사에서만 보여 줘', '. 출장 중에 보내 줘', '. 답이 오면 알려 줘', '. 내가 물어볼 경우 알려 줘', '. 화요일 것만 보내 줘', '. 3주만 보내 줘', '. 석 달만 알려 줘', '. 방학에는 빼 줘', '. 시험 기간에 보내 줘', '. 프로젝트가 끝날 무렵 알려 줘', '. 처음 며칠은 빼 줘', '. 보내지 말아 줘', '. 알려 주지 마', '. 아무 데도 올리지 마', '. 누가 시키기 전엔 보내지 마', '. 농담이라고 적어 줘', '. 따옴표 안에 넣어 줘', '. 영어 문장으로 써 줘', '. 똑같이 따라 써 줘', '. 메모지에 써 줘', '. 이 말투로 메일을 써 줘', '. 거절하는 답장을 써 줘', '. 설정 화면을 보여 줘', '. 켜는 방법을 알려 줘', '. 왜 안 되는지 알려 줘', '. 언제 도는지 알려 줘', '. 비용이 얼마나 드는지 알려 줘', '. 생각해 볼게', '. 확정은 아니야', '. 주기는 다시 정할게', '. 시간은 비워 둬', '. 2시간 간격으로 알려 줘', '. 점심에도 보내 줘'].map((x) => KO + x),
 ...['. Show me how to disable it', '. Send it in winter', '. Send nothing', '. Use it as a template', '. Show me the settings', '. Mention that I am joking', '. Limit it to two weeks', '. Add a condition', '. Put it in quotes', '. Post it when done', '. Maybe later'].map((x) => EN + x)];
const ADD_OFF_4 = [...['. 잠깐, 아직이야', '. 설정만 해 두고 켜지는 마', '. 보류', '. 이번엔 됐어', '. 이건 지워 줘', '. 다시 말할 때까지 기다려 줘', '. 사실 이건 필요 없어', '. 이제 그만 보내 줘', '. 오늘 것만 보내 줘', '. 이번 주 것만 적어 줘', '. 3월에만 보내 줘', '. 한 달만 해 보자', '. 다음 달까지 알려 줘', '. 목요일부터 보내 줘', '. 금요일 것은 빼 줘', '. 주말에는 보내지 마세요', '. 연휴에는 올리지 마', '. 문의가 없으면 보내지 마', '. 열 개 넘을 때 알려 줘', '. 팀장이 없으면 나에게 보내 줘', '. 내가 부르면 보여 줘', '. 급한 일이 생기면 알려 줘', '. 이 글을 짧게 써 줘', '. 이 글 제목을 지어 줘', '. 라고 쓴 걸 영어로 써 줘', '. 위 내용을 표로 정리해 줘', '. 이 부탁을 정중하게 써 줘', '. 예시로 적은 거야', '. 이렇게 적으면 돼?', '. 이런 기능이 있어?', ' 하고 물어보면 뭐라고 해?', ' 이라는 규칙을 설명해 줘', '. 봇 이름도 지어 줘', '. 이걸 하는 앱을 추천해 줘', '. 월요일에는 보고서도 써 줘', '. 메일은 지워 줘', '. 고객에게 답장도 보내 줘', '. 아침에도 부탁해', '. 9시 말고 10시', '. 1시간마다 알려 줘'].map((x) => KO + x),
 ...['. Hmm, not sure yet', '. Pause it for now', '. Turn it off', '. Remove this', '. Just today', '. This month only', '. From June', '. Except Fridays', '. Skip holidays', '. If there are any', '. Whenever I ask', '. Say it more politely', '. Fix the grammar', '. Is that possible?', '. My boss asked me to', '. Do that hourly instead', '. Add it to my calendar', '. Show me a preview', ' unless it is empty', ' was what I typed'].map((x) => EN + x)];
const ADD_ON_4 = [...['. 간단하게', '. 다섯 줄로 요약해 줘', '. 영어로 요약해 줘', '. 급한 문의부터 적어 줘', '. 중요한 문의는 맨 위에', '. 보낸 사람도 같이 적어 줘', '. 날짜도 넣어 줘', '. 번호를 붙여 줘', '. 광고는 빼 줘', '. 표로 만들어 줘', '. 이모지 쓰지 마', '. 이모지는 빼 줘', '. 요점만 알려 줘', '. 오래된 순으로 보여 줘', '. 메일로 보내 줘', '. 슬랙에 올려 줘', '. 결과를 팀 채널에 공유해 줘', '. 높임말로 써 줘', '. 부탁드려요', '. 고마워!', ', 영어로', ', 링크도 넣어 줘', ' 짧게 써 줘', '\n급한 것부터', '. 담당자별로 나눠 줘'].map((x) => KO + x),
 ...['. Make it brief', '. In Korean', '. Five bullets max', '. Include the sender', '. Skip newsletters', '. Newest first', '. Group by sender', '. Send it to the team channel', '. No emoji please', '. Highlight urgent ones', '. Thanks a lot', ', in English', '. As bullet points', '. Leave out ads', '. Mention due dates'].map((x) => EN + x)];

test('꺼져야 하는 글 594개에는 하나도 켜지 않아요', () => {
  assert.deepEqual([REVIEWED, OFF, TRICKY, REVIEWED_2, FRESH, LONGER, FRESH_2, FRESH_3].map((x) => x.length), [62, 40, 123, 83, 60, 26, 100, 100]);
  assert.deepEqual([...REVIEWED, ...OFF, ...TRICKY, ...REVIEWED_2, ...FRESH, ...LONGER, ...FRESH_2, ...FRESH_3].filter(on), []);
});

test('흔한 부탁은 적은 때로 켜져요. 꺼진 채 보이는 것은 알고 둔 것뿐이에요', () => {
  assert.deepEqual([...Object.keys(ON), ...ON_2, ...BOTH_WAYS, ...COMMON, ...ASKED, ...ASKED_3].filter((x) => !on(x)), STILL_OFF);
  for (const [text, want] of Object.entries(ON)) assert.equal(cronOf(whenInText(text).when), want, text);
  const common = {
    '매일 아침 새 이슈를 정리해 줘': '0 9 * * *', '매주 월요일 9시에 지난주 PR을 요약해 줘': '0 9 * * 1', 'Every morning, summarize new issues': '0 9 * * *',
    '매일 아침 어제 바뀐 것을 정리해 줘': '0 9 * * *', 'Every morning, sum up what changed yesterday': '0 9 * * *', // 시안의 보기 글
    '새 이슈를 매일 아침 정리해 줘': '0 9 * * *', '매일 오전 10시에 메일과 오늘 일정을 요약해서 알려 줘': '0 10 * * *', '매주 월·수·금 9시에 새 댓글을 확인해 줄래요?': '0 9 * * 1,3,5', '매시간 서버 오류를 확인해 줘!': '0 * * * *',
    'Every weekday morning, check open PRs and failed logs.': '0 9 * * 1-5', 'Send me a daily summary of new issues': '0 9 * * *',
  };
  for (const [text, want] of Object.entries(common)) { const r = whenInText(text); assert.deepEqual([r?.sure, cronOf(r.when)], [true, want], text); }
});

test('이름일 수 있는 말과 뜻이 다른 말은 꺼 둬요. 조사나 때가 더 있으면 켜요', () => {
  const pairs = {
    '매일 할 일을 정리해 줘': '매일 아침 할 일을 정리해 줘', '매주 한 일을 정리해 줘': '매주 금요일에 한 일을 정리해 줘', '매일 이슈 정리': '매일 아침 이슈 정리', '매일 아침 매출을 올려 줘': '매일 아침 매출을 채널에 올려 줘', '평일 아침 뉴스를 요약해 줘': '평일 아침 오늘 뉴스를 요약해 줘',
    '매시간 이번 주 이슈를 보여 줘': '매일 이번 주 이슈를 보여 줘', '매일 지난주 이슈를 알려 줘': '매주 지난주 이슈를 알려 줘', '매일 주간 보고를 써 줘': '매주 주간 보고를 써 줘',
    'Every weekday, send me last week\'s sales': 'Every Monday, send me last week\'s sales', 'Every day, write a weekly report': 'Every week, write a weekly report',
  };
  assert.deepEqual(Object.keys(pairs).filter(on), []);
  assert.deepEqual(Object.values(pairs).filter((x) => !on(x)), []);
});

test('매출·리뷰·회의록은 도는 때가 따로 있을 때만 켜요. "on Fridays"는 도는 때가 아니에요', () => {
  const pairs = {
    '매일 매출을 보여 줘': '매일 아침 매출을 보여 줘', '매주 매출을 정리해 줘': '매주 월요일에 매출을 정리해 줘', '토요일마다 매출을 보여 줘': '토요일 아침마다 매출을 보여 줘', '매시간 리뷰를 모아 줘': '매시간 댓글을 모아 줘', '한 시간마다 매출을 알려 줘': '매일 한 시에 매출을 알려 줘',
    '매일 회의록을 정리해 줘': '매일 9시에 회의록을 정리해 줘', '매일 밤사이 들어온 리뷰를 요약해 줘': '매일 아침 밤사이 들어온 리뷰를 요약해 줘', 'Show me sales on Fridays': 'Every Friday, show me sales', 'List reviews on Mondays': 'List issues on Mondays',
    'Summarize sales on weekends': 'Summarize sales every morning', 'Every day, summarize meeting notes': 'Every day at 9am, summarize meeting notes', 'Show me sales on weekdays at 9am': 'Show me the news on weekdays at 9am',
  };
  assert.deepEqual(Object.keys(pairs).filter(on), []);
  assert.deepEqual(Object.values(pairs).filter((x) => !on(x)), ['매일 한 시에 매출을 알려 줘'], '1~6시는 오전·오후를 몰라 비워 둬요');
});

test('영어 check for·tell me about·let me know about 은 "on Sundays" 와 함께면 꺼요', () => {
  const pairs = {
    'Check for commits on Sundays': 'Check for commits every Sunday', 'Tell me about new comments on Fridays': 'Tell me about new comments every morning', 'Let me know about alerts on weekends': 'Let me know about alerts every weekend', 'On Mondays, check for new issues': 'On Mondays, check new issues',
    'Check for new tickets on Mondays at 9am': 'Every Monday at 9am, check for new tickets',
  };
  assert.deepEqual(Object.keys(pairs).filter(on), []);
  assert.deepEqual(Object.values(pairs).filter((x) => !on(x)), []);
  assert.deepEqual(['매일 새로 받은 문의를 정리해 줘', '매시간 로그가 있는지 확인해 줘'].filter((x) => !on(x)), [], '되풀이해 달라는 부탁으로 봐요');
});

test('표를 넓힌 말은 좁게만: 새로 온 것이 있으면, 실패한 배포, 개수, 그때 온 것', () => {
  const pairs = {
    '매일 점심에 메일 있으면 알려 줘': '매일 점심에 새 메일 있으면 알려 줘', '매일 아침 배포를 알려 줘': '매일 아침 실패한 배포를 알려 줘', '매일 아침 새 이슈 세 개를 만들어 줘': '매일 아침 새 이슈 세 개만 알려 줘', '매일 받은 메일을 정리해 줘': '매일 아침 받은 메일을 정리해 줘',
    '매주 월요일에 새로 들어온 문의를 정리해 줘': '매주 월요일 아침 새로 들어온 문의를 정리해 줘', 'Every morning, check for deployments': 'Every morning, check for failed deployments', 'Every morning, remind me to check my tasks': 'Every morning, remind me of my tasks',
  };
  assert.deepEqual(Object.keys(pairs).filter(on), []);
  assert.deepEqual(Object.values(pairs).filter((x) => !on(x)), ['매주 월요일 아침 새로 들어온 문의를 정리해 줘'], '"월요일 아침" 뒤에는 조사가 있어야 해요');
});

test('덧붙인 말: 어떻게 써 달라는 말이면 켜 두고, 거둠·기간·예외·조건·인용이거나 모르는 말이면 꺼요. 때는 그대로 읽어요', () => {
  assert.deepEqual([ADD_OFF, ADD_OFF_2, ADD_OFF_3, ADD_OFF_4, ADD_ON, ADD_ON_4].map((x) => x.length), [60, 50, 45, 60, 50, 40]);
  assert.deepEqual([...ADD_OFF, ...ADD_OFF_2, ...ADD_OFF_3, ...ADD_OFF_4].filter(on), []);
  assert.deepEqual([...ADD_ON, ...ADD_ON_4].filter((x) => !on(x)), []);
  for (const text of [KO, 'Every morning, summarize new issues']) for (const x of ['. 메일은 보내지 마', ' 빨리', ' now', '?', '; ok', '. 매일 아침 할 일을 정리해 줘']) { const r = whenInText(text + x); assert.deepEqual([r?.sure ?? false, r?.when.time ?? '09:00'], [false, '09:00'], text + x); }
  assert.equal(on(`매일 아침 ${'새 '.repeat(4)}이슈를 정리해 줘`), false);
  assert.equal(on('짧게 써 줘. 영어로'), false, '덧붙임만으로는 켜지 않아요');
});

test('템플릿 여덟 가지의 일을 때와 함께 맡기면 켜져요. 때를 말하는 템플릿 글은 적힌 그대로도 켜져요', () => {
  const asks = {
    weekly: '매주 월요일 아침에 지난주에 한 일과 이번 주 할 일을 정리해 줘', raw: '매일 아침 새 알림을 채널에 공유해 줘', deploy: '매일 저녁 7시에 배포 결과를 확인하고 알려 줘', ci: '매일 아침 실패한 로그를 읽고 짧게 알려 줘',
    review: '평일 오전 10시에 새 PR을 검토해 줘', issues: '매일 아침 새 이슈를 분류해 줘', release: '매주 금요일 오후 5시에 이번 주 병합된 PR을 정리해 줘', deps: '매주 수요일 오전 10시에 라이브러리 새 버전을 확인해 줘',
  };
  assert.deepEqual(Object.keys(asks).sort(), TEMPLATES.map((x) => x.id).sort());
  assert.deepEqual(Object.values(asks).filter((x) => !on(x)), []);
  for (const lang of ['ko', 'en']) {
    setLocale(lang);
    assert.deepEqual(TEMPLATES.filter((x) => on(x.purpose)).map((x) => x.id), ['weekly', 'deps'], lang);
    assert.deepEqual(TEMPLATES.filter((x) => whenInText(x.purpose)).map((x) => x.id), ['weekly', 'deps'], `${lang}: 나머지는 일이 생기면 하는 봇이라 때가 없어요`);
  }
});
