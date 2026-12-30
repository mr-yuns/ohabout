// ＋ 단추의 사진 판(D-13, 소유자 확정 design/agent-progress/DESIGN.md "＋ 단추는 카톡처럼"). 채널·다이렉트 메시지·스레드와 에이전트가 같은 판을 써요.
//   맨 위: 제목 + [보내기](에이전트는 [추가]) · 카메라 칸과 최근 사진·동영상 줄 · 그 아래 [사진]·[파일]과 부른 쪽의 줄(투표·게임…)
//   [사진]을 누르거나 판을 위로 끌면 3칸 큰 목록으로 커져요.
// 사진을 볼 수 없을 때(거절·부품이 없는 앱)도 [카메라]·[사진]·[파일]은 그대로 돼요. 그때 [사진]은 iOS 의 고르기 창(허용이 필요 없음)이에요.
// [사진]·[파일]의 iOS 창은 부품이 바로 열어요(bridge/pickFile.js). 부품이 없는 곳(옛 앱·Android)과 [카메라]는 웹 화면의 파일 칸이에요.
// 허용은 이 판을 처음 열었을 때만 물어요. 판이 먼저 열리고, 사진은 그 뒤에 보이는 만큼만 채워요(photoStore.js).
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FILE_MAX } from '@core/content.mjs';
import { whenText } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { phonePicker } from '../bridge/pickFile.js';
import { canListPhotos, phonePhotos } from '../bridge/recentPhotos.js';
import { keepOriginal } from '../bridge/videoFit.js';
import { glide, motionToken } from './glide.js';
import { prefersInstantSheet } from './motion.js';
import PartRing from '@app/components/PartRing.jsx';
import { FailRow, Icon, Sheet, SheetAction, Spinner, haptic } from './parts.jsx';
import { photoList, picks, thumbs, windowOf } from './photoStore.js';
import { videoTime, wakeVideo } from './videoLook.js';
import './photoSheet.css';

const CELL = 104; // 최근 사진 줄의 칸
const GAP = 6;
const EDGE = 16;
const LANES = 3;
const LINE = 2; // 큰 목록의 칸 사이
const PULL = 36; // 이만큼 위로 끌면 큰 목록으로
const SLOW = 700; // 고른 것을 가져오는 데 이보다 오래 걸리면(iCloud) 알려요
const LEAVE = 400; // 판이 다 내려간 뒤에 치워요(내려가는 동안 고른 표시가 사라지지 않게)

const using = new WeakMap(); // 부품(source) → 지금 그것을 쓰는 판의 자료. 앞 판이 다 내려가기 전에 다른 판(채널 → 에이전트)을 열면 새 판의 것

let lastStatus = ''; // 다시 열 때 첫 장면부터 맞는 모양으로(허용이 바뀌었으면 곧 고쳐 그림)

const Photo = memo(function Photo({ kit, i, x, y, size }) {
  const { t } = useT();
  const item = useSyncExternalStore(kit.list.on, () => kit.list.at(i));
  const id = item?.id;
  const url = useSyncExternalStore(useCallback((fn) => kit.thumbs.on(id, fn), [kit, id]), () => kit.thumbs.get(id));
  const pick = useSyncExternalStore(kit.picks.on, () => kit.picks.of(id));
  const place = { left: x, top: y, width: size, height: size };
  if (!item) return <span className="ph" style={place} aria-hidden="true" />;
  const when = item.at ? whenText(new Date(item.at).toISOString()) : '';
  const what = item.seconds != null ? t('mobile.photos.videoAria', { time: videoTime(item.seconds), when }) : t('mobile.photos.photoAria', { when });
  const failed = pick.state === 'failed';
  // 받지 못한 사진은 누르면 다시 받고, 번호를 누르면 고르기를 그만둬요.
  const press = (e) => {
    if (failed && !e.target.closest?.('.ph-n')) { haptic('tap'); kit.picks.retry(id); return; }
    if (item.seconds != null) wakeVideo();
    if (kit.picks.toggle(id)) haptic('select');
  };
  return (
    <button type="button" className={`ph${pick.n ? ' on' : ''}`} style={place} aria-pressed={!!pick.n} aria-busy={pick.state === 'getting' || undefined} aria-label={failed ? t('mobile.photos.again', { what }) : what} onClick={press}>
      {url ? <img src={url} alt="" draggable={false} decoding="async" /> : null}
      <i className="ph-n" aria-hidden="true">{pick.n || ''}</i>
      {item.seconds != null ? <em className="ph-time" aria-hidden="true">{videoTime(item.seconds)}</em> : null}
      {pick.state === 'getting' ? <span className="ph-ring" aria-hidden="true"><PartRing part={pick.part} /></span> : null}
      {failed ? <span className="ph-again" aria-hidden="true"><Icon.Refresh size={24} sw={2} /></span> : null}
    </button>
  );
});

/** 카메라(와 일부만 허용이면 [더 선택])를 맨 앞에 둔 사진 칸들. 보이는 만큼만 그려요. grid: 3칸 큰 목록(시트 목록 칸이 세로로 굴러감), 아니면 가로 한 줄 */
function Photos({ kit, grid = false, limited, width, onCamera, onMore }) {
  const { t } = useT();
  const box = useRef(null);
  const scroller = useCallback(() => (grid ? box.current?.closest('.sheet-items') : box.current), [grid]);
  const total = useSyncExternalStore(kit.list.on, kit.list.total);
  const failed = useSyncExternalStore(kit.list.on, kit.list.failed);
  const lead = limited ? 2 : 1;
  const size = grid ? (width - LINE * (LANES - 1)) / LANES : CELL;
  const step = size + (grid ? LINE : GAP);
  const lanes = grid ? LANES : 1;
  const count = lead + (total ?? 12);
  const [range, setRange] = useState([0, 0]);
  const read = useCallback(() => {
    const el = scroller();
    if (!el) return;
    const [a, b] = windowOf({ offset: grid ? el.scrollTop : el.scrollLeft, view: grid ? el.clientHeight : el.clientWidth, step, lanes, count });
    setRange((old) => (old[0] === a && old[1] === b ? old : [a, b]));
  }, [scroller, grid, step, lanes, count]);
  useLayoutEffect(() => {
    const el = scroller();
    if (!el) return undefined;
    read();
    el.addEventListener('scroll', read, { passive: true });
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => { el.removeEventListener('scroll', read); seen.disconnect(); };
  }, [scroller, read]);
  const [from, to] = range;
  // 지금 보이는 칸의 목록 쪽과 작은 그림만 부탁해요. 화면 안의 것부터, 그다음 앞뒤로 한 화면.
  useEffect(() => {
    const ask = () => {
      const el = scroller();
      if (!el || to <= from) return;
      kit.list.want(from - lead, to - lead);
      const [a, b] = windowOf({ offset: grid ? el.scrollTop : el.scrollLeft, view: grid ? el.clientHeight : el.clientWidth, step, lanes, count, over: 0 });
      const ids = [];
      const put = (i) => { const x = kit.list.at(i - lead); if (x) ids.push(x.id); };
      for (let i = a; i < b; i += 1) put(i);
      for (let i = b; i < to; i += 1) put(i);
      for (let i = a - 1; i >= from; i -= 1) put(i);
      kit.thumbs.want(ids);
      kit.seen = [Math.max(0, from - lead), Math.max(0, to - lead)];
    };
    ask();
    return kit.list.on(ask);
  }, [kit, scroller, grid, from, to, lead, step, lanes, count]);
  const cells = [];
  for (let i = from; i < to; i += 1) {
    const x = grid ? (i % LANES) * step : EDGE + i * step;
    const y = grid ? Math.floor(i / LANES) * step : 0;
    const place = { left: x, top: y, width: size, height: size };
    if (i === 0) cells.push(<button key="camera" type="button" className="ph ph-cam" style={place} onClick={() => { haptic('tap'); onCamera(); }} aria-label={t('mobile.photos.cameraAria')}><Icon.Camera size={30} /></button>);
    else if (i < lead) cells.push(<button key="more" type="button" className="ph ph-more" style={place} onClick={() => { haptic('tap'); onMore(); }}><Icon.Plus size={22} /><span>{t('mobile.photos.more')}</span></button>);
    else cells.push(<Photo key={i} kit={kit} i={i - lead} x={x} y={y} size={size} />);
  }
  const long = grid ? Math.ceil(count / LANES) * step - LINE : EDGE * 2 + count * step - GAP;
  const at = grid ? { top: step, height: 96 } : { left: EDGE + lead * step, height: size };
  // 불러오지 못한 줄은 줄 전체가 눌려요. 다시 읽는 동안 줄은 제자리에 있고 ↻ 만 돌아요(refresh 는 읽고 나서야 목록을 바꿈)
  const note = total !== 0 ? null : (
    <div className="ps-none" style={at}>{failed ? <FailRow local text={t('mobile.photos.failed')} onRetry={() => kit.list.refresh()} /> : t('mobile.photos.none')}</div>
  );
  return (
    <div ref={box} className={grid ? 'ps-grid' : 'ps-strip'} data-hscroll={grid ? undefined : ''}>
      <div className="ps-rail" style={grid ? { height: long } : { width: total === 0 ? '100%' : long, height: size }}>{cells}{note}</div>
    </div>
  );
}

function UseButton({ kit, send, onUse }) {
  const { t } = useT();
  const n = useSyncExternalStore(kit.picks.on, kit.picks.count);
  const waiting = useSyncExternalStore(kit.picks.on, kit.picks.waiting);
  return (
    <button type="button" className={`ps-use${n ? ' on' : ''}`} disabled={!n} aria-busy={waiting || undefined} onClick={onUse} aria-label={n ? t(send ? 'mobile.photos.sendAria' : 'mobile.photos.addAria', { n }) : undefined}>
      {waiting ? <Spinner small /> : null}{t(send ? 'mobile.photos.send' : 'mobile.photos.add')}{n ? ` ${n}` : ''}
    </button>
  );
}

function Albums({ open, onClose, source, now, onPick }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    source.albums().then((a) => { if (live) setList(a); }, () => {});
    return () => { live = false; };
  }, [open, source]);
  return (
    <Sheet open={open} onClose={onClose} title={t('mobile.photos.albums')}>
      {[{ id: '', key: 'all' }, ...list].map((a) => {
        const name = a.key ? t(`mobile.photos.${a.key}`) : a.title;
        return (
          <button key={a.id} type="button" className="sheet-item ps-album-row" aria-current={a.id === now ? 'true' : undefined} onClick={() => { haptic('select'); onPick({ id: a.id, name }); }}>
            <span>{name}</span>{a.count ? <small>{a.count.toLocaleString()}</small> : null}{a.id === now ? <Icon.Check size={18} className="choice-mark" /> : null}
          </button>
        );
      })}
    </Sheet>
  );
}

/**
 * send: 고르고 [보내기]로 바로 감(채널·DM·스레드), 아니면 [추가]로 입력칸에 담음(에이전트)
 * limit: 더 고를 수 있는 수 · left: iOS 고르기 창에서 고를 수 있는 수(고른 것은 입력칸에 담겨서, 바로 보내는 최근 사진과 다를 수 있음) · limitText: 넘게 고르면 알릴 글 · max: 파일 하나의 크기 한도 · fit: 한도를 넘는 것도 고를 수 있음(보낼 때 줄여요). [파일]로 고른 것은 원본으로 봐요(keepOriginal)
 * added·onRemove(key): 입력칸에 이미 담긴 것 [{ key, blob }]. 이 판에서 담은 사진은 골라진 것으로 보이고, 다시 누르면 바로 빠져요
 * onPhotos(files): 판에서 고른 사진·동영상 · onFiles(files): 카메라·iOS 고르기 창·파일에서 가져온 것(늘 입력칸에 담아요: 그 창들의 단추는 '보내기'가 아니라서)
 * children: [사진]·[파일] 아래에 둘 줄 묶음(.sheet-group)
 */
export default function PhotoSheet({ open, onClose, title, send = false, limit = 5, left = limit, limitText = '', max = FILE_MAX, fit = false, added, onRemove, onPhotos, onFiles, toast, source = phonePhotos, able = canListPhotos(), picker = phonePicker, children = null }) {
  const { t } = useT();
  const [status, setStatus] = useState(lastStatus);
  const [cam, setCam] = useState(''); // 카메라 허용. 누르기 전에 알아 둬요(누른 자리에서 바로 열지 않으면 iOS 가 카메라를 막아요)
  const [camNote, setCamNote] = useState(false); // 거절된 채 [카메라]를 눌러 까닭을 보이는 중
  const [kit, setKit] = useState(null);
  const [big, setBig] = useState(false);
  const [album, setAlbum] = useState({ id: '', name: '' });
  const [albums, setAlbums] = useState(false);
  const [width, setWidth] = useState(0);
  const root = useRef(null);
  const camera = useRef(null);
  const library = useRef(null);
  const files = useRef(null);
  const how = useRef({});
  how.current = { limit, limitText, max, fit, added, onRemove, onFiles, toast, t };

  const shows = able && status !== 'off' && status !== 'blocked'; // 사진 줄이 있는지(허용을 묻는 동안은 빈 칸으로)
  const ready = status === 'all' || status === 'limited';

  // 열 때마다 새 자료로 시작하고, 판이 다 내려간 뒤에 치워요.
  useLayoutEffect(() => {
    if (!open || !able) return undefined;
    const mine = {
      list: photoList(source),
      thumbs: thumbs(source, { px: Math.min(420, Math.ceil(134 * Math.min(3, window.devicePixelRatio || 2))) }),
      picks: picks(source, {
        limit: () => how.current.limit, max: how.current.max, fit: how.current.fit, added: how.current.added, remove: (key) => how.current.onRemove(key),
        problem: (code) => {
          const { t: say, toast: tell, max: top, limitText: full } = how.current;
          haptic('bad');
          tell?.(code === 'limit' ? full || say('mobile.composer.tooManyFiles') : code === 'too_large' ? say('mobile.photos.tooBig', { mb: Math.floor(top / 1024 / 1024) }) : say('mobile.photos.gone'), 'bad');
        },
      }),
      seen: [0, 60],
    };
    using.set(source, mine);
    setKit(mine);
    setBig(false);
    setAlbum({ id: '', name: '' });
    return () => {
      mine.picks.stop();
      setTimeout(() => {
        mine.thumbs.stop();
        mine.picks.clear();
        if (using.get(source) === mine) { using.delete(source); source.close(); }
      }, LEAVE);
    };
  }, [open, able, source]);

  // 허용: 아직 묻지 않았으면 지금 한 번 물어요. 설정에서 바꾸고 돌아오면 다시 읽어요.
  useEffect(() => {
    if (!open || !able) return undefined;
    let live = true;
    const got = (s) => { if (!live) return; lastStatus = s; setStatus(s); };
    source.status().then(async (s) => { got(s); if (s === 'ask') got(await source.ask()); }).catch(() => got('blocked'));
    const readCam = () => source.camera?.().then((s) => { if (!live) return; setCam(s); if (s !== 'off' && s !== 'blocked') setCamNote(false); }, () => {});
    setCamNote(false);
    readCam();
    const back = () => { if (document.visibilityState !== 'visible') return; readCam(); source.status().then((s) => { if (s !== 'ask') got(s); }, () => {}); };
    document.addEventListener('visibilitychange', back);
    return () => { live = false; document.removeEventListener('visibilitychange', back); };
  }, [open, able, source]);

  useEffect(() => {
    if (!open || !kit || !ready) return undefined;
    kit.list.open('');
    let wait = 0;
    const off = source.onChange(() => { clearTimeout(wait); wait = setTimeout(() => kit.list.refresh(...kit.seen), 250); });
    return () => { clearTimeout(wait); off(); };
  }, [open, kit, ready, status, source]);

  // 큰 목록으로: 바로 큰 모양으로 놓고, 판을 보이던 높이에서 끝까지 끌어올려요(높이를 장면마다 다시 재지 않아 매끄러움).
  const canGrow = shows && ready && !!kit;
  const top = useRef(0);
  const grow = useCallback(() => {
    const el = root.current?.closest('.sheet');
    if (!el) return;
    top.current = el.getBoundingClientRect().top;
    haptic('tap');
    setBig(true);
  }, []);
  useLayoutEffect(() => {
    const el = root.current?.closest('.sheet');
    if (!el || !big) return;
    const y = top.current - el.getBoundingClientRect().top;
    if (y > 1 && !prefersInstantSheet()) glide([{ el, from: { y }, to: { y: 0 } }], { ms: motionToken('--dur-slow'), ease: motionToken('--ease-out') });
  }, [big]);
  useLayoutEffect(() => {
    const el = root.current?.closest('.sheet');
    if (!open || !el) return undefined;
    const read = () => setWidth(el.clientWidth);
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open, kit]);
  // 판을 위로 끌면(사진 줄은 옆으로 미는 칸이라 빼고) 큰 목록으로. 아래로 끄는 것은 Sheet 가 닫기로 받아요.
  useEffect(() => {
    const el = root.current?.closest('.sheet');
    if (!open || big || !canGrow || !el) return undefined;
    let y = null;
    const start = (e) => {
      const list = el.querySelector('.sheet-items');
      const full = list && list.scrollHeight > list.clientHeight + 1 && !e.target.closest('.sheet-grip, .sheet-heading'); // 목록이 길어 굴려야 하면 머리로만
      y = e.touches.length === 1 && !full && !e.target.closest('[data-hscroll]') ? e.touches[0].clientY : null;
    };
    const move = (e) => { if (y !== null && y - e.touches[0].clientY > PULL) { y = null; grow(); } };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); };
  }, [open, big, canGrow, grow]);

  const from = (input) => { onClose(); input.current?.click(); wakeVideo(); };
  const shoot = () => { if (cam === 'off' || cam === 'blocked') { haptic('bad'); setCamNote(true); } else from(camera); };
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const choose = async (kind, input) => {
    if (!picker.can()) { from(input); return; }
    const say = (text, tone) => toast?.(text, tone);
    if (left < 1) { haptic('bad'); say(limitText || t('mobile.composer.tooManyFiles'), 'bad'); return; }
    onClose();
    wakeVideo();
    let slow = 0;
    try {
      const got = await picker.pick(kind, { many: left, max, fit, onTaken: () => { slow = setTimeout(() => { if (live.current) say(t('mobile.photos.getting')); }, SLOW); } });
      if (!live.current) { got.drop(); return; } // 그사이 화면을 떠남
      const bad = got.failed.length ? (navigator.onLine === false ? t('mobile.photos.offline') : t('mobile.composer.fileUnreadable', { name: got.failed.join(', ') }))
        : got.big.length ? t('mobile.aiParts.fileTooBig', { name: got.big.join(', '), mb: Math.floor(max / 1024 / 1024) })
        : got.over ? limitText || t('mobile.composer.tooManyFiles') : '';
      if (bad) { haptic('bad'); say(bad, 'bad'); }
      if (kind === 'files') keepOriginal(got.files);
      if (got.files.length) how.current.onFiles(got.files); // 가져오는 사이 입력칸이 바뀌었을 수 있어 지금의 것을 불러요
    } catch (e) {
      console.error('[pick] failed', e?.code || e?.message || e);
      if (live.current) from(input); // 창을 열지 못했으면 지금까지의 길로
    } finally { clearTimeout(slow); }
  };
  const picked = (e) => { const list = [...(e.target.files || [])]; e.target.value = ''; if (e.target === files.current) keepOriginal(list); if (list.length) onFiles(list); };
  const use = async () => {
    haptic('tap');
    const got = await kit.picks.take();
    if (!got) { if (kit.picks.failed()) haptic('bad'); return; } // 받지 못한 것은 그 사진 위에 표시돼요
    onClose();
    onPhotos(got);
  };
  const more = () => source.pickMore().then(() => kit.list.refresh(0, 60), () => {});
  const settings = () => source.openSettings().catch(() => toast?.(t('mobile.photos.settingsFailed'), 'bad'));

  const name = title || t('mobile.composer.addTitle');
  const head = useMemo(() => (shows && kit ? (
    <div className="ps-head">
      <h2 className="sheet-title">
        {big && status === 'all' ? <button type="button" className="ps-album" aria-haspopup="dialog" onClick={() => { haptic('tap'); setAlbums(true); }}><span>{album.name || t('mobile.photos.all')}</span><Icon.Down size={14} sw={2} /></button> : t(big ? 'mobile.photos.all' : 'mobile.photos.recent')}
      </h2>
      <UseButton kit={kit} send={send} onUse={() => how.current.use()} />
    </div>
  ) : null), [shows, kit, big, status, album.name, send, t]);
  how.current.use = use;

  return (
    <>
      <input ref={camera} type="file" accept="image/*,video/*" capture="environment" hidden onChange={picked} />
      <input ref={library} type="file" accept="image/*,video/*" multiple hidden onChange={picked} />
      <input ref={files} type="file" multiple hidden onChange={picked} />
      <Sheet open={open} onClose={onClose} title={shows ? t('mobile.photos.recent') : name} head={head} full={big}>
        <div ref={root} className={`ps${big ? ' big' : ''}`}>
          {camNote ? <p className="ps-off" role="status">{t('mobile.photos.cameraOff')}{cam === 'off' ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); settings(); }}>{t('mobile.photos.settings')}</button> : null}</p> : null}
          {shows && kit ? <Photos key={big ? `big${album.id}` : 'strip'} kit={kit} grid={big} width={width} limited={status === 'limited'} onCamera={shoot} onMore={more} /> : null}
          {able && status === 'off' && !camNote ? <p className="ps-off">{t('mobile.photos.off')}<button type="button" className="btn sm" onClick={() => { haptic('tap'); settings(); }}>{t('mobile.photos.settings')}</button></p> : null}
          {big ? null : (
            <>
              <div className="sheet-group">
                {shows ? null : <SheetAction icon="Camera" onClick={shoot}>{t('mobile.photos.camera')}</SheetAction>}
                <SheetAction icon="Photo" onClick={() => (status === 'all' && canGrow ? grow() : choose('photos', library))}>{t('mobile.photos.photos')}</SheetAction>
                <SheetAction icon="Doc" onClick={() => choose('files', files)}>{t('mobile.photos.file')}</SheetAction>
              </div>
              {children}
            </>
          )}
        </div>
      </Sheet>
      <Albums open={albums} onClose={() => setAlbums(false)} source={source} now={album.id} onPick={(a) => { setAlbums(false); if (a.id !== album.id) { setAlbum(a); kit.list.open(a.id); } }} />
    </>
  );
}
