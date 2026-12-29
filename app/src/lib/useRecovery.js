// 비밀번호 재설정의 걸음(Mac·폰 공용, 시안 34): 이메일 → 번호 → 새 비밀번호 → 로그인된 기기가 있는지 → (있으면) 그 기기의 승인 → 저절로 로그인.
// 한 화면에 할 일 하나. 내 메모와 봇 기억은 로그인된 기기가 승인할 때만 옮겨져서, 기기 없이 마치기 전에는 늘 한 번 물어요(ask).
// 번호가 중간에 끝나면 번호만 다시 받고 정해 둔 비밀번호로 이어 가요. 이메일을 바꾸거나 요청이 끝난 화면(거절·시간)에서는 비밀번호를 비워요: 다른 계정의 비밀번호가 되지 않게.
// [내가 한 일이 아니에요]로 온 때(notMe)는 로그인된 기기가 그 일을 한 사람의 것일 수 있어요. 기기에 부탁하지 않고 이메일만으로 정해요.
import { useEffect, useRef, useState } from 'react';
import { SIGNUP_CODE_RESEND_SEC, passwordFieldOf } from './org.js';
import { CODE_LEN, codeRefused, resendAtOf, setResendAt } from './tempReset.js';
import { useDeviceRecovery } from './useDeviceRecovery.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { passwordProblem } from '../../electron/passwordRule.mjs';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOTIFY_AGAIN = 2; // 서버는 번호 하나에 세 번까지만 기기에 알려요(server/src/passwordRecovery.js NOTICES_MAX)
export const RECOVERY_MIN = 10; // 번호와 요청이 살아 있는 시간(분)

const blockOf = (error) => ({ until: error.detail?.until, orgCanReset: error.detail?.orgCanReset === true }); // 막힌 때와, 회사 관리자에게 부탁할 수 있는지

/** 남은 초(기다리는 동안만 1초마다 다시 셈) */
export function useWait(until) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (until <= Date.now()) return undefined;
    const timer = setInterval(() => { const at = Date.now(); setNow(at); if (at >= until) clearInterval(timer); }, 1000); // 시계는 한 번만 읽어요: 두 번 읽는 사이에 끝나면 셈이 1에서 멈춰요
    return () => clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * api: { send(email), check(email, code), start(data), status(), cancel(), approved(), finish(data) }  approved: 승인된 요청으로 마침 · finish: 기기 없이 마침
 * server: 다시 받기의 기다림을 서버·이메일마다 따로 세려고 · byDevice: 기기 승인을 아는 서버인지 · notMe: 내가 하지 않은 재설정을 되돌리러 왔는지 · needEmail: 이메일 모양이 아닐 때의 글 · say(error): 화면에 보일 글 · onDone(user): 로그인됨 · onExit: 로그인 화면으로
 */
export function useRecovery({ api, server, first = '', pwMin, byDevice: known, notMe = false, needEmail, say, onDone, onExit }) {
  const byDevice = known && !notMe;
  const [stage, setStage] = useState('email'); // email | code | password | device | wait
  const [email, setEmail] = useState(first);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(''); // send | check | ask | finish
  const [problem, setProblem] = useState('');
  const [emailBad, setEmailBad] = useState(false); // 이메일이 틀렸을 때만(연결·한도·서버 바쁨은 칸의 잘못이 아니에요)
  const [codeBad, setCodeBad] = useState(false);
  const [passwordBad, setPasswordBad] = useState(false);
  const [resent, setResent] = useState(false); // 번호를 다시 받음(이메일을 못 찾은 것) → 스팸함을 알려 줘요
  const [blocked, setBlocked] = useState(null); // { until, orgCanReset } 기기에서 거절한 뒤 이때까지는 그 기기의 승인으로만 정할 수 있어요
  const [again, setAgain] = useState(false); // 번호가 끝나 다시 받는 중: 맞으면 정해 둔 비밀번호로 이어 가요
  const [told, setTold] = useState(0); // 이 번호로 다시 알린 횟수
  const [ask, setAsk] = useState(false); // 잃는 것이 있어 한 번 더 묻는 창
  const [resendAt, setAt] = useState(0);
  const device = useDeviceRecovery({ start: api.start, status: api.status, cancel: api.cancel });
  const running = useRef(false);
  const owner = useRef(''); // 정해 둔 비밀번호가 누구의 것인지(서버와 이메일)
  const wait = useWait(resendAt);
  const left = useWait(device.until);
  const place = (address) => `${server} ${address.trim().toLowerCase()}`;
  const clean = () => { setProblem(''); setEmailBad(false); setCodeBad(false); setPasswordBad(false); };
  const forget = () => { setPassword(''); setAgain(false); };

  /** 한 번에 하나만 보내요 */
  async function run(kind, fn, fail) {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    clean();
    try { await fn(); } catch (error) { fail(error); } finally { running.current = false; setBusy(''); }
  }
  const failed = (error) => {
    if (codeRefused(error)) {
      device.clear();
      setCode('');
      setCodeBad(true);
      setAgain(true);
      setStage('code');
    } else if (error?.code === 'recovery_rejected' && byDevice) { setBlocked(blockOf(error)); setStage('password'); }
    else if (passwordFieldOf(error) === 'next') { setPasswordBad(true); setStage('password'); } // 새 비밀번호가 거절되면 그 칸으로
    setProblem(say(error));
  };
  const opened = (address) => {
    if (owner.current !== place(address)) forget();
    owner.current = place(address);
    setAt(resendAtOf(place(address)));
    setSentTo(address);
    setCode('');
    setBlocked(null);
    setTold(0);
    setStage('code');
  };

  const send = () => {
    const address = (stage === 'email' ? email : sentTo).trim();
    if (!EMAIL.test(address)) { setProblem(needEmail); setEmailBad(true); return undefined; }
    if (stage === 'email' && resendAtOf(place(address))) { clean(); setResent(false); opened(address); return undefined; } // 방금 보낸 번호를 그대로 써요
    if (stage !== 'email' && wait > 0) return undefined;
    return run('send', async () => {
      await api.send(address);
      setResendAt(place(address), Date.now() + SIGNUP_CODE_RESEND_SEC * 1000);
      if (device.state) device.clear();
      setResent(stage !== 'email');
      opened(address);
    }, (error) => { setProblem(say(error)); setEmailBad(error?.code === 'bad_email'); });
  };
  const request = (value, repeat = false) => run('ask', async () => {
    if (repeat && !(await device.unanswered())) return;
    await device.request({ email: sentTo, code: value, newPassword: password });
    if (repeat) setTold((n) => n + 1);
    setStage('wait');
  }, (error) => {
    if (repeat) setStage(blocked ? 'password' : 'device'); // 앞 요청은 이미 거뒀어요. 번호와 비밀번호는 그대로라 여기서 바로 다시 부탁할 수 있어요
    failed(error);
  });
  const check = async (value = code) => {
    if (value.length < CODE_LEN) return;
    let only = null;
    let right = false;
    await run('check', async () => {
      try { await api.check(sentTo, value); } catch (error) {
        if (error?.code === 'recovery_rejected' && byDevice) only = blockOf(error); // 번호는 맞아요. 기기가 승인하면 돼요
        else if (error?.code !== 'not_found') throw error; // 옛 서버는 따로 확인하는 길이 없어 마칠 때 함께 봐요
      }
      right = true;
    }, failed);
    if (!right) return;
    setBlocked(only);
    if (!again || password.length < pwMin) setStage('password');
    else if (only) await request(value);
    else setStage(byDevice ? 'device' : 'password');
  };
  const without = () => run('finish', async () => {
    if (device.state) device.clear();
    setStage(byDevice ? 'device' : 'password');
    onDone(await api.finish({ email: sentTo, code, newPassword: password }));
  }, failed);
  const approved = () => run('finish', async () => {
    const user = await api.approved();
    device.completed();
    onDone(user);
  }, (error) => { if (error?.code === 'recovery_device_expired') device.expire(); else setProblem(say(error)); });
  // 로그인된 기기가 승인하면 저절로 로그인해요. 메모와 봇 기억이 함께 오지 않았으면 잃는 것을 먼저 물어야 해서 기다려요.
  // telling: [다시 알리기]가 그 승인을 알아챘으면 그 일이 끝난 다음에 이어 가요(한 번에 하나만 보내요).
  const telling = busy === 'ask';
  useEffect(() => { if (device.state === 'approved' && !device.bare && !telling) approved(); }, [device.state, device.bare, telling]); // eslint-disable-line react-hooks/exhaustive-deps

  const ended = stage === 'wait' && ['rejected', 'expired'].includes(device.state) ? device.state : '';
  // 끝난 요청: 화면의 비밀번호와 앱이 들고 있던 새 열쇠를 바로 비워요
  useEffect(() => { if (ended) { forget(); void Promise.resolve(api.cancel()).catch(() => {}); } }, [ended]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (next) => { clean(); setStage(next); };
  const back = {
    email: onExit,
    code: () => { setSentTo(''); setCode(''); forget(); go('email'); },
    password: () => { setAgain(false); go('code'); },
    device: () => go('password'),
    wait: ended ? onExit : () => { device.clear(); go(blocked ? 'password' : 'device'); },
  }[stage];
  return {
    stage, ended, email, sentTo, code, password, busy, problem, emailBad, codeBad, passwordBad, resent, wait, ask,
    approved: stage === 'wait' && device.state === 'approved',
    bare: device.bare,
    offline: device.offline,
    minutes: Math.max(1, Math.ceil(left / 60)),
    blocked: blocked?.until ? blocked : null,
    step: { email: 1, code: 2, password: 3, device: 4 }[stage] || 0,
    steps: byDevice && !blocked ? 4 : 3,
    canTell: told < NOTIFY_AGAIN,
    canSkip: !blocked,
    byDevice,
    straight: !byDevice || !!blocked, // 비밀번호를 정하면 기기를 고르지 않고 바로 이어져요
    setEmail: (v) => { setEmail(v); clean(); },
    setPassword: (v) => { setPassword(v); clean(); },
    typeCode: (v) => { if (busy) return; setCode(v); clean(); check(v); },
    send, check: () => check(), back,
    /** 새 비밀번호를 정함 */
    choose: () => {
      if (password.length < pwMin) return undefined;
      const weak = passwordProblem(password, sentTo, pwMin); // 기기를 고르거나 잃는 것을 묻기 전에
      if (weak) { setProblem(tNow(weak.key, weak.params)); setPasswordBad(true); return undefined; }
      if (blocked) return request(code);
      if (byDevice) return go('device');
      return setAsk(true);
    },
    tell: () => request(code, stage === 'wait'),
    skip: () => setAsk(true),
    signIn: () => (device.bare ? setAsk(true) : approved()),
    closeAsk: () => setAsk(false),
    sure: () => { setAsk(false); return device.bare ? approved() : without(); },
  };
}
