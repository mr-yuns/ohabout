// 입력칸: 글자를 쓰고, @ 로 구성원과 구성원의 봇을 부르고, 폰의 사진·파일을 잠가 올려 붙입니다. 복사한 이미지는 입력칸에 바로 붙여 넣습니다.
// 모양(2026-12 폰 개편 B5, Claude 모바일 앱의 입력칸처럼): 위에 글 칸, 아래 줄 [+] · [내 봇 칩] ……… [보내기]. 다른 도구는 모두 [+] 시트 안에.
// + 시트: 맨 위에 카메라와 최근 사진 줄(고르고 [추가]면 입력칸에 담김, PhotoSheet.jsx) · 사진 · 파일 · 투표 만들기 · 게임 · 사람에게 질문 · 문장 다듬기 · 이모지. @ 는 글자로 쳐요.
// 사람에게 질문을 고르면 글 칸 위에 "○○ 님에게 질문" 줄이 붙고,
// 보내면 일반 글 대신 그 사람에게 질문으로 올라갑니다(Mac 의 질문 모드와 같은 질문 카드).
// 화면 키보드가 올라오면 입력칸이 키보드와 같은 움직임으로 따라 올라가 키보드 바로 위에 붙습니다(keyboard.js).
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import { TEXT_MAX } from '@core/content.mjs';
import EmojiPicker from '@app/components/EmojiPicker.jsx';
import { extOf, fileSize } from '@app/lib/format.js';
import FileName from '@app/ui/FileName.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { tSlots } from '@app/lib/tSlots.jsx';
import { writeArea } from './focusZoom.js';
import { useRest } from './composerRest.js';
import { Avatar, EMOJI_QUICK_MAX, Icon, RetryButton, Sheet, SheetAction, Spinner, errorText, composerMax, haptic, pasteWillCut, useAutoGrow } from './parts.jsx';
import { IMAGE_TYPES, clipboardImageFiles, nativeImagePaste, onImagePaste, readClipboardImage, setPasteTarget } from '../bridge/imageClipboard.js';
import { heldAskKey, useHeldSend } from '@app/lib/useHeldSend.js';
import { useListInput } from '@app/lib/useListInput.js';
import { viewKind } from './FileViewer.jsx';
import { fades } from './leave.jsx';
import { replyHead } from './replyHead.js'; // 입력창 답장 머리도 글 줄과 같은 말: 봇 글은 '○○님의 봇에게 답장', 원문은 투표 원문(JSON) 없이 한 줄
import './conversations.css';
import { lazyScreen } from '@app/lib/lazyScreen.jsx';
// 게임 화면(Game.jsx 와 판 부품)은 커서 시작 덩어리에서 빼고 따로 받아요(한가할 때 미리 받고, 실패하면 다시 시도 안내).
const GamePickerSheet = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GamePickerSheet, where: 'gamePicker' });
const GameSetupSheet = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GameSetupSheet, where: 'gameSetup' });
import PhotoSheet from './PhotoSheet.jsx';
import { PollSheet } from './Poll.jsx';
import { LadderSheet } from './Ladder.jsx';
import { clearGames, dropGame, keepGame, keptGame } from '@app/lib/gameDrafts.js';
import './composer.css';
import { askableMembers, botNameOf, mentionLabelOf } from '@core/botName.mjs';
import { aiMentionStatusLabel } from '../../../app/electron/aiMentionText.mjs';
import { botsIn, macroChoices, mentionChoices, pickMacroEdit, pickMentionEdit, replyCancelPatch, svcIn, up } from './roomDraft.js';
import { myBotForMacro, roomMacroOf, roomMacroRole } from '@app/lib/roomMacros.js';
import { svcMentionRole } from '@app/lib/serviceBots.js';
import { SvcFace } from './SvcMessage.jsx';
import { draftMentionRanges, mentionSource } from '@app/lib/mentions.js';
import { mentionNamesOf } from '@app/lib/mentionPick.js';
import { failReason } from '@app/lib/outbox.js';
import { askTogether } from '@core/placeAsk.mjs';
import { sharersOf, useQuoteHeld } from '@app/lib/heldQuote.js';
import { keepFile, lookAt } from './keptFile.js';
import { imageAttachment } from './imagePreview.js';
import { TileThumb } from './TileThumb.jsx';
import { readBlob } from '../bridge/placeWork.js';
import { canFit, fitFile, heldVideo, letGo, needsFit, stopFit, useFit } from '../bridge/videoFit.js';
import PartRing from '@app/components/PartRing.jsx';
import { samePhoto } from './photoStore.js';
import { keepPicture } from './pictureCache.js';
import { readLook, renameLook, videoAttachment } from './videoLook.js';
import { VideoFace } from './FileList.jsx';
import { aiLabelOf, MSG_LIMIT } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { BigImage, draftPic, useMacs } from './AiParts.jsx';
import { macWhy } from './macWhy.js';
import { REWRITE_STYLES, rewriteDropReason, rewriteSourceMatches } from '@app/lib/rewrite.js';
import { atOnce, UPLOADS_AT_ONCE } from './atOnce.js';

/** 모든 대화 입력칸(채널·1:1·스레드·질문에 답하기)의 안내 글 */

export { clipboardImageFiles };

/**
 * + 시트의 입력칸 도구: 투표 만들기·게임(스레드에서 빼요) · 사람에게 질문(방 입력칸에서 질문받을 사람이 있을 때).
 * 카메라·사진·파일(PhotoSheet.jsx)과 문장 다듬기·이모지는 늘 있어요. @ 는 글자로 쳐요(단추 없음).
 * @returns {Array<'poll'|'game'|'ask'>}
 */
// game: 대화방 게임(채널 본문 입력칸에서만, 1:1 대화는 두 사람 게임과 돌림판만 고르기 시트에서 진하게)
export function composerTools({ thread = false, others = 0 } = {}) {
  return thread ? [] : ['poll', 'game', ...(others > 0 ? ['ask'] : [])];
}

/** + 시트의 [문장 다듬기]: 내 Mac 이 하는 일이라 Mac 이 꺼졌으면 줄을 흐리게 두고 짧은 까닭만 보여요. */
export function PolishAction({ remote, onClick }) {
  const { t } = useT();
  const { mac, off } = useMacs(remote);
  return <SheetAction icon="Wand" off={mac && !off ? '' : t(macWhy(remote))} onClick={onClick}>{t('composer.polish')}</SheetAction>;
}


/** 동영상을 줄이는 중: 올리는 중 표시와 같은 자리에 어디까지 했는지 */
const Fitting = ({ id }) => <span className="up-busy" aria-hidden="true"><PartRing part={useFit([id]) || 0} /></span>;

// onOpenFile({ name, mime, size, blob }): 붙여 둔 파일 타일을 누르면 받은 첨부와 같은 보기 화면(FileViewer)으로 엽니다. 사진은 여기서 크게 열고 같이 붙인 사진끼리 넘겨요(AiParts.jsx BigImage).
// onPost(): 일반 글 보내기(낙관적: 입력칸을 바로 비우고 글은 목록 끝에 '보내는 중'으로, RoomScreen 의 post). 없으면 onSend 로 보내요.
// onSend(fields): 질문하기. 서버가 받을 때까지 보내기 원 안에 처리 중(스피너)을 두고, 실패하면 입력칸 위에 오류 줄 + [다시 보내기].
// autoFocus: 참이면(숫자면 바뀔 때마다) 화면이 들어온 뒤 입력칸에 초점을 줘요.
// bot: 아래 줄 오른쪽 보내기 바로 앞의 내 봇 칩(BotSetup.jsx BotChip) · also: 스레드의 '채널에도 보내기' 토글(아래 줄 왼쪽)
const NONE = Object.freeze([]);

// placed: 이 채널에 둔 서비스 봇(@ 후보. "@전체 알림" 의 앞부분만 모두 부르기처럼 칠하지 않게도, placedBots.js)
export default function Composer({ room, roomId, draft, members, me, thread = false, dm = false, onSend, onPost, onOpenFile, toast, autoFocus = 0, roomBot = null, bot = null, also = null, placed = NONE, offline = false, askReq = 0, onMentionNeed = null, waiting = false, heldAsk = 0, heldNote = '' }) {
  const { t } = useT();
  const { text, files, replyTo, askTo, aiPicks, macroPick, busy, error: sendError } = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot);
  const [pic, setPic] = useState(null); // 크게 보는 붙인 사진
  const pics = files.filter((f) => f.blob && viewKind(f.blob.type || f.mime || '', f.name) === 'image').map((f) => draftPic(f.key, f));
  const [toolMenu, setToolMenu] = useState(false);
  const [emojiMenu, setEmojiMenu] = useState(false);
  const [askMenu, setAskMenu] = useState(false);
  const [gameMenu, setGameMenu] = useState(null); // 게임: 'pick'(고르기 시트) 또는 고른 종류(설정 시트, 사다리는 만들기 시트)
  // 게임 시트에 쓴 값은 쓰는 대로 남겨요(lib/gameDrafts.js, Mac 과 같음). [다른 게임]·고르기 닫기는 그대로 두고, 시트에서 버리면 그 종류만, 올리면 이 방 것을 비워요.
  const closeGame = () => { dropGame(me?.id, roomId, gameMenu); setGameMenu(null); };
  const [pollMenu, setPollMenu] = useState(false);
  const [caret, setCaret] = useState(0);
  const setText = (value) => draft.edit({ text: value });
  const setFiles = (change) => draft.edit({ files: change(draft.snapshot().files) });
  const input = useRef(null);
  // 목록 자동 서식: "- " → "• ", 줄 바꿈은 다음 항목, 빈 항목은 목록 끝(@app/lib/useListInput.js). 폰 키보드는 입력 이벤트로 봅니다.
  const listRef = useListInput();
  const setInput = useCallback((el) => { input.current = el; listRef(el); }, [listRef]);
  const others = members.filter((m) => m.userId !== me.id && m.name && !m.disabled);
  // 입력칸 멘션 칠하기(Mac Composer 의 useMentionHighlights 와 같은 이름·같은 범위·같은 색 --accent-ink).
  // Mac 은 Chromium 의 값 범위 강조를 쓰지만 iOS·Android 웹뷰에는 없어, 글 칸 뒤에 같은 글을 그린 판(.composer-mirror)에서 멘션만 칠해요.
  const svcBots = thread ? NONE : placed; // 스레드에서는 서비스 봇을 부르지 않아요(Mac 과 같음)
  const mentionRe = useMemo(() => mentionSource([...mentionNamesOf(members, placed), ...svcBots.map((b) => b.name)], !dm && others.length > 0), [members, placed, svcBots, dm, others.length]);
  const mirror = useRef(null);
  const composing = useRef(false); // 한글처럼 글자를 조합하는 중에는 글을 고치지 않아요
  useEffect(() => { if (!composing.current) draft.follow(members); }, [draft, text, members]);
  // 질문 받을 사람(Mac 과 같은 core/botName.mjs askableMembers)
  const askable = askableMembers(others);
  const tools = composerTools({ thread, others: askable.length });

  useEffect(() => {
    if (!autoFocus) return undefined;
    const timer = setTimeout(() => input.current?.focus(), 320); // 화면이 다 들어온 뒤 키보드를 올립니다.
    return () => clearTimeout(timer);
  }, [autoFocus]);
  useEffect(() => { if (replyTo) input.current?.focus(); }, [replyTo]);
  // 글 칸은 value 를 React 에 넘기지 않아요(Mac Composer 와 같음). 넘기면 React 가 글자마다 defaultValue 도 고쳐 칸 안 글 마디를 갈아 끼우고,
  // Chrome 은 그 바뀜 때문에 위쪽 :has() 를 모두 다시 봐 긴 대화 목록 전체(600여 요소)를 글자마다 다시 계산했어요(PERF-w6).
  // 고르기·이모지·보낸 뒤 비우기처럼 코드가 바꾼 글만 여기서 칸에 넣어요. 자동 높이(useAutoGrow)보다 먼저 돌아요.
  useLayoutEffect(() => {
    const el = input.current;
    if (el && el.value !== text) el.value = text;
  }, [text]);
  // 줄 수에 맞춰 칸 높이를 늘립니다(여섯 줄 남짓까지, 키보드가 떠 있으면 키보드 뺀 화면의 30%까지). 화면을 돌리거나 키보드가 오르내려도 다시 맞춥니다.
  useAutoGrow(input, text, composerMax);

  // 지금 쓰는 @이름 조각
  const at = /(^|\s)@([^\s@]{0,20})$/.exec(text.slice(0, caret));
  // 후보: 사람 먼저, 이어서 부를 수 있는 봇("@별칭 · ○○님의 봇", Mac 과 같은 aiMentionCandidates)과 이 채널의 서비스 봇. 1:1 대화에서도 봇은 부를 수 있어요.
  const picks = at ? mentionChoices(members, me.id, at[2], askTo ? NONE : svcBots) : [];
  // 맨 앞에서 "/" 를 치는 중이면 이 채널의 채널 봇 매크로(Mac 입력칸의 / 목록과 같은 후보·같은 글). 에이전트 매크로는 내 봇이 맡을 수 없으면 흐리게 + 까닭.
  const macros = at ? [] : macroChoices(text, caret, roomBot, myBotForMacro(members.find((m) => m.userId === me.id)), { dm, thread, asking: !!askTo });
  const pickMacro = (c) => {
    if (!c.canUse) { haptic('bad'); toast?.(t('composer.macro.needsBot'), 'bad'); return; }
    haptic('select');
    const { text: next, caret: pos, macroPick } = pickMacroEdit(text, c);
    draft.edit({ text: next, macroPick });
    setCaret(pos);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(pos, pos); });
  };
  const pickMention = (m) => {
    haptic('select');
    // 봇을 고른 자리는 따로 기억해요(같은 이름의 사람이 있는 별칭도 봇 호출로 보게, 보낼 때 resolveAiMentions 가 씀). roomDraft.js pickMentionEdit
    const { text: next, caret: pos, addAiPicks } = pickMentionEdit(text, caret, at[2], m);
    draft.edit({ text: next, addAiPicks });
    setCaret(pos);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(pos, pos); });
  };

  const left = Math.max(0, 5 - files.length); // 입력칸에 더 담을 수 있는 수
  const attach = async (list) => {
    const epoch = room.epoch;
    // 큰 것은 줄여 보내고, 20MB 가 넘는데 줄일 수 없는 것만 받지 않아요(bridge/videoFit.js). 그런 것이 없으면 바로 담아요: 붙이자마자 보내도 빠지지 않게
    const over = list.some(needsFit);
    const seen = Promise.all(list.map(canFit));
    const able = over ? await seen : list.map(() => true);
    if (room.epoch !== epoch) return;
    const slots = Math.max(0, 5 - draft.snapshot().files.length);
    const candidates = list.filter((_, i) => able[i]);
    if (candidates.length < list.length) toast(t('mobile.composer.fileTooBig', { name: list.filter((_, i) => !able[i]).map((f) => f.name).join(', ') }), 'bad');
    if (candidates.length > slots) toast(t('mobile.composer.tooManyFiles'), 'bad');
    const taken = candidates.slice(0, slots);
    for (const f of list) if (!taken.includes(f)) letGo(f);
    const all = taken.map((blob) => ({
      key: crypto.randomUUID(), name: blob.name, blob, mime: blob.type, size: heldVideo(blob)?.size || blob.size,
      preview: IMAGE_TYPES.has(blob.type) ? blob : null, pending: !needsFit(blob), // 줄이는 동안에도 보낼 수 있어요: 보내면 보낼 줄이 이어서 줄여요
    }));
    if (!all.length) return;
    setFiles((cur) => [...cur, ...all]);
    const here = (key) => room.epoch === epoch && draft.snapshot().files.some((f) => f.key === key);
    const change = (key, next) => setFiles((cur) => cur.flatMap((f) => (f.key !== key ? [f] : next ? [{ ...f, ...next }] : [])));
    const shrink = async (f) => {
      try {
        const blob = await fitFile(f.blob, f.key);
        if (!here(f.key)) return; // 이미 보냈거나 뺌
        samePhoto(f.blob, blob);
        const next = { ...f, blob, name: blob.name, mime: blob.type, size: blob.size, pending: true };
        change(f.key, next);
        await upload([next], { epoch, here, change });
      } catch (e) {
        if (!here(f.key) || e.code === 'cancelled') return;
        change(f.key, null);
        draft.forgetFiles([f]);
        toast(errorText(e), 'bad');
      }
    };
    await seen;
    const asIs = all.filter((f) => !needsFit(f.blob));
    for (const f of all) if (!asIs.includes(f) && here(f.key)) void shrink(f);
    for (const f of asIs) if (!f.pending && here(f.key)) change(f.key, { pending: f.pending = true });
    await upload(asIs, { epoch, here, change });
  };
  const upload = async (uploads, { epoch, here, change }) => {
    if (!uploads.length) return;
    // 먼저 모두 기기에 남겨요(앱을 껐다 켜도 입력칸에 그대로). 남길 자리가 모자라면 올리기를 기다리지 않고 바로 알려요.
    const kept = [];
    let full = false; // 남길 자리가 없음: 아직 남기지 못한 것은 모두 빼요
    const no = await askTogether(uploads, async (f) => {
      if (full || !here(f.key)) return;
      try {
        const look = await lookAt(f.blob);
        const next = { ...f, ...look, preview: look.preview || f.preview };
        if (here(f.key)) await keepFile(room.drafts, next, { room: true });
        if (here(f.key)) { change(f.key, next); kept.push(next); } else draft.forgetFiles([next]);
      } catch (e) {
        if (e.place) throw e;
        if (room.epoch !== epoch) return;
        full = e.code !== 'unreadable'; // 읽을 수 없는 파일이면 그것만 빼요
        const out = full ? uploads.filter((x) => !kept.some((k) => k.key === x.key)) : [f];
        setFiles((cur) => cur.filter((x) => !out.some((o) => o.key === x.key)));
        toast(errorText(e), 'bad');
      }
    }, (ids) => (full ? [] : room.drafts.askPlaces(ids, { attaching: true }).catch(() => []))); // 찍은 위치가 남은 것은 한 번에 묻고, 붙이지 않겠다고 한 것만 빼요. 묻는 사이에 로그아웃했으면 아래에서 끝나요
    if (room.epoch !== epoch) return;
    for (const f of no) change(f.key, null);
    // 여러 개면 함께 올려요(atOnce.js). 그사이 로그아웃했으면 남은 것은 시작하지 않아요
    await atOnce(kept, UPLOADS_AT_ONCE, async (f) => {
      if (room.epoch !== epoch) return;
      if (!here(f.key)) return;
      try {
        const bytes = await readBlob(f.blob);
        if (room.epoch !== epoch) return;
        const up = await room.uploadFile(roomId, bytes, { name: f.name, mime: f.mime, look: videoAttachment(f.blob) ? readLook(f.key, f.blob) : null, seal: f.seal || null, placeOk: f.placeOk });
        if (room.epoch !== epoch) return;
        if (!here(f.key)) { room.content?.forgetUpload?.(roomId, up.id); return; }
        // 방금 올린 사진은 대화에서 다시 받지 않고 바로 그려요(보내는 중 줄부터 진짜 글까지 같은 그림)
        if (f.preview) keepPicture(up.id, f.preview);
        renameLook(f.key, up.id);
        // 원본(blob)은 보내기 전 타일을 누르면 바로 보기 위해 남깁니다(보내거나 빼면 함께 사라짐).
        change(f.key, { ...up, pending: false });
      } catch (e) {
        if (room.epoch !== epoch) return;
        // 연결이 끊긴 것뿐이면 그대로 붙여 두고 보낼 때 올려요. 올릴 수 없는 파일이면 빼고 까닭을 알려요.
        if (!failReason({ code: e?.code, error: e?.message })) { change(f.key, { pending: false }); return; }
        change(f.key, null);
        draft.forgetFiles([f]);
        if (!e.place) toast(errorText(e), 'bad'); // 그대로 보내지 않겠다고 한 것은 말없이 뺌
      }
    });
  };
  const removeFile = (key) => {
    const f = draft.snapshot().files.find((x) => x.key === key);
    setFiles((cur) => cur.filter((x) => x.key !== key));
    stopFit([key]);
    if (f) draft.forgetFiles([f]);
    if (f?.id) room.content?.forgetUpload?.(roomId, f.id);
  };
  const attachRef = useRef(attach);
  attachRef.current = attach;

  // iOS 앱: 입력칸에 포커스가 있는 동안 앱이 이미지 붙여넣기를 받아 넘겨 줍니다(bridge/imageClipboard.js).
  useEffect(() => onImagePaste((file, e) => {
    if (document.activeElement !== input.current) return;
    if (file) { haptic('tap'); attachRef.current([file]); } else if (e) toast(errorText(e), 'bad');
  }), [toast]);
  useEffect(() => () => setPasteTarget(false), []);

  const pasteText = (field, pasted) => {
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const insert = pasted.slice(0, Math.max(0, TEXT_MAX + 1 - (text.length - (end - start))));
    const next = text.slice(0, start) + insert + text.slice(end);
    const pos = start + insert.length;
    setText(next);
    setCaret(pos);
    requestAnimationFrame(() => field.setSelectionRange(pos, pos));
  };
  const onPaste = (event) => {
    const longText = event.clipboardData?.getData('text/plain') || '';
    if (longText && pasteWillCut(event.currentTarget, longText, TEXT_MAX)) { haptic('bad'); toast?.(t('mobile.composer.pasteCut', { max: TEXT_MAX }), 'bad'); }
    if (nativeImagePaste()) return; // iOS 앱은 앱이 이미지를 읽어 넘기고, 글자는 웹 화면이 평소처럼 붙입니다.
    const images = clipboardImageFiles(event);
    const pasted = event.clipboardData?.getData('text/plain') || '';
    if (!images.length) {
      // Android: 이미지만 복사돼 있으면 웹 화면에는 글자가 없거나 content:// 주소만 옵니다. 그때는 앱이 클립보드 이미지를 읽습니다.
      if (Capacitor.getPlatform() !== 'android' || !Capacitor.isNativePlatform() || (pasted && !/^content:\/\//.test(pasted.trim()))) return;
      event.preventDefault();
      const epoch = room.epoch;
      readClipboardImage().then((image) => { if (epoch === room.epoch) attach([image]); }).catch((e) => { if (!pasted) toast(errorText(e), 'bad'); });
      return;
    }
    event.preventDefault();
    if (pasted) pasteText(event.currentTarget, pasted);
    attach(images);
  };

  // ---------- + 메뉴
  const closeTools = () => setToolMenu(false);
  const startAsk = () => {
    closeTools();
    if (draft.snapshot().askTo) { haptic('tap'); draft.edit({ askTo: null }); requestAnimationFrame(() => input.current?.focus()); return; } // Mac 처럼 다시 누르면 질문 모드를 끝내요
    // 1:1 대화는 상대가 바로 질문받을 사람입니다.
    if (askable.length === 1) { chooseAsk(askable[0]); return; }
    setAskMenu(true);
  };
  const chooseAsk = (m) => {
    haptic('select');
    setAskMenu(false);
    draft.edit({ askTo: { userId: m.userId, name: m.name, tone: m.tone, photoV: m.photoV }, replyTo: null });
    requestAnimationFrame(() => input.current?.focus());
  };
  // 방 화면의 고르기 줄 [사람에게 질문](U-104): 질문 모드를 켜요(이미 질문 중이면 그대로 두고 입력칸에 초점)
  useEffect(() => {
    if (!askReq) return;
    if (draft.snapshot().askTo) { requestAnimationFrame(() => input.current?.focus()); return; }
    if (askable.length === 1) chooseAsk(askable[0]);
    else if (askable.length > 1) setAskMenu(true);
  }, [askReq]); // eslint-disable-line react-hooks/exhaustive-deps
  const insertEmoji = (emoji) => {
    const el = input.current;
    const start = el?.selectionStart ?? caret;
    const end = el?.selectionEnd ?? start;
    setText(text.slice(0, start) + emoji + text.slice(end));
    setEmojiMenu(false);
    const next = start + emoji.length;
    setCaret(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(next, next); });
  };
  // 문장 다듬기(소유자 결정 PR-06): Mac 입력창의 [문장 다듬기]와 같은 일을 내 Mac 에 맡겨요(room.rewrite). 결과는 미리 보고 [이 글로 바꾸기]로만 입력칸에 넣어요.
  // polish: null | { stage: 'pick' } | { stage: 'busy', source } | { stage: 'preview', source, text, style } | { stage: 'error', why, style }
  const [polish, setPolish] = useState(null);
  const polishReq = useRef(0);
  const openPolish = () => {
    closeTools();
    if (!text.trim()) { toast?.(t('composer.polishNoBody'), 'info'); return; }
    setPolish({ stage: 'pick' });
  };
  const runPolish = async (style) => {
    const source = text;
    const id = ++polishReq.current;
    setPolish({ stage: 'busy', source });
    try {
      const out = await room.remote.room.rewrite(roomId, source, style);
      if (id !== polishReq.current) return;
      const drop = rewriteDropReason(out?.text, draft.snapshot().text, source, MSG_LIMIT);
      setPolish(drop ? { stage: 'error', why: drop, style } : { stage: 'preview', source, text: out.text.trim(), style });
    } catch (e) {
      if (id === polishReq.current) setPolish({ stage: 'error', why: errorText(e, t('composer.rewriteFailed')), style });
    }
  };
  const usePolish = () => {
    if (!polish || polish.stage !== 'preview') return;
    if (!rewriteSourceMatches(draft.snapshot().text, polish.source)) { setPolish({ stage: 'error', why: rewriteDropReason(polish.text, draft.snapshot().text, polish.source, MSG_LIMIT), style: polish.style }); return; }
    setText(polish.text);
    setPolish(null);
    haptic('ok');
    requestAnimationFrame(() => input.current?.focus());
  };
  const closePolish = () => { polishReq.current += 1; setPolish(null); };


  const over = text.length > TEXT_MAX;
  const asking = !!askTo;
  // 부르는 봇이 볼 수 없는 글을 골랐으면 보내기 전에 알려요(Mac Composer 와 같은 lib/heldQuote.js). heldAsk: 스레드의 [봇에게 묻기]로 고른 글을 인용하지 못한 번호(글을 비우면 끝남) · heldNote: 알릴 글의 사전 열쇠
  const [heldOver, setHeldOver] = useState(0);
  useEffect(() => { if (!text.trim()) setHeldOver(heldAsk); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const replyBy = replyTo && !asking ? sharersOf(replyTo) : null;
  const calling = (replyBy || heldAsk > 0) && !asking ? botsIn({ text, aiPicks }, members, { writing: true }).ids : NONE;
  const consentApi = useCallback((...a) => room.api(...a), [room]);
  const quoteHeld = useQuoteHeld(consentApi, roomId, replyBy, calling, members, me?.id);
  // 지금 서버에 보낼 수 있는지. 띠(offline)는 보낼 수 있는 때에도 떠요(다른 기기의 연결이 많아 실시간만 막힘). cut: 띠가 뜬 채 정말 보낼 수 없음
  const { card, rest } = useRest(!!text || files.length > 0 || !!replyTo || asking);
  const linked = () => up(room);
  const online = useSyncExternalStore(useCallback((fn) => { room.on('state', fn); return () => room.off('state', fn); }, [room]), linked, linked);
  const cut = offline && !online;
  // 끊긴 동안에도 일반 글은 보낼 수 있어요: 목록 끝에 시계로 줄을 섰다가 이어지면 저절로 가요(roomDraft.js flush). 질문은 서버가 받아야 해서 이어진 뒤에만(연결 띠가 뜬 뒤부터 막음).
  const uploading = files.some((f) => f.pending || (asking && needsFit(f.blob))); // 질문에 붙인 큰 파일은 다 줄인 뒤에(채널 글은 보낼 줄이 이어서 줄여요)
  const canSend = !busy && !waiting && (asking ? !cut && !!text.trim() : (text.trim() || files.length)) && !over;
  // 파일을 올리는 중에 누른 보내기: 다 오르면 한 번만 이어서 보내요(Mac 과 같은 useHeldSend.js). 그사이 글이나 답장 대상을 바꾸거나 파일이 늘고 줄면(올리지 못한 파일은 빠짐) 그만둬요.
  // 봇을 부르는 글은 보내기 전에 허용했는지 서버에 물어야 해서, 끊긴 동안 누르면 줄을 서지 않고 여기서 5분까지만 연결을 기다려요(Mac 과 같음).
  const startsAi = () => asking || !!macroPick || (!dm && !thread && !!roomMacroOf(text, null, roomBot)) || botsIn({ text, aiPicks }, members).ids.length > 0 || svcIn({ text }, members, svcBots).ids.length > 0; // 보내면 AI 가 일을 시작하는 글: 누른 지 30분이 지나면 저절로 보내지 않아요
  // 띠는 끊긴 지 4.5초 뒤에야 떠요: 실제 연결(online)을 봐서 그 전에 누른 것도 기다리고, 띠가 뜨기 전에 이어져도 그때 바로 가요.
  const waitsNet = () => !online && startsAi();
  const queues = canSend && cut && !asking; // 지금 누르면 연결을 기다려요: 보내기 단추를 흐리게(Mac 과 같음)
  const [later, holdSend] = useHeldSend({
    key: `${files.length}|${replyTo?.id || ''}|${heldAskKey({ asking, targets: askTo ? [askTo.userId] : [] })}`, text, // 받는 사람을 바꿔도 그만둠
    stopped: !canSend && !cut, ready: canSend && !uploading, connected: !waitsNet(), callsBot: startsAi, send: () => submit(),
  });
  const held = waiting || !!later;
  // 기다리는 채로 다른 대화로 옮겨도 이어서 가요(roomDraft.js carry). 다 오르기 전에 돌아오면 이 입력칸이 이어받아요.
  const leaving = useRef(null);
  useEffect(() => { leaving.current = later ? () => draft.carry(() => (asking || !onPost ? draft.send(onSend) : onPost({ away: true })), { at: later.at, bot: startsAi(), whole: asking || !onPost }) : null; });
  useEffect(() => {
    const back = draft.takeCarry();
    if (back) holdSend(false, back.since, back.at);
    return () => leaving.current?.();
  }, [draft]);
  const submit = async () => {
    if (!canSend) return;
    haptic('tap');
    if (uploading || waitsNet()) { holdSend(); return; }
    if (!asking && onPost) {
      // 일반 글: 입력칸이 바로 비고 글은 목록 끝에 보여요. 실패는 그 글 아래에 붙어요(입력칸 위 오류 줄이 아님).
      setCaret(0);
      await onPost();
      return;
    }
    await draft.send(onSend);
    if (draft.snapshot().error) haptic('bad');
    else if (!draft.snapshot().text) setCaret(0);
  };

  return (
    <div className="composer">
      {picks.length > 0 ? (
        <ul ref={fades} className="mention-picks" role="listbox" aria-label={t('mobile.composer.mentionList')}>
          {picks.map((m) => (
            <li key={m.svcBot ? `svc-${m.id}` : `${m.aiMention ? 'bot' : 'member'}-${m.userId}`}>
              <button type="button" role="option" aria-selected="false" onMouseDown={(e) => e.preventDefault()} onClick={() => pickMention(m)}>
                {m.svcBot ? <SvcFace bot={svcBots.find((b) => b.id === m.id)} size={28} /> : <Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} ai={!!m.aiMention} size="sm" />}
                {m.svcBot ? <><span className="pick-name">{m.name}</span><small>{svcMentionRole(m)}</small></> : m.aiMention ? (
                  // 사람의 봇: "@별칭" 뒤에 "○○님의 봇 · 플랫폼 · 호출 가능"(Mac 의 MentionList 와 같은 말)
                  <><span className="pick-name">@{botNameOf(m)}</span>
                    <small>{[mentionLabelOf(m, { bot: true }, t).tail, m.ai && m.ai !== 'none' ? <span key="plat" className="plat-inline"><PlatformIcon id={m.ai} label={aiLabelOf(m.ai) || m.ai} size={12} />{aiLabelOf(m.ai) || m.ai}</span> : '', aiMentionStatusLabel(m)].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))}</small></>
                ) : (
                  <><span className="pick-name">{m.name}</span>
                    {m.title ? <small>{m.title}</small> : null}</>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {macros.length > 0 ? (
        <ul ref={fades} className="mention-picks macro-picks" role="listbox" aria-label={t('composer.macros')}>
          {macros.map((c) => (
            <li key={`macro-${c.item}`}>
              <button type="button" role="option" aria-selected="false" aria-disabled={!c.canUse ? 'true' : undefined} className={!c.canUse ? 'pick-off' : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pickMacro(c)}>
                <span className="macro-pick-icon" aria-hidden="true"><Icon.Bot size={16} /></span>
                <span className="macro-pick-text">
                  <span className="pick-name">/{c.name}</span>
                  {c.desc ? <small className="macro-pick-desc">{c.desc}</small> : null}
                </span>
                <small className="macro-pick-mode">{roomMacroRole(c)}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {sendError ? (
        <div ref={fades} className="composer-error" role="alert">
          <Icon.Info size={16} />
          <span>{sendError}</span>
          <RetryButton onClick={submit} disabled={!canSend}>{t('chat.msg.sendAgain')}</RetryButton>
        </div>
      ) : null}
      <div ref={card} className={`composer-card${cut && asking ? ' offline' : ''}${rest ? ' rest' : ''}`} {...writeArea}>
        {askTo ? (
          <div ref={fades} className="composer-reply composer-ask">
            <Icon.AskPerson size={16} />
            {/* 바꿀 사람이 있을 때만 단추(누르면 사람 고르기), 한 명뿐이면 눌러도 아무 일이 없어 글로만(C-004) */}
            {askable.length > 1 ? (
              <button type="button" className="composer-reply-text composer-ask-who" onClick={() => setAskMenu(true)} aria-label={t('mobile.composer.askToAriaChange', { name: askTo.name })}>
                {tSlots(t, 'mobile.composer.askTo', { name: <b>{askTo.name}</b> })}
              </button>
            ) : <span className="composer-reply-text composer-ask-who">{tSlots(t, 'mobile.composer.askTo', { name: <b>{askTo.name}</b> })}</span>}
            <button type="button" className="icon-btn small" onClick={() => draft.edit({ askTo: null })} aria-label={t('composer.cancelAsk')}><Icon.Close size={16} /></button>
          </div>
        ) : null}
        {replyTo ? (
          <div ref={fades} className="composer-reply">
            <Icon.Reply size={16} />
            <span className="composer-reply-text"><b>{replyHead(replyTo, '', null, null, t).who}</b> · {replyHead(replyTo, '', null, null, t).text}</span>
            <button type="button" className="icon-btn small" onClick={() => draft.edit(replyCancelPatch(draft.snapshot()))} aria-label={t('composer.cancelReply')}><Icon.Close size={16} /></button>
          </div>
        ) : null}
        {/* 붙여 둔 파일: Mac·Claude 입력칸과 같은 정사각형 타일. 그림은 잘리지 않게 통째로, 그 밖은 아이콘·이름·확장자와 크기.
            누르면 보기 화면, 오른쪽 위 × 로 뺍니다(터치라 늘 보임). 올리는 중에는 진행 표시를 겹칩니다. */}
        {files.length > 0 ? (
          <ul className="composer-files">
            {files.map((f) => {
              const size = f.size ?? f.blob?.size;
              const label = size != null ? `${f.name} · ${fileSize(size)}` : f.name;
              const meta = [extOf(f.name), size != null ? fileSize(size) : ''].filter(Boolean).join(' · ');
              // 글자 파일은 보기 화면이 바이트로 그리므로 그때만 읽어 넘깁니다.
              const fitting = needsFit(f.blob);
              const shot = pics.find((x) => x.key === f.key); // 사진은 같이 붙인 사진끼리 넘겨 봐요
              const open = f.blob && !heldVideo(f.blob) && onOpenFile ? async () => {
                if (shot) { setPic(shot); return; }
                const mime = f.blob.type || f.mime || '';
                const bytes = viewKind(mime, f.name) === 'text' ? new Uint8Array(await f.blob.arrayBuffer()) : undefined;
                onOpenFile({ name: f.name, mime, size, blob: f.blob, ...(bytes ? { bytes } : {}) });
              } : null;
              const plain = (
                <>
                  <Icon.Doc size={18} />
                  <FileName className="up-name" lines={2} name={f.name} />
                  <span className="up-meta">{meta}</span>
                </>
              );
              const face = f.preview ? <TileThumb blob={f.preview} /> : f.blob && videoAttachment(f.blob) ? <VideoFace id={f.id || f.key} blob={f.blob}>{plain}</VideoFace> : !f.blob && imageAttachment(f) ? null : plain; // 껐다 켠 뒤 사진을 읽는 동안은 빈칸
              return (
                <li key={f.key} ref={fades} className={`up-tile${f.preview || (!f.blob && imageAttachment(f)) ? ' is-image' : ' is-file'}${f.pending || fitting ? ' pending' : ''}`}>
                  {open ? (
                    <button type="button" className="up-open" data-pic={shot?.key} onClick={open} aria-label={t(f.pending || fitting ? 'mobile.composer.previewAriaPending' : 'mobile.composer.previewAria', { label })}>{face}</button>
                  ) : (
                    <span className="up-open" role="img" aria-label={f.pending || fitting ? t('chat.attachUi.uploadingOf', { name: f.name }) : label}>{face}</span>
                  )}
                  {fitting ? <Fitting id={f.key} /> : f.pending ? <span className="up-busy" aria-hidden="true"><Spinner small /></span> : null}
                  <button type="button" className="up-x" onClick={() => removeFile(f.key)} aria-label={t('chat.attachUi.removeOf', { name: f.name })}><Icon.Close size={12} sw={2} /></button>
                </li>
              );
            })}
            {pic ? <BigImage start={pic} list={pics} box={document.body} onClose={() => setPic(null)} /> : null}
          </ul>
        ) : null}
        <div className="composer-text">
        {(() => {
          const marks = draftMentionRanges(text, mentionRe);
          if (!marks.length) return null;
          const parts = [];
          let at = 0;
          marks.forEach(([a, b], i) => { if (a > at) parts.push(text.slice(at, a)); parts.push(<span key={i} className="mention">{text.slice(a, b)}</span>); at = b; });
          parts.push(`${text.slice(at)}\u200b`); // 끝 줄바꿈도 글 칸과 같은 높이로
          return <div ref={mirror} className="composer-mirror" aria-hidden="true">{parts}</div>;
        })()}
        <textarea
          ref={setInput} className={`composer-input${draftMentionRanges(text, mentionRe).length ? ' has-marks' : ''}`} rows={1}
          onScroll={(e) => { if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop; }} placeholder={thread ? t('composer.ph.reply') : t('composer.ph.message')} aria-label={asking ? t('mobile.composer.askInputAria', { name: askTo.name }) : thread ? t('composer.ph.reply') : t('composer.ph.message')} enterKeyHint="enter"
          onPaste={onPaste}
          onFocus={() => { setPasteTarget(true); onMentionNeed?.(); }}
          onBlur={() => setPasteTarget(false)}
          onCompositionEnd={() => { composing.current = false; draft.follow(members); }}
          onChange={(e) => {
            const next = e.target.value;
            composing.current = !!e.nativeEvent?.isComposing;
            if (onMentionNeed && next.includes('@')) onMentionNeed(); // 구성원이 많은 방: @ 를 치면 멘션 명단을 받아요(이미 받았으면 그대로)
            setText(next);
            setCaret(e.target.selectionStart ?? next.length);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          maxLength={TEXT_MAX + 1}
        />
        </div>
        {/* 아래 줄: [+] · (스레드) 채널에도 보내기 ……… 내 봇 칩 · 보내기(Mac 채널 입력칸과 같은 차례). 눌러도 글 칸의 키보드를 내리지 않아요. */}
        <div className="composer-tools">
          <button type="button" className={`icon-btn composer-plus${toolMenu ? ' on' : ''}${asking ? ' asking' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { haptic('tap'); setToolMenu(true); }} aria-label={t('composer.add')} aria-haspopup="dialog"><Icon.Plus size={20} /></button>
          {also}
          <span className="grow" />
          {bot}
          {/* 보내기는 아래 줄 오른쪽 끝(Mac 과 같음). 눌러도 입력칸의 포커스(키보드)를 지킵니다(슬랙처럼 이어서 쓰게). */}
          <button type="button" className={`composer-send${canSend || held ? ' ready' : ''}${queues && !held ? ' queued' : ''}`} disabled={!canSend || held} onMouseDown={(e) => e.preventDefault()} onClick={submit} aria-label={asking ? t('mobile.composer.sendAsk') : queues ? t('misc.send.queuedSend') : t('composer.send')} aria-busy={busy || held || undefined}>
            {/* 처리 중 스피너는 질문 보내기와, 큰 방에서 부른 이름을 맞추려고 멘션 명단을 기다리는 동안, 누른 뒤 파일이 오르기를 기다리는 동안만(일반 글은 목록의 글 자체가 '보내는 중'을 보여요).
                기다리는 동안은 누를 수 없지만 모양은 ready(파란 원) 그대로라 Mac 처럼 파란 원 안에서 돌아요. */}
            {busy || held ? <Spinner small /> : <Icon.Up size={17} sw={2.4} />}
          </button>
        </div>
      </div>
      <PhotoSheet open={toolMenu} onClose={closeTools} fit limit={left} added={files} onRemove={removeFile} onPhotos={attach} onFiles={attach} toast={toast}>
        {tools.length ? (
          <div className="sheet-group">
            <SheetAction icon="Poll" onClick={() => { closeTools(); setPollMenu(true); }}>{t('composer.menuPoll')}</SheetAction>
            <SheetAction icon="Game" onClick={() => { closeTools(); setGameMenu('pick'); }}>{t('composer.menuGame')}</SheetAction>
            {tools.includes('ask') ? <SheetAction icon="AskPerson" onClick={startAsk}>{asking ? t('composer.cancelAsk') : t('composer.askPerson')}</SheetAction> : null}
          </div>
        ) : null}
        <div className="sheet-group">
          <PolishAction remote={room.remote} onClick={openPolish} />
          <SheetAction icon="Smile" onClick={() => { closeTools(); setEmojiMenu(true); }}>{t('composer.emoji')}</SheetAction>
        </div>
      </PhotoSheet>
      <Sheet open={!!polish} onClose={closePolish} title={t('composer.polish')}>
        {polish?.stage === 'pick' ? REWRITE_STYLES.map((s) => <SheetAction key={s.value} icon="Wand" onClick={() => runPolish(s.value)}>{s.label}</SheetAction>) : null}
        {polish?.stage === 'busy' ? <p className="sheet-note polish-wait" role="status"><Spinner small /> {t('composer.polishing')}</p> : null}
        {polish?.stage === 'error' ? <div className="load-fail" role="alert"><p className="load-fail-text">{polish.why}</p><div className="load-fail-acts"><RetryButton className="btn" onClick={() => runPolish(polish.style)} /></div></div> : null}
        {polish?.stage === 'preview' ? (
          <>
            <p className="polish-preview">{polish.text}</p>
            <div className="sheet-actions">
              <button type="button" className="btn text lg" onClick={closePolish}>{t('common.cancel')}</button>
              <button type="button" className="btn primary lg" onClick={usePolish}>{t('mobile.composer.polishUse')}</button>
            </div>
          </>
        ) : null}
      </Sheet>
      <PollSheet open={pollMenu} room={room} roomId={roomId} onClose={() => setPollMenu(false)} />
      <GamePickerSheet open={gameMenu === 'pick'} room={room} roomId={roomId} dm={dm} onClose={() => setGameMenu(null)} onPick={(type) => setGameMenu(type)} />
      <GameSetupSheet open={!!gameMenu && !['pick', 'ladder'].includes(gameMenu)} room={room} roomId={roomId} type={gameMenu && !['pick', 'ladder'].includes(gameMenu) ? gameMenu : null} members={members} me={me} dm={dm} toast={toast} initial={keptGame(me?.id, roomId, gameMenu)}
        onKeep={(v) => keepGame(me?.id, roomId, gameMenu, v)} onPosted={() => clearGames(me?.id, roomId)} onBack={() => setGameMenu('pick')} onClose={closeGame} />
      <LadderSheet open={gameMenu === 'ladder'} room={room} roomId={roomId} members={members} me={me} kept={keptGame(me?.id, roomId, 'ladder')}
        onKeep={(v) => keepGame(me?.id, roomId, 'ladder', v)} onPosted={() => clearGames(me?.id, roomId)} onBack={() => setGameMenu('pick')} onClose={closeGame} />
      <Sheet open={emojiMenu} onClose={() => setEmojiMenu(false)} title={t('mobile.room.addEmoji')}>
        {emojiMenu && <EmojiPicker quickCount={EMOJI_QUICK_MAX} quickFit findText={t('mobile.search.field')} onPick={insertEmoji} />}
      </Sheet>
      <Sheet open={askMenu} onClose={() => setAskMenu(false)} title={t('mobile.composer.askWho')}>
        <ul className="rows sheet-people">
          {askable.map((m) => (
            <li key={m.userId}>
              <button type="button" className={`sheet-person${askTo?.userId === m.userId ? ' on' : ''}`} onClick={() => chooseAsk(m)}>
                <Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} size="md" />
                <span className="sheet-person-text"><span className="sheet-person-name">{m.name}</span>{m.title ? <small>{m.title}</small> : null}</span>
                {askTo?.userId === m.userId ? <Icon.Check size={18} className="choice-mark" /> : null}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
      {over ? <p className="inline-error">{t('mobile.composer.overLimit', { max: TEXT_MAX })}</p> : null}
      {calling.length && (quoteHeld || (heldAsk > 0 && heldAsk !== heldOver)) ? <p className="inline-error warn" role="status">{t(quoteHeld || heldNote)}</p> : null}
    </div>
  );
}
