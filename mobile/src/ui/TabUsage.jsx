// 에이전트를 쓸 수 있는 화면의 머리 오른쪽: 사용 한도 고리 + ⋯ (2026-12-24 소유자 결정 D-38). 고리는 늘 있고, 그 밖의 단추는 ⋯ 시트 안에 둬요(홈만 찾기·알림 둘을 바로 보여요, 2026-12-28).
// 넣을 것이 없는 화면은 고리만 있어요. 채널 대화·작업 화면처럼 이미 자기 ⋯ 시트가 있는 곳은 그 시트를 그대로 써요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { IconButton, Sheet } from './parts.jsx';
import { useMacs } from './AiParts.jsx';
import { UsageRing, useLimitsRefresh } from './AiLimits.jsx';
import { SheetItems } from './RowActions.jsx';

/** 지금 연결된 Mac 의 값을 받아 그려요(모든 화면이 함께 쓰고, 보고 있는 화면만 1분마다 새로 받음). Mac 이 꺼져 있으면 마지막 값. */
export function TabUsage({ room, active = true }) {
  const { mac, off } = useMacs(room.remote);
  const on = !!mac && !off;
  const { data, refresh } = useLimitsRefresh(room, mac?.sid || '', active && on);
  return <UsageRing room={room} data={on ? data : null} onRefresh={refresh} />;
}

/** 머리의 ⋯: 누르면 이 화면에서 할 일의 시트. items: { id, icon, label(사전 키)|text, n?, disabled?, run } 의 목록(빈 칸은 건너뜀). dot: ⋯ 에 붙는 점 */
export function HeadMenu({ title, items, dot = false }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const list = items.filter(Boolean);
  // 연 채 할 일이 없어지면(Mac 이 꺼짐) 닫고, 닫히는 동안은 마지막 항목을 그대로 보여요. 항목이 다시 생겨도 저절로 열리지 않아요.
  const kept = useRef(list);
  if (list.length) kept.current = list;
  const none = !list.length;
  useEffect(() => { if (none) setOpen(false); }, [none]);
  return (
    <>
      {none ? null : <IconButton icon="More" label={t('chat.room.more')} dot={dot} className="head-more" onClick={() => setOpen(true)} />}
      <Sheet open={open && !none} onClose={() => setOpen(false)} title={title}>
        <SheetItems items={kept.current} onPick={(id) => { setOpen(false); list.find((x) => x.id === id)?.run(); }} />
      </Sheet>
    </>
  );
}
