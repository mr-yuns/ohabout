import React, { useEffect, useMemo, useState } from 'react';
import { Icon } from '../ui.jsx';
import { FileOpener, TurnParts } from './AiParts.jsx';
import { ChatPictures, outputSource } from './AgentFiles.jsx';
import FilePreview from './FilePreview.jsx';
import { aiImageSource } from '../lib/fileSource.js';
import { entryParts } from '../lib/aiParts.js';
import { Markdown } from '../lib/markdown.jsx';
import { AutoRunDetail } from './ServiceBotAuto.jsx';
import { postedOf, runOutput, runWhy } from '../lib/serviceBots.js';
import { failText, runDid } from '../lib/svcText.js';
import { runCut } from '../../core/serviceBotText.mjs';
import { useT } from '../lib/i18n.jsx';

// 끝난 실행 하나를 펼친 모습: 봇 홈의 최근 결과와 자동 실행의 지난 기록이 같은 것을 써요(DM-196).
// 까닭(플랫폼이 알려 준 말이 있으면 그 말) → 답 글 전체(접지 않음) → 남긴 것(PR·브랜치·바뀐 파일) → 한 일(지난 말로, 접어 둠) → 채널에서 보기·대화로 가기.

// 실행이 한 일(도구 입력·출력, 고친 파일, 도구가 낸 그림, 생각): 실행한 Mac 의 기록(runs/<실행>.bin, electron/serviceBots/runParts.mjs)을 에이전트 답과 같은 부품(TurnParts)으로 그려요.
// 간단히 보기면 한 일은 한 줄로 접히고(눌러 펼침) 그림은 그 줄 끝에 작게, 누르면 크게 봐요. 답 글은 접지 않아요(RunText).
const runLogs = new Map(); // `${봇}:${실행}` → 이 Mac 의 실행 기록을 읽는 약속(끝난 실행은 바뀌지 않아 한 번만 읽어요)
const RUN_LOGS_KEPT = 40;
export function runLogOf(botId, runId) {
  const k = `${botId}:${runId}`;
  if (!runLogs.has(k)) {
    runLogs.set(k, Promise.resolve().then(() => window.room.svcBotRunLog(botId, runId)).catch((e) => { runLogs.delete(k); throw e; }));
    while (runLogs.size > RUN_LOGS_KEPT) runLogs.delete(runLogs.keys().next().value);
  }
  return runLogs.get(k);
}

/** 한 일 안의 그림·긴 출력을 여는 곳: 그림은 큰 창, 잘린 출력은 전체 보기. 봇의 작업 폴더는 실행이 끝나면 치워지므로 파일은 열지 않아요 */
function RunOpener({ onToast, children }) {
  const { t } = useT();
  const [viewing, setViewing] = useState(null);
  const opener = useMemo(() => ({
    folder: '', allowed: () => false, check: () => Promise.resolve(false), known: () => false,
    image: (ref, title, row) => setViewing({ file: { id: ref, name: title || t('agent.files.image'), image: true }, source: aiImageSource, row }),
    output: (ref, title) => setViewing({ file: { id: ref, name: title || t('agent.files.fullOutput') }, source: outputSource }),
  }), [t]);
  return (
    <FileOpener.Provider value={opener}>
      {children}
      {viewing && (viewing.file.image ? <ChatPictures shown={viewing} onClose={() => setViewing(null)} onToast={onToast} /> : <FilePreview file={viewing.file} source={viewing.source} onClose={() => setViewing(null)} onToast={onToast} />)}
    </FileOpener.Provider>
  );
}

/** 실행이 한 일. log: 부른 쪽이 이미 읽은 기록(없으면 여기서 읽어요, null 이면 기록 없음). 다른 Mac 이 도는 봇은 기록이 없어 그리지 않아요 */
export function RunSteps({ bot, r, log: given, onToast }) {
  const [got, setGot] = useState(null);
  useEffect(() => {
    if (given !== undefined || bot.thisMac === false) return undefined;
    let live = true;
    runLogOf(bot.id, r.id).then((v) => { if (live) setGot(v || null); }, () => {});
    return () => { live = false; };
  }, [given, bot.id, bot.thisMac, r.id]);
  const log = given !== undefined ? given : got;
  const text = r.summary?.text || '';
  const parts = useMemo(() => entryParts({ parts: Array.isArray(log?.parts) ? log.parts : [], text }), [log, text]);
  if (!parts.length) return null;
  return <RunOpener onToast={onToast}><div className="svc-run-steps"><TurnParts parts={parts} sid={`svc:${bot.id}:${r.id}`} onToast={onToast} /></div></RunOpener>;
}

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

/** 답 글(접지 않아요). 요약이 긴 답의 앞부분만 담았으면 어디까지인지 말하고, 이 Mac 의 실행 기록에서 전체를 열어요 */
export function RunText({ bot, r, className }) {
  const { t } = useT();
  const [full, setFull] = useState(null); // null: 아직 안 엶, '': 이 Mac 에 기록이 없음
  const n = full ? 0 : runCut(r.summary);
  const open = () => window.room.svcBotRunLog(bot.id, r.id).then((v) => setFull(v?.text || ''), () => setFull(''));
  return (
    <>
      <Markdown className={className} text={full || r.summary.text} />
      {n > 0 && (full === '' || bot.thisMac === false
        ? <div className="svc-mut svc-out">{t('bots.runs.cutElsewhere', { n })}</div>
        : <div className="svc-mut svc-out">{t('bots.runs.cut', { n })} <button type="button" className="link-btn" onClick={open}>{t('bots.runs.all')}</button></div>)}
    </>
  );
}

export default function RunDetail({ bot, svc, r, replied = false, onOpenRoom = null, onTab = null, onToast }) {
  const { t } = useT();
  const [log, setLog] = useState(undefined); // 이 Mac 의 실행 기록(단계). null: 없음
  useEffect(() => {
    if (bot.thisMac === false) return undefined;
    let live = true;
    window.room.svcBotRunLog(bot.id, r.id).then((v) => { if (live) setLog(v || null); }, () => { if (live) setLog(null); });
    return () => { live = false; };
  }, [bot.id, bot.thisMac, r.id]);
  const text = r.summary?.text || '';
  const did = runDid(log?.steps, t);
  const posted = postedOf(r);
  return (
    <div className="svc-run-detail">
      {r.state === 'failed' && <p className="svc-run-why selectable">{runWhy(r) || failText(r.error || 'run_error')}{runWhy(r) && <small>{failText(r.error || 'run_error')}</small>}</p>}
      <RunSteps bot={bot} r={r} log={log || null} onToast={onToast} />
      {text ? <RunText bot={bot} r={r} className="svc-run-text msg-body selectable" /> : r.state === 'done' && !r.summary?.look && !r.summary?.upkeep && <p className="svc-mut">{t('bots.homeTab.noSummary')}</p>}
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
