// 채널 정보의 내 역할 줄(Mac 채널 정보 구성원 구역 MyRoleRow 와 같은 칩·같은 저장). 봇 플랫폼 고르기는 여기 두지 않아요(BotSetup.jsx).
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { roleLabel } from '@app/lib/stages.js';
import { ROLE_PRESETS } from '@app/lib/format.js';
import { SlideGroup, errorText, haptic } from './parts.jsx';

/**
 * 내 역할(Mac 채널 정보 구성원 구역의 MyRoleRow 와 같은 값·같은 요청): 기본 역할 칩을 누르면 바로 저장, [직접 입력]은 칸을 떠나거나 완료를 누르면 저장.
 * 저장은 POST /api/rooms/:id/join { role, ai }(Mac rolePatch 와 같음, 봇 플랫폼은 지금 값 그대로).
 */
// bare: 시트 안(B6 정보 화면의 [내 역할 ›] 시트)이라 제목은 시트 머리가 말해요
export default function MyRoleRow({ room, roomId, mine, archived = false, toast = null, bare = false }) {
  const { t } = useT();
  const [role, setRole] = useState(mine.role || '');
  const [busy, setBusy] = useState(false);
  const saved = useRef(mine.role || '');
  const custom = !!role && !ROLE_PRESETS.includes(role);
  const [typing, setTyping] = useState(custom);
  // 다른 기기에서 역할이 바뀌면(구성원 변경 알림) 고치는 중이 아닐 때 따라가요.
  useEffect(() => { if (role === saved.current) setRole(mine.role || ''); saved.current = mine.role || ''; }, [mine.role]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (value) => {
    const next = String(value || '').trim();
    if (next === saved.current || archived) return;
    const before = saved.current;
    saved.current = next;
    setBusy(true);
    try {
      await room.api('POST', `/api/rooms/${roomId}/join`, { role: next, ai: mine.ai || 'none' });
      haptic('ok');
    } catch (e) {
      saved.current = before;
      setRole(before);
      haptic('bad');
      toast?.(e?.message ? errorText(e) : t('room.info.roleFailed'), 'bad');
    } finally { setBusy(false); }
  };
  return (
    <section className="room-details-role" aria-labelledby="my-role-h">
      <h3 id="my-role-h" className={bare ? 'sr-only' : undefined}>{t('room.info.myRole')}</h3>
      <p className="room-details-role-help">{t('room.info.myRoleHelp')}</p>
      <SlideGroup variant="ring" className="role-chips" role="group" aria-labelledby="my-role-h" aria-busy={busy || undefined}>
        {ROLE_PRESETS.map((r) => (
          <button key={r} type="button" className={`role-chip${role === r ? ' on' : ''}`} aria-pressed={role === r} disabled={busy || archived}
            onClick={() => { haptic('select'); const next = role === r ? '' : r; setTyping(false); setRole(next); void save(next); }}>{roleLabel(r, t)}</button>
        ))}
        {typing ? (
          <input className="role-chip-input" value={role} maxLength={20} placeholder={t('room.dlg.typeOwn')} aria-label={t('room.dlg.typeOwn')} disabled={busy || archived} enterKeyHint="done" autoFocus={!custom}
            onChange={(e) => setRole(e.target.value)} onBlur={() => save(role)}
            onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
        ) : (
          <button type="button" className="role-chip dashed" disabled={busy || archived} onClick={() => { haptic('tap'); setTyping(true); setRole(''); }}>{t('room.dlg.typeOwn')}</button>
        )}
      </SlideGroup>
    </section>
  );
}
