// Web Locks 흉내: 이름 하나, 줄 서기, steal(가져가면 앞 주인은 AbortError). release(owner): 그 창이 닫힘
export function fakeLocks() {
  let held = null; const line = [];
  const tell = ({ owner }, f) => (owner?.gate ? owner.gate(f) : f()); // 멈춘 창은 깨어난 뒤에 알아요
  const next = () => { if (held || !line.length) return; const me = held = line.shift(); Promise.resolve().then(() => held === me && tell(me, () => me.work({}))); };
  const of = (owner) => ({
    request: (_name, { steal = false } = {}, work) => new Promise((_done, fail) => {
      const me = { owner, work, fail };
      if (steal && held) { const old = held; held = null; tell(old, () => old.fail(Object.assign(new Error('stolen'), { name: 'AbortError' }))); }
      if (steal) line.unshift(me); else line.push(me);
      next();
    }),
  });
  const release = (owner) => { for (let i = line.length - 1; i >= 0; i -= 1) if (line[i].owner === owner) line.splice(i, 1); if (held?.owner === owner) { held = null; next(); } };
  return { of, release };
}
