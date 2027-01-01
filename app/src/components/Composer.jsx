import { useBotConsent } from './BotConsent.jsx';
import EmojiPicker from './EmojiPicker.jsx';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { tSlots } from '../lib/tSlots.jsx';
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Avatar, Confirm, Icon, Leave, Menu, MenuItem, RefreshButton, Tip, escTaken } from '../ui.jsx';
import { focusOrWait } from '../lib/focusReturn.js';
import { topModal } from '../lib/noticeOwner.js';
import { PollDialog } from './Poll.jsx';
import { LadderDialog } from './Ladder.jsx';
import { clearGames, dropGame, keepGame, keptGame } from '../lib/gameDrafts.js';
import { lazyScreen } from '../lib/lazyScreen.jsx';
// 게임 고르기·설정 창은 따로 받아요(열 때까지 게임 화면 덩어리를 읽지 않음).
const GamePicker = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GamePicker, where: 'gamePicker' });
const GameSetupDialog = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GameSetupDialog, where: 'gameSetup' });
import { aiLabelOf, MAX_QUESTION_TARGETS, MSG_LIMIT, num, whenText } from '../lib/format.js';
import { dueFromChoice } from '../lib/myTurn.js';
import DuePick from './DuePick.jsx';
import { directReplyBasis } from '../lib/questionStates.js';
import { roomFiles } from '../lib/fileSource.js';
import { CHANNEL_COMMANDS, gameSlash, leadingSlash, matchSlash, removeMention, slashAt, slashLabel, stripSlash } from '../lib/slash.js';
import { gameRequest, setupDefaults, splitItems } from '../lib/games.js';
import { gameProblem } from '../../core/games/index.mjs';
import { useMentionHighlights } from '../lib/useMentionHighlights.js';
import { callsEveryone } from '../lib/mentions.js';
import { mentionAt, mentionCandidates, mentionNamesOf, resolveMentions } from '../lib/mentionPick.js';
import { AttachChips, DropHint, useAttach } from './Attach.jsx';
import { REWRITE_STYLES, canRewrite, rewriteDropReason, rewriteSourceMatches, rewriteStyle } from '../lib/rewrite.js';
import { aiOffHint, aiManualHint, answerMode, answersDirectly, groupAnswerHint, researchHint } from '../lib/askHint.js';
import { draftAfterSend, dropRecovered, restoreUnsent, swapRecovered, withSeq, withoutSeq } from '../lib/unsent.js';
import { sentenceLines } from '../lib/lines.js';
import { sharersOf, useQuoteHeld } from '../lib/heldQuote.js';
import { toWire } from '../lib/listInput.js';
import { duePassedNote, SEND_BLOCK_NOTE, WAIT_THEN_SEND, composerWarnings, duePassed, sendBlockReason } from '../lib/sendBlock.js';
import { createDraftMemo } from '../lib/roomCache.js';
import { stopFit } from '../lib/videoFit.js';
import { noteFiles } from '../lib/keptFiles.js';
import { upEditKey } from '../lib/upEdit.js';
import { heldAskKey, useHeldSend } from '../lib/useHeldSend.js';
import { createHeldAway } from '../lib/heldAway.js';
import { askLater, askSaved, sameQuestion, useAskedQuestion } from '../lib/useAskedQuestion.js';
import { NEW, draftNamesKey, newCid, questionDraftKey, replyDraftKey, recoveredQueueKey, readRecovered } from '../lib/outbox.js';
import { earlyReaders } from '../lib/pick.js';
import { QuoteFold } from './Quotes.jsx';
import { quoteRequestStep, quotesWhileAsking } from '../lib/quoteFlow.js';
import { useBlurClose } from '../lib/timers.js';
import { chipClass, hasFolded, useToolFold } from '../lib/toolFold.js';
import { aiMentionLabel, aiMentionStatusLabel, moveAiPicks, replyMentionInsert, replyMentionUntouched, resolveAiMentions } from '../../electron/aiMentionText.mjs';
import { askBotInsert, askableMembers, authorLabelOf, botMentionToken } from '../../core/botName.mjs';
import { messageText, previewFields } from '../../core/l10n.mjs';
import { followNames, saidNames } from '../../core/people.mjs';
import { parseNames } from '../lib/draftKey.js';
import { MentionRole } from './MentionList.jsx';
import { svcMentionCandidates, svcMentionRole, svcMentionsOf } from '../lib/serviceBots.js';
import { lastRoomSvcBots } from '../lib/useServiceBots.js';
import { keepMacroPick, myBotForMacro, roomMacroCandidates, roomMacroInsert, roomMacroOf, roomMacroPick, roomMacroRole, withRoomMacro } from '../lib/roomMacros.js';

import TargetMenu from './TargetMenu.jsx';
import ScheduleDialog, { ScheduledListDialog } from '../dialogs/ScheduleDialog.jsx';
import { roomScheduled, scheduleBlock, scheduledLine } from '../lib/scheduled.js';
import { activityPlainText } from '../../core/activityRequest.mjs';

// 쓰던 글은 방마다(서버·계정별로) 이 Mac 에 남겨 둡니다. 보내기에 성공했을 때만 지웁니다.
const loadDraft = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const saveDraft = (key, text) => { try { if (text) localStorage.setItem(key, text); else localStorage.removeItem(key); } catch {} };
// 답장 대상은 입력 본문과 분리해 저장합니다. `:unsent` 아래라 로그아웃·방 정리 때 함께 지워지고,
// draftRooms도 실제 본문 초안으로 세지 않습니다.
const loadReplyTarget = (key) => {
  try {
    const id = Number(localStorage.getItem(replyDraftKey(key)));
    return Number.isSafeInteger(id) && id > 0 ? { id, loading: true } : null;
  } catch { return null; }
};
const saveReplyTarget = (key, target) => {
  try {
    if (target?.id) localStorage.setItem(replyDraftKey(key), String(target.id));
    else localStorage.removeItem(replyDraftKey(key));
  } catch {}
};


// 방·스레드 입력칸마다 질문 모드·받는 사람·판정 설정·붙여 둔 첨부를 기억합니다(메모리만, 글자는 위의 초안). 첨부는 번호를 적어 두어 앱을 껐다 켜도 되살립니다(lib/keptFiles.js).
// 방을 바꿨다 돌아와도 그대로 보이고, 로그아웃·자료 지우기·방 나가기 때 App 이 비웁니다(composerMemo.drop).
export const composerMemo = createDraftMemo({ note: noteFiles, release: (ids) => { stopFit(ids); if (ids.length) window.room.dropKeptFiles?.(ids).catch(() => {}); } });
const BLANK_OPTIONS = Object.freeze([Object.freeze({ text: '', impact: '' }), Object.freeze({ text: '', impact: '' })]); // 선택지로 묻기의 빈 두 줄(바꿀 때는 늘 새 배열)
// 기다리던 보내기를 다른 대화로 옮긴 뒤에도 이어 가는 곳(lib/heldAway.js). 연결과 보내기는 App 이 이어 줍니다.
export const heldAway = createHeldAway({ memo: composerMemo, read: (key) => loadDraft(key), clear: (key) => {
  saveDraft(key, '');
  saveReplyTarget(key, null);
  composerMemo.save(key, { files: [] });
} });

// 입력 중 표시는 3초에 한 번만 보냅니다.
let lastTyping = 0;
function sendTyping(roomId, stop = false) {
  const t = Date.now();
  if (!stop && t - lastTyping < 3000) return;
  lastTyping = stop ? 0 : t;
  window.room.typing?.(roomId, stop).catch?.(() => {});
}

function aiState(member) {
  if (answersDirectly(member)) return tNow('composer.aiDirect');
  const status = member.aiStatus === 'offline' && !member.aiWhy ? tNow('chat.fmt.aiOffline')
    : member.aiStatus === 'busy' && member.aiWhy !== 'manual' ? tNow('chat.fmt.aiBusy') : answerMode(member);
  return [aiLabelOf(member.ai), status].filter(Boolean).join(' · ');
}

// threadMode: 스레드 댓글 입력칸(질문 없이 일반 글만, 입력 중 표시는 보내지 않음)
// queueOffline: 일반 글은 보내자마자 "보내는 중"으로 보이고(App 의 보낼 줄), 끊겨 있어도 줄을 섭니다. onUpEdit: 입력칸이 비었을 때 ↑ 로 내 마지막 글 고치기.
// quoteReq: 방에서 고른 글을 질문에 붙이라는 요청 { quotes, nonce }. 받으면 질문 모드로 바꾸고 입력칸 위에 "고른 글 N개"를 붙입니다.
// 옛 [작업 맡기기](입력칸의 글을 지시로 맡기기)는 3b단계에 없앴어요. 업무는 @봇 호출 → 넘기기 카드로 작업 공간에 가요(docs/ACP.md "봇 → 작업 공간 넘기기").
// onNeedAi(need, run): 내 AI 가 없을 때 선택 창부터 열고 고른 뒤 run 을 이어 하는 App 의 withAi. 있으면 [문장 다듬기]도 AI 가 없을 때 보입니다.
// botAsk: [봇에게 묻기] 요청 { nonce, reply?(인용 답장으로 걸 원문), quoteText?(스레드: 입력칸 앞에 넣을 인용 블록), held?(스레드: 쓴 사람이 허용하지 않아 인용하지 않음) }. 받으면 입력칸 앞에 "@내 봇"을 넣어요.

/** 보내기 단추의 화살표 빠짐(interact.css 의 .send[data-fly], 시안의 fly 360ms). 움직임 줄이기는 전역 규칙이 멈춰요. */
function flySend(btn) {
  if (!btn) return;
  btn.removeAttribute('data-fly');
  void btn.offsetWidth; // 연달아 보내도 처음부터 다시 재생
  btn.setAttribute('data-fly', '');
  // 화살표 움직임이 끝나면 뗍니다(타이머 없이: 화면이 사라져도 남는 일이 없음).
  const end = (e) => { if (e.animationName !== 'i-fly') return; btn.removeAttribute('data-fly'); btn.removeEventListener('animationend', end); };
  btn.addEventListener('animationend', end);
}

export default function Composer({ onToast, roomId, draftKey, user, members, connected, dm = false, threadMode = false, focusOnOpen = true, rewriteEnabled = false, queueOffline = false, keyWaiting = false, onSend, onUpEdit, quoteReq = null, replyTo = null, botAsk = null, onReplyCancel, threadRoot = null, onNeedAi, svcBots = [], roomBot = null, botChip = null, onMentionNeed = null, mentionWait = null }) {
  const { t, locale } = useT();
  // 기억해 둔 질문 모드·첨부는 처음 그릴 때부터 넣습니다(입력칸 높이가 그린 뒤에 바뀌어 방 화면의 스크롤 자리가 밀리지 않게).
  const first = useRef(undefined);
  if (first.current === undefined) first.current = composerMemo.take(draftKey);
  // 질문은 서버에 저장된 뒤 응답만 끊겨도 같은 번호로 재전송해 중복 카드를 만들지 않습니다.
  const questionClientId = useRef(first.current?.questionClientId || null);
  const [text, setText] = useState(() => loadDraft(draftKey));
  // 앱이 보내는 중에 꺼져 되살린 초안: 서버에 이미 올라갔을 수 있어요(clientId 로 찾을 길이 없어 안내만).
  const [asking, setAsking] = useState(() => !!first.current?.asking);
  const [targets, setTargets] = useState(() => first.current?.targets || []); // 질문받을 사람들의 번호(고른 순서)
  const [due, setDue] = useState(() => first.current?.due || ''); // 판정 기한: 없음(빈 값), today, tomorrow, 또는 날짜(YYYY-MM-DD)
  const [needsDecision, setNeedsDecision] = useState(() => !!first.current?.needsDecision);
  const [wayMenu, setWayMenu] = useState(null); // 질문의 답 방식 메뉴
  const [decisionKind, setDecisionKind] = useState(() => first.current?.decisionKind || 'tech');
  // 선택지로 묻기(협의 요청): 켜면 판정 필요가 켜지고 받는 사람은 한 명으로 제한돼요. 선택지는 2~3개(안 내용·영향).
  // 글·받는 사람처럼 채널을 옮겨도 남아요(MA4b-01: 선택지만 사라져 그대로 보내면 선택지 없이 나갔음).
  const [askOptions, setAskOptions] = useState(() => !!first.current?.askOptions);
  const [optionRows, setOptionRows] = useState(() => first.current?.optionRows || BLANK_OPTIONS);
  const [quotes, setQuotes] = useState(() => first.current?.quotes || []); // 질문에 붙일 고른 글(질문 모드에서만)
  const [reply, setReply] = useState(() => loadReplyTarget(draftKey) || first.current?.replyTo || null);
  const [recovered, setRecovered] = useState(() => withSeq(readRecovered(loadDraft(recoveredQueueKey(draftKey)))));
  const openedSeq = useRef(null); // 입력칸의 글을 보내지 못한 글 목록에서 꺼냈으면 그 순서 번호(돌려보낼 때 원래 자리로)
  const [dropAsk, setDropAsk] = useState(null); // 목록에서 뺄지 묻는 항목의 자리
  const [droppedQuotes, setDroppedQuotes] = useState([]); // 질문을 끄며 뺀 인용(보내기 전에 질문을 다시 켜면 그대로 붙임)
  const [dueError, setDueError] = useState('');
  const botConsent = useBotConsent(draftKey);
  const checkingConsent = useRef(false);
  const [askEarly, setAskEarly] = useState(null); // 들어오기 전 글을 고른 질문을 올릴지 묻는 창 { names }
  const pickerWanted = useRef(false); // 질문 모드가 그려지면 받는 사람 고르는 목록을 열기
  const [mention, setMention] = useState(null);
  const [mentionError, setMentionError] = useState('');
  const [pick, setPick] = useState(0);
  const [anchor, setAnchor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [namesWait, setNamesWait] = useState(false); // 보내기를 누른 뒤 큰 방의 멘션 명단을 기다리는 중(보내기 단추가 '보내는 중' 모양)
  const [alsoChannel, setAlsoChannel] = useState(false); // 스레드 입력칸: 답글을 채널에도 함께 올리기
  const closeLists = () => { setMention(null); setSlash(null); };
  const pickLists = useBlurClose(closeLists); // 포커스를 잃은 뒤 @·/ 목록 닫기
  const [slash, setSlash] = useState(null); // 맨 앞에서 "/명령" 을 치는 중이면 { query }
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [rewriteBusy, setRewriteBusy] = useState(false);
  const [rewriteError, setRewriteError] = useState('');
  const [rewritePreview, setRewritePreview] = useState(null);
  const rewriteRequest = useRef(0);
  const rewriteAnchor = useRef(null);
  const toolRow = useRef(null); // 도구 줄(칸이 좁으면 단추를 + 메뉴로 넣는 자리, lib/toolFold.js)
  const textRef = useRef(text);
  textRef.current = text;
  const draftKeyRef = useRef(draftKey); // 보내는 사이 다른 방·스레드로 옮겼는지 보는 데 씁니다.
  draftKeyRef.current = draftKey;
  const slashOff = useRef(false); // Esc로 명령 목록을 닫았으면, 그 "/…" 는 그냥 글자로 둡니다.
  // 첨부(클립 버튼·붙여넣기·끌어다 놓기·칩)는 "내 AI" 입력칸과 같은 부품을 씁니다. 여기서는 방 서버에 올립니다.
  const [pollOpen, setPollOpen] = useState(false); // 투표 만들기 창(#11)
  const [emojiAnchor, setEmojiAnchor] = useState(null);
  const [plusAnchor, setPlusAnchor] = useState(null); // 도구 줄의 + 넣기 메뉴(첨부·투표·게임, 칸이 좁으면 접힌 단추도)
  const [ladderOpen, setLadderOpen] = useState(false); // 사다리 게임 만들기 창(#12)
  const [gameOpen, setGameOpen] = useState(null); // 게임: 'pick'(고르기 창) 또는 고른 종류(설정 창)
  const [gameInit, setGameInit] = useState(null); // 설정 창을 채워 열 값(/돌림판 뒤에 쓴 항목이 모자랄 때)
  const source = useMemo(() => roomFiles(roomId), [roomId]);
  // 올리는 중인 첨부는 입력칸 기억에 맡깁니다: 올리는 사이 방을 옮겨도 끝난 파일은 그 방의 칩으로 가고, 돌아오면 "올리는 중"이 이어서 보입니다.
  const [memoBusy, setMemoBusy] = useState(() => composerMemo.pending(draftKey));
  const [failures, setFailures] = useState(() => composerMemo.failed(draftKey));
  const [uploads, setUploads] = useState(() => composerMemo.uploads(draftKey));
  const attach = useAttach(source, { initial: first.current?.files, pending: memoBusy, memo: composerMemo, key: draftKey, failures, uploads });
  const { files } = attach;
  // 줄이는 중인 파일은 기다리지 않고 보낼 수 있어요: 보낼 줄이 이어받아요. 질문만 서버가 받은 뒤 붙으므로 다 될 때까지 기다려요
  const fitting = asking ? 0 : uploads.filter((u) => u.fit).length;
  const uploading = attach.uploading - fitting;
  // 보내기 직전 멘션 명단을 기다리는 동안 글이 바뀌었는지 볼 때 쓰는 지금 값(폰 roomDraft.js sameDraft 와 같은 칸: 글·첨부·답장·고른 봇·매크로)
  const liveDraft = useRef(null);
  liveDraft.current = { files, reply };
  const fileError = attach.error;
  const input = useRef(null);
  // Keep native edits (including IME composition and undo) in the textarea. Passing
  // value to React also replaces its defaultValue text node on each key, invalidating
  // styles across the message list. Only synchronize an actual programmatic change.
  useLayoutEffect(() => {
    const el = input.current;
    if (el && el.value !== text) el.value = text;
  }, [text]);
  const picker = useRef(null);
  const picked = useRef([]); // 자동완성에서 고른 사람들 { userId, name }
  const pickedAi = useRef(first.current?.pickedAi || []);
  // / 목록에서 선택한 채널 봇 매크로 { item, rev, name, mode }(lib/roomMacros.js). 맨 앞 "/이름" 을 고치면 버려요. 고르지 않고 이름을 다 친 글은 보낼 때 같은 매크로로 봐요(roomMacroOf).
  const pickedMacro = useRef(first.current?.roomMacro || null);
  const beforeEdit = useRef(null);
  const composing = useRef(false); // 한글처럼 글자를 조합하는 중
  function updateDraftText(next, edit = null) {
    pickedAi.current = moveAiPicks(text, next, pickedAi.current, edit);
    pickedMacro.current = keepMacroPick(next, pickedMacro.current);
    setMentionError('');
    setRewriteError(''); // 글을 고치면 지난 다듬기 오류는 지웁니다.
    if (!next.trim()) openedSeq.current = null; // 다 지우고 새로 쓰는 글은 목록에서 꺼낸 글이 아닙니다.
    setText(next);
  }
  const sending = useRef(false);
  // 예약 전송(lib/scheduled.js, electron/scheduled.mjs): 이 채널에 예약한 메시지와 시각 고르기·목록 창. 스레드 입력칸에서는 쓰지 않습니다.
  const [scheduledAll, setScheduledAll] = useState([]);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  useEffect(() => {
    if (threadMode) return undefined;
    let live = true;
    const take = (view) => { if (live) setScheduledAll(Array.isArray(view?.items) ? view.items : []); };
    window.room.scheduledList?.().then(take).catch(() => {});
    const off = window.room.onScheduled?.(take);
    return () => { live = false; off?.(); };
  }, [threadMode]);
  const scheduledHere = useMemo(() => roomScheduled(scheduledAll, roomId), [scheduledAll, roomId]);
  const others = useMemo(() => members.filter((m) => m.userId !== user.id), [members, user.id]);
  const askable = useMemo(() => askableMembers(others), [others]); // 질문 받을 사람(core/botName.mjs)
  const targetMembers = useMemo(() => targets.map((id) => askable.find((m) => m.userId === id)).filter(Boolean), [targets, askable]);
  const targetMember = targetMembers[0] || null;
  const many = targetMembers.length > 1;
  const targetChoice = targetMember ? (many ? t('composer.targetMore', { name: targetMember.name, n: targetMembers.length - 1 }) : targetMember.name) : t('composer.targetSelect');
  const dupNames = useMemo(() => {
    const seen = new Map();
    for (const m of members) seen.set(m.name, (seen.get(m.name) || 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([name]) => name));
  }, [members]);

  // 답을 받지 못해 입력칸에 남은 질문이 이미 갔는지 물어요(lib/useAskedQuestion.js). 갔으면 보내기에 성공한 때처럼 비우고, 그사이 고쳤으면 그대로 둡니다.
  const askNow = { ask: heldAskKey({ asking, targets, needsDecision, due, decisionKind, quotes }), opts: asking && askOptions ? JSON.stringify(optionRows) : '', files: files.map((f) => f.id) };
  const [asked, putAsked] = useAskedQuestion({
    connected,
    sent: async (cid) => {
      try { return (await window.room.api('GET', `/api/rooms/${roomId}/messages/sent/${cid}`)).messages.length > 0; }
      catch (e) { return e?.code === 'post_unavailable' ? true : null; } // 갔지만 그 뒤 지워졌거나 지금은 볼 수 없음
    },
    onSent: (q) => {
      if (sending.current || !sameQuestion(q, { ...askNow, text: textRef.current })) return;
      textRef.current = q.rest;
      if (!q.rest) pickedAi.current = [];
      setText(q.rest);
      saveDraft(draftKey, q.rest);
      attach.reset(files);
      composerMemo.save(draftKey, { asking: false, targets: [], picked: [], pickedAi: pickedAi.current, quotes: [], replyTo: null, needsDecision: false });
      clearSent(true);
    },
    onChange: (q) => keepAsked(draftKey, q),
  });
  // 물을 질문을 입력칸 기억과 디스크에 적습니다(다른 대화에 다녀오거나 앱을 껐다 켜도 이어서 물음)
  function keepAsked(key, q) {
    const memo = composerMemo.take(key);
    if (memo) composerMemo.save(key, { ...memo, asked: q });
    saveDraft(questionDraftKey(key), q ? JSON.stringify({ cid: q.cid, text: q.text, rest: q.rest, files: q.files }) : '');
  }

  // 이 입력칸의 기억을 되살립니다(처음 열면 빈 상태). 되살린 값이 그려지기 전에는 아래의 기억하기가 옛 값을 새 키에 쓰지 않게 막습니다.
  const restoring = useRef(true);
  const storedReply = useRef(null);
  const leaving = useRef(null); // 기다리는 보내기가 있으면, 이 입력칸을 떠날 때 맡길 것을 만드는 함수(아래 awayJob)
  const waitMark = useRef(null); // 보내기를 눌러 기다리기 시작한 때의 기억 표. 그 뒤 기억이 비워졌으면(계정 바꾸기·로그인 만료·채널 나가기·자료 지우기) 저절로 보내지도, 맡기지도 않습니다
  const [emptied, setEmptied] = useState(0); // 보고 있는 동안 이 입력칸의 기억이 지워진 횟수(다른 기기에서 1:1 대화를 나감): 빈 칸으로 다시 엽니다
  const [resume, setResume] = useState(null); // 떠나 있는 동안 아직 가지 않은 보내기: 되살린 값이 그려진 뒤 이어서 기다립니다
  useEffect(() => {
    const mem = composerMemo.take(draftKey);
    restoring.current = true;
    setText(loadDraft(draftKey));
    picked.current = mem?.picked || [];
    pickedAi.current = mem?.pickedAi || [];
    pickedMacro.current = mem?.roomMacro || null;
    beforeEdit.current = null;
    setMentionError('');
    setAsking(!!mem?.asking);
    setTargets(mem?.targets || []);
    setDue(mem?.due || '');
    setNeedsDecision(!!mem?.needsDecision);
    setDecisionKind(mem?.decisionKind || 'tech');
    setAskOptions(!!mem?.askOptions);
    setOptionRows(mem?.optionRows || BLANK_OPTIONS);
    setQuotes(mem?.quotes || []);
    const previousReply = loadReplyTarget(draftKey);
    storedReply.current = previousReply?.id || null;
    const savedReply = previousReply || (mem?.replyTo ? { id: mem.replyTo.id, loading: true } : null);
    setReply(savedReply);
    setRecovered(withSeq(readRecovered(loadDraft(recoveredQueueKey(draftKey)))));
    openedSeq.current = null;
    setDropAsk(null);
    setDroppedQuotes([]);
    setDueError('');
    // 답을 받지 못한 질문: 이 앱이 켜져 있던 동안의 것은 기억에서(선택지는 남지 않음), 아니면 적어 둔 번호에서
    const again = mem?.questionClientId ? mem.asked && { ...mem.asked, opts: '' } : askSaved(loadDraft(questionDraftKey(draftKey)), loadDraft(draftKey));
    questionClientId.current = mem?.questionClientId || again?.cid || null;
    putAsked(again || null, true);
    if (!mem?.questionClientId && !again) saveDraft(questionDraftKey(draftKey), ''); // 그 뒤 고친 글이면 물을 것이 없음
    setAskEarly(null);
    setMention(null);
    setSlash(null);
    slashOff.current = false;
    rewriteRequest.current += 1;
    setRewriteOpen(false);
    setRewriteBusy(false);
    setRewriteError('');
    setRewritePreview(null);
    attach.restore(mem?.files || []);
    setMemoBusy(composerMemo.pending(draftKey));
    setFailures(composerMemo.failed(draftKey));
    setUploads(composerMemo.uploads(draftKey));
    if (focusOnOpen) focusOrWait(input.current, topModal()); // 들어온 대화의 질문 창이 떠 있으면 그 창이 닫힐 때
    setResume(heldAway.back(draftKey));
    const off = composerMemo.listen(draftKey, { file: (f) => attach.add([f]), pending: setMemoBusy, failures: setFailures, uploads: setUploads, dropped: () => setEmptied((n) => n + 1) });
    return () => {
      rewriteRequest.current += 1;
      off();
      const held = leaving.current?.();
      if (held) heldAway.leave(draftKey, held);
    };
  }, [draftKey, emptied]);
  useEffect(() => {
    if (restoring.current) { restoring.current = false; return; }
    composerMemo.save(draftKey, { asking, targets, due, needsDecision, decisionKind, askOptions, optionRows, picked: picked.current, pickedAi: pickedAi.current, roomMacro: pickedMacro.current, quotes, replyTo: reply, questionClientId: questionClientId.current, asked: asked.current });
    const id = reply?.id || null;
    if (storedReply.current !== id) {
      saveReplyTarget(draftKey, reply);
      storedReply.current = id;
    }
  }, [draftKey, text, asking, targets, due, needsDecision, decisionKind, askOptions, optionRows, quotes, reply]);
  // 답장할 때 답한 사람·봇을 입력칸 앞에 @로 넣어요(2026-12-13: 답변에 다시 답하면 그 사람·봇이 바로 불리게, electron/aiMentionText.mjs replyMentionOf).
  // 다이렉트 메시지에서는 상대가 한 사람이라 사람은 넣지 않고 봇만 넣어요. 이미 같은 @표기가 있으면 그대로 둬요.
  // 바로 전에 자동으로 넣은 대상: 손대지 않은 채 다른 글에 답하면 바꾸고, 답장을 취소하면 지워요.
  const autoMention = useRef(null);
  function insertReplyMention(target) {
    if (!target || (dm && !target.bot)) return false;
    const prev = autoMention.current;
    const ins = replyMentionInsert(String(textRef.current ?? text ?? ''), pickedAi.current, target, prev);
    if (!ins) return false;
    if (prev && !prev.bot && prev.userId !== target.userId && replyMentionUntouched(textRef.current ?? text, prev)) picked.current = picked.current.filter((p) => p.userId !== prev.userId);
    updateDraftText(ins.text, { start: 0, end: 0 });
    pickedAi.current = ins.picks;
    autoMention.current = target;
    if (!target.bot) picked.current = [...picked.current.filter((p) => p.userId !== target.userId), { userId: target.userId, name: target.name }];
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(ins.caret, ins.caret);
    });
    return true;
  }
  function dropAutoMention() {
    const prev = autoMention.current;
    autoMention.current = null;
    if (!replyMentionUntouched(textRef.current ?? text, prev)) return;
    updateDraftText('');
    pickedAi.current = [];
    if (!prev.bot) picked.current = picked.current.filter((p) => p.userId !== prev.userId);
  }
  useEffect(() => {
    if (!replyTo || threadMode) return;
    setReply(replyTo);
    if (asking) stopAsking();
    setAskEarly(null);
    setAnchor(null);
    if (!insertReplyMention(replyTo.mention)) input.current?.focus();
  }, [replyTo?.nonce]);
  const [heldAsk, setHeldAsk] = useState(null); // 스레드에서 고른 글이 봇에게 보내지지 않는 글이라 인용하지 않음: 알릴 글의 사전 열쇠(이 글을 보내거나 지울 때까지)
  useEffect(() => { if (!text.trim()) setHeldAsk(null); }, [text]);
  // [봇에게 묻기]: 입력칸 앞에 (스레드면 인용 블록과) "@내 봇 "을 넣고 그 자리를 내 봇을 고른 것으로 둡니다. 인용 답장은 원문에 걸어요.
  useEffect(() => {
    if (!botAsk) return;
    const meRow = members.find((m) => m.userId === user.id);
    if (!meRow || !meRow.ai || meRow.ai === 'none') return;
    const token = botMentionToken(meRow);
    const quote = threadMode ? String(botAsk.quoteText || '') : '';
    // 이미 고른 봇 자리는 지금 입력칸 글 기준이라 앞에 넣은 길이만큼 옮겨요(core/botName.mjs askBotInsert).
    // updateDraftText 는 화면 상태의 글(text)과 견줘 옮기는데, 그 값이 입력칸(textRef)보다 늦으면 자리가 어긋나므로 여기서 정한 값을 써요.
    const ins = askBotInsert(String(textRef.current ?? text ?? ''), pickedAi.current, { quote, token, userId: meRow.userId, name: meRow.name });
    updateDraftText(ins.text, { start: 0, end: 0 });
    pickedAi.current = ins.picks;
    if (!threadMode && botAsk.reply) {
      setReply(botAsk.reply);
      if (asking) stopAsking();
    }
    setHeldAsk(botAsk.held || null);
    setAskEarly(null);
    setAnchor(null);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(ins.caret, ins.caret);
    });
  }, [botAsk?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!reply?.loading) return;
    let current = true;
    const id = reply.id;
    window.room.api('GET', `/api/rooms/${roomId}/messages/${id}`).then(({message}) => {
      if (!current) return;
      if (!message || message.id !== id || message.deleted || message.locked || message.roomId !== roomId) {
        setReply({id, error: t('composer.replyGone'), gone: true}); // 지워진 글이라 다시 읽어도 같음: ↻ 없이 글만
      } else {
        setReply({id, basis:directReplyBasis(message,user.id), authorName:authorLabelOf(message, members.find((x) => x.userId === message.authorId), tNow), body:activityPlainText(String(message.body || ''), t).replace(/\s+/g, ' ').slice(0,120), kind: message.kind, by: sharersOf(message), ...previewFields(message)});
      }
    }, () => { if (current) setReply({id, error: t('composer.replyCheckFailed')}); });
    return () => { current = false; };
  }, [roomId, reply?.id, reply?.loading, t]);

  // 항목을 열면 쓰던 글은 목록의 시간 순서 자리로 돌아갑니다(꺼낸 글이면 원래 자리, 새로 쓴 글이면 맨 끝).
  function openRecovered(index) {
    const { draft, rest, seq } = swapRecovered(recovered, index, { text, replyTo: reply?.id || null }, openedSeq.current);
    if (!draft) return;
    openedSeq.current = seq;
    saveDraft(recoveredQueueKey(draftKey), rest.length ? JSON.stringify(withoutSeq(rest)) : '');
    saveDraft(draftKey, draft.text);
    saveReplyTarget(draftKey, draft.replyTo ? {id:draft.replyTo} : null);
    setRecovered(rest);
    onReplyCancel?.();
    setReply(draft.replyTo ? {id:draft.replyTo, loading:true} : null);
    picked.current = [];
    pickedAi.current = [];
    setText(draft.text);
    input.current?.focus();
  }
  function removeRecovered(index) {
    const rest = dropRecovered(recovered, index);
    saveDraft(recoveredQueueKey(draftKey), rest.length ? JSON.stringify(withoutSeq(rest)) : '');
    setRecovered(rest);
    setDropAsk(null);
    input.current?.focus();
  }

  // 고른 글을 받으면 질문 모드로(받을 사람을 아직 안 골랐으면 고르는 목록을 엶). 고른 글은 질문을 끄면 함께 빠집니다.
  const lastReq = useRef(quoteReq?.nonce || 0);
  useEffect(() => {
    if (!quoteReq?.nonce || quoteReq.nonce === lastReq.current || threadMode) return;
    lastReq.current = quoteReq.nonce;
    setDroppedQuotes([]);
    setQuotes(quoteReq.quotes || []);
    const step = quoteRequestStep({ asking, hasTarget: !!targetMember });
    if (step.start) { startAsking(text, { fresh: true }); return; }
    input.current?.focus();
    if (step.openPicker) { pickerWanted.current = true; requestAnimationFrame(openWantedPicker); }
  }, [quoteReq?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (asking) openWantedPicker();
    else { pickerWanted.current = false; if (quotes.length) setQuotes(quotesWhileAsking(false, quotes)); }
  }, [asking]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!rewriteEnabled) {
      rewriteRequest.current += 1;
      setRewriteOpen(false);
      setRewriteBusy(false);
      setRewriteError('');
      setRewritePreview(null);
    }
  }, [rewriteEnabled]);
  useEffect(() => {
    if (rewritePreview && !rewriteSourceMatches(text, rewritePreview.source)) setRewritePreview(null);
  }, [text, rewritePreview]);
  useEffect(() => { setDueError(''); }, [due, needsDecision]);
  // 보내는 중에는 저장해 둔 글을 지우지 않습니다(보내기에 실패하거나 로그인 화면으로 가도 글이 남게).
  // 쓰던 글의 @이름: 누구인지 글과 함께 남겨 두고, 그사이 그 사람이 이름을 바꾸거나 비공개로 돌리면 지금 이름으로 고쳐요(글자를 조합하는 중이면 끝난 뒤에)
  const names = useRef(null); // { key, saved }
  const followDraft = () => {
    if (sending.current || composing.current) return;
    if (names.current?.key !== draftKey) {
      names.current = { key: draftKey, saved: loadDraft(draftNamesKey(draftKey)) };
      if (text !== loadDraft(draftKey)) return; // 대화를 막 옮겨 아직 앞 대화의 글: 이 대화의 글이 들어온 뒤에
    }
    const was = names.current.saved;
    if (!was && !text.includes('@')) return;
    const next = followNames(text, parseNames(was), members, picked.current);
    names.current.saved = Object.keys(next.names).length ? JSON.stringify(next.names) : '';
    if (names.current.saved !== was) saveDraft(draftNamesKey(draftKey), names.current.saved);
    if (next.text === text) return;
    picked.current = picked.current.map((p) => ({ ...p, name: next.names[p.userId] || p.name }));
    updateDraftText(next.text);
  };
  useEffect(followDraft, [draftKey, text, members]);
  useEffect(() => { if (!sending.current) saveDraft(draftKey, text); }, [draftKey, text]);
  const movedWhileSending = useRef(null);
  // 별도 창을 닫아 그 창의 글을 이 입력칸으로 옮기면(App.jsx) 바뀐 초안을 다시 읽습니다. 그대로 두면 다음 입력이 옮겨 온 글을 덮어써요.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.storageArea !== localStorage || e.newValue == null) return;
      // 보내는 중에 옮겨 온 글은 기억해 두었다가 보내기가 끝난 뒤 붙입니다(보내기 끝의 초안 저장이 덮어쓰지 않게).
      if (sending.current) { if (e.key === draftKey) movedWhileSending.current = e.newValue; return; }
      if (e.key === draftKey) setText(e.newValue);
      else if (e.key === replyDraftKey(draftKey)) setReply(loadReplyTarget(draftKey));
      else if (e.key === recoveredQueueKey(draftKey)) {
        // 목록이 새로 매겨져서, 연 글의 옛 자리와 지울지 묻던 자리는 다른 글을 가리켜요
        setRecovered(withSeq(readRecovered(e.newValue)));
        openedSeq.current = null;
        setDropAsk(null);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [draftKey]);

  // 맨 위에 "@ALL"(이 방의 모든 사람)을 둡니다. 1:1 대화에서는 보이지 않습니다.
  const everyoneOpen = !dm && others.some((m) => !m.disabled);
  const placedSvc = svcBots.length ? svcBots : lastRoomSvcBots(roomId); // 스레드에서는 서비스 봇을 부르지 않지만, 그 이름을 모두 부르기로 읽지 않게 알아둬요
  // 이 방에 둔 서비스 봇도 @이름으로 불러요(설계안 7.6 끝): 후보 맨 뒤, 부를 수 없는 봇은 흐리게("○○님만")
  const mentionNames = useMemo(() => [...mentionNamesOf(members, placedSvc), ...svcBots.map((b) => b.name)], [members, svcBots, placedSvc]);
  useMentionHighlights(input, text, mentionNames, everyoneOpen);
  // 후보 계산은 글 고치기 입력칸(Message.jsx EditBox)과 같은 함수를 씁니다(lib/mentionPick.js).
  const candidates = mention ? mentionCandidates({ query: mention.query, members, others, all: everyoneOpen, ai: !asking && connected, svc: asking ? [] : svcMentionCandidates(svcBots, mention.query) }) : [];
  const mentionOpen = candidates.length > 0;

  // 질문은 방 입력칸에서만 합니다(스레드 댓글에는 질문·단축어가 없음).
  // 채널 입력칸의 명령: /질문·/판정·/게임 + 게임 이름(/돌림판·/주사위)
  // 이어서 이 채널의 채널 봇 매크로(/이름, 채널 본문의 일반 글에서만: 다이렉트 메시지·스레드·질문에는 없음, 봇이 꺼져 있으면 없음).
  // 에이전트 매크로는 내 봇이 맡아요: 내 봇이 꺼져 있거나 쉬는 중이면 흐리게 + 까닭(@ 목록의 봇 후보와 같은 규칙).
  const myBot = myBotForMacro(members.find((m) => m.userId === user.id));
  const macros = slash && !threadMode && !dm && !asking ? roomMacroCandidates(roomBot, slash.query, myBot) : [];
  const commands = slash && !threadMode ? [...matchSlash(slash.query, CHANNEL_COMMANDS), ...macros] : [];
  const slashOpen = commands.length > 0;

  function refreshMention(el) {
    if (onMentionNeed && el.value.includes('@')) onMentionNeed(); // 구성원이 많은 방: @ 를 치면 멘션 명단을 받아요(이미 받았으면 그대로)
    setMention(mentionAt(el.value, el.selectionStart, members));
    if (!el.value.startsWith('/')) slashOff.current = false;
    setSlash(threadMode || slashOff.current ? null : slashAt(el.value, el.selectionStart));
    setPick(0);
  }

  // 질문 모드를 켭니다. 받을 사람이 아직 없으면 글에서 부른 한 사람·1:1 상대를 채우고, 그래도 없으면 고르는 목록을 엽니다.
  // fresh: 글을 새로 골라 켜는 때. 새로 고른 글이 이기므로 예전에 뺀 인용을 되살리지 않습니다.
  function startAsking(body, { fresh = false } = {}) {
    if (reply) { setReply(null); onReplyCancel?.(); }
    if (!fresh) bringQuotes();
    setAsking(true);
    input.current?.focus();
    const called = resolveMentions(body, picked.current, others).map((id) => askable.find((m) => m.userId === id)).filter((m) => m && !m.disabled);
    if (!targetMember && called.length === 1) setTargets([called[0].userId]);
    else if (!targetMember && askable.length === 1 && !askable[0].disabled) setTargets([askable[0].userId]); // 둘뿐이면(1:1 대화 등) 상대가 받는 사람(봇은 빼고 셈)
    else if (!targetMember) { // 아직 안 골랐으면 고르는 목록을 바로 엽니다.
      // 고르기 단추는 질문 모드가 그려진 뒤에 생깁니다. 다른 효과 안에서 켜면 그리기가 다음 프레임보다 늦을 수 있어, 그려진 뒤(아래 효과)에도 엽니다.
      pickerWanted.current = true;
      requestAnimationFrame(openWantedPicker);
    }
  }
  // 질문 모드를 끕니다(×·Esc·질문 단추·답장 시작). 담당자·판정 설정은 비워 다음 질문에 옛 값이 남지 않게 합니다.
  // 붙여 둔 인용은 질문과 함께 빠지지만 버리지 않고, 보내기 전에 질문을 다시 켜면 그대로 붙입니다(startAsking).
  function stopAsking() {
    setAsking(false);
    setTargets([]);
    setNeedsDecision(false);
    setDue('');
    setDecisionKind('tech');
    setAskOptions(false);
    setOptionRows(BLANK_OPTIONS);
    setDueError('');
    setAnchor(null);
    if (quotes.length) setDroppedQuotes(quotes);
  }
  // 꺼져 있던 질문 모드를 사람이 다시 켤 때(질문 단추·/질문·@ 목록의 Shift+Enter): 끄면서 뺀 인용을 그대로 붙입니다.
  function bringQuotes() {
    if (asking || !droppedQuotes.length) return;
    setQuotes(droppedQuotes);
    setDroppedQuotes([]);
  }
  function cancelAsking() {
    stopAsking();
    input.current?.focus();
  }
  function openWantedPicker() {
    if (!pickerWanted.current || !picker.current) return;
    pickerWanted.current = false;
    setAnchor(picker.current);
  }

  // "/질문", "/판정" 을 골랐을 때: 명령 글자를 지우고 질문 모드를 켭니다.
  function runSlash(command, rest = stripSlash(text)) {
    if (command.roomMacro) { applyMacro(command); return; }
    // /게임: 친 글자를 지우고 게임 고르기 창을 열어요(질문 모드는 켜지 않음).
    if (command.id === 'game') {
      updateDraftText(rest);
      setSlash(null);
      setMention(null);
      setGameOpen('pick');
      return;
    }
    // 게임 이름 명령(lib/slash.js GAME_SLASH_COMMANDS): /돌림판 항목… · /주사위 [제목]
    if (command.game) {
      setSlash(null);
      setMention(null);
      runGameSlash(command, rest);
      return;
    }
    updateDraftText(rest);
    setSlash(null);
    setMention(null);
    setNeedsDecision(command.id === 'decide'); // /질문은 판정 없이, /판정은 판정 필요를 켜고 시작합니다.
    startAsking(rest);
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(0, 0); } });
  }

  // 채널 봇 매크로를 선택했을 때: 맨 앞 낱말을 "/이름 " 으로 바꾸고 선택한 매크로를 기억해요(보낼 때 meta.roomMacro, 서버가 다시 확인).
  function applyMacro(c) {
    if (!c.canUse) { setMentionError(t('composer.macro.needsBot')); return; }
    const el = input.current;
    const next = roomMacroInsert(text, c.name);
    updateDraftText(next.text);
    pickedMacro.current = roomMacroPick(c);
    setSlash(null);
    setMention(null);
    requestAnimationFrame(() => {
      if (!el || input.current !== el || el.value !== next.text) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  }

  // /돌림판 김밥, 라멘 → 설정 창 없이 바로 돌림판(항목이 2개 미만이면 채운 설정 창), /주사위 [제목] → 혼자 바로 굴림(design.md 2.1·2.2)
  async function runGameSlash(command, rest) {
    let game = null;
    if (command.game === 'wheel') {
      if (splitItems(rest).length < 2) {
        updateDraftText('');
        setGameInit(rest ? { text: rest } : null);
        setGameOpen('wheel');
        return;
      }
      const req = gameRequest('wheel', { ...setupDefaults('wheel'), text: rest });
      if (req.error) { onToast?.(req.error, null, 'error'); return; }
      game = req.game;
    } else if (command.game === 'dice') {
      // salt 는 잠그기 계층(content.mjs)이 씨앗 약속을 받은 뒤 만들어요.
      game = { type: 'dice', title: rest.slice(0, 60), config: { target: 'high', count: 1, now: true }, players: [user.id] };
      const problem = gameProblem(game);
      if (problem) { onToast?.(problem, null, 'error'); return; }
    }
    if (!game) return;
    const before = text;
    updateDraftText('');
    try {
      await window.room.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '', game, clientId: newCid() });
    } catch (e) {
      // 올리지 못하면 친 글을 되돌려요(다시 보내거나 고칠 수 있게)
      updateDraftText(before);
      onToast?.(e.message, null, 'error');
    }
  }

  // @ 목록에서 Shift+Enter: 그 사람을 부르는 대신 질문받을 사람으로 넣고 질문 모드를 켭니다. "@이름" 글자는 본문에서 뺍니다.
  function askMention(m) {
    const el = input.current;
    const next = removeMention(text, mention.start, el.selectionStart);
    updateDraftText(next.text);
    setMention(null);
    // 질문 모드가 꺼져 있었으면 이 사람 한 명으로 새로 시작하고, 켜져 있었으면 받는 사람에 더합니다.
    setTargets((cur) => (!asking ? [m.userId] : cur.includes(m.userId) ? cur : [...cur, m.userId].slice(0, MAX_QUESTION_TARGETS)));
    bringQuotes();
    setAsking(true);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(next.caret, next.caret); });
  }

  function applyMention(m) {
    const el = input.current;
    const mentionText = m.aiMention ? m.mentionName : m.name;
    const next = `${text.slice(0, mention.start)}@${mentionText} ${text.slice(el.selectionStart)}`;
    updateDraftText(next, { start: mention.start, end: el.selectionStart });
    if (m.aiMention) pickedAi.current = [...pickedAi.current, { userId: m.userId, name: m.name, start: mention.start, end: mention.start + mentionText.length + 1 }];
    else if (!m.all && !m.svcBot) picked.current = [...picked.current.filter((p) => p.userId !== m.userId), { userId: m.userId, name: m.name }]; // 전체 언급은 보낼 때 본문에서 찾습니다.
    setMention(null);
    const caret = mention.start + mentionText.length + 2;
    requestAnimationFrame(() => {
      if (input.current !== el || el.value !== next) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  function insertEmoji(emoji) {
    const el = input.current;
    setEmojiAnchor(null);
    if (!el) return;
    const start = el.selectionStart, end = el.selectionEnd;
    updateDraftText(text.slice(0, start) + emoji + text.slice(end), { start, end });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + emoji.length, start + emoji.length); });
  }

  function insertAt() {
    const el = input.current;
    const pos = el.selectionStart;
    const lead = pos > 0 && !/\s/.test(text[pos - 1]) ? ' @' : '@';
    const next = text.slice(0, pos) + lead + text.slice(pos);
    updateDraftText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos + lead.length, pos + lead.length);
      refreshMention(el);
    });
  }

  function toggleAsking() {
    if (asking) {
      stopAsking();
      return;
    }
    startAsking(text); // 글에서 이미 한 사람을 불렀으면 그 사람을 질문받을 사람으로 채웁니다.
  }

  const body = text.trim();
  // 보낼 본문: 입력칸의 글머리표 "• " 를 마크다운 "- " 로 바꾼 글(lib/listInput.js). 표시만 남은 빈 항목은 빠집니다.
  const wireBody = toWire(text).trim();
  const over = body.length > MSG_LIMIT;
  const [triedSend, setTriedSend] = useState(false);
  useEffect(() => { setTriedSend(false); }, [asking]);
  const blocked = sendBlockReason({ connected, over, uploading, failedUploads: failures.length, asking, targetCount: targetMembers.length, anyTargetDisabled: targetMembers.some((m) => m.disabled), queueOffline, keyWaiting });
  const hasContent = !!wireBody || files.length > 0 || fitting > 0 || failures.length > 0 || uploading > 0;
  const offlineQueue = !connected && queueOffline && !asking;
  const canSend = hasContent && !busy && !blocked && !reply?.loading && !reply?.error;
  const sendable = canSend || (hasContent && !busy && WAIT_THEN_SEND.includes(blocked)); // 누를 수 있음(기다렸다 보낼 것까지)
  // 보내기 단추가 차오르는 움직임(.pop)은 그린 뒤에 쓸 수 있게 된 때만. 쓰던 글이 있는 대화를 열 때(처음 그림)는 차 있는 채로 그려요.
  const firstCanSend = useRef(sendable);
  const sendMoved = useRef(false);
  if (sendable !== firstCanSend.current) sendMoved.current = true;
  // 경고·오류는 입력칸 아래에 줄을 바꿔 끝까지 보여 줍니다(도구 단추와 한 줄에 두면 폭이 모자랄 때 잘림).
  // 담당자를 아직 안 고른 것(noTarget)은 고르는 목록이 함께 떠 있으니, 보내려고 했을 때만 알려요(MX-005: 열자마자 경고가 뜨지 않게).
  const blockNote = hasContent && (triedSend || (blocked !== 'noTarget' && blocked !== 'failedUploads')) ? SEND_BLOCK_NOTE[blocked] || '' : ''; // 사람이 고쳐야 보낼 수 있는 것만 알립니다(기다리면 되는 것은 누른 대로 이어서 보냄). 올리지 못한 첨부는 그 타일이 먼저 말하므로, 보내려고 했을 때만 덧붙여요.
  const warnings = composerWarnings({ fileError, rewriteError, over, length: body.length, limit: MSG_LIMIT, blockNote });
  // 부르는 봇이 볼 수 없는 글을 골랐으면 보내기 전에 알려요(lib/heldQuote.js)
  const calling = (reply?.by || heldAsk) && !asking ? resolveAiMentions(text, members, pickedAi.current, { dm, writing: true }).ids : [];
  const quoteHeld = useQuoteHeld((...args) => window.room.api(...args), roomId, asking ? null : reply?.by, calling, members, user.id);
  if (calling.length && (quoteHeld || heldAsk)) warnings.push(t(quoteHeld || heldAsk));

  async function requestRewrite(style) {
    const selected = rewriteStyle(style);
    if (!selected || !canRewrite(body, rewriteEnabled, rewriteBusy) || typeof window.room.aiRewrite !== 'function') return;
    const request = ++rewriteRequest.current;
    setRewriteOpen(false);
    setRewriteBusy(true);
    setRewriteError('');
    setRewritePreview(null);
    try {
      const result = await window.room.aiRewrite(roomId, body, selected);
      if (request !== rewriteRequest.current) return; // 더 새 요청이 있거나 다른 입력칸으로 옮김: 그쪽이 결과를 냅니다.
      const drop = rewriteDropReason(result, textRef.current, body, MSG_LIMIT);
      if (drop) { setRewriteError(drop); return; }
      setRewritePreview({ source: body, text: result.trim() });
    } catch (e) {
      if (request === rewriteRequest.current && e?.code !== 'cancelled') setRewriteError(e?.message || t('composer.rewriteFailed'));
    } finally {
      if (request === rewriteRequest.current) setRewriteBusy(false);
    }
  }

  function applyRewrite() {
    if (!rewritePreview) return;
    if (!rewriteSourceMatches(textRef.current, rewritePreview.source)) {
      setRewritePreview(null);
      setRewriteError(rewriteDropReason(rewritePreview.text, textRef.current, rewritePreview.source, MSG_LIMIT));
      return;
    }
    updateDraftText(rewritePreview.text);
    setRewritePreview(null);
    setRewriteError('');
    requestAnimationFrame(() => input.current?.focus());
  }

  // 고른 글 가운데 지금 구성원 누군가가 들어오기 전 글이 있으면, 올리기 전에 한 번 묻습니다(질문 카드는 구성원 모두가 봄).
  const early = asking && quotes.length ? earlyReaders(quotes, members, user.id) : [];
  // scheduleAt(ISO 시각)이 있으면 바로 보내지 않고 예약합니다(일반 메시지만). 예약하지 못하면 글을 입력칸에 되돌리고 오류를 던집니다(시각 고르기 창이 보여 줌).
  // 보내기 단추: 보내는 순간 화살표가 위로 빠져나갔다 아래에서 돌아와요(interact.css 의 .send[data-fly]). 단추의 클래스는 React 가 다시 쓰므로 속성으로 겁니다.
  const sendBtn = useRef(null);
  // 아직 보낼 수 없을 때(파일을 올리는 중·메시지를 여는 중·끊긴 채 봇을 부름) 누른 보내기: 준비되면 저절로 이어서 보냅니다(useHeldSend.js).
  // 봇을 부르는 글은 끊긴 채 5분이 지나거나 누른 지 30분이 지나면 그만두고 글을 입력칸에 그대로 둡니다.
  const [heldNow, startHold] = useHeldSend({
    // 누른 뒤 답장 대상이나 질문의 받는 사람·판정·선택지·인용을 바꾸면 저절로 보내지 않게
    key: `${draftKey}|${reply?.id || ''}|${heldAskKey({ asking, targets, needsDecision, due, decisionKind, options: askOptions ? optionRows : null, quotes })}`, text,
    stopped: (!!waitMark.current && !composerMemo.valid(waitMark.current)) || (!!blocked && blocked !== 'offline' && !WAIT_THEN_SEND.includes(blocked)) || !hasContent || !!reply?.error, // 사람이 고쳐야 하는 까닭이 생기면 그만두고 그 까닭을 보여요
    ready: canSend && composerMemo.pending(draftKey) <= fitting, connected, opening: !!keyWaiting,
    callsBot: () => asking || !!callsIn(members).bot, // 질문도 받는 사람의 에이전트가 조사를 시작할 수 있어 같은 제한
    send: () => send(),
  });
  const holdSend = (...how) => { waitMark.current = composerMemo.mark(draftKey); startHold(...how); };
  const waitingSend = namesWait || !!heldNow;
  useEffect(() => {
    const mark = waitMark.current;
    leaving.current = waitingSend && mark ? () => (composerMemo.valid(mark) ? awayJob() : null) : null;
  }); // 그린 뒤에 바꿔서, 입력칸이 다른 대화로 넘어갈 때는 떠나는 대화의 값으로 만듭니다
  useEffect(() => {
    if (!resume) return;
    setResume(null);
    if (resume.text === text) holdSend(resume.bot, resume.offAt, resume.at);
  }, [resume]);
  // 보내기를 기다리는 채로 떠날 때 맡길 것. 여기서 정할 수 없는 것(질문·게임 명령·부를 수 없는 봇·아직 열리지 않은 대화·덜 받은 명단)은 payload 없이 맡겨, 돌아오면 이어 갑니다.
  function awayJob() {
    const calls = callsIn(members);
    const threadId = threadMode ? threadRoot?.id ?? null : null;
    const later = asking || keyWaiting || calls.error || (threadMode && !threadId) || (mentionWait && text.includes('@')) || (!threadMode && !reply && gameSlash(text));
    return {
      roomId, threadId, text, files: files.length + composerMemo.pending(draftKey), bot: asking || !!calls.bot, at: heldNow?.at || Date.now(), offAt: heldNow?.offAt || 0,
      ...(later ? {} : { payload: chatPayload(members, others, calls), members, svcBots, userId: user.id }),
    };
  }
  // 이 글이 부르는 봇·채널 봇 매크로. 부를 수 없으면 { error }(보내기 전에 알림)
  function callsIn(members) {
    const aiResolved = resolveAiMentions(text, members, pickedAi.current, { dm });
    if (aiResolved.error) return { error: aiResolved.error };
    if (asking && aiResolved.ids.length) return { error: t('composer.botNormalOnly') };
    // 서비스 봇 부르기(meta.svcMentions, 서버가 누가 부를 수 있나를 다시 확인): 부를 수 없는 봇이면 보내기 전에 알려요.
    const svc = asking ? { ids: [], error: '' } : svcMentionsOf(text, svcBots, members);
    if (svc.error) return { error: svc.error };
    // / 목록에서 선택했거나 이름을 다 친 채널 봇 매크로(meta.roomMacro): 글이 그 "/이름" 으로 시작하고 매크로가 그대로 있을 때만 붙여요.
    // 에이전트 매크로는 내 봇을 함께 불러요(aiMentions 에 나). 내 봇을 부를 수 없으면 보내지 않고 까닭을 보여요.
    const macro = !threadMode && !dm && !asking ? roomMacroOf(text, pickedMacro.current, roomBot, { typed: !slashOff.current }) : null;
    if (macro?.rev !== undefined && !myBot.ok) return { error: t('composer.macro.needsBot') };
    return { aiResolved, svc, macro, bot: aiResolved.ids.length > 0 || svc.ids.length > 0 || !!macro };
  }
  const calledPeople = (aiResolved, members, others) => ({
    mentions: resolveMentions(aiResolved.question, picked.current, others),
    mentionAll: !dm && others.some((m) => !m.disabled) && callsEveryone(text, members, placedSvc), // 서버가 전원에게 알립니다(사람 번호를 풀어 보내지 않음).
  });
  // 글을 쓴 지금의 이름: 줄을 섰다가 나중에 가는 글(끊김·예약)도 그사이 이름을 바꾼 사람을 알아보게(core/content.mjs 가 잠글 때만 쓰고 서버로는 가지 않아요)
  const namesOf = (members) => {
    const said = saidNames(wireBody, members, picked.current);
    return Object.keys(said).length ? { names: said } : {};
  };
  // 일반 글(질문이 아닌 것)을 서버로 보낼 모양
  function chatPayload(members, others, { aiResolved, svc, macro }) {
    const { mentions, mentionAll } = calledPeople(aiResolved, members, others);
    return {
      kind: 'chat', body: wireBody, mentions, ...namesOf(members), files: files.map((f) => f.id), ...(threadMode && alsoChannel ? { alsoChannel: true } : {}),
      ...(threadMode ? directReplyBasis(threadRoot, user.id) : reply?.basis),
      meta: withRoomMacro({ ...(mentionAll ? { mentionAll: true } : {}), ...(aiResolved.ids.length ? { aiMentions: [...new Set(aiResolved.ids)] } : {}), ...(svc.ids.length ? { svcMentions: svc.ids } : {}), ...(reply ? { replyTo: reply.id } : {}) }, macro, user.id),
    };
  }
  // 보낸 글의 답장 대상·질문 설정을 비웁니다(글은 부르는 쪽이)
  function clearSent(wasAsking) {
    questionClientId.current = null;
    openedSeq.current = null;
    // 전송 중 다음 글에 새 멘션을 붙였으면 그 사람의 선택 정보는 유지합니다.
    picked.current = picked.current.filter(p => textRef.current.includes(`@${p.name}`));
    setTargets([]);
    if (wasAsking) setAsking(false);
    setNeedsDecision(false);
    setDue('');
    setDecisionKind('tech');
    setAskOptions(false);
    setOptionRows(BLANK_OPTIONS);
    setQuotes([]);
    setReply(null);
    saveReplyTarget(draftKey, null);
    onReplyCancel?.();
  }
  const membersNow = members;
  const othersNow = others;
  async function send(confirmed = false, scheduleAt = null) {
    // 예약 창에서 눌렀으면(scheduleAt) 보내지 못한 까닭을 그 창에 보이고 창을 닫지 않습니다(saveSchedule·ScheduleDialog).
    const stop = (why) => { if (scheduleAt) throw new Error(why); setMentionError(why); };
    // 보내는 중인지는 화면 상태(busy)와 함께 ref 로도 봅니다(다시 그려지기 전에 Enter·단추가 겹쳐 눌려도 같은 글을 두 번 보내지 않게).
    if (checkingConsent.current) return;
    if (scheduleAt && (!canSend || sending.current)) stop(SEND_BLOCK_NOTE[blocked] || t('composer.cantSchedule'));
    if (WAIT_THEN_SEND.includes(blocked) && hasContent && !sending.current) { holdSend(); return; }
    if (!canSend || sending.current) { if (blocked) setTriedSend(true); return; }
    // 게임 이름 명령(/돌림판 김밥, 라멘 · /주사위): 글로 보내지 않고 게임을 올려요(채널 본문의 새 글만).
    const gameCmd = !threadMode && !asking && !scheduleAt && !reply ? gameSlash(text) : null;
    if (gameCmd) { closeLists(); runGameSlash(gameCmd.command, gameCmd.rest); return; }
    // 파일 선택·재시도 이벤트와 같은 차례에서 전송해도 미완료 첨부를 빠뜨리지 않습니다.
    const fits = asking || scheduleAt ? 0 : composerMemo.uploads(draftKey).filter((u) => u.fit).length;
    if (composerMemo.pending(draftKey) > fits || composerMemo.failed(draftKey).length) {
      if (scheduleAt) stop(scheduleBlock({ files: 1 }));
      holdSend();
      return;
    }
    if (early.length && !confirmed) { setAskEarly({ names: early }); return; }
    // 구성원이 많은 방(핵심 구성원만 받음): 부른 이름을 맞추려고 멘션 명단을 끝까지 받을 때까지 최대 3초 기다려요(그래도 덜 받았으면 받은 만큼으로).
    // 기다리는 동안 보내기 단추는 '보내는 중'(첨부를 올리는 중과 같은 모양)이고, 다시 눌러도 겹쳐 보내지 않아요.
    // 그사이 글·첨부·답장 대상·고른 봇·매크로가 바뀌었으면 보내지 않아요(단추가 다시 보내기 모양으로 돌아와 알 수 있어요).
    // 답장 대상은 보낼 때 쓰는 값(reply.id)으로 견줘요: 다른 창의 저장 사건으로 같은 글의 새 객체가 들어와도 바뀐 것이 아니에요(폰 sameDraft 와 같음).
    // 기다리는 사이(명단·봇 동의) 계정이 바뀌거나 채널에서 나가 기억이 비워졌으면 보내지 않아요.
    const mark = composerMemo.mark(draftKey);
    let members = membersNow;
    let others = othersNow;
    if (mentionWait && text.includes('@')) {
      checkingConsent.current = true;
      const ai = pickedAi.current;
      const macroBefore = pickedMacro.current;
      waitMark.current = mark;
      setNamesWait(true);
      try { members = await mentionWait(); } finally { checkingConsent.current = false; setNamesWait(false); }
      if (!input.current || !composerMemo.valid(mark) || draftKeyRef.current !== draftKey || textRef.current !== text || liveDraft.current.files !== files || liveDraft.current.reply?.id !== reply?.id ||
        pickedAi.current !== ai || pickedMacro.current !== macroBefore) return;
      others = members.filter((m) => m.userId !== user.id);
    }
    const calls = callsIn(members);
    if (calls.error) { stop(calls.error); return; }
    // 봇을 부르는 글은 보내기 전에 동의를 확인해야 해서(아래 botConsent) 끊긴 동안 줄을 세우지 않고, 5분 안에 연결되면 이어서 보냅니다.
    if (!connected && calls.bot) { if (scheduleAt) stop(t('composer.cantSchedule')); holdSend(true); return; }
    // 기한은 보내는 이 순간의 날짜로 다시 계산합니다. 그사이 자정을 넘겨 이미 지난 기한이면 보내지 않고 다시 고르게 합니다.
    if (asking && needsDecision && duePassed(due)) { setDueError(duePassedNote()); return; }
    setMentionError('');
    setDueError('');
    setRewriteError('');
    setDroppedQuotes([]);
    const { mentions, mentionAll } = calledPeople(calls.aiResolved, members, others);
    // 선택지로 묻기: 받는 사람은 한 명, 안은 2개 이상(내용이 빈 안은 보내지 않음).
    const consultOptions = asking && askOptions ? optionRows.map((o) => ({ text: o.text.replace(/\s+/g, ' ').trim(), impact: o.impact.replace(/\s+/g, ' ').trim() })).filter((o) => o.text) : null;
    if (consultOptions && many) { stop(t('flow.consult.askOptionsOne')); return; }
    if (consultOptions && consultOptions.length < 2) { stop(t('flow.consult.askOptionsNeed')); return; }
    const retryQuestion = asking && !!questionClientId.current;
    const payload = asking
      ? {
        kind: 'question', body: wireBody, mentions, ...namesOf(members), files: files.map((f) => f.id),
        clientId: questionClientId.current || (questionClientId.current = newCid()),
        // 한 사람이면 예전처럼 targetUserId 로, 여러 명이면 targetUserIds 로 보냅니다.
        ...(many ? { targetUserIds: targetMembers.map((m) => m.userId) } : { targetUserId: targetMember.userId }),
        meta: { needsDecision, decisionKind, ...(needsDecision && dueFromChoice(due) ? { dueAt: dueFromChoice(due) } : {}), ...(mentionAll ? { mentionAll: true } : {}) },
        // 고른 글은 질문 본문과 함께 잠가 보냅니다(content.mjs). 서버로는 평문이 나가지 않습니다.
        ...(quotes.length ? { quotes } : {}),
        // 선택지로 묻기: 안 내용·영향은 질문 본문과 함께 잠가 보냅니다(core/content.mjs). 무엇이 문제인지는 질문 글을 한 줄로 줄여 써요.
        ...(consultOptions ? { consult: { issue: wireBody.replace(/\s+/g, ' ').slice(0, 300), why: '', options: consultOptions, quotes: [], stageId: '' } } : {}),
      }
      : chatPayload(members, others, calls);
    if (payload.meta.aiMentions?.length || payload.meta.svcMentions?.length) {
      checkingConsent.current = true;
      try {
        const meta = await botConsent.channel({ roomId, meta: payload.meta, files, members, svcBots, userId: user.id }, 'send');
        if (!meta || !input.current || !composerMemo.valid(mark) || draftKeyRef.current !== draftKey || textRef.current !== text) return;
        payload.meta = meta; // 보내기를 허용하지 않은 봇은 부르지 않고 글만 올려요(정함 154)
      } catch (e) { stop(e.message); return; }
      finally { checkingConsent.current = false; }
    }
    if (asking) composerMemo.save(draftKey, { asking, targets, due, needsDecision, decisionKind, askOptions, optionRows, picked: picked.current, pickedAi: pickedAi.current, quotes, replyTo: reply, questionClientId: payload.clientId });
    putAsked(null);
    if (asking) keepAsked(draftKey, { cid: payload.clientId, text, rest: '', files: payload.files }); // 답을 받기 전에 앱이 꺼져도 다시 켜면 물음
    setBusy(true);
    sending.current = true;
    if (!scheduleAt) flySend(sendBtn.current);
    textRef.current = '';
    const sentPicks = pickedAi.current;
    pickedAi.current = [];
    const sentMacro = pickedMacro.current;
    pickedMacro.current = null;
    setText('');
    closeLists(); // 비운 입력칸에 앞 글의 목록이 남지 않게(보낸 뒤 포커스가 돌아와도)
    slashOff.current = false;
    if (!threadMode) sendTyping(roomId, true);
    try {
      // 일반 글은 화면에 그릴 글자·첨부 이름도 함께 넘깁니다(App 이 보낼 줄에 넣고 곧바로 돌아옴). 질문은 지금처럼 서버가 받을 때까지 기다립니다.
      if (scheduleAt) await window.room.scheduledAdd(roomId, (({ alsoChannel: _also, ...rest }) => rest)(payload), scheduleAt); // 예약 보내기는 "채널에도 보내기"를 붙이지 않아요(사본은 답글이 닿은 뒤에만 보냄)
      else {
        const later = asking ? [] : composerMemo.hand(draftKey); // 줄이는 중인 파일
        const all = [...files, ...later.map((x) => ({ id: NEW + x.uploadId, name: x.name, size: x.size, image: x.image, draftOrder: x.order }))].sort((a, b) => (a.draftOrder ?? 0) - (b.draftOrder ?? 0));
        await onSend(payload, asking ? undefined : { text: wireBody, files: all.map(({ id, name, size, image, w, h, keep }) => ({ id, name, size, image, w, h, keep })), later }, retryQuestion);
      }
      setAlsoChannel(false); // "채널에도 보내기"는 보낸 글마다 다시 골라요
      // 보낸 글의 초안을 지웁니다. 보내는 사이 새로 쓰기 시작한 글이 있으면 그 글을 초안으로 저장합니다
      // (보내는 동안에는 초안 저장을 건너뛰므로, 여기서 저장하지 않으면 다음 글자를 칠 때까지 저장되지 않습니다).
      const sameEditor = input.current && draftKeyRef.current === draftKey;
      // 보내는 사이 다른 방으로 옮겨 이 입력칸이 내려갔으면(같은 자리였지만 입력칸이 없음), 그때까지 새로 친 글을 초안으로 둡니다.
      // 그러지 않으면 저장해 둔 초안(보낸 글)과 같다고 보고 지워, 보내는 사이 친 글이 사라집니다.
      const leftHere = !input.current && draftKeyRef.current === draftKey;
      saveDraft(draftKey, leftHere ? String(textRef.current || '') : draftAfterSend(textRef.current, sameEditor, loadDraft(draftKey), body));
      attach.reset(files);
      if (sameEditor || (asking && composerMemo.take(draftKey)?.questionClientId === payload.clientId)) {
        composerMemo.save(draftKey, { asking: false, targets: [], picked: [], pickedAi: sameEditor ? pickedAi.current : [], quotes: [], replyTo: null, needsDecision: false });
      }
      if (asking) saveDraft(questionDraftKey(draftKey), '');
      if (sameEditor) clearSent(asking);
      return true;
    } catch (error) {
      if (asking && (error.code === 'previous_question' || error.code === 'post_unavailable')) {
        if (draftKeyRef.current === draftKey) questionClientId.current = null;
        const memo = composerMemo.take(draftKey);
        if (memo?.questionClientId === payload.clientId) composerMemo.save(draftKey, { ...memo, questionClientId: null });
        if (error.files?.length) attach.reset(error.files);
      }
      // 보내려던 글을 되돌립니다. 그 사이 새로 친 글이 있으면 덮지 않고 아래에 둡니다.
      // 다른 방·스레드로 옮겼으면 그 입력칸에는 넣지 않습니다(보내려던 글은 원래 자리의 초안에 그대로 남아 있습니다).
      if (draftKeyRef.current === draftKey) {
        if (!textRef.current) pickedAi.current = sentPicks;
        if (!textRef.current) pickedMacro.current = sentMacro;
        if (input.current) setText((cur) => restoreUnsent(text, cur));
        // 입력칸이 내려갔으면(다른 방으로 옮김) 보내려던 글과 그 사이 친 글을 함께 초안으로 둡니다.
        else saveDraft(draftKey, restoreUnsent(text, textRef.current));
      }
      if (asking && !scheduleAt) {
        const here = draftKeyRef.current === draftKey;
        const rest = here ? textRef.current : '';
        const q = askLater(error, payload.clientId, askNow, restoreUnsent(text, rest), rest);
        keepAsked(draftKey, q); // 거절된 질문이면 보낼 때 적어 둔 번호를 지움
        if (here && input.current) putAsked(q, true);
      }
      if (scheduleAt) throw error;
    } finally {
      sending.current = false;
      const moved = movedWhileSending.current;
      movedWhileSending.current = null;
      if (moved != null && draftKeyRef.current === draftKey) {
        // 옮겨 온 값은 (보내던 글 + 별도 창의 글)이라, 보내던 글 부분을 떼고 남은 것만 이어 붙입니다.
        const rest = (moved.startsWith(text) ? moved.slice(text.length) : moved).replace(/^\s+/, '');
        if (rest) setText((cur) => { const next = cur.trim() ? `${cur.trimEnd()}\n\n${rest}` : rest; saveDraft(draftKey, next); return next; });
      }
      setBusy(false);
      input.current?.focus();
    }
  }


  // 예약 단추: 질문·첨부·답장을 쓰는 중이면 창을 열지 않고 까닭을 입력칸 아래에 알립니다.
  function openSchedule() {
    const why = scheduleBlock({ asking, files: files.length + attach.uploading + failures.length, reply: !!reply });
    if (why) { setMentionError(why); return; }
    if (canSend) setScheduleOpen(true);
  }
  async function saveSchedule(at) {
    if (!(await send(false, at))) throw new Error(t('composer.scheduleFailed'));
    onToast?.(t('composer.scheduledAt', { when: whenText(at) }));
    setScheduleOpen(false);
  }
  const scheduledAct = (fn, fail) => async (item) => {
    try { await fn(item); } catch (e) { onToast?.(e?.message || fail, null, 'error'); }
  };
  const sendScheduledNow = scheduledAct((item) => window.room.scheduledSendNow(item.id), t('composer.sendFailed'));
  const deleteScheduled = scheduledAct((item) => window.room.scheduledCancel(item.id), t('composer.deleteFailed'));
  // 입력칸으로 되돌리기: 예약을 빼고 그 글을 입력칸에 넣습니다(쓰던 글이 있으면 그 위에). 고쳐 쓴 뒤 다시 예약하면 수정과 같습니다.
  const backScheduled = scheduledAct(async (item) => {
    const out = await window.room.scheduledCancel(item.id);
    setScheduledOpen(false);
    setText((cur) => restoreUnsent(out?.text || item.text, cur));
    requestAnimationFrame(() => input.current?.focus());
  }, t('composer.backFailed'));

  // 답 방식(DM-98): 저장하는 값은 예전 그대로(needsDecision · decisionKind · askOptions)이고, 고르는 자리만 하나로 모았어요.
  const way = askOptions ? 'options' : needsDecision ? decisionKind : 'free';
  const wayLabel = t(`composer.way.${way}`);
  const pickWay = (k) => {
    setAskOptions(k === 'options');
    setNeedsDecision(k !== 'free');
    if (k === 'tech' || k === 'review') setDecisionKind(k);
    if (k === 'options') setTargets((cur) => cur.slice(0, 1)); // 선택지로 묻기는 한 사람에게만
  };

  function onAskBarKey(e) {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || escTaken(e.nativeEvent)) return;
    e.preventDefault();
    e.stopPropagation();
    cancelAsking();
  }

  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (slashOpen) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % commands.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + commands.length) % commands.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); runSlash(commands[Math.min(pick, commands.length - 1)]); return; }
      // Esc 로 닫으면 명령으로 보지 않고 그냥 글자로 둡니다.
      if (e.key === 'Escape') { e.stopPropagation(); slashOff.current = true; setSlash(null); return; }
    }
    if (mentionOpen) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % candidates.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + candidates.length) % candidates.length); return; }
      // Shift+Enter 는 그 사람에게 질문하기(방 입력칸에서만), Enter·Tab 은 부르기
      if (e.key === 'Enter' && e.shiftKey && !threadMode) { e.preventDefault(); if (candidates[pick]?.aiMention || candidates[pick]?.svcBot) applyMention(candidates[pick]); else if (candidates[pick] && !candidates[pick].all) askMention(candidates[pick]); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyMention(candidates[Math.min(pick, candidates.length - 1)]); return; }
      if (e.key === 'Escape') { e.stopPropagation(); setMention(null); return; }
    }
    if (e.key === 'Escape' && asking) {
      e.stopPropagation();
      stopAsking();
      return;
    }
    // 입력칸이 비었을 때 ↑: 내 마지막 글 고치기(Slack 과 같게). 고칠 글이 없으면 키를 그대로 둡니다.
    if (reply && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setReply(null);
      dropAutoMention();
      saveReplyTarget(draftKey, null);
      onReplyCancel?.();
      return;
    }
    if (!reply && onUpEdit && upEditKey({ key: e.key, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing }, { empty: !text && !files.length, asking, listOpen: slashOpen || mentionOpen })) {
      if (onUpEdit()) e.preventDefault();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const who = targetMember?.name;
  const placeholder = threadMode ? t('composer.ph.reply') : !asking ? t('composer.ph.message')
    : !targetMember ? t('composer.ph.pickOwner')
    : t('composer.ph.question');
  // 질문을 보내면 무슨 일이 일어나는지(상대 AI 상태에 맞게): 담당자 고르기 단추의 말풍선으로 둡니다.
  const askHint = !asking || !targetMember ? ''
    : many ? groupAnswerHint(targetMembers)
    // 직접 답하는지는 작업 공간 에이전트 참여로(answersDirectly), 봇까지 쉬고 있으면 그 까닭을 덧붙여요.
    : answersDirectly(targetMember) ? t(targetMember.ai === 'none' ? 'composer.hint.rests' : 'composer.hint.direct', { who })
    : targetMember.aiStatus === 'offline' ? aiOffHint(who, targetMember.aiWhy)
    : !['online', 'busy'].includes(targetMember.aiStatus) ? ''
    : targetMember.aiWhy === 'manual' ? aiManualHint(who)
    : researchHint(targetMember);
  // 상대 앱이 꺼졌거나 폴더·AI 가 준비되지 않은 경고는 입력칸 아래에 늘 보이게 둡니다.
  const askWarn = !asking || !targetMember || many || answersDirectly(targetMember) || targetMember.aiStatus !== 'offline' ? '' : askHint;

  // @멘션·/명령 목록: 입력칸이 목록을 여는 콤보 상자라고 화면 읽기 프로그램에 알리고, 지금 고른 후보를 가리킵니다.
  const listId = useId();
  const listOpen = slashOpen || mentionOpen;
  const optionId = (i) => `${listId}-${i}`;
  const activeOption = slashOpen ? optionId(Math.min(pick, commands.length - 1)) : mentionOpen ? optionId(Math.min(pick, candidates.length - 1)) : undefined;

  // 도구 줄은 늘 한 줄(lib/toolFold.js): 칸이 좁으면 덜 쓰는 단추부터 + 메뉴로 들어가고, 넣은 것은 모두 그 메뉴에 이름 한 줄씩 보여요.
  const hasPolish = !threadMode && (rewriteEnabled || !!onNeedAi);
  const needConn = connected ? undefined : t('misc.conn.needed'); // 끊긴 동안 꺼진 것의 까닭
  const folded = useToolFold(toolRow, threadMode ? ['emoji', 'mention', 'also'] : toolIds({ polish: hasPolish, schedule: !offlineQueue }), locale);
  const inMenu = hasFolded(folded);
  const polishTip = !body.trim() ? t('composer.polishNoBody') : rewriteEnabled ? t('composer.polishOn') : t('composer.polishNeedBot');
  const openPolish = (el) => { rewriteAnchor.current = el; if (rewriteEnabled) setRewriteOpen(!rewriteOpen); else onNeedAi?.('ai', () => setRewriteOpen(true), undefined, t('composer.polishNeedsBot')); };
  const polishHidden = folded.has('polish') && rewriteBusy; // 다듬는 중 표시는 + 단추 자리에서 돌아요
  const plusOn = !!plusAnchor || (folded.has('emoji') && !!emojiAnchor) || (folded.has('polish') && rewriteOpen);
  // + 메뉴의 접힌 단추 한 줄: 메뉴를 닫고 도구 줄 단추와 같은 일을 해요(여는 창은 + 단추에 붙어 열려요).
  const foldedItem = (id, icon, label, run, rest = {}) => folded.has(id) && <MenuItem icon={icon} onClick={() => { const el = plusAnchor; setPlusAnchor(null); run(el); }} {...rest}>{label}</MenuItem>;

  const alsoLabel = t(dm ? 'composer.alsoDm' : 'composer.alsoChannel');
  const alsoBox = (rest, then) => <label className="c-also" title={alsoLabel} {...rest}><input type="checkbox" checked={alsoChannel} onChange={(e) => { setAlsoChannel(e.target.checked); then?.(); }} /><span>{alsoLabel}</span></label>;

  return (
    <div className="composer-wrap" {...attach.dragProps}>
      {emojiAnchor && <Menu anchor={emojiAnchor} onClose={() => setEmojiAnchor(null)} label={t('composer.emoji')} width={320}>
        <EmojiPicker menu onPick={insertEmoji} />
      </Menu>}
      {/* 게임 창에 쓴 값은 쓰는 대로 남겨요(lib/gameDrafts.js). [다른 게임]·고르기 창 닫기는 그대로 두고, 창에서 버리면 그 종류만, 올리면 이 방 것을 비워요. */}
      {ladderOpen && <LadderDialog roomId={roomId} members={members} me={user} kept={keptGame(user?.id, roomId, 'ladder')} onKeep={(v) => keepGame(user?.id, roomId, 'ladder', v)} onPosted={() => clearGames(user?.id, roomId)}
        onBack={() => { setLadderOpen(false); setGameOpen('pick'); }} onClose={() => { dropGame(user?.id, roomId, 'ladder'); setLadderOpen(false); input.current?.focus(); }} />}
      {pollOpen && <PollDialog roomId={roomId} onClose={() => { setPollOpen(false); input.current?.focus(); }} />}
      {gameOpen === 'pick' && <GamePicker roomId={roomId} dm={dm} onClose={() => { setGameOpen(null); input.current?.focus(); }}
        onPick={(type) => { if (type === 'ladder') { setGameOpen(null); setLadderOpen(true); } else setGameOpen(type); }} />}
      {gameOpen && gameOpen !== 'pick' && <GameSetupDialog roomId={roomId} type={gameOpen} members={members} me={user} dm={dm} onToast={onToast} initial={gameInit || keptGame(user?.id, roomId, gameOpen)}
        onKeep={(v) => keepGame(user?.id, roomId, gameOpen, v)} onPosted={() => clearGames(user?.id, roomId)}
        onBack={() => { setGameInit(null); setGameOpen('pick'); }} onClose={() => { dropGame(user?.id, roomId, gameOpen); setGameInit(null); setGameOpen(null); input.current?.focus(); }} />}
      <div className={`composer${asking ? ' asking' : ''}${attach.dragging ? ' dragging' : ''}`}>
        <DropHint attach={attach} />
        {slashOpen && (
          <Leave kind="menu" className="mention-list slash-list" id={listId} role="listbox" aria-label={t('composer.commands')}>
            {commands.map((c, i) => c.roomMacro ? (
              // 채널 봇 매크로 줄: 첫 줄 위에 "채널 봇 매크로" 묶음 이름, /이름 · 설명 · 동작(에이전트 매크로를 내 봇이 맡을 수 없으면 흐리게 + 까닭)
              <React.Fragment key={`macro-${c.item}`}>
                {!commands[i - 1]?.roomMacro && <div className="slash-group" role="presentation"><Icon.Bot size={12} />{t('composer.macros')}</div>}
                <button id={optionId(i)} tabIndex={-1} role="option" aria-selected={i === pick} aria-disabled={!c.canUse ? true : undefined} className={`mention-item slash-item slash-macro${i === pick ? ' on' : ''}${!c.canUse ? ' off' : ''}`} ref={i === pick ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); runSlash(c); }}>
                  <span className="slash-name">/{c.name}</span>
                  <span className="slash-desc">{c.desc}</span>
                  <span className="slash-alias">{roomMacroRole(c)}</span>
                </button>
              </React.Fragment>
            ) : (
              <button key={c.id} id={optionId(i)} tabIndex={-1} role="option" aria-selected={i === pick} className={`mention-item slash-item${i === pick ? ' on' : ''}`} onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); runSlash(c); }}>
                <span className="slash-name">/{slashLabel(c).name}</span>
                <span className="slash-desc">{c.desc}</span>
                <span className="slash-alias">{slashLabel(c).aliases.map((n) => `/${n}`).join(' ')}</span>
              </button>
            ))}
          </Leave>
        )}
        {mentionOpen && !slashOpen && (
          <Leave kind="menu" className="mention-list" id={listId} role="listbox" aria-label={t('composer.pickPeople')}>
            {candidates.map((m, i) => (
              <button key={m.svcBot ? `svc-${m.id}` : `${m.aiMention ? 'ai' : 'member'}-${m.userId}`} id={optionId(i)} tabIndex={-1} role="option" aria-selected={i === pick} className={`mention-item${i === pick ? ' on' : ''}`} ref={i === pick ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); applyMention(m); }}>
                {m.svcBot ? <span className="mention-svc-icon" aria-hidden="true"><Icon.ServiceBot size={14} /></span> : m.all ? <span className="mention-all-icon" aria-hidden="true">@</span> : <Avatar id={m.userId} name={m.name} ai={!!m.aiMention} size="sm" />}
                <span className="mention-name">{m.aiMention ? aiMentionLabel(m) : m.all ? t('chat.mention.all') : m.name}</span>
                <span className="mention-role">{m.svcBot ? svcMentionRole(m) : <MentionRole m={m} dupNames={dupNames} dm={dm} />}</span>
              </button>
            ))}
          </Leave>
        )}
        {asking && (
          <div className="composer-bar ask" onKeyDown={onAskBarKey}>
            {/* 고르는 것들은 왼쪽 묶음에서 줄을 바꾸고, 질문 취소(×)는 오른쪽 위에 그대로 둡니다(좁은 폭에서 × 만 다음 줄로 떨어지지 않게). */}
            <div className="bar-body">
              <span className="bar-label">{t('composer.owner')}</span>
              <button className="picker" ref={picker} title={askHint || undefined} aria-label={t('composer.ownerAria', { choice: targetChoice })}
                aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)}>
                {targetMember && <Avatar id={targetMember.userId} name={targetMember.name} size="xs" />}{targetChoice}
                <Icon.Down size={12} />
              </button>
              <span className="grow" />
              {/* 답 방식 하나(DM-98): 자유롭게 · 가능/불가로 · 동의/반대로 · 보기에서 고르기. 판정이 필요한 답 방식이면 기한도 함께 */}
              <button type="button" className="picker" aria-label={`${t('composer.answerWay')}: ${wayLabel}`} aria-haspopup="menu" aria-expanded={!!wayMenu} onClick={(e) => setWayMenu(wayMenu ? null : e.currentTarget)}>
                <span className="picker-k">{t('composer.answerWay')}</span>{wayLabel}<Icon.Down size={12} />
              </button>
              {wayMenu && (
                <Menu anchor={wayMenu} align="right" width={280} label={t('composer.answerWay')} focusChecked onClose={() => setWayMenu(null)}>
                  {['free', 'tech', 'review', 'options'].map((k) => (
                    <MenuItem key={k} radio checked={way === k} onClick={() => { pickWay(k); setWayMenu(null); }}>
                      <span className="way-t">{t(`composer.way.${k}`)}</span><span className="way-d">{t(`composer.way.${k}Hint`)}</span>
                    </MenuItem>
                  ))}
                </Menu>
              )}
              {/* 판정 기한: 그날 끝까지입니다. 하루 전과 지난 직후에 판정할 사람에게 알림이 갑니다. */}
              {needsDecision && <DuePick value={due} onChange={setDue} />}
            </div>
            <button className="bar-close" aria-label={t('composer.cancelAsk')} title={t('composer.cancelAskTip')} onClick={cancelAsking}><Icon.Close size={14} /></button>
          </div>
        )}
        {asking && askOptions && (
          <div className="composer-options" role="group" aria-label={t('flow.consult.askOptions')}>
            {optionRows.map((o, i) => (
              <div key={i} className="composer-option-row">
                <input className="share-input" value={o.text} maxLength={200} placeholder={t('flow.consult.optionText', { label: 'ABC'[i] })} aria-label={t('flow.consult.optionText', { label: 'ABC'[i] })} onChange={(e) => setOptionRows((cur) => cur.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                <input className="share-input" value={o.impact} maxLength={200} placeholder={t('flow.consult.optionImpact', { label: 'ABC'[i] })} aria-label={t('flow.consult.optionImpact', { label: 'ABC'[i] })} onChange={(e) => setOptionRows((cur) => cur.map((x, j) => (j === i ? { ...x, impact: e.target.value } : x)))} />
                {optionRows.length > 2 && <button type="button" className="icon-btn" aria-label={t('flow.consult.removeOption')} title={t('flow.consult.removeOption')} onClick={() => setOptionRows((cur) => cur.filter((_, j) => j !== i))}><Icon.Close size={14} /></button>}
              </div>
            ))}
            {optionRows.length < 3 && <button type="button" className="btn text sm" onClick={() => setOptionRows((cur) => [...cur, { text: '', impact: '' }])}>{t('flow.consult.addOption')}</button>}
          </div>
        )}
        {asking && quotes.length > 0 && (
          <div className="composer-quotes">
            <QuoteFold quotes={quotes} members={members} label={t('composer.quotes', { n: quotes.length })} onRemove={(id) => setQuotes((cur) => cur.filter((q) => q.id !== id))} onClear={() => setQuotes([])} />
            {early.length > 0 && <div className="composer-warn" role="status">{sentenceLines(t('composer.early', { names: early.join(', ') }))}</div>}
          </div>
        )}
        {recovered.length > 0 && <details className="composer-recovered"><summary>{t('composer.unsent', { n: recovered.length })}</summary>
          {recovered.map((draft, i) => (
            <div key={draft.seq ?? i} className="unsent-row">
              <button type="button" className="link-btn unsent-open" disabled={busy || asking || files.length > 0 || attach.uploading > 0 || failures.length > 0} onClick={() => openRecovered(i)}>{draft.replyTo ? t('composer.unsentReply') : t('composer.unsentMessage')} · {draft.text.slice(0, 60)}</button>
              <button type="button" className="icon-btn unsent-drop" aria-label={t('composer.dropFromListAria', { text: draft.text.slice(0, 30) })} title={t('composer.dropFromList')} onClick={() => setDropAsk(i)}><Icon.Close size={12} /></button>
            </div>
          ))}
        </details>}
        {reply && !asking && (
          <div className="composer-reply" role="status">
            {/* 글은 말줄임, 실패면 줄 오른쪽 끝 [답장 취소] 왼쪽에 ↻ 그림만 */}
            <Icon.Reply size={14} /><span className="composer-reply-text">{reply.loading ? t('composer.replyChecking') : reply.error ? reply.error : <>{tSlots(t, 'composer.replyTo', { name: <b>{reply.authorName || t('composer.member')}</b> })} · {messageText(reply, t, 120)}</>}</span>
            {((reply.error && !reply.gone) || reply.again) && <RefreshButton size={13} label={t('common.retry')} busy={!!reply.loading} onClick={() => setReply({id:reply.id, loading:true, again:true})} />}
            <button type="button" className="icon-btn composer-reply-x" aria-label={t('composer.cancelReply')} title={t('composer.cancelReplyTip')} onClick={() => { setReply(null); dropAutoMention(); onReplyCancel?.(); input.current?.focus(); }}><Icon.Close size={12} /></button>
          </div>
        )}
        <AttachChips attach={attach} onToast={onToast} />
        {scheduledHere.length > 0 && (
          <button type="button" className="link-btn" onClick={() => setScheduledOpen(true)}><Icon.Clock size={12} />{scheduledLine(scheduledHere)}</button>
        )}
        <AutoTextarea ref={input} className="composer-input" aria-label={t('composer.message')} role="combobox" aria-autocomplete="list" aria-expanded={listOpen} aria-controls={listOpen ? listId : undefined} aria-activedescendant={activeOption} list min={36} max={200} placeholder={placeholder}
          onPaste={attach.onPaste}
          onBeforeInput={e => { beforeEdit.current = { start: e.target.selectionStart, end: e.target.selectionEnd }; }}
          onChange={(e) => {
            // "/질문 " 처럼 명령을 다 치고 띄어 쓰면 바로 질문 모드로 바꿉니다(Esc 로 닫은 뒤에는 글자로 둠).
            // 게임 이름 명령(/돌림판·/주사위)은 뒤에 항목·제목을 쓰므로 띄어 써도 바로 실행하지 않고 보낼 때 실행해요.
            const typed = !threadMode && slash && !slashOff.current ? leadingSlash(e.target.value, CHANNEL_COMMANDS) : null;
            if (typed && !typed.command.args) { runSlash(typed.command, typed.rest); return; }
            composing.current = !!e.nativeEvent?.isComposing;
            updateDraftText(e.target.value, beforeEdit.current); beforeEdit.current = null; refreshMention(e.target); if (!threadMode) sendTyping(roomId, !e.target.value);
          }}
          onCompositionEnd={() => { composing.current = false; followDraft(); }}
          onKeyUp={(e) => ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && refreshMention(e.target)}
          onClick={(e) => refreshMention(e.target)}
          onFocus={(e) => { pickLists.focus(); if ((mention || slash) && e.target.value === textRef.current) refreshMention(e.target); /* 떠 있던 목록은 지금 글과 커서로. 방금 보내 비우는 중인 글은 보지 않아요 */ onMentionNeed?.(); }}
          onBlur={pickLists.blur}
          onKeyDown={onKeyDown} />
        {rewritePreview && (
          <div className="ai-guide rewrite-preview" role="status">
            <div>{rewritePreview.text}</div>
            <div className="decision-actions end">
              <button className="btn text sm" onClick={() => setRewritePreview(null)}>{t('common.cancel')}</button>
              <button className="btn sm primary" onClick={applyRewrite}>{t('composer.apply')}</button>
            </div>
          </div>
        )}
        {askWarn && <div className="ask-hint">{sentenceLines(askWarn)}</div>}
        {mentionError && <div className="composer-warn" role="alert">{sentenceLines(mentionError)}</div>}
        {dueError && <div className="composer-warn" role="alert">{sentenceLines(dueError)}</div>}
        {warnings.map((w) => <div key={w} className="composer-warn" role="status">{sentenceLines(w)}</div>)}
        {/* "채널에도 보내기"가 + 메뉴로 들어간 좁은 칸: 켜 둔 동안에는 도구 줄 위 한 줄로 늘 보여요(모르고 채널에 보내지 않게). 여기서 바로 끌 수도 있어요. */}
        {threadMode && alsoChannel && folded.has('also') && <div className="c-also-line">{alsoBox({}, () => input.current?.focus())}</div>}
        {/* 도구 줄: [+ 넣기 메뉴] 이모지 · 멘션 | 질문 · 문장 다듬기 ……… 예약 · 보내기
            모두 아이콘 단추이고 이름은 앱 말풍선(Tip)으로 보여요(글 단추·글쇠 안내 없음, P7). 첨부·투표·게임처럼 가끔 쓰는 것은 + 메뉴에 이름 한 줄로 모읍니다. */}
        <div className={`composer-row${chipClass(folded)}`} ref={toolRow}>
          <ToolIcon label={t('composer.add')} tip={polishHidden ? t('composer.polishing') : !inMenu && needConn || ''} className={`composer-plus${plusOn ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={plusOn} aria-busy={polishHidden || undefined}
            disabled={!connected && !inMenu} onClick={(event) => setPlusAnchor(plusAnchor ? null : event.currentTarget)}>{polishHidden ? <i className="spin sm" aria-hidden="true" /> : <Icon.Plus size={16} />}</ToolIcon>
          {!folded.has('emoji') && <ToolIcon fold label={t('composer.emoji')} aria-haspopup="menu" aria-expanded={!!emojiAnchor}
            onClick={event => setEmojiAnchor(emojiAnchor ? null : event.currentTarget)}><Icon.Smile size={16} /></ToolIcon>}
          {!folded.has('mention') && <ToolIcon fold label={t('composer.mention')} kbd="@" onClick={insertAt}><Icon.At size={16} /></ToolIcon>}
          {!threadMode && !folded.has('sep') && <span className="tool-sep" aria-hidden="true" />}
          {!threadMode && !folded.has('ask') && (
            <ToolIcon fold label={t('composer.askPerson')} tip={t('composer.askPersonTip')} className={asking ? 'on' : ''} onClick={toggleAsking} aria-pressed={asking}><Icon.AskPerson size={16} /></ToolIcon>
          )}
          {/* 문장 다듬기는 지팡이 모양(시안 c-wand). 스레드 답글 입력칸에는 두지 않아요(시안: + · 이모지 · @ · 채널에도 보내기). */}
          {/* 봇이 쉬고 있을 때도 보이고(onNeedAi), 누르면 봇 플랫폼 선택 창부터 연 뒤 고르면 다듬는 방식 메뉴가 이어서 열립니다. */}
          {hasPolish && !folded.has('polish') && (
            <ToolIcon fold label={rewriteBusy ? t('composer.polishing') : t('composer.polish')} disabled={!canRewrite(body, true, rewriteBusy)} aria-haspopup="menu" aria-expanded={rewriteOpen}
              onClick={(e) => openPolish(e.currentTarget)} tip={polishTip}>{rewriteBusy ? <i className="spin sm" aria-hidden="true" /> : <Icon.Wand size={15} />}</ToolIcon>
          )}
          <span className="grow" />
          {threadMode && alsoBox({ hidden: folded.has('also') })}
          {/* 내 봇 칩(BotChip.jsx): 이 대화 봇의 플랫폼·모델·추론 강도. 채널 입력칸에는 승인 방식 칩이 없어요(봇은 늘 안전 실행). */}
          {!threadMode && botChip}
          {/* 끊긴 동안 보내는 글은 '연결되면 보내요'로 줄을 서요. 보내는 때를 고르는 예약과 섞이지 않게 예약 단추는 숨겨요(연결되면 다시 보여요). */}
          {!threadMode && !offlineQueue && !folded.has('schedule') && <ToolIcon fold label={t('composer.schedule')} tip={!body ? t('composer.scheduleNoBody') : ''} disabled={!body || busy} onClick={openSchedule}><Icon.Clock size={16} /></ToolIcon>}
          {connected && !over && body.length > MSG_LIMIT * 0.9 && <span className="composer-note">{t('composer.count', { a: num(body.length), b: num(MSG_LIMIT) })}</span>}
          {/* 첨부를 올리는 동안에도 누를 수 있어요. 누르면 화살표 자리에 스피너가 돌고, 다 오르면 저절로 보내요. */}
          {/* 끊긴 동안 줄을 세우는 입력칸이면 보내기 단추는 '연결되면 보내요'(같은 화살표, 흐린 보조색): 눌러도 바로 가지 않는다는 것을 미리 보여요(MX-010) */}
          <button ref={sendBtn} className={`send${sendable ? ' ready' : ''}${sendable && sendMoved.current ? ' pop' : ''}${canSend && offlineQueue ? ' queued' : ''}`} aria-label={offlineQueue ? t('misc.send.queuedSend') : t('composer.send')} aria-busy={waitingSend || undefined} title={blocked === 'failedUploads' ? SEND_BLOCK_NOTE.failedUploads : offlineQueue ? t('misc.send.queuedSend') : t('composer.sendTip')} disabled={!sendable || waitingSend} onClick={() => send()}>{waitingSend ? <i className="spin sm" aria-hidden="true" /> : <Icon.Up size={16} />}</button>
        </div>
      </div>
      {anchor && (
        <TargetMenu hintFor={aiState} anchor={anchor} others={askable} targets={targets} onClose={() => { setAnchor(null); input.current?.focus(); }}
          onPick={(m) => setTargets((cur) => (cur.includes(m.userId) ? cur.filter((id) => id !== m.userId) : [...cur, m.userId].slice(0, MAX_QUESTION_TARGETS)))} />
      )}
      {dropAsk != null && recovered[dropAsk] && (
        <Confirm title={t('composer.dropAsk')} onClose={() => setDropAsk(null)} onConfirm={() => removeRecovered(dropAsk)} />
      )}
      {botConsent.dialog}
      {askEarly && (
        <Confirm title={t('composer.askEarly', { names: askEarly.names.join(', ') })}
          onClose={() => setAskEarly(null)} onConfirm={() => { setAskEarly(null); send(true); }} />
      )}
      {scheduleOpen && <ScheduleDialog onClose={() => setScheduleOpen(false)} onSave={saveSchedule} />}
      {scheduledOpen && (
        <ScheduledListDialog items={scheduledHere} onClose={() => setScheduledOpen(false)} onSendNow={sendScheduledNow} onBack={backScheduled} onDelete={deleteScheduled} />
      )}
      {plusAnchor && (
        <Menu anchor={plusAnchor} up onClose={() => setPlusAnchor(null)} width={180} label={t('composer.add')}>
          {/* 끊긴 동안에는 서버로 바로 가는 셋(첨부·투표·게임)만 꺼요. 아래 접힌 단추들은 도구 줄에 있을 때와 같이 끊겨도 써요. */}
          <MenuItem icon={<Icon.Clip size={16} />} disabled={!connected || uploading > 0} title={needConn} onClick={() => { setPlusAnchor(null); attach.pick().finally(() => input.current?.focus()); }}>{t('composer.menuAttach')}</MenuItem>
          {!threadMode && <>
            <MenuItem icon={<Icon.Poll size={16} />} disabled={!connected} title={needConn} onClick={() => { setPlusAnchor(null); setPollOpen(true); }}>{t('composer.menuPoll')}</MenuItem>
            {/* 사다리는 게임 고르기 창의 '바로 결정' 묶음으로 옮겼어요(사다리 자체 동작은 그대로). 메뉴는 첨부·투표·게임 세 줄, 이름 한 줄씩(r3). */}
            <MenuItem icon={<Icon.Game size={16} />} disabled={!connected} title={needConn} onClick={() => { setPlusAnchor(null); setGameOpen('pick'); }}>{t('composer.menuGame')}</MenuItem>
          </>}
          {inMenu && <div className="menu-sep" role="separator" />}
          {foldedItem('emoji', <Icon.Smile size={16} />, t('composer.emoji'), setEmojiAnchor)}
          {foldedItem('mention', <Icon.At size={16} />, t('composer.mention'), insertAt)}
          {foldedItem('also', <Icon.Hash size={16} />, t('composer.alsoChannel'), () => { setAlsoChannel(!alsoChannel); input.current?.focus(); }, { checked: alsoChannel })}
          {foldedItem('ask', <Icon.AskPerson size={16} />, t('composer.askPerson'), () => { toggleAsking(); input.current?.focus(); }, { checked: asking, title: t('composer.askPersonTip') })}
          {foldedItem('polish', <Icon.Wand size={16} />, rewriteBusy ? t('composer.polishing') : t('composer.polish'), openPolish, { disabled: !canRewrite(body, true, rewriteBusy), title: polishTip })}
          {foldedItem('schedule', <Icon.Clock size={16} />, t('composer.schedule'), openSchedule, { disabled: !body || busy, title: !body ? t('composer.scheduleNoBody') : undefined })}
        </Menu>
      )}
      {rewriteOpen && (
        <Menu anchor={rewriteAnchor.current} onClose={() => setRewriteOpen(false)} width={150}>
          <div className="menu-label">{t('composer.styleTitle')}</div>
          {REWRITE_STYLES.map((style) => <MenuItem key={style.value} onClick={() => requestRewrite(style.value)}>{style.label}</MenuItem>)}
        </Menu>
      )}
    </div>
  );
}

// 채널·다이렉트 메시지 도구 줄에서 칸이 좁으면 + 메뉴로 들어갈 수 있는 것(실제 입력칸과 미리보기 입력칸이 같이 써요)
const toolIds = ({ polish, schedule }) => ['emoji', 'mention', 'sep', 'ask', ...(polish ? ['polish'] : []), ...(schedule ? ['schedule'] : [])];

// 입력칸 도구 줄의 아이콘 단추: 앱 말풍선(Tip)으로 이름(과 단축키)을 보입니다. 이름은 읽기 프로그램용 aria-label 로도 겁니다.
// tip: 말풍선에 이름 대신 보일 한 줄(예: 사람에게 질문의 쓰임, 문장 다듬기를 쓸 수 없는 까닭). 읽기 프로그램에는 설명(aria-describedby)으로 걸려요.
// fold: 칸이 좁으면 + 메뉴로 들어가는 단추(lib/toolFold.js 가 이 표시로 가려요).
function ToolIcon({ label, tip = '', kbd = '', className = '', fold = false, children, ...rest }) {
  return (
    <Tip text={tip || label} kbd={kbd} className={fold ? 'icon-tip tool-fold' : 'icon-tip'}>
      {(id) => <button type="button" className={`tool-btn icon${className ? ` ${className}` : ''}`} aria-label={label} aria-describedby={tip && tip !== label ? id : undefined} {...rest}>{children}</button>}
    </Tip>
  );
}

// 분할 화면에서 포커스가 없는 칸(ChatPreview)의 입력칸: 실제 입력칸(위 Composer)과 같은 틀·높이·안내 글·도구 줄·봇 칩·보내기 단추를 그려요.
// 칸을 눌러 실제 대화가 되어도 아래쪽이 한 칸도 움직이지 않게 하려는 것이라 따로 꾸미지 않아요. 누를 수 없고(inert) 쓰던 글은 이 Mac 의 초안(draftKey)을 그대로 보여요.
// 칸 어디를 눌러도 그 칸이 실제 대화가 되고, 입력칸 자리를 눌렀으면 실제 입력칸이 커서를 받아요(ChatDesk.jsx).
export function ComposerShell({ draftKey = null, connected = true, botChip = null, polish = true }) {
  const { t, locale } = useT();
  const body = draftKey ? loadDraft(draftKey) : '';
  const ready = !!body.trim();
  const queued = ready && !connected;
  const toolRow = useRef(null);
  const folded = useToolFold(toolRow, toolIds({ polish, schedule: connected }), locale); // 끊긴 동안 예약 단추를 숨기는 것도 실제 입력칸과 같게
  return (
    <div className="composer-wrap" inert aria-hidden="true" data-composer-shell="">
      <div className="composer">
        <AutoTextarea className="composer-input" readOnly tabIndex={-1} list min={36} max={200} placeholder={t('composer.ph.message')} value={body} />
        <div className={`composer-row${chipClass(folded)}`} ref={toolRow}>
          <ToolIcon label={t('composer.add')} className="composer-plus" tabIndex={-1} disabled={!connected && !hasFolded(folded)}><Icon.Plus size={16} /></ToolIcon>
          {!folded.has('emoji') && <ToolIcon fold label={t('composer.emoji')} tabIndex={-1}><Icon.Smile size={16} /></ToolIcon>}
          {!folded.has('mention') && <ToolIcon fold label={t('composer.mention')} tabIndex={-1}><Icon.At size={16} /></ToolIcon>}
          {!folded.has('sep') && <span className="tool-sep" aria-hidden="true" />}
          {!folded.has('ask') && <ToolIcon fold label={t('composer.askPerson')} tabIndex={-1}><Icon.AskPerson size={16} /></ToolIcon>}
          {polish && !folded.has('polish') && <ToolIcon fold data-acts="" label={t('composer.polish')} tabIndex={-1} disabled={!canRewrite(body, true, false)}><Icon.Wand size={15} /></ToolIcon>}
          <span className="grow" />
          {botChip}
          {connected && !folded.has('schedule') && <ToolIcon fold label={t('composer.schedule')} tabIndex={-1} disabled={!body}><Icon.Clock size={16} /></ToolIcon>}
          <button type="button" className={`send${ready ? ' ready' : ''}${queued ? ' queued' : ''}`} tabIndex={-1} aria-label={t('composer.send')} disabled={!ready}><Icon.Up size={16} /></button>
        </div>
      </div>
    </div>
  );
}
