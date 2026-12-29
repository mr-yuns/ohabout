// 채널 정보의 내 역할 줄(Mac 채널 정보 구성원 구역 MyRoleRow 와 같은 칩·같은 저장). 봇 플랫폼 고르기는 여기 두지 않아요(BotSetup.jsx).
import React, { useEffect, useRef } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { roleLabel } from '@app/lib/stages.js';
import { ROLE_PRESETS } from '@app/lib/format.js';
import { useRoleSave } from '@app/lib/roleSave.js';
import { SlideGroup, errorText, haptic } from './parts.jsx';

/**
 * 내 역할(Mac 채널 정보 구성원 구역의 MyRoleRow 와 같은 값·같은 요청): 기본 역할 칩을 누르면 바로 저장, [직접 입력]은 칸을 떠나거나 완료를 누르면 저장(비운 채 떠나면 있던 역할 그대로).
 * 저장은 POST /api/rooms/:id/join { role, ai }(Mac rolePatch 와 같음, 봇 플랫폼은 지금 값 그대로).
 */
// onDone(false): 저장이 끝나면 불러요(시트 닫기)
// bare: 시트 안(B6 정보 화면의 [내 역할 ›] 시트)이라 제목은 시트 머리가 말해요
export default function MyRoleRow({ room, roomId, mine, archived = false, toast = null, bare = false, onDone = null }) {
  const { t } = useT();
  const here = useRef(true); // 적다가 닫은 시트의 저장이 늦게 끝나도, 그사이 다시 연 시트는 닫지 않아요
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const saver = useRoleSave(mine.role, (next) => room.api('POST', `/api/rooms/${roomId}/join`, { role: next, ai: mine.ai || 'none' }), {
    locked: archived,
    onSaved: () => { haptic('ok'); if (here.current) onDone?.(false); }, // 저장됐으면 시트를 닫아요. 남아 있으면 끝났는지 알 수 없어요(DP-70)
    onFail: (e) => { haptic('bad'); toast?.(e?.message ? errorText(e) : t('room.info.roleFailed'), 'bad'); },
  });
  const { role, typing } = saver;
  const custom = !!role && !ROLE_PRESETS.includes(role); // 직접 적어 저장한 역할: 그 이름의 칩이 켜져 보여요
  return (
    <section className="room-details-role" aria-labelledby="my-role-h">
      <h3 id="my-role-h" className={bare ? 'sr-only' : undefined}>{t('room.info.myRole')}</h3>
      <p className="room-details-role-help">{t('room.info.myRoleHelp')}</p>
      <SlideGroup className="role-chips" role="group" aria-labelledby="my-role-h" aria-busy={saver.busy || undefined}>
        {[...ROLE_PRESETS, ...(custom ? [role] : [])].map((r) => (
          <button key={r} type="button" className={`role-chip${typing === null && role === r ? ' on' : ''}`} aria-pressed={typing === null && role === r} disabled={archived}
            onClick={() => { haptic('select'); void saver.pick(role === r && typing === null ? '' : r); }}><span>{roleLabel(r, t)}</span></button>
        ))}
        {typing !== null ? null : (
          <button type="button" className="role-chip dashed" disabled={archived} onClick={() => { haptic('tap'); saver.startTyping(); }}>{t('room.dlg.typeOwn')}</button>
        )}
      </SlideGroup>
      {/* 직접 입력은 칩 사이의 좁은 칸이 아니라 폭 전체 한 줄로(긴 역할도 다 보이게). 이 칸은 떠나면 저장돼서 시트를 닫을 때 "입력한 내용이 사라져요"를 묻지 않아요(data-scratch, QA PA4-04) */}
      {typing !== null ? (
        <div className="role-own">
          <input className="role-own-input" data-scratch value={typing} maxLength={20} placeholder={t('room.dlg.typeOwn')} aria-label={t('room.dlg.typeOwn')} readOnly={saver.busy} disabled={archived} enterKeyHint="done" autoFocus
            onChange={(e) => saver.type(e.target.value)} onBlur={() => void saver.leave()}
            onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
          <button type="button" className="btn primary lg" disabled={!typing.trim() || saver.busy} onPointerDown={(e) => e.preventDefault()} onClick={() => void saver.leave()}>{t('common.save')}</button>
        </div>
      ) : null}
    </section>
  );
}
