// 입력칸: 글자를 쓰고, @ 로 구성원과 구성원의 봇을 부르고, 폰의 사진·파일을 잠가 올려 붙입니다. 복사한 이미지는 입력칸에 바로 붙여 넣습니다.
// 모양은 Mac 입력칸과 같은 카드: 위에 글 칸, 아래 도구 줄 [+] 이모지 @ | 사람에게 질문 · 문장 다듬기 ……… 보내기.
// 폰 입력칸은 468px 보다 좁아 Mac 의 좁은 입력칸 규칙처럼 글 단추도 아이콘만 보여요(이름은 읽기 프로그램용 이름표).
// + 단추: 사진 찍기 · 사진·파일 · 투표 만들기 · 게임(Mac + 메뉴의 파일 첨부·투표 만들기·게임). 사람에게 질문을 고르면 글 칸 위에 "○○ 님에게 질문" 줄이 붙고,
// 보내면 일반 글 대신 그 사람에게 질문으로 올라갑니다(Mac 의 질문 모드와 같은 질문 카드).
// 화면 키보드가 올라오면 입력칸이 키보드와 같은 움직임으로 따라 올라가 키보드 바로 위에 붙습니다(keyboard.js).
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import { TEXT_MAX, FILE_MAX } from '@core/content.mjs';
import EmojiPicker from '@app/components/EmojiPicker.jsx';
import { fileSize } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { tSlots } from '@app/lib/tSlots.jsx';
import { Avatar, Icon, Sheet, SheetAction, Spinner, errorText, composerMax, haptic, pasteWillCut, useAutoGrow } from './parts.jsx';
import { nativeImagePaste, onImagePaste, readClipboardImage, setPasteTarget } from '../bridge/imageClipboard.js';
import { useListInput } from '@app/lib/useListInput.js';
import { viewKind } from './FileViewer.jsx';
import { replyHead } from './replyHead.js'; // 입력창 답장 머리도 글 줄과 같은 말: 봇 글은 '○○님의 봇에게 답장', 원문은 투표 원문(JSON) 없이 한 줄
import './conversations.css';
import { GamePickerSheet, GameSetupSheet } from './Game.jsx';
import { PollSheet } from './Poll.jsx';
import './composer.css';
import { askableMembers, botNameOf, mentionLabelOf } from '@core/botName.mjs';
import { aiMentionStatusLabel } from '../../../app/electron/aiMentionText.mjs';
import { macroChoices, mentionChoices, pickMacroEdit, pickMentionEdit, replyCancelPatch } from './roomDraft.js';
import { myBotForMacro, roomMacroRole } from '@app/lib/roomMacros.js';
import { draftMentionRanges, mentionSource } from '@app/lib/mentions.js';
import { mentionNamesOf } from '@app/lib/mentionPick.js';
import { SvcPick } from './ServiceBots.jsx';
import { aiLabelOf, MSG_LIMIT } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { REWRITE_STYLES, rewriteDropReason, rewriteSourceMatches } from '@app/lib/rewrite.js';

/** 모든 대화 입력칸(채널·1:1·스레드·질문에 답하기)의 안내 글 */

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'image/heif']);

export function clipboardImageFiles(event) {
  const files = [...(event?.clipboardData?.files || [])].filter((file) => IMAGE_TYPES.has(file.type));
  if (files.length) return files;
  return [...(event?.clipboardData?.items || [])]
    .filter((item) => item.kind === 'file' && IMAGE_TYPES.has(item.type))
    .map((item) => item.getAsFile?.())
    .filter(Boolean);
}

/**
 * 입력칸 도구. + 시트: 사진 찍기·사진·파일·투표 만들기·게임(투표·게임은 스레드에서 빼요). 도구 줄: 질문(방 입력칸에서 질문받을 사람이 있을 때).
 * mention 은 채널에서 사람을 부를 수 있는지(도구 줄의 @ 는 Mac 처럼 늘 보여요: 1:1 대화에서도 봇을 불러요).
 * @returns {Array<'camera'|'files'|'poll'|'ask'|'game'|'mention'>}
 */
// game: 대화방 게임(채널 본문 입력칸에서만, 1:1 대화는 두 사람 게임과 돌림판만 고르기 시트에서 진하게)
export function composerTools({ thread = false, dm = false, others = 0 } = {}) {
  return ['camera', 'files', ...(!thread ? ['poll'] : []), ...(!thread && others > 0 ? ['ask'] : []), ...(!thread ? ['game'] : []), ...(!dm && others > 0 ? ['mention'] : [])];
}

function AttachmentThumbnail({ blob }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return src ? <img className="up-preview" src={src} alt="" draggable={false} /> : null;
}

// 파일 이름의 확장자(타일 아래 회색 글). 없거나 너무 길면 비웁니다.
const extOf = (name = '') => (/\.([^./\s]{1,8})$/.exec(name)?.[1] || '').toUpperCase();

// onOpenFile({ name, mime, size, blob }): 붙여 둔 파일 타일을 누르면 받은 첨부와 같은 보기 화면(FileViewer)으로 엽니다.
// onPost(): 일반 글 보내기(낙관적: 입력칸을 바로 비우고 글은 목록 끝에 '보내는 중'으로, RoomScreen 의 post). 없으면 onSend 로 보내요.
// onSend(fields): 질문하기. 서버가 받을 때까지 보내기 원 안에 처리 중(스피너)을 두고, 실패하면 입력칸 위에 오류 줄 + [다시 보내기].
// autoFocus: 참이면(숫자면 바뀔 때마다) 화면이 들어온 뒤 입력칸에 초점을 줘요.
export default function Composer({ room, roomId, draft, members, me, thread = false, dm = false, onSend, onPost, onOpenFile, toast, autoFocus = 0, svcBots = [], roomBot = null, top = null, offline = false, askReq = 0 }) {
  const { t } = useT();
  const { text, files, replyTo, askTo, aiPicks, busy, error: sendError } = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot);
  const [toolMenu, setToolMenu] = useState(false);
  const [emojiMenu, setEmojiMenu] = useState(false);
  const [askMenu, setAskMenu] = useState(false);
  const [gameMenu, setGameMenu] = useState(null); // 게임: 'pick'(고르기 시트) 또는 고른 종류(설정 시트)
  const [pollMenu, setPollMenu] = useState(false);
  const [caret, setCaret] = useState(0);
  const setText = (value) => draft.edit({ text: value });
  const setFiles = (change) => draft.edit({ files: change(draft.snapshot().files) });
  const input = useRef(null);
  const picker = useRef(null);
  const camera = useRef(null);
  // 목록 자동 서식: "- " → "• ", 줄 바꿈은 다음 항목, 빈 항목은 목록 끝(@app/lib/useListInput.js). 폰 키보드는 입력 이벤트로 봅니다.
  const listRef = useListInput();
  const setInput = useCallback((el) => { input.current = el; listRef(el); }, [listRef]);
  const others = members.filter((m) => m.userId !== me.id && m.name && !m.disabled);
  // 입력칸 멘션 칠하기(Mac Composer 의 useMentionHighlights 와 같은 이름·같은 범위·같은 색 --accent-ink).
  // Mac 은 Chromium 의 값 범위 강조를 쓰지만 iOS·Android 웹뷰에는 없어, 글 칸 뒤에 같은 글을 그린 판(.composer-mirror)에서 멘션만 칠해요.
  const mentionRe = useMemo(() => mentionSource([...mentionNamesOf(members), ...svcBots.map((b) => b.name)], !dm && others.length > 0), [members, svcBots, dm, others.length]);
  const mirror = useRef(null);
  // 질문 받을 사람(Mac 과 같은 core/botName.mjs askableMembers)
  const askable = askableMembers(others);
  const tools = composerTools({ thread, dm, others: askable.length });

  useEffect(() => {
    if (!autoFocus) return undefined;
    const timer = setTimeout(() => input.current?.focus(), 320); // 화면이 다 들어온 뒤 키보드를 올립니다.
    return () => clearTimeout(timer);
  }, [autoFocus]);
  useEffect(() => { if (replyTo) input.current?.focus(); }, [replyTo]);
  // 줄 수에 맞춰 칸 높이를 늘립니다(여섯 줄 남짓까지, 키보드가 떠 있으면 키보드 뺀 화면의 30%까지). 화면을 돌리거나 키보드가 오르내려도 다시 맞춥니다.
  useAutoGrow(input, text, composerMax);

  // 지금 쓰는 @이름 조각
  const at = /(^|\s)@([^\s@]{0,20})$/.exec(text.slice(0, caret));
  // 후보: 사람 먼저, 이어서 부를 수 있는 봇("@별칭 · ○○님의 봇", Mac 과 같은 aiMentionCandidates). 1:1 대화에서도 봇은 부를 수 있어요.
  const picks = at ? mentionChoices(members, me.id, at[2], svcBots) : [];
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
    // 부를 수 없는 서비스 봇은 넣지 않고 까닭만(Mac 과 같은 글: "‘CI 지킴이’는 김주인님만 부를 수 있어요.")
    if (m.svcBot && !m.canAsk) { haptic('bad'); toast?.(m.ownerName ? t('bots.mentionError.ownerOnly', { name: m.name, owner: m.ownerName }) : t('bots.mentionError.ownerOnlyFallback', { name: m.name }), 'bad'); return; }
    haptic('select');
    // 봇을 고른 자리는 따로 기억해요(같은 이름의 사람이 있는 별칭도 봇 호출로 보게, 보낼 때 resolveAiMentions 가 씀). roomDraft.js pickMentionEdit
    const { text: next, caret: pos, addAiPicks } = pickMentionEdit(text, caret, at[2], m);
    draft.edit({ text: next, addAiPicks });
    setCaret(pos);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(pos, pos); });
  };

  const attach = async (list) => {
    const slots = Math.max(0, 5 - draft.snapshot().files.length);
    const candidates = list.filter((f) => {
      if (f.size <= FILE_MAX) return true;
      toast(t('mobile.composer.fileTooBig', { name: f.name }), 'bad');
      return false;
    });
    if (candidates.length > slots) toast(t('mobile.composer.tooManyFiles'), 'bad');
    const uploads = candidates.slice(0, slots).map((blob) => ({
      key: crypto.randomUUID(), name: blob.name, blob,
      preview: IMAGE_TYPES.has(blob.type) ? blob : null, pending: true,
    }));
    if (!uploads.length) return;
    const epoch = room.epoch;
    setFiles((cur) => [...cur, ...uploads]);
    for (const { key, blob, preview } of uploads) {
      if (room.epoch !== epoch) return;
      if (!draft.snapshot().files.some((f) => f.key === key)) continue;
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (room.epoch !== epoch) return;
        const up = await room.uploadFile(roomId, bytes, { name: blob.name, mime: blob.type || 'application/octet-stream' });
        if (room.epoch !== epoch) return;
        if (!draft.snapshot().files.some((f) => f.key === key)) { room.content?.forgetUpload?.(roomId, up.id); continue; }
        // 원본(blob)은 보내기 전 타일을 누르면 바로 보기 위해 남깁니다(이 화면의 초안에만 있고, 보내거나 빼면 함께 사라짐).
        setFiles((cur) => cur.map((f) => f.key === key ? { ...up, key, preview, blob } : f));
      } catch (e) {
        if (room.epoch !== epoch) return;
        setFiles((cur) => cur.filter((f) => f.key !== key));
        toast(errorText(e), 'bad');
      }
    }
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
  const pickFiles = (el) => { closeTools(); el.current?.click(); };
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
  // polish: null | { stage: 'pick' } | { stage: 'busy', source } | { stage: 'preview', source, text } | { stage: 'error', why }
  const [polish, setPolish] = useState(null);
  const polishReq = useRef(0);
  const openPolish = () => {
    closeTools();
    if (!text.trim()) { toast?.(t('composer.polishNoBody'), 'info'); return; }
    if (!room.remote?.mac) { toast?.(t('mobile.composer.polishNeedMac'), 'info'); return; }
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
      setPolish(drop ? { stage: 'error', why: drop } : { stage: 'preview', source, text: out.text.trim() });
    } catch (e) {
      if (id === polishReq.current) setPolish({ stage: 'error', why: e?.code === 'bad_op' ? t('mobile.composer.polishOldMac') : errorText(e, t('composer.rewriteFailed')) });
    }
  };
  const usePolish = () => {
    if (!polish || polish.stage !== 'preview') return;
    if (!rewriteSourceMatches(draft.snapshot().text, polish.source)) { setPolish({ stage: 'error', why: rewriteDropReason(polish.text, draft.snapshot().text, polish.source, MSG_LIMIT) }); return; }
    setText(polish.text);
    setPolish(null);
    haptic('ok');
    requestAnimationFrame(() => input.current?.focus());
  };
  const closePolish = () => { polishReq.current += 1; setPolish(null); };
  const insertAt = () => {
    closeTools();
    const el = input.current;
    const pos = el ? el.selectionStart ?? text.length : text.length;
    const lead = pos > 0 && !/\s/.test(text[pos - 1]) ? ' @' : '@';
    const next = text.slice(0, pos) + lead + text.slice(pos);
    setText(next);
    const caretAt = pos + lead.length;
    setCaret(caretAt);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(caretAt, caretAt); });
  };

  const ready = files.filter((f) => !f.pending);
  const over = text.length > TEXT_MAX;
  const asking = !!askTo;
  // 폰에는 '연결되면 보내기' 줄이 없어(실패하면 [다시 보내기]만), 연결이 끊긴 동안은 보내기를 막고 까닭을 늘 보여요(MX-010·P09 대신 할 일, 연결 띠가 뜬 뒤부터)
  const canSend = !busy && !offline && !files.some((f) => f.pending) && (asking ? !!text.trim() : (text.trim() || ready.length)) && !over;
  const submit = async () => {
    if (!canSend) return;
    haptic('tap');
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
      {top}
      {picks.length > 0 ? (
        <ul className="mention-picks" role="listbox" aria-label={t('mobile.composer.mentionList')}>
          {picks.map((m) => (
            <li key={m.svcBot ? `svc-${m.id}` : `${m.aiMention ? 'bot' : 'member'}-${m.userId}`}>
              <button type="button" role="option" aria-selected="false" aria-disabled={m.svcBot && !m.canAsk ? 'true' : undefined} className={m.svcBot && !m.canAsk ? 'svc-off' : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pickMention(m)}>
                {m.svcBot ? <SvcPick c={m} /> : <Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} ai={!!m.aiMention} size="sm" />}
                {m.svcBot ? null : m.aiMention ? (
                  // 사람의 봇: "@별칭" 뒤에 "○○님의 봇 · 플랫폼 · 호출 가능"(Mac 의 MentionList 와 같은 말)
                  <><span className="pick-name">@{botNameOf(m)}</span>
                    <small>{[mentionLabelOf(m, { bot: true }, t).tail, m.ai && m.ai !== 'none' ? <span key="plat" className="plat-inline"><PlatformIcon id={m.ai} label={aiLabelOf(m.ai) || m.ai} size={12} />{aiLabelOf(m.ai) || m.ai}</span> : '', aiMentionStatusLabel(m, me.id)].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))}</small></>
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
        <ul className="mention-picks macro-picks" role="listbox" aria-label={t('composer.macros')}>
          {macros.map((c) => (
            <li key={`macro-${c.item}`}>
              <button type="button" role="option" aria-selected="false" aria-disabled={!c.canUse ? 'true' : undefined} className={!c.canUse ? 'svc-off' : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pickMacro(c)}>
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
        <div className="composer-error" role="alert">
          <Icon.Info size={16} />
          <span>{sendError}</span>
          <button type="button" className="link-btn" onClick={submit} disabled={!canSend}>{t('chat.msg.sendAgain')}</button>
        </div>
      ) : null}
      <input ref={picker} type="file" multiple hidden onChange={(e) => { attach([...e.target.files]); e.target.value = ''; }} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { attach([...e.target.files]); e.target.value = ''; }} />
      <div className={`composer-card${offline ? ' offline' : ''}`}>
        {askTo ? (
          <div className="composer-reply composer-ask">
            <Icon.Question size={16} />
            <button type="button" className="composer-reply-text composer-ask-who" onClick={() => (askable.length > 1 ? setAskMenu(true) : null)} aria-label={askable.length > 1 ? t('mobile.composer.askToAriaChange', { name: askTo.name }) : t('mobile.composer.askTo', { name: askTo.name })}>
              {tSlots(t, 'mobile.composer.askTo', { name: <b>{askTo.name}</b> })}
            </button>
            <button type="button" className="icon-btn small" onClick={() => draft.edit({ askTo: null })} aria-label={t('composer.cancelAsk')}><Icon.Close size={16} /></button>
          </div>
        ) : null}
        {replyTo ? (
          <div className="composer-reply">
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
              const open = f.blob && onOpenFile ? async () => {
                const mime = f.blob.type || f.mime || '';
                const bytes = viewKind(mime, f.name) === 'text' ? new Uint8Array(await f.blob.arrayBuffer()) : undefined;
                onOpenFile({ name: f.name, mime, size, blob: f.blob, ...(bytes ? { bytes } : {}) });
              } : null;
              const face = f.preview ? <AttachmentThumbnail blob={f.preview} /> : (
                <>
                  <Icon.Doc size={18} />
                  <span className="up-name">{f.name}</span>
                  <span className="up-meta">{meta}</span>
                </>
              );
              return (
                <li key={f.key} className={`up-tile${f.preview ? ' is-image' : ' is-file'}${f.pending ? ' pending' : ''}`}>
                  {open ? (
                    <button type="button" className="up-open" onClick={open} aria-label={t(f.pending ? 'mobile.composer.previewAriaPending' : 'mobile.composer.previewAria', { label })}>{face}</button>
                  ) : (
                    <span className="up-open" role="img" aria-label={f.pending ? t('chat.attachUi.uploadingOf', { name: f.name }) : label}>{face}</span>
                  )}
                  {f.pending ? <span className="up-busy" aria-hidden="true"><Spinner small /></span> : null}
                  <button type="button" className="up-x" onClick={() => { setFiles((cur) => cur.filter((x) => x.key !== f.key)); if (f.id) room.content?.forgetUpload?.(roomId, f.id); }} aria-label={t('chat.attachUi.removeOf', { name: f.name })}><Icon.Close size={12} sw={2} /></button>
                </li>
              );
            })}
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
          onScroll={(e) => { if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop; }} value={text} placeholder={thread ? t('composer.ph.reply') : t('composer.ph.message')} aria-label={asking ? t('mobile.composer.askInputAria', { name: askTo.name }) : thread ? t('composer.ph.reply') : t('composer.ph.message')} enterKeyHint="enter"
          onPaste={onPaste}
          onFocus={() => setPasteTarget(true)}
          onBlur={() => setPasteTarget(false)}
          onChange={(e) => {
            const next = e.target.value;
            setText(next);
            setCaret(e.target.selectionStart ?? next.length);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          maxLength={TEXT_MAX + 1}
        />
        </div>
        {/* 도구 줄(Mac 과 같은 차례): [+ 넣기] 이모지 @ | 사람에게 질문 · 문장 다듬기 ……… 보내기. 눌러도 글 칸의 키보드를 내리지 않아요. */}
        <div className="composer-tools">
          <button type="button" className={`icon-btn composer-plus${toolMenu ? ' on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { haptic('tap'); setToolMenu(true); }} aria-label={t('composer.add')} aria-haspopup="dialog"><Icon.Plus size={20} /></button>
          <button type="button" className="icon-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => { haptic('tap'); setEmojiMenu(true); }} aria-label={t('composer.emoji')} aria-haspopup="dialog"><Icon.Smile size={20} /></button>
          <button type="button" className="icon-btn" onMouseDown={(e) => e.preventDefault()} onClick={insertAt} aria-label={t('composer.mention')}><Icon.At size={20} /></button>
          <span className="tool-sep" aria-hidden="true" />
          {tools.includes('ask') ? <button type="button" className={`icon-btn${asking ? ' on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={startAsk} aria-pressed={asking} aria-label={t('composer.askPerson')}><Icon.Question size={20} /></button> : null}
          <button type="button" className="icon-btn" onMouseDown={(e) => e.preventDefault()} onClick={openPolish} aria-label={t('composer.polish')} aria-haspopup="dialog"><Icon.Wand size={19} /></button>
          <span className="grow" />
          {/* 보내기는 도구 줄 오른쪽 끝(Mac 과 같음). 눌러도 입력칸의 포커스(키보드)를 지킵니다(슬랙처럼 이어서 쓰게). */}
          <button type="button" className={`composer-send${canSend ? ' ready' : ''}`} disabled={!canSend} onMouseDown={(e) => e.preventDefault()} onClick={submit} aria-label={asking ? t('mobile.composer.sendAsk') : t('composer.send')}>
            {/* 처리 중 스피너는 질문 보내기에만(일반 글은 목록의 글 자체가 '보내는 중'을 보여요). */}
            {busy ? <Spinner small /> : <Icon.Up size={17} sw={2.4} />}
          </button>
        </div>
      </div>
      <Sheet open={toolMenu} onClose={closeTools} title={t('mobile.composer.addTitle')}>
        {tools.includes('camera') ? <SheetAction icon="Camera" sub={t('mobile.composer.cameraSub')} onClick={() => pickFiles(camera)}>{t('mobile.composer.camera')}</SheetAction> : null}
        {tools.includes('files') ? <SheetAction icon="Photo" sub={t('mobile.composer.filesSub')} onClick={() => pickFiles(picker)}>{t('mobile.composer.files')}</SheetAction> : null}
        {tools.includes('poll') ? <SheetAction icon="Poll" sub={t('composer.menuPollSub')} onClick={() => { closeTools(); setPollMenu(true); }}>{t('composer.menuPoll')}</SheetAction> : null}
        {tools.includes('game') ? <SheetAction icon="Game" sub={t('composer.menuGameSub')} onClick={() => { closeTools(); setGameMenu('pick'); }}>{t('composer.menuGame')}</SheetAction> : null}
      </Sheet>
      <Sheet open={!!polish} onClose={closePolish} title={t('composer.polish')}>
        {polish?.stage === 'pick' ? REWRITE_STYLES.map((s) => <SheetAction key={s.value} icon="Wand" onClick={() => runPolish(s.value)}>{s.label}</SheetAction>) : null}
        {polish?.stage === 'busy' ? <p className="sheet-note polish-wait" role="status"><Spinner small /> {t('composer.polishing')}</p> : null}
        {polish?.stage === 'error' ? <p className="sheet-note polish-error" role="alert">{polish.why}</p> : null}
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
      <PollSheet open={pollMenu} room={room} roomId={roomId} dm={dm} toast={toast} onClose={() => setPollMenu(false)} />
      <GamePickerSheet open={gameMenu === 'pick'} room={room} roomId={roomId} dm={dm} onClose={() => setGameMenu(null)} onPick={(type) => setGameMenu(type)} />
      <GameSetupSheet open={!!gameMenu && gameMenu !== 'pick'} room={room} roomId={roomId} type={gameMenu && gameMenu !== 'pick' ? gameMenu : null} members={members} me={me} dm={dm} toast={toast} onClose={() => setGameMenu(null)} />
      <Sheet open={emojiMenu} onClose={() => setEmojiMenu(false)} title={t('mobile.room.addEmoji')}>
        {emojiMenu && <EmojiPicker onPick={insertEmoji} />}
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
      {/* 끊긴 동안(U-102): 입력칸은 흐리게 두고 자리 글이 까닭을 말해요. 쓰던 글이 있으면 자리 글이 가려져 아래 줄로 알려요 */}
    </div>
  );
}
