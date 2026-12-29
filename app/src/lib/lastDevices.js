// 앞서 받은 '로그인한 기기' 목록: 설정을 다시 열었는데 읽지 못하면(끊김 등) 제목만 남기지 않고 가지고 있던 것을 보여요. 앱이 켜져 있는 동안만, 그 계정(who)의 것만 가져요.
let kept = null; // { who, list }

// 이 기기는 늘 맨 위에 두어요. 서버는 마지막으로 쓴 순서로 줘서, 다른 기기를 쓰는 사이 자리가 바뀌어요.
export const keepDevices = (who, devices) => {
  const list = [...(devices || [])].sort((a, b) => Number(!!b.current) - Number(!!a.current));
  kept = { who, list };
  return list;
};
export const lastDevices = (who) => (kept && kept.who === who ? kept.list : null);
