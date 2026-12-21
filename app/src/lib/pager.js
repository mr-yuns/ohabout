/**
 * 목록 쪽 받기(커서) 공용 도우미. Mac 과 폰(@app/lib/pager.js)이 함께 써요. 설계: ~/.ohabout-dev/design/paging/DESIGN.md 1.3.
 *
 * createPager({ fetchPage, idOf, newer, onChange })
 * - fetchPage(cursor): 첫 쪽은 cursor 가 null 이에요. { items, next, hasMore } 를 돌려주는 Promise 여야 해요
 *   (경로마다 다른 배열 이름 users·rooms·members 는 부르는 쪽이 items 로 바꿔 넘겨요).
 * - idOf(item): 줄의 번호(기본 item.id).
 * - newer(a, b): a 가 b 보다 최신 값이면 참(고르기). 받은 줄을 이미 있는 같은 id 의 줄과 합칠 때, 있던 줄이 더 최신이면 그대로 둬요.
 *   주지 않으면 늘 나중에 받은 줄로 바꿔요. 예: 방 목록은 (activeAt, 마지막 글 번호)가 더 큰 쪽이 최신이에요.
 * - onChange(pager): 목록·상태가 바뀔 때마다 불러요(화면 다시 그리기).
 *
 * 규칙
 * - 같은 id 는 더 최신 값으로 바꿔요(newer 가 없으면 나중 것, 자리는 먼저 받은 자리 그대로, 겹쳐 받아도 한 줄).
 * - 받는 중에 들어온 실시간 고침(upsert·remove)은 받은 결과 위에 다시 얹어요(createOnlineFeed 의 heard 와 같은 규칙).
 *   받은 결과에 없는 upsert 줄(받는 사이에 새로 생긴 줄)도 다시 넣어요. cmp 가 있었으면 받은 범위 안일 때만 넣어요.
 * - 실패하면 지난 목록을 그대로 둬요(error 에 남기고, 다시 more() 로 이어 받을 수 있어요).
 * - reset(): 첫 쪽부터 다시 받아요. 받을 때까지 지난 목록을 보여 주고, 받으면 바꿔요. 실패하면 지난 목록·커서로 돌아가요.
 *
 * 첫 쪽이 한 방향 정렬이 아닌 목록(방 목록 GET /api/rooms?limit=, 설계 7장)
 * - 첫 쪽은 맨 앞 limit 개 뒤에 즐겨찾기·안 읽은 방·기다리는 요청 방을 목록 아래쪽에서 골라 함께 실어요.
 *   그래서 items 는 받은 순서대로 이어 붙인 것일 뿐 정렬된 목록이 아니에요(다음 쪽 줄은 함께 실은 방 뒤에 붙고, 다시 온 방은 먼저 받은 자리에 남아요).
 *   화면은 items 를 그대로 그리지 말고 목록 순서(activeAt, id 내림차순, 보관함은 updatedAt 먼저)로 다시 정렬해서 그려야 해요.
 * - 함께 실은 방은 다음 쪽에서 제자리에 다시 올 수 있어요. id 로 합치므로 한 줄로 남아요.
 *
 * 정렬 목록(cmp 를 줌, 접속자 목록 GET /api/online?limit=, 설계 8.2)
 * - 서버가 cmp 와 같은 순서로 쪽을 줘요. items 는 늘 cmp 순서예요. 받은 범위의 끝 줄(edge, 커서 자리)을 기억해요.
 * - 쪽 하나는 (지난 끝 줄, 이번 끝 줄] 구간의 정답이에요: 그 구간에 있던 줄 가운데 이번 쪽에 없는 줄은 빼요(그사이 빠진 사람).
 *   page.edge 를 주면 그 줄을 이번 끝 줄(커서 자리)로 써요: 그 뒤에 함께 실은 줄(방 목록 첫 쪽의 즐겨찾기·안 읽은 방)은 넣기만 하고 구간 정리는 하지 않아요.
 *   끝 쪽(hasMore 거짓)이면 지난 끝 줄 뒤 모두가 그 구간이에요. 다만 이번 차례(첫 쪽부터)에 쪽으로 이미 받은 줄은 빼지 않아요:
 *   서버와 앱의 이름 순서가 조금 어긋나 앞 쪽에서 받은 줄이 뒤 구간에 들어가도 목록에서 영영 빠지지 않게요.
 * - page.late: 쪽 사이에 이미 지난 자리로 옮긴 줄이에요. 받은 범위 안이면 정렬 자리에 넣어요(upsert 와 같음).
 * - reset(): 첫 쪽이 오면 첫 쪽 구간만 바꾸고, 그 뒤에 있던 줄은 다음 쪽을 받을 때까지 그대로 둬요(목록이 줄었다 다시 늘며 깜빡이지 않게).
 * - upsert 는 cmp 를 주지 않아도 이 cmp 로 정렬 자리에 넣고, 받은 범위(끝 줄까지, 끝까지 받았으면 모두) 밖이면 넣지 않거나 빼요.
 *   리셋 뒤 남겨 둔 줄이 있으면 그 맨 뒤 줄까지도 받은 범위로 봐요(남겨 둔 줄을 고쳤다고 사라지지 않게).
 * - onPage(page, { fresh }): 받은 쪽을 쓰기로 정했을 때(늦게 온 지난 응답이 아닐 때) 목록을 고치기 전에 불러요(숫자 같은 쪽 밖 값을 읽게).
 * - resume: 리셋 뒤 남겨 둔 줄이 첫 쪽 끝보다 뒤에 있으면, 다음 쪽은 첫 쪽 커서가 아니라 지난번 가장 깊이 받은 커서(끝 줄)부터 이어요
 *   (끝까지 받았었으면 끝까지 받은 채로). 줄이 목록 위로만 옮겨 가는 목록(방 목록: 새 글이 오면 맨 위로)에만 써요.
 *   접속자 목록처럼 줄이 아래로도 옮겨 가는 목록은 주지 않아요(첫 쪽 다음부터 다시 받아 남겨 둔 줄을 구간마다 맞춰요).
 *   reset({ resume }) 로 그 한 번만 바꿀 수 있어요(방 목록: 전체 다시 받기는 이어 받지 않고 첫 쪽 끝부터 다시 내려가요).
 *   이어 받으면 첫 쪽 구간 정리로 뺀 줄이 건너뛴 구간(첫 쪽 끝 ~ 지난 끝 줄)으로 내려갔을 수 있어요: 부르는 쪽이 그 줄을 따로 물어 넣어야 해요(방 목록은 ids=).
 */
export function createPager({ fetchPage, idOf = (item) => item.id, newer = null, cmp = null, resume = false, onPage = null, onChange = () => {} } = {}) {
  if (typeof fetchPage !== 'function') throw new TypeError('createPager: fetchPage');
  let items = [];
  let next = null;
  let started = false; // 첫 쪽을 한 번이라도 받았는지
  let done = false; // 끝까지 받았는지
  let loading = false;
  let error = null;
  let gen = 0; // reset 마다 늘려 늦게 온 지난 응답을 버려요
  let inflight = null;
  let heard = new Map(); // 받는 동안 온 고침: id → { row, cmp }(upsert) 또는 null(remove)
  let edge = null; // 정렬 목록: 받은 범위의 끝 줄(커서 자리)
  let paged = new Set(); // 정렬 목록: 이번 차례(첫 쪽부터)에 쪽으로 받은 줄의 id. 뒤 쪽의 구간 정리에서 지우지 않아요(서버·앱 정렬이 어긋나도 빠지지 않게).

  const changed = () => onChange(api);
  const indexOf = (list, id) => list.findIndex((x) => idOf(x) === id);

  // 받은 줄을 목록에 합쳐요. 받는 동안 온 고침이 이겨요(지운 것은 빼고, 고친 것은 고친 값으로).
  // 그 밖에는 같은 id 의 있던 줄이 더 최신이면(newer) 있던 줄을 남겨요.
  const merge = (base, rows) => {
    const out = base.slice();
    const at = new Map(out.map((x, i) => [idOf(x), i]));
    for (const row of rows || []) {
      const id = idOf(row);
      const live = heard.has(id) ? heard.get(id)?.row ?? null : row;
      if (live === null) continue;
      if (at.has(id)) {
        const cur = out[at.get(id)];
        if (heard.has(id) || !newer || !newer(cur, live)) out[at.get(id)] = live;
      } else { at.set(id, out.length); out.push(live); }
    }
    return out;
  };

  // 정렬 목록: 받은 범위 안인지(끝까지 받았으면 모두, 아니면 끝 줄까지)
  const inRange = (row) => done || (edge != null && cmp(row, edge) <= 0);
  // upsert 가 줄을 남길 범위: 받은 범위에 더해, 리셋 뒤 다음 쪽을 받을 때까지 남겨 둔 줄의 끝(지금 목록의 맨 뒤 줄)까지
  const inHeld = (row) => inRange(row) || (items.length > 0 && cmp(row, items[items.length - 1]) <= 0);

  // 정렬 목록의 쪽 합치기(위 '정렬 목록' 규칙). lo 는 지난 끝 줄(첫 쪽이면 없음), 이번 쪽이 그 뒤 구간의 정답이에요.
  const mergeSorted = (fresh, page) => {
    const rows = page?.items || [];
    const lo = fresh ? null : edge;
    // page.edge: 커서 자리 줄을 따로 줄 때(방 목록 첫 쪽은 맨 앞 limit 개 뒤에 함께 실은 방이 붙어서 마지막 줄이 커서 자리가 아니에요)
    const last = page && 'edge' in page ? page.edge ?? null : rows.length ? rows[rows.length - 1] : null;
    edge = last ?? (fresh ? null : edge);
    const got = new Set(rows.map(idOf));
    if (fresh) paged = new Set();
    const inWindow = (x) => (lo == null || cmp(x, lo) > 0) && (done || (last != null && cmp(x, last) <= 0));
    const keep = (x) => got.has(idOf(x)) || heard.has(idOf(x)) || paged.has(idOf(x)) || !inWindow(x);
    for (const id of got) paged.add(id);
    let out = merge(items.filter(keep), rows);
    for (const row of page?.late || []) {
      const id = idOf(row);
      if (heard.has(id)) continue; // 받는 동안 온 고침이 더 최신
      out = out.filter((x) => idOf(x) !== id);
      if (inRange(row)) out.push(row);
    }
    for (const [id, h] of heard) {
      if (!h || out.some((x) => idOf(x) === id) || !inRange(h.row)) continue;
      out.push(h.row);
    }
    return out.sort(cmp);
  };

  // 받은 결과에 없는 upsert 줄을 다시 넣어요(upsert 와 같은 자리 규칙). remove 된 줄은 넣지 않아요.
  const replay = (list) => {
    let out = list;
    for (const [id, h] of heard) {
      if (!h || indexOf(out, id) >= 0) continue;
      if (h.cmp) {
        let pos = out.findIndex((x) => h.cmp(h.row, x) < 0);
        if (pos < 0) pos = out.length;
        if (pos === out.length && !done) continue; // 받은 범위 밖: 내려 받을 때 나와요
        out = out.slice(); out.splice(pos, 0, h.row);
      } else out = [h.row, ...out];
    }
    return out;
  };

  const load = (fresh, deep = resume) => {
    const my = ++gen;
    const cursor = fresh ? null : next;
    loading = true;
    error = null;
    heard = new Map();
    changed();
    let asked;
    try { asked = Promise.resolve(fetchPage(cursor)); } catch (e) { asked = Promise.reject(e); }
    inflight = asked.then((page) => {
      if (my !== gen) return false;
      onPage?.(page, { fresh });
      const was = { edge, next, done, started };
      next = page?.hasMore && page?.next ? page.next : null;
      started = true;
      done = !next;
      items = cmp ? mergeSorted(fresh, page) : replay(merge(fresh ? [] : items, page?.items));
      // resume: 남겨 둔 줄이 새 끝 줄보다 뒤에 있으면 지난번 가장 깊은 자리(끝 줄·커서)부터 이어요(같은 쪽을 다시 받지 않게)
      if (deep && fresh && cmp && was.started && !done && was.edge != null && edge != null && cmp(was.edge, edge) > 0
        && items.some((x) => cmp(x, edge) > 0)) {
        edge = was.edge;
        next = was.next;
        done = was.done;
      }
      return true;
    }, (e) => {
      // 지난 목록·커서는 받기에 성공할 때만 바꾸므로 그대로예요(받는 동안 온 고침은 이미 목록에 얹혀 있어요).
      if (my !== gen) return false;
      error = e || new Error('page');
      return false;
    }).finally(() => {
      if (my !== gen) return;
      loading = false;
      inflight = null;
      heard = new Map();
      changed();
    });
    return inflight;
  };

  const api = {
    get items() { return items; },
    get next() { return next; },
    get loading() { return loading; },
    get done() { return done; },
    get started() { return started; },
    get error() { return error; },
    /** 다음 쪽(처음이면 첫 쪽)을 받아요. 받는 중이면 그 결과를 기다려요. 끝까지 받았으면 바로 false. */
    more() {
      if (inflight) return inflight;
      if (done) return Promise.resolve(false);
      return load(!started);
    },
    /** 첫 쪽부터 다시 받아요(다시 연결·범위 바뀜). 지난 목록은 새 첫 쪽이 올 때까지 그대로예요(정렬 목록은 첫 쪽 뒤의 줄도 남겨요). resume: 이번만 이어 받기를 켜거나 꺼요. */
    reset({ resume: deep = resume } = {}) {
      return load(true, deep);
    },
    /**
     * 실시간 고침: 같은 id 가 있으면 바꾸고, 없으면 넣어요.
     * - cmp(a, b) 를 주면 정렬 자리에 넣어요. 다만 받은 범위 밖(끝까지 받지 않았는데 맨 뒤)이면 넣지 않아요: 그 줄은 내려 받을 때 나와요.
     * - cmp 가 없으면 새 줄은 맨 앞(최신)에 넣어요.
     * - 정렬 목록(createPager 에 cmp)은 늘 그 cmp 로, 받은 범위는 끝 줄로 가려요.
     */
    upsert(item, order = cmp) {
      const id = idOf(item);
      if (loading) heard.set(id, { row: item, cmp: order });
      const at = indexOf(items, id);
      let list = items.slice();
      if (at >= 0) list.splice(at, 1);
      if (cmp) {
        if (!inHeld(item)) { if (at >= 0) { items = list; changed(); } return; } // 받은 범위 밖: 내려 받을 때 나와요
        let pos = list.findIndex((x) => cmp(item, x) < 0);
        if (pos < 0) pos = list.length;
        list.splice(pos, 0, item);
      } else if (order) {
        let pos = list.findIndex((x) => order(item, x) < 0);
        if (pos < 0) pos = list.length;
        if (pos === list.length && !done && at < 0) return; // 아직 받지 않은 범위
        if (pos === list.length && !done && at >= 0) { items = list; changed(); return; } // 받은 범위 밖으로 밀려남: 내려 받을 때 다시 나와요
        list.splice(pos, 0, item);
      } else if (at >= 0) list.splice(at, 0, item);
      else list.unshift(item);
      items = list;
      changed();
    },
    /** 정렬 목록: 이 줄이 받은 범위 안인지(끝까지 받았으면 모두, 아니면 끝 줄까지). 아직 받지 않은 사람의 줄을 따로 물을지 정할 때 써요. */
    inRange(row) { return !!cmp && inRange(row); },
    /** 실시간 고침: 그 id 의 줄을 빼요(받는 중이면 받은 결과에서도 빼요). */
    remove(id) {
      if (loading) heard.set(id, null);
      const at = indexOf(items, id);
      if (at < 0) return;
      items = items.filter((_, i) => i !== at);
      changed();
    },
  };
  return api;
}
