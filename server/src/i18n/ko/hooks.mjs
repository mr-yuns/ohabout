// 서비스 봇·웹훅 카드(방에 올라가는 GitHub·GitLab·Jira·Slack·Gmail·Calendar 알림 글). core/hookPresets/* 가 koT 로 text 를 만들고
// 같은 키·params 를 번역 칸(l10n)으로 함께 잠가요(core/l10n.mjs). 그래서 이 ko 글은 예전 글과 한 글자도 달라지면 안 돼요.
// params 는 날것의 값(이름·제목·주소·번호·코드·시각은 밀리초)만이고, 제목·본문은 쓴 사람의 글 그대로예요.
// 이 영역의 함수는 params 수 값으로 되풀이하거나 크기를 정하지 않아요(app/test/l10n.test.mjs).

import { josa } from '../../roomTerms.mjs';

// 줄 이어 붙이기: 빈 줄은 빼고 줄 끝 공백을 지워요(제목이 비어도 "🔀 repo#1 " 꼴로 남지 않게)
const lines = (...parts) => parts.filter(Boolean).map((s) => String(s).trimEnd()).join('\n');
const own = (table, code) => (Object.hasOwn(table, code) ? table[code] : String(code));
const by = (who) => (who ? `${who} 님이 ` : '');
const nim = (who) => (who ? `${who} 님` : '');
const dot = (...parts) => parts.filter(Boolean).join(' · ');
const into = (branch) => (branch ? `${branch}${josa(branch, '으로/로')}` : '');
const after = (who) => (who ? ` · ${who}` : '');

const GH_PR = { opened: '열었어요', closed: '닫았어요', merged: '병합했어요', reopened: '다시 열었어요', review_requested: '리뷰를 요청했어요', ready_for_review: '리뷰 준비가 됐어요' };
const GH_ISSUE = { opened: '열었어요', closed: '닫았어요', reopened: '다시 열었어요', assigned: '담당자를 정했어요' };
const GL_MR = { open: '열었어요', close: '닫았어요', merge: '병합했어요', reopen: '다시 열었어요', approved: '승인했어요' };
const GL_ISSUE = { open: '열었어요', close: '닫았어요', reopen: '다시 열었어요' };

// 그대로 올리기 글의 이벤트 이름표(core/hookPresets 의 GH_EVENT_LABEL·GL_EVENT_LABEL·JIRA_EVENT_LABEL 과 같아야 해요: app/test/hookCards.test.mjs 가 견줌)
const GH_EVENT = {
  'issue.opened': '새 이슈', 'pr.opened': '새 PR', 'pr.ready': 'PR 리뷰 준비', 'issue.closed': '이슈 닫힘', 'pr.closed': 'PR 닫힘', 'issue.assigned': '담당 지정',
  push: 'push', tag: '태그', release: '릴리스', comment: '답글', 'review.approved': '리뷰 승인', 'review.changes_requested': '변경 요청', 'review.commented': '리뷰 의견',
  'pr.review_requested': '리뷰 요청', 'label.added': '라벨', 'ci.failed': 'CI 실패', 'ci.passed': 'CI 성공', 'workflow.completed': '작업 흐름 끝',
  'pr.conflict': '병합 충돌', 'pr.merged': '병합', 'deploy.started': '배포 시작', 'deploy.succeeded': '배포 성공', 'deploy.failed': '배포 실패', 'security.alert': '보안 알림',
};
const GL_EVENT = {
  'issue.opened': '새 이슈', 'pr.opened': '새 MR', 'pr.ready': 'MR 리뷰 준비', 'issue.closed': '이슈 닫힘', 'pr.closed': 'MR 닫힘', 'issue.assigned': '담당 지정',
  push: 'push', tag: '태그', release: '릴리스', comment: '답글', 'review.approved': 'MR 승인', 'review.changes_requested': '승인 취소', 'review.commented': '리뷰 의견',
  'pr.review_requested': '리뷰어 지정', 'label.added': '라벨', 'ci.failed': '파이프라인 실패', 'ci.passed': '파이프라인 성공', 'workflow.completed': '파이프라인 끝',
  'pr.conflict': '병합 충돌', 'pr.merged': '병합', 'deploy.started': '배포 시작', 'deploy.succeeded': '배포 성공', 'deploy.failed': '배포 실패', 'security.alert': '보안 작업 실패',
};
const JIRA_EVENT = { 'issue.opened': '새 이슈', 'issue.updated': '이슈 바뀜', 'issue.transitioned': '상태 바뀜', 'issue.assigned': '담당 바뀜', comment: '답글', 'label.added': '라벨' };
// Slack·Gmail·Calendar 이벤트 이름(core/hookPresets 의 SLACK_EVENT_LABEL·GMAIL_EVENT_LABEL·CALENDAR_EVENT_LABEL 과 같아야 해요)
const SLACK_EVENT = { mention: '멘션', dm: '다이렉트 메시지', thread: '스레드 이어 말하기', message: '채널 새 메시지' };
const GMAIL_EVENT = { mail: '새 이메일' };
const CAL_EVENT = { soon: '곧 시작할 일정', invite: '새 초대' };

// 카드의 대상 이름: 늘 있는 이름(label)이거나, 앞에 낱말이 붙는 것(lk: 태그·릴리스·배포·보안, tail: 그 뒤의 값)
const ghLabel = (p) => (Object.hasOwn(GH_LK, p.lk) ? GH_LK[p.lk](p) : p.label);
const GH_LK = { tag: (p) => `${p.repo} 태그 ${p.tail}`, release: (p) => `${p.repo} 릴리스 ${p.tail}`, deploy: (p) => `${p.repo} 배포 ${p.tail}`, security: (p) => `${p.repo} 보안 알림 #${p.tail}` };
// 이름표 재료(lk·repo·tail)가 다 있나요(hooks.extLabel)
const lkFull = (p) => typeof p.repo === 'string' && ['string', 'number'].includes(typeof p.tail);
const lkLabel = (p) => (typeof p.label === 'string' ? p.label : '');
const glLabel = (p) => (Object.hasOwn(GL_LK, p.lk) ? GL_LK[p.lk](p) : p.label);
const GL_LK = { tag: (p) => `${p.repo} 태그 ${p.tail}`, release: (p) => `${p.repo} 릴리스 ${p.tail}`, deploy: (p) => `${p.repo} 배포 ${p.tail}`, security: (p) => `${p.repo} 보안 작업 ${p.tail}` };
const eventHead = (name, label, what, p) => `[${name}] ${label} ${what}${p.title ? ` · ${p.title}` : ''}${p.workflow ? ` · ${p.workflow}` : ''}${p.environment ? ` · ${p.environment}` : ''}${p.labelName ? ` · ${p.labelName}` : ''}${after(p.who)}`;
const raw = (head, url) => [head, url].filter(Boolean).join('\n');

// 일정 시각(월/일(요일) 시:분, 봇 주인 Mac 의 시간대, 없으면 Asia/Seoul). 하루 종일 일정은 날짜 글, 시각이 없으면 빈 글.
// 읽는 기기마다 다시 만들어 text 와 견주므로(l10nMatches) 기기·ICU 버전에 따라 달라지면 안 돼요:
// Intl 은 시간대의 숫자 부분(년·월·일·시·분)만 읽고(언어 설정 없는 en-US, h23), 글은 여기서 직접 이어 붙여요(요일 이름도 표로).
const when = (p) => {
  const ms = Number(p.ms);
  if (!(ms > 0)) return p.day ? `${p.day} 하루 종일` : '';
  try {
    const minute = Math.floor(ms / 60000) * 60000;
    const f = new Intl.DateTimeFormat('en-US', { timeZone: typeof p.tz === 'string' && p.tz ? p.tz : 'Asia/Seoul', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    const x = Object.fromEntries(f.formatToParts(new Date(minute)).map((part) => [part.type, Number(part.value)]));
    const local = new Date(Date.UTC(x.year, x.month - 1, x.day, x.hour % 24, x.minute));
    return `${local.getUTCMonth() + 1}/${local.getUTCDate()}(${'일월화수목금토'[local.getUTCDay()]}) ${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
  } catch { return new Date(ms).toISOString(); }
};

export default {
  // 일정 시각 글(에이전트 자료·카드 줄 공용)
  when,
  // 웹훅이 오면 올리는 글(core/hookPresets/events.mjs toMessage)
  hook: {
    github: {
      pr: (p) => lines(`🔀 ${p.repo}#${p.number} ${p.title}`, `${by(p.who)}${own(GH_PR, p.action)}${p.reviewer ? ` · 리뷰어 ${p.reviewer}` : ''}${p.base ? ` · → ${p.base}` : ''}`, p.url),
      issue: (p) => lines(`📌 ${p.repo}#${p.number} ${p.title}`, `${by(p.who)}${own(GH_ISSUE, p.action)}${p.assignee ? ` · 담당 ${p.assignee}` : ''}`, p.url),
      workflow: (p) => lines(`❌ ${p.repo} ${p.name} 실패${p.branch ? ` · ${p.branch}` : ''}`, p.url),
    },
    gitlab: {
      mr: (p) => lines(`🔀 ${p.project}!${p.iid} ${p.title}`, `${by(p.who)}${own(GL_MR, p.action)}${p.base ? ` · → ${p.base}` : ''}`, p.url),
      reviewers: (p) => lines(`🔀 ${p.project}!${p.iid} ${p.title}`, p.names ? `리뷰어 지정 · ${p.names}` : '리뷰어를 지정했어요', p.url),
      pipeline: (p) => lines(`❌ ${p.project} 파이프라인 #${p.id} 실패${p.ref ? ` · ${p.ref}` : ''}`, p.mr ? `!${p.mr} ${p.mrTitle}`.trim() : '', p.url),
      note: (p) => lines(`💬 ${p.project}${p.mark}${p.iid} ${p.title}`, `${by(p.who)}코멘트를 남겼어요`, p.url),
      issue: (p) => lines(`📌 ${p.project}#${p.iid} ${p.title}`, `${by(p.who)}${own(GL_ISSUE, p.action)}`, p.url),
    },
    jira: {
      created: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, `${by(p.who)}만들었어요${p.people ? ` · 담당 ${p.assignee || '없음'}` : ''} · 상태 ${p.status || '-'}`, p.url),
      status: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, `상태 ${p.from || '-'} → ${p.to || '-'}${after(p.who)}`, p.url),
      assignee: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, p.people ? `담당 ${p.from || '없음'} → ${p.to || '없음'}${after(p.who)}` : '담당자가 바뀌었어요', p.url),
      comment: (p) => lines(`📋 ${p.key}${p.type ? ` [${p.type}]` : ''} ${p.title}`, `${by(p.who)}코멘트를 남겼어요`, p.url),
    },
  },
  // 그대로 올리기 글(서비스 봇 연결의 이벤트 한 줄, core/hookPresets/*EventText 의 rawText)
  event: {
    github: (p) => raw(eventHead('GitHub', ghLabel(p), own(GH_EVENT, p.event), p), p.url),
    gitlab: (p) => raw(eventHead('GitLab', glLabel(p), own(GL_EVENT, p.event), p), p.url),
    jira: (p) => raw(`[Jira] ${p.key}${p.type ? ` [${p.type}]` : ''} ${own(JIRA_EVENT, p.event)}${p.title ? ` · ${p.title}` : ''}${p.event === 'issue.transitioned' ? ` · ${p.from || '-'} → ${p.to || '-'}` : p.labelName ? ` · ${p.labelName}` : ''}${after(p.who)}`, p.url),
    slack: (p) => [`[Slack] ${p.where} 새 메시지${after(p.who)}`, p.text, p.url].filter(Boolean).join('\n'),
    gmail: (p) => [`[Gmail] 새 이메일 · ${p.from}`, `제목: ${p.none ? '(제목 없음)' : p.subject}`, p.url].filter(Boolean).join('\n'),
    calendar: (p, h) => [`[Google Calendar] ${p.kind === 'invite' ? '새 초대' : `${p.minutes ? `${h.number(p.minutes)}분 뒤 ` : '곧 '}시작`} · ${p.none ? '(제목 없음)' : p.title}`, when(p), p.url].filter(Boolean).join('\n'),
  },
  // 채널에 그대로 올린 글을 화면이 카드로 그릴 때의 제목과 둘째 줄(src/lib/serviceBots.js postedCard). 잠그는 글(위 hook·event)과 따로라 고쳐도 옛 글이 어긋나지 않아요
  posted: {
    title: {
      hook: { github: { workflow: '{name} 실패' }, gitlab: { pipeline: '파이프라인 #{id} 실패' } },
      event: {
        github: (p) => (Object.hasOwn(GH_LK, p.lk) ? GH_LK[p.lk](p) : p.workflow || own(GH_EVENT, p.event)),
        gitlab: (p) => (Object.hasOwn(GL_LK, p.lk) ? GL_LK[p.lk](p) : own(GL_EVENT, p.event)),
        jira: (p) => own(JIRA_EVENT, p.event),
        slack: '{where} 새 메시지',
        gmail: '(제목 없음)',
        calendar: '(제목 없음)',
      },
    },
    sub: {
      hook: {
        github: {
          pr: (p) => dot(`${by(p.who)}${own(GH_PR, p.action)}`, p.reviewer && `리뷰어 ${p.reviewer}`, into(p.base), p.repo),
          issue: (p) => dot(`${by(p.who)}${own(GH_ISSUE, p.action)}`, p.assignee && `담당 ${p.assignee}`, p.repo),
          workflow: (p) => dot(p.branch, p.repo),
        },
        gitlab: {
          mr: (p) => dot(`${by(p.who)}${own(GL_MR, p.action)}`, into(p.base), p.project),
          reviewers: (p) => dot(p.names ? `리뷰어 ${p.names}` : '리뷰어를 지정했어요', p.project),
          pipeline: (p) => dot(p.mrTitle && `파이프라인 #${p.id} 실패`, p.ref, p.project),
          note: (p) => dot(`${by(p.who)}코멘트를 남겼어요`, p.project),
          issue: (p) => dot(`${by(p.who)}${own(GL_ISSUE, p.action)}`, p.project),
        },
        jira: {
          created: (p) => dot(`${by(p.who)}만들었어요`, p.people && p.assignee && `담당 ${p.assignee}`, p.status),
          status: (p) => dot(`${p.from || '-'} → ${p.to || '-'}`, nim(p.who)),
          assignee: (p) => dot(p.people ? `담당 ${p.from || '없음'} → ${p.to || '없음'}` : '담당자가 바뀌었어요', nim(p.who)),
          comment: (p) => dot(`${by(p.who)}코멘트를 남겼어요`),
        },
      },
      event: {
        github: (p) => dot(p.title && own(GH_EVENT, p.event), p.title && p.workflow, p.title && p.environment, p.labelName, nim(p.who), p.repo),
        gitlab: (p) => dot(p.title && own(GL_EVENT, p.event), p.title && p.environment, p.labelName, nim(p.who), p.repo),
        jira: (p) => dot(p.title && own(JIRA_EVENT, p.event), p.event === 'issue.transitioned' ? `${p.from || '-'} → ${p.to || '-'}` : p.labelName, nim(p.who)),
        slack: (p) => nim(p.who),
        gmail: '{from}',
        calendar: (p, h) => dot(p.kind === 'invite' ? '새 초대' : p.minutes ? `${h.number(p.minutes)}분 뒤 시작` : '곧 시작', when(p)),
      },
    },
  },
  // 이벤트 이름 하나(서비스 봇의 PC 작업 확인·내 확인 필요 줄, electron/serviceBots/policy.mjs sourceWhere). 모르는 코드는 그대로
  eventName: {
    github: (p) => own(GH_EVENT, p.event),
    gitlab: (p) => own(GL_EVENT, p.event),
    jira: (p) => own(JIRA_EVENT, p.event),
    slack: (p) => own(SLACK_EVENT, p.event),
    gmail: (p) => own(GMAIL_EVENT, p.event),
    calendar: (p) => own(CAL_EVENT, p.event),
  },
  // 봇을 부른 원본에 서버가 다는 안내(봇 주인 언어)
  extGuide: {
    hidden: '숨긴 주석(HTML 주석) 표시 뒤의 글은 읽지 못해요. 부르는 줄을 맨 위에 적어 새 답글로 남겨 주세요.\n\n— Oh! About 서비스 봇 안내',
  },
  // 외부 출처의 이름표(ref.label 의 다시 그릴 재료 ref.l10n, core/serviceBotText.mjs extLabelText). ko 는 저장하는 한국어 label 과 같아야 해요
  extLabel: {
    // 재료가 빠지면 label 칸(있으면) 또는 빈 글(그리는 쪽이 저장된 label 로 돌아가요. 'undefined' 를 그리지 않게)
    github: (p) => (Object.hasOwn(GH_LK, p.lk) && lkFull(p) ? GH_LK[p.lk](p) : lkLabel(p)),
    gitlab: (p) => (Object.hasOwn(GL_LK, p.lk) && lkFull(p) ? GL_LK[p.lk](p) : lkLabel(p)),
    gmail: (p) => (p.none || typeof p.subject === 'string' ? `이메일 ‘${p.none ? '제목 없음' : p.subject}’` : ''),
    calendar: (p) => (p.none || typeof p.title === 'string' ? `일정 ‘${p.none ? '제목 없음' : p.title}’ ${when(p)}`.trim() : ''),
    mailThread: '메일 스레드',
    calendarItem: '일정',
  },
};
