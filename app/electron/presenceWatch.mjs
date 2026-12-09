// 이 Mac 을 지금 쓰고 있는지 살펴 방 서버의 접속 표시에 알려요(core/connection.mjs setAway).
// 창이 앞에 있는지는 보지 않아요: 앱이 켜져 있고 Mac 을 쓰는 중이면 다른 앱을 보고 있어도 접속 중이에요.
// 자리 비움: 잠자기(덮개를 닫음 포함)·화면 잠금·다른 사용자로 전환·한동안 입력 없음(idleSec, 기본 5분. 화면이 꺼지는 것도 보통 이 뒤).
export const IDLE_AWAY_SEC = 300;
export const IDLE_POLL_MS = 10e3;

/** 지금 상태로 자리를 비웠는지. idle 은 powerMonitor.getSystemIdleState 의 값('active'·'idle'·'locked'·'unknown') */
export const awayOf = ({ suspended = false, locked = false, switched = false, idle = 'active' } = {}) => suspended || locked || switched || idle === 'idle' || idle === 'locked';

/**
 * powerMonitor 의 사건과 입력 없음을 살펴 바뀔 때마다 setAway(away) 를 불러요.
 * trigger(name, idle): 사건 이름('suspend'·'resume'·'lock-screen'·'unlock-screen'·'user-did-resign-active'·'user-did-become-active'·'shutdown')으로 같은 처리를 해요(개발 실행의 확인용).
 */
export function watchPresence({ powerMonitor, setAway, idleSec = IDLE_AWAY_SEC, pollMs = IDLE_POLL_MS, now = Date.now }) {
  // locked: 화면 잠금, switched: 빠른 사용자 전환으로 다른 사용자가 쓰는 중(둘은 따로 풀려요)
  const st = { suspended: false, locked: false, switched: false, idle: 'active' };
  let suspendedAt = 0; // 잠자기·끄기 사건을 받은 때(ms). 그 뒤에 실제 입력이 있었는지 견줘요.
  let last = null;
  let forcedIdle = ''; // 개발 실행의 확인용으로 정한 입력 없음 상태(trigger('idle', …)). 비어 있으면 실제 값을 읽어요.
  const apply = () => {
    const away = awayOf(st);
    if (away === last) return;
    last = away;
    setAway(away);
  };
  // 잠자기 사건 뒤에 실제 입력이 있었는지: 마지막 입력에서 지난 시간(getSystemIdleTime, 초)이 잠자기부터 지난 시간보다 짧으면 그 뒤에 입력이 있었어요.
  // 'active' 는 5분 안에 입력이 있었다는 뜻이라, 잠자기 바로 뒤의 읽기나 잠깐 깨어난 동안(dark wake)에도 'active' 로 답할 수 있어서 그것만으로는 풀지 않아요.
  // 읽을 수 없으면 풀지 않아요(깨어남 사건이 풀어요). 개발 실행의 흉내('active')는 방금 입력한 것으로 봐요.
  const inputSinceSuspend = () => {
    if (forcedIdle === 'active') return true;
    let sec;
    try { sec = powerMonitor.getSystemIdleTime?.(); } catch { return false; }
    return Number.isFinite(sec) && sec < (now() - suspendedAt) / 1000;
  };
  const readIdle = () => {
    try { st.idle = forcedIdle || powerMonitor.getSystemIdleState(idleSec); } catch { st.idle = 'unknown'; }
    // 시스템이 '쓰는 중(active)'이라고 답하면 화면 잠금 표시를 풀고, 잠자기 뒤에 실제 입력이 있었으면 잠자기 표시도 풀어요
    // (풀림·깨어남 사건을 놓쳐 앱을 다시 켤 때까지 자리 비움으로 남지 않게).
    // 화면이 잠겨 있으면 macOS 는 'locked' 로 답해서, 잠긴 동안에는 풀리지 않아요.
    // 사용자 전환(switched)은 풀지 않아요: 다른 사용자가 쓰는 동안 이 사용자의 입력 없음 상태는 'active' 로 답할 수 있어서, 돌아온 사건(user-did-become-active)에만 풀어요.
    if (st.idle === 'active') {
      st.locked = false;
      if (st.suspended && inputSinceSuspend()) st.suspended = false;
    }
    apply();
  };
  const suspend = () => { st.suspended = true; suspendedAt = now(); apply(); };
  const on = {
    suspend,
    shutdown: suspend,
    resume: () => { st.suspended = false; readIdle(); },
    'lock-screen': () => { st.locked = true; apply(); },
    'unlock-screen': () => { st.locked = false; readIdle(); },
    // 빠른 사용자 전환으로 다른 사용자가 Mac 을 쓰는 동안도 자리를 비운 것으로 봐요.
    'user-did-resign-active': () => { st.switched = true; apply(); },
    'user-did-become-active': () => { st.switched = false; readIdle(); },
  };
  for (const [name, fn] of Object.entries(on)) powerMonitor.on(name, fn);
  const timer = setInterval(readIdle, pollMs);
  timer.unref?.();
  readIdle();
  return {
    state: () => ({ ...st, away: awayOf(st) }),
    trigger: (name, idle) => {
      // idle: 입력 없음을 흉내 내요('idle'·'active'). 빈 값이면 다시 실제 값을 읽어요.
      if (name === 'idle') { forcedIdle = ['idle', 'active'].includes(idle) ? idle : ''; return void readIdle(); }
      on[name]?.();
    },
    stop: () => {
      clearInterval(timer);
      for (const [name, fn] of Object.entries(on)) powerMonitor.removeListener(name, fn);
    },
  };
}
