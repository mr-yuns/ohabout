import React, { useEffect, useState } from 'react';
import { Icon } from '../ui.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { AutoRunDetail } from './ServiceBotAuto.jsx';
import { postedOf, runOutput, runWhy } from '../lib/serviceBots.js';
import { failText, runDid } from '../lib/svcText.js';
import { runCut } from '../../core/serviceBotText.mjs';
import { useT } from '../lib/i18n.jsx';

// 끝난 실행 하나를 펼친 모습: 봇 홈의 최근 결과와 자동 실행의 지난 기록이 같은 것을 써요(DM-196).
// 까닭(플랫폼이 알려 준 말이 있으면 그 말) → 답 글 전체 → 남긴 것(PR·브랜치·바뀐 파일) → 한 일(지난 말로, 접어 둠) → 채널에서 보기·대화로 가기.
const LONG = 700;

/** 실행이 남긴 것의 칩 한 줄: 채널 결과 카드(Message.jsx SvcRunCard)와 같은 모양 */
export function OutputChips({ chips }) {
  if (!chips.length) return null;
  return <div className="svc-chips">{chips.map((x) => (x.url ? <a key={x.label} className="svc-chip acc" href={x.url} target="_blank" rel="noreferrer"><Icon.Branch size={11} />{x.label}</a> : <span key={x.label} className="svc-chip">{x.label}</span>))}</div>;
}
/** 올리지 못한 까닭 등 한 줄 → 칩. replied: 원본 답 상태를 부른 쪽이 이미 보여 줌 */
export function RunOutput({ r, replied = false }) {
  const { note, chips } = runOutput(r, { reply: !replied });
  return <>{note && <div className="svc-mut svc-out selectable">{note}</div>}<OutputChips chips={chips} /></>;
}

/** 답 글. 요약이 긴 답의 앞부분만 담았으면 어디까지인지 말하고, 이 Mac 의 실행 기록에서 전체를 열어요. children: 답 글과 그 줄 사이([더 보기]) */
export function RunText({ bot, r, className, folded = false, children = null }) {
  const { t } = useT();
  const [full, setFull] = useState(null); // null: 아직 안 엶, '': 이 Mac 에 기록이 없음
  const n = full ? 0 : runCut(r.summary);
  const open = () => window.room.svcBotRunLog(bot.id, r.id).then((v) => setFull(v?.text || ''), () => setFull(''));
  return (
    <>
      <Markdown className={className} text={full || r.summary.text} />
      {children}
      {n > 0 && !folded && (full === '' || bot.thisMac === false
        ? <div className="svc-mut svc-out">{t('bots.runs.cutElsewhere', { n })}</div>
        : <div className="svc-mut svc-out">{t('bots.runs.cut', { n })} <button type="button" className="link-btn" onClick={open}>{t('bots.runs.all')}</button></div>)}
    </>
  );
}

export default function RunDetail({ bot, svc, r, replied = false, onOpenRoom = null, onTab = null, onToast }) {
  const { t } = useT();
  const [log, setLog] = useState(undefined); // 이 Mac 의 실행 기록(단계). null: 없음
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (bot.thisMac === false) return undefined;
    let live = true;
    window.room.svcBotRunLog(bot.id, r.id).then((v) => { if (live) setLog(v || null); }, () => { if (live) setLog(null); });
    return () => { live = false; };
  }, [bot.id, bot.thisMac, r.id]);
  const text = r.summary?.text || '';
  const long = text.length > LONG || text.split('\n').length > 12;
  const did = runDid(log?.steps, t);
  const posted = postedOf(r);
  return (
    <div className="svc-run-detail">
      {r.state === 'failed' && <p className="svc-run-why selectable">{runWhy(r) || failText(r.error || 'run_error')}{runWhy(r) && <small>{failText(r.error || 'run_error')}</small>}</p>}
      {text ? <RunText bot={bot} r={r} className={`svc-run-text msg-body selectable${long && !all ? ' cut' : ''}`} folded={long && !all}>{long && !all && <button type="button" className="link-btn" onClick={() => setAll(true)}>{t('bots.runs.more')}</button>}</RunText> : r.state === 'done' && !r.summary?.look && !r.summary?.upkeep && <p className="svc-mut">{t('bots.homeTab.noSummary')}</p>}
      <RunOutput r={r} replied={replied} />
      {['lookaround', 'upkeep'].includes(r.kind) && <AutoRunDetail bot={bot} svc={svc} r={r} onToast={onToast} />}
      {did.length > 0 && <details className="svc-setup-text"><summary>{t('bots.runs.did', { n: did.length })}</summary><ol>{did.map((x, i) => <li key={i}>{x}</li>)}</ol></details>}
      {(posted || (r.kind === 'chat' && onTab)) && (
        <div className="svc-run-acts">
          {posted && onOpenRoom && <button type="button" className="link-btn" onClick={() => onOpenRoom(r.roomId, posted)}>{t('bots.homeTab.viewPosted')} <Icon.Out size={12} /></button>}
          {r.kind === 'chat' && onTab && <button type="button" className="link-btn" onClick={() => onTab('chat', { fresh: true })}>{t('bots.runs.ask')} <Icon.Right size={12} /></button>}
        </div>
      )}
    </div>
  );
}
