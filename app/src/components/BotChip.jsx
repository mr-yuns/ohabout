// 채널 입력칸의 내 봇 칩(2026-12-15 소유자 결정): 입력칸 오른쪽 아래 "아이콘 · 내 봇 · 플랫폼 · 모델 · 추론 강도 ▾"(봇을 쓰지 않으면 "봇 사용 안 함").
// 누르면 두 칸짜리 칸(AiOptionsPanel.jsx)이 열려요. 왼쪽: 이 대화 봇의 플랫폼(기본 따르기 · 연결한 플랫폼 · 구분선 · 사용 안 함), 오른쪽: 그 봇의 모델·추론 강도·설정.
// 봇 값은 이 방의 봇 전용 칸(store.room.botOptions)이고 승인 방식은 없어요(봇은 늘 안전 실행). 플랫폼을 골라도 칸은 닫히지 않아요.
// openNonce: 다른 화면(내 봇이 없을 때 누른 봇 단추 등)이 이 칸을 펼치라고 보낸 번호표. 한 번만 써요.
// closeNonce: 고른 봇으로 원래 하려던 동작을 이어 할 때 App 이 이 칸을 닫으라고 보낸 번호표.
// onSetupClose: 사람이 이 칸을 닫았을 때(바깥 누르기·Esc, 또는 대화가 바뀌어 칩이 사라짐). App 이 기다리던 동작을 이어 하거나 그만둬요(lib/aiFirst.js).
import React, { useRef, useState } from 'react';
import { AiMeter } from './AiChat.jsx';
import { PlatformNotes, platformRows } from './PlatformRows.jsx';
import { aiLabelOf } from '../lib/format.js';
import { botFollowState } from '../lib/roomAi.js';
import { botPickPatch } from '../lib/agentSettings.js';
import { withJosa } from '../../core/botName.mjs';
import { roomKind, thisRoom } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

// 보관된 방에서 봇 플랫폼을 막은 까닭(한 줄)
export const archivedNote = (t) => t('ai.setup.archived');

let setupSeen = 0;
let closeSeen = 0;
export default function BotChip({ snap, prefs = null, features = null, busyReason, openNonce = 0, closeNonce = 0, onMine, onFollow, onSettings, onToast, onSetupClose }) {
  const { t } = useT();
  const { room, me } = snap;
  const kind = roomKind(room);
  const whereOf = thisRoom(room, '의', t); const whereIn = thisRoom(room, '에서는', t); // hangul-ok: josa args of the core helper
  const ai = me.ai || 'none';
  const usesAi = ai !== 'none';
  // 기본 따르기(docs/features.md "봇"): 고정하지 않은 대화(aiPinned false)는 설정의 기본 플랫폼을 따라요. 고정 여부는 내 구성원 줄에 있어요(lib/roomAi.js).
  const follow = botFollowState({ me, members: snap.members, prefs, features });
  const showFollow = !!onFollow && follow.known;
  const { def, following } = follow;
  const defLabel = def === 'none' ? t('room.info.botRest') : aiLabelOf(def) || def || t('room.info.notSet');
  const archived = !!room.archived || !onMine;
  const blocked = archived ? archivedNote(t) : '';
  const [saving, setSaving] = useState(false);
  // 플랫폼 바꾸기와 기본 따르기는 차례대로 보냅니다(응답 순서가 뒤바뀌어 옛 값으로 되돌아가지 않게).
  const chain = useRef(Promise.resolve());
  const sendMine = (patch) => (chain.current = chain.current.catch(() => {}).then(() => onMine(patch)));
  const run = async (fn, done) => {
    setSaving(true);
    try { await fn(); onToast(done()); } catch (e) { onToast(e.message, null, 'error'); } finally { setSaving(false); }
  };
  const pickAi = (next) => {
    // 기본 따르기 중에 지금 플랫폼을 다시 누르면 그 플랫폼을 이 대화에 고정해요(기본값을 바꿔도 따라가지 않게).
    if ((next === ai && !(following && next !== 'none')) || saving || archived) return false;
    // 서버는 join 의 role 로 내 역할을 덮어써요: 역할 칸이 없어도 지금 역할을 그대로 실어 보내요(lib/agentSettings.js).
    void run(() => sendMine(botPickPatch(me, next, next === ai ? { pinned: true } : {})),
      () => (next === 'none' ? t('ai.setup.rests', { where: whereIn, kind }) : t('ai.setup.switched', { where: whereOf, kind, name: aiLabelOf(next), ko: withJosa(aiLabelOf(next), '으로로') }))); // hangul-ok: josa arg of the core helper
    return true;
  };
  const pickFollow = () => {
    if (following || saving || archived || !showFollow || !follow.canFollow) return false;
    // 봇이 쉬던 대화는 고정 풀기만으로는 켜지지 않아 기본 플랫폼으로 켜면서 고정을 풀어요(서버 unpin 은 봇 쉬기인 대화를 그대로 둠).
    void run(() => (usesAi ? (chain.current = chain.current.catch(() => {}).then(() => onFollow())) : sendMine(botPickPatch(me, def, { pinned: false }))),
      () => t('ai.setup.followed', { where: whereOf, kind, name: defLabel }));
    return true;
  };
  const rowsOf = (check) => platformRows(check, ai, { busyReason, blocked, saving, following });
  const platform = {
    key: `bot:${room.id}`,
    head: t('ai.setup.platformOf', { where: whereOf, kind }),
    label: usesAi ? t('chat.room.botChip', { name: aiLabelOf(ai) || ai }) : t('ai.setup.offChip'),
    short: usesAi ? aiLabelOf(ai) || ai : '',
    off: !usesAi,
    offText: t('ai.setup.offNote', { where: whereIn, kind }),
    openNow: openNonce && openNonce !== setupSeen ? openNonce : 0,
    onOpened: () => { setupSeen = openNonce; },
    closeNow: closeNonce && closeNonce !== closeSeen ? closeNonce : 0,
    onClosed: () => { closeSeen = closeNonce; },
    onPanelClose: onSetupClose,
    items: (check) => [
      ...(showFollow ? [{ id: 'follow', icon: def && def !== 'none' ? def : 'none', label: t('bots.core.followDefault'), on: following, note: following ? t('ai.setup.nowWith', { text: defLabel }) : defLabel,
        disabled: saving || archived || !follow.canFollow || (!following && def !== ai && !!busyReason) }] : []),
      ...rowsOf(check),
      { id: 'none', icon: 'none', label: t('ai.setup.none'), note: t('ai.setup.byMe'), on: !usesAi, divider: true, disabled: saving || archived || (usesAi && !!busyReason) },
    ],
    onPick: (id) => (id === 'follow' ? pickFollow() : pickAi(id)),
    onLoginError: (m) => onToast(m, null, 'error'),
    onSettings, // 설정 › 에이전트 열기
    footer: () => <PlatformNotes blocked={blocked} busyReason={busyReason} />,
  };
  // 봇의 모델·추론 강도는 이 대화 봇 전용 칸(scope use 'bot'). 플랫폼이 바뀌면 칩을 새로 그리고, 칸은 이어서 열려요(AiOptionsPanel.jsx keepPanelOpen).
  return <AiMeter key={`${room.id}:${ai}`} ai={usesAi ? ai : ''} scope={{ roomId: room.id, use: 'bot' }} modelOnly platform={platform} onToast={onToast} />;
}
