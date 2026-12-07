// 앱이 대신 채널에 올리는 메모(봇·작업 흐름·서비스 봇 카드)와, 그 일을 하는 메인 프로세스가 이 Mac 의 사람에게만 보이는 글(notes.local.*).
// 채널에 올리는 글은 이 사전(ko)으로 text 를 만들고 같은 키·params 를 번역 칸(l10n)으로 함께 잠가요(core/l10n.mjs).
// 그래서 ko 값은 예전 글과 한 글자도 달라지면 안 돼요(옛 앱·찾기·AI 맥락이 text 를 읽음).
// 이 영역의 함수는 params 수 값으로 되풀이하거나 크기를 정하지 않아요(app/test/l10n.test.mjs).
import { josa as roomJosa, thisRoom } from '../../roomTerms.mjs';
import bots from './bots.mjs';

// 서비스 봇 진행 카드의 걸음: '@이름'(앱이 정한 걸음, 수가 있으면 '@이름:a:b')은 사전 글로, 그 밖(에이전트가 알린 진행)은 그대로.
const STEP = {
  prepare: '준비하는 중',
  readLinks: '연결·저장소를 읽는 중',
  pickSuggest: '둘러보고 제안을 고르는 중',
  tidyMemory: '기억을 정리하는 중',
  writeMemory: '정리한 기억을 쓰는 중',
  readMention: '부른 메시지를 읽는 중',
  readChat: '앞 대화를 읽는 중',
  worktree: '작업 폴더(worktree)를 만드는 중',
  allowed: '주인이 허용해 이어서 일하는 중',
  resume: '이어서 일하는 중',
  safe: '안전 모드로 살펴보는 중',
  work: '일하는 중',
  push: '바꾼 것을 올리는 중',
  more: (a, b) => `앞 메시지를 더 읽는 중 (${a}/${b})`,
};
// 주인의 확인을 기다리는 일(카드의 "· ○○"): '@이름' 은 사전 글, 그 밖(에이전트 도구 이름)은 그대로.
const WAIT = {
  pcWork: '서비스 봇 PC 작업',
  push: 'push·PR 만들기',
  reply: '원본에 답 보내기',
  gmailSend: '이메일 보내기(gmail_send)',
  prText: 'PR 제목·본문',
  gmailDraft: 'Gmail 답장 초안',
  calNote: 'Calendar 일정 메모',
};
const named = (table, v) => {
  if (typeof v !== 'string' || !v.startsWith('@')) return v == null ? '' : String(v);
  const [id, a = '', b = ''] = v.slice(1).split(':');
  if (!Object.hasOwn(table, id)) return v;
  const out = table[id];
  return typeof out === 'function' ? out(a, b) : out;
};
const stepText = (v) => named(STEP, v);
const waitText = (v) => named(WAIT, v);
// 걸린 시간 "6분"·"40초"·"1시간 5분"(ms 는 날것의 수)
const took = (ms) => {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) return `${s}초`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
};
const CARD_TEXT_MAX = 12000;
const clip = (t) => (t.length > CARD_TEXT_MAX ? `${t.slice(0, CARD_TEXT_MAX)}\n…(나머지는 봇 실행 기록에서 볼 수 있어요)` : t);
const failText = (code) => (typeof code === 'string' && Object.hasOwn(bots.fail, code) ? bots.fail[code] : bots.fail.run_error);
const chipLine = (p) => [p.pr ? `PR #${p.pr} ${p.url}` : p.branch ? `브랜치 ${p.branch}` : '', p.files ? `파일 ${p.files}개 바뀜` : '', p.ms ? took(p.ms) : ''].filter(Boolean).join(' · ');
const HANDOFF_POINTER = '넘길 내용은 진행 단계에서 볼 수 있어요.';
// 결과 카드의 원본 답 한 줄(serviceBots/runner.mjs): where 는 곳 이름(없으면 src 로 '원본'·'그 이메일'·'그 일정'), reason·error 는 까닭 글.
const SRC = { mail: '그 이메일', event: '그 일정' };
const at = (p) => p.where || (Object.hasOwn(SRC, p.src) ? SRC[p.src] : '원본');
const REPLY = {
  sent: (p) => `${at(p)}에 답했어요.`,
  held: (p) => `${at(p)}에 답하지 않았어요(${p.reason === '@secret' ? '비밀값을 가리지 못함' : p.reason || ''}).`,
  failed: (p) => `${at(p)}에 답하지 못했어요. 봇 화면에서 [다시 보내기]를 눌러 주세요.`,
  stopped: (p) => `${at(p)}에 답하지 않았어요(실행을 멈춤).`,
  noGoogle: (p) => `${at(p)}에 답하지 못했어요(이 Mac 에 Google 연결이 없어요).`,
  mailEmpty: () => '봇이 답장 글을 쓰지 않아 초안을 만들지 않았어요.',
  mailOutbound: () => '답장 초안에 이 Mac 의 경로·내부 주소 같은 것이 있어 주인이 만들지 않았어요.',
  mailSent: (p) => `${at(p)}에 답장을 보냈어요(주인이 허용).`,
  mailNotSent: (p) => `${at(p)} 스레드에 답장 초안을 만들었어요. 주인이 보내기를 허용하지 않아 보내지 않았어요.`,
  mailDraft: (p) => `${at(p)} 스레드에 답장 초안을 만들었어요(보내지 않음).${p.sendOff ? ' 봇에서 [보내기 허용]이 꺼져 있어 보내지 않았어요.' : ''}`,
  writeOff: () => '[일정 고치기 허용]이 꺼져 있어 일정에 메모를 남기지 않았어요.',
  noteSecret: () => '비밀값을 다 가리지 못해 일정에 메모를 남기지 않았어요.',
  noteOutbound: () => '일정 메모에 이 Mac 의 경로·내부 주소 같은 것이 있어 주인이 남기지 않았어요.',
  noteDone: (p) => `${at(p)} 설명 끝에 메모를 남겼어요.`,
  notOrganizer: (p) => `${at(p)}${roomJosa(at(p), '은/는')} 내가 만든 일정이 아니라 메모를 남기지 않았어요.`,
  relogin: (p) => `${at(p)}에 답하지 못했어요. Google 다시 로그인이 필요해요.`,
  googleError: (p) => `${at(p)}에 답하지 못했어요(${p.error || 'Google 오류'}).`,
};
// 카드 params 의 원본 답(reply: 종류, rWhere·rSrc·rReason·rError·rSendOff) → 한 줄
const replyLine = (p) => (typeof p.reply === 'string' && Object.hasOwn(REPLY, p.reply) ? REPLY[p.reply]({ where: p.rWhere, src: p.rSrc, reason: p.rReason, error: p.rError, sendOff: p.rSendOff }) : '');
const noteLine = (p) => [p.note, replyLine(p)].filter(Boolean).join('\n');

export default {
  // 받은 질문 조사(orchestrator.mjs)
  question: {
    // 화면(questionStates.js)이 이 키로 알아보고 연달아 온 질문을 "질문이 많아 조사하지 않음"으로 묶어요(옛 글은 머리말로).
    limit: '질문이 많아 {name}님의 봇이 {asker} 님의 질문을 잠시 조사하지 않아요.',
    stopped: '조사를 멈췄어요. {name} 님이 직접 답하거나 다시 조사할 거예요.',
    failed: '질문을 조사하지 못했어요. {name} 님이 직접 답하거나 다시 조사할 거예요.',
    changed: '질문이 수정되어 {name}님의 봇이 이번 조사 결과를 올리지 않았어요. 수정된 질문으로 다시 조사할 수 있어요.',
    redraft: '답을 다시 조사해 달라고 했어요.',
  },
  // 봇 호출의 답(orchestrator.mjs)
  bot: {
    refereeOff: (p) => `${thisRoom(p.dm, '에서는')} 다른 사람의 봇 호출을 받지 않아 심판을 볼 수 없어요. 다른 분의 봇에게 부탁해 주세요.`,
    // 봇의 답 끝에 붙는 한 줄(botTurn.mjs). 답 본문은 봇이 쓴 글이라 번역 칸이 없어 한국어(koT)로 붙여요.
    readBusy: '{owner}님의 확인을 기다리는 요청이 많아 파일을 읽지 못했어요',
    readDenied: '{owner}님이 파일 읽기를 허용하지 않았어요',
  },
  // 작업 흐름(flow.mjs doneBody): 할 일을 끝낸 글. 화면(flow.js flowDoneNote)이 이 키로 제목과 요약을 나눠 그려요.
  flow: {
    done: (p) => `「${p.title}」 할 일을 끝냈어요.\n\n${p.summary}${p.handoff ? `\n\n${HANDOFF_POINTER}` : ''}`.trim(),
    handoffPointer: HANDOFF_POINTER,
  },
  // 서비스 봇 진행 카드(serviceBots/post.mjs cardText). 화면(serviceBots.js cardOf)이 이 키·params 로 카드를 그려요.
  svc: {
    card: {
      running: (p) => [`⏳ 일하는 중 · ${stepText(p.step) || STEP.prepare}`, ...[p.s1, p.s2, p.s3].map(stepText).filter(Boolean).map((s) => `· ${s}`)].join('\n'),
      needsOwner: (p) => `🟠 주인의 확인을 기다려요${p.wait ? ` · ${waitText(p.wait)}` : ''}`,
      done: (p) => clip([p.result || '끝났어요.', noteLine(p) ? `(${noteLine(p)})` : '', chipLine(p) ? `— ${chipLine(p)}` : ''].filter(Boolean).join('\n\n')),
      cancelled: '⏹ 실행을 멈췄어요.',
      requeued: '⏸ 주인 Mac이 실행을 멈춰 다시 기다려요.',
      failed: (p) => `❌ 실행하지 못했어요: ${failText(p.code)}`,
    },
    // 화면이 카드 조각을 그릴 때(걸음·기다리는 일·칩·걸린 시간)
    done: '끝났어요.',
    step: (p) => stepText(p.step),
    wait: (p) => waitText(p.wait),
    chips: (p) => chipLine(p),
    branchChip: '브랜치 {branch}',
    filesChip: '파일 {n}개 바뀜',
    took: (p) => took(p.ms),
    // 결과 카드의 덧붙임(note)·결과 글(result)에 들어가는 줄. 카드 params 안의 글이라 늘 한국어(koT)로 들어가요.
    acpSafe: '(남의 글로 시작한 실행은 ACP 에이전트로 이 Mac에서 이어 일하지 않아요. 이 일을 PC에서 하려면 봇 플랫폼을 Claude·Codex 로 바꿔 주세요.)',
    pcDenied: '(봇 주인이 이 Mac에서 하는 작업을 허용하지 않았어요.)',
    result: {
      noLook: '둘러볼 연결·저장소가 없어 에이전트를 부르지 않았어요.',
      suggested: '제안 {n}개를 남겼어요.',
      noSuggest: '제안할 것이 없어요.',
      noMemory: '정리할 기억이 없었어요.',
      sameMemory: '바꿀 것이 없었어요.',
      tidied: '기억을 정리했어요.',
    },
    // 원본 답 한 줄(실행 기록의 덧붙임 글을 한국어로 남길 때, koT). 카드는 done 의 reply params 로 그려요.
    reply: REPLY,
    note: (p) => noteLine(p),
  },
  // 파일만 보낸 메시지의 본문(content.mjs): 파일이 둘 이상이면 "파일 N개"
  files: {
    count: '파일 {n}개',
  },
  // 이 Mac 의 사람에게만 보이는 글(승인 카드·알림·오류). 방에 올라가지 않아요. 메인 프로세스가 보일 때 t() 로 그려요.
  local: {
    orch: {
      agentBusy: '에이전트 화면에서 이 작업으로 일하는 중이에요. 끝난 뒤 다시 시도해 주세요.',
      isolationFailed: (p) => `${p.owner ? '내 봇이' : `${p.caller || '구성원'}님이 부른 봇이`} 안전 실행을 하지 못했어요. 설정 › 봇 › 안전 실행 상태를 확인해 주세요.`,
      limitSkipped: (p) => `${p.asker ? `${p.asker} 님이 보낸 질문이` : '내 봇이 받은 질문이'} 1시간에 ${p.n}개를 넘어 이 질문은 조사하지 않았어요. 필요하면 ‘다시 조사’를 눌러 주세요.`,
      limitPaused: (p) => `${p.asker ? `${p.asker} 님이 보낸 질문이` : '내 봇이 받은 질문이'} 1시간에 ${p.n}개를 넘어 조사를 잠시 멈췄어요. 설정 › 작업 공간에서 한도를 바꿀 수 있어요.`,
      bgEdited: '백그라운드 실행이 파일 {n}개를 고쳤어요.',
      unknownPlatform: '알 수 없는 플랫폼이에요.',
      pickFolder: '작업 공간 폴더를 먼저 선택해 주세요.',
      folderMissing: '폴더를 찾지 못했어요. 폴더를 다시 선택해 주세요.',
      signInFirst: '로그인한 뒤 사용해 주세요.',
      noHandoffEntry: '다시 할 넘겨받은 요청을 찾지 못했어요.',
      handoffDone: '이미 끝낸 요청이에요.',
      noResumeEntry: '이어 할 항목을 찾지 못했어요.',
      stillRunning: '아직 하고 있는 일이에요. 끝난 뒤 이어 해 주세요.',
      noResult: '올릴 결과를 찾지 못했어요.',
      nameNeeded: '작업 이름을 입력해 주세요.',
      noSessionYet: '아직 작업이 없어요. 한 번 물어본 뒤 이름을 바꿔 주세요.',
      noSessionToResume: '이어 갈 작업을 찾지 못했어요.',
      refereeSecret: '심판 답에 비밀값처럼 보이는 것이 있어 올리지 않았어요.',
      refereeNoAgent: '이 Mac에서 이 에이전트를 사용할 수 없어 심판을 볼 수 없어요.',
      emptyBotAnswer: '봇이 빈 답변을 보냈어요.',
      agentUnavailable: '이 Mac에서 이 에이전트를 사용할 수 없어요.',
      noAgent: '이 Mac에 연결된 에이전트가 없어요.',
      answerSecret: '답에 비밀값처럼 보이는 것이 있어 보여 드리지 못했어요.',
      claimedElsewhere: '다른 기기에서 이 질문을 조사하고 있어요.',
      requestGone: '이미 시작했거나 없는 요청이에요.',
      requestSending: '지금 보내는 중인 요청이에요.',
      answerExists: '이미 조사한 답이 있어요. 작업 공간에서 확인해 주세요.',
      badMode: '알 수 없는 실행 방식이라 실행하지 않았어요.',
      requestStopped: '요청을 멈췄어요.',
      platformChanged: '플랫폼이 바뀌어 명령을 보내지 않았어요. 다시 선택해 주세요.',
      sessionInUse: '에이전트 화면에서 이 작업을 사용하고 있어요. 끝난 뒤 다시 보내 주세요.',
      sessionManaging: '에이전트 화면에서 이 작업을 정리하는 중이에요. 끝난 뒤 다시 보내 주세요.',
      foreignIsolated: '다른 사람의 글을 다루는 실행은 안전 실행으로만 해요.',
      backgroundBusy: '작업 공간 작업의 백그라운드 실행이 끝난 뒤 다시 시작해 주세요.',
      accountChanged: '계정이 바뀌었어요.',
      questionLocked: '질문을 열 수 없어요.',
      messageWaiting: '메시지를 기다리는 중이에요. 다른 구성원이 접속하거나 승인하면 보여요.',
      signInChanged: '로그인 상태가 바뀌었어요.',
      alreadyResearching: '이미 이 질문을 조사하고 있어요.',
      redraftExists: '다시 조사한 답이 있어요. 작업 공간에서 확인해 주세요.',
      answerAccountChanged: '계정이나 채널이 바뀌어 답 처리를 멈췄어요.',
      questionDeleted: '원 질문이 삭제되어 답을 올릴 수 없어요.',
      shareUnknown: '공유 결과를 확인할 수 없어요.',
      answerOtherWindow: '다른 창에서 이 답을 처리하고 있어요.',
      researchHandled: '이미 처리한 조사예요.',
      researching: '이 질문을 조사하고 있어요.',
      answerHandled: '이미 처리한 답이에요.',
      postEmpty: '올릴 내용이 비어 있어요.',
      badCommand: '명령 모양이 맞지 않아요.',
      sendEmpty: '보낼 내용이 비어 있어요.',
      commandNeeded: '실행할 명령을 입력해 주세요.',
      cwdNeeded: '작업 폴더를 먼저 정해 주세요.',
      askNeeded: '물어볼 내용을 입력해 주세요.',
      connectAgent: '이 Mac에서 이 에이전트를 연결한 뒤 사용해 주세요.',
      sideOnlyCc: '곁 질문은 Claude Code·Codex 작업에서만 사용할 수 있어요.',
      sideChanged: '작업이나 계정이 바뀌어 곁 질문을 멈췄어요.',
      sideStopped: '곁 질문을 멈췄어요.',
      sideClosed: '곁 질문을 닫았어요.',
      cantStop: '지금은 멈출 수 없어요.',
      workAreaBusy: '작업 공간에서 일하는 중이에요. 끝난 뒤 다시 눌러 주세요.',
      positionChanged: '이어 가기 전에 작업 위치가 바뀌었어요.',
      pageFailed: '작업 기록의 다음 페이지를 읽지 못했어요.',
      terminalUnknown: '터미널이 이 작업을 사용하는지 확인할 수 없어요.',
      sessionChanged: '작업이 바뀌었어요.',
      nothingToSummarize: '요약할 새 메시지가 없어요.',
      rewindPlatform: '이 작업의 플랫폼과 맞지 않아 되감을 수 없어요.',
      rewindNotCurrent: '지금 이어 가는 작업의 말이 아니라 되감을 수 없어요.',
      sessionTidying: '이 작업을 정리하는 중이에요. 끝난 뒤 다시 눌러 주세요.',
      rewindChanged: '계정이나 작업이 바뀌어 되감기를 멈췄어요.',
      rewindNotFound: '작업에서 이 말을 찾지 못해 되감을 수 없어요.',
      nothingToUndo: '되돌릴 수 있는 변경이 없어요.',
      polishBusy: '작업 공간에서 일하는 중이에요. 끝난 뒤에 다시 다듬어 주세요.',
      polishSignIn: '로그인 상태가 바뀌어 문장 다듬기를 취소했어요.',
      polishSecret: '다듬은 글에 비밀값처럼 보이는 것이 있어 쓰지 않았어요.',
      polishCancelled: '문장 다듬기를 취소했어요.',
      shareEmpty: '공유할 내용이 비어 있어요.',
      sendFromCard: '보내기는 검토 카드에서 해 주세요.',
      taskRunning: '작업 공간에서 이 일을 하고 있어요. 먼저 멈춰 주세요.',
    },
    // 작업 흐름(flowRunner.mjs): 멈춘 할 일의 까닭(flow.held 의 '@이름')과 알림
    flow: {
      held: {
        stopped: '멈췄어요.',
        timeout: '20분이 넘게 걸려 멈췄어요.',
        fails: '두 번 연달아 끝내지 못했어요.',
        questionGone: '기다리던 질문이 없어졌어요.',
        askFailed: '질문받은 사람의 봇이 조사하지 못했어요.',
        hourLimit: '1시간 한도를 넘어 멈췄어요.',
        changed: '다른 사람이 이 할 일을 바꿨어요. 최신 상태를 확인해 주세요.',
        researchLimit: '조사 한도에서 멈췄어요. 작업 공간에 부분 결과를 남겼어요.',
        noAsker: '막혔는데 물어볼 담당자를 찾지 못했어요.',
        askPostFailed: '막혔는데 질문을 올리지 못했어요.',
        discarded: '결과를 버렸어요.',
      },
      retry: '「{title}」 할 일을 {why} [시작]을 누르면 다시 해요.',
    },
    svc: {
      roomTitle: '{name} · 서비스 봇',
      // 결과 올릴 채널이 없는 실행의 "어디서"(policy.mjs sourceWhere)와 PC 작업 확인 앞말(누가·무엇이 시작했나)
      where: {
        chat: '봇 대화',
        manual: '지금 실행',
        webhook: '웹훅',
        schedule: '예약',
        mention: '멘션',
        email: '메일',
        other: '외부',
        event: (p) => (p.event ? `${p.provider} 이벤트(${p.event})` : `${p.provider} 이벤트`),
      },
      who: {
        event: '{what}로 시작한',
        asker: '{asker}님이 부른',
        place: '{place}에서 부른',
        webhook: '웹훅으로 시작한',
      },
      stopped: '멈췄어요.',
      leaseLost: '이 Mac이 맡은 요청이 아니게 됐어요.',
      notReady: '아직 준비 중이에요. 잠시 뒤 다시 시도해 주세요.',
      pcWorkReason: (p) => `${p.who || '웹훅으로 시작한'} ‘${p.bot}’${roomJosa(p.bot, '이/가')} 이 Mac에서 일하려고 해요${p.why ? ` · ${p.why}` : ''}. 허용하면 편집 자동 수락까지의 권한으로 이어서 해요.`,
      pcWorkDetail: (p) => [p.plan, '', '**봇이 지금까지 쓴 답**', '', p.text || '(없음)'].join('\n'),
      restored: (p) => `‘${p.bot}’ 실행이 ${p.files}${roomJosa(p.last, '을/를')} 고쳐 되돌렸어요.`,
      memoryChanged: '‘{bot}’ 기억이 남이 부른 실행 뒤 바뀌었어요. 기억 탭에서 확인해 주세요.',
      suggested: (p) => `‘${p.bot}’${roomJosa(p.bot, '이/가')} 둘러보고 제안 ${p.n}개를 남겼어요. 봇 홈에서 확인해 주세요.`,
      upkeepRestored: (p) => `‘${p.bot}’ 기억 정리가 ${p.files}${roomJosa(p.last, '을/를')} 고쳐 되돌렸어요.`,
      moreFiles: '…그 밖에 {n}개',
      pushForeign: '남의 글로 시작한 ‘{bot}’ 실행이 바꾼 파일 {n}개를 저장소에 올리고(브랜치 {branch}) PR을 만들려고 해요.',
      pushCi: (p) => `‘${p.bot}’${roomJosa(p.bot, '이/가')} CI·빌드 스크립트·저장소 설정 파일을 바꿨어요. 저장소에 올리기 전에 확인해 주세요.`,
      pushCiFiles: (p) => `CI·빌드 스크립트·저장소 설정 파일이 바뀌었어요: ${p.files}${p.more ? ' 외' : ''}. 올리면 CI 가 저장소 비밀값과 함께 돌 수 있어요.`,
      pushBranchOnly: '허용하지 않으면 이 Mac 의 브랜치에만 커밋해 둬요.',
      outboundAsk: (p) => `${p.what}에 ${p.problems}${roomJosa(p.last, '이/가')} 들어 있어요. 그래도 쓸까요?`,
      replyAsk: (p) => `${p.where}에 보낼 답에 ${p.problems}${roomJosa(p.last, '이/가')} 들어 있어요. 그래도 보낼까요?`,
      replyCheck: (p) => `${p.mixed ? '남의 글이 섞인 스레드에서 부른' : '남이 시작한'} 실행의 답을 ${p.where}에 보내기 전에 확인해요. 봇의 기억·지시문·읽을 폴더 내용이 들어 있지 않은지 봐 주세요(규칙·봇 설정에서 끌 수 있어요).`,
      that: {
        mail: '그 이메일',
        event: '그 일정',
      },
      mailSendAsk: (p) => `‘${p.bot}’${roomJosa(p.bot, '이/가')} ${p.where}에 답장을 보내려고 해요. 허용하면 방금 만든 초안을 보내요.`,
    },
  },
};
