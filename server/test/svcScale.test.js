// 봇과 저장소가 많은 서버(보안 검토 2026-12-23): 볼 봇이 없어진 PR 줄을 치우는 일이 서버를 멈추지 않아요.
//   봇 50(절반은 저장소의 번호를 알아요) × 저장소 30 × PR 11(줄 16,500)에서 Mac 의 받기·30초 정리·봇 빼기가 저마다 50ms 안에 끝나요. 재는 값은 다섯 번 가운데 가장 빠른 것이에요(함께 도는 다른 시험 탓에 늦어진 것을 빼려고)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICE, svcWorld } from './support/svcWorld.mjs';

const BOTS = 50;
const REPOS = 30;
const PRS = 11;
const LIMIT_MS = 50;

test('봇 50 × 저장소 30: PR 줄 정리가 Mac 의 받기에서 돌지 않고, 정리도 50ms 안에 끝나요', async (t) => {
  const w = await svcWorld();
  try {
    await w.github();
    const db = w.srv.db;
    const add = (repo, n, id = 0) => db.prepare("INSERT INTO svc_gh_pr_state (connection_id, repo, repo_id, number, title, state, updated_at) VALUES (?, ?, ?, ?, 'x', 'open', ?)").run(w.ID.gh, repo, id, n, w.now);
    const repo = (b, r) => ({ name: `org-${b}/repo-${r}`, id: b % 2 ? 90000 + b * REPOS + r : 0 });
    const all = () => db.prepare('SELECT COUNT(*) AS n FROM svc_gh_pr_state').get().n;
    const bots = [];
    db.exec('BEGIN');
    for (let b = 0; b < BOTS; b += 1) {
      const repos = Array.from({ length: REPOS }, (_, r) => repo(b, r));
      const id = Number(db.prepare("INSERT INTO svc_bots (owner_id, name, name_key, handle, host_device, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(w.ID.gone, `봇${b}`, `봇${b}`, `bot-${b}`, DEVICE, w.now, w.now).lastInsertRowid);
      db.prepare("INSERT INTO svc_bot_connectors (bot_id, provider, connection_id, owner_id, state, scopes, scope_ids, created_at, updated_at) VALUES (?, 'github', ?, ?, 'on', ?, ?, ?, ?)")
        .run(id, w.ID.gh, w.ID.gone, JSON.stringify(repos.map((r) => r.name)), JSON.stringify(Object.fromEntries(repos.filter((r) => r.id).map((r) => [r.name, String(r.id)]))), w.now, w.now);
      for (const r of repos) for (let n = 1; n <= PRS; n += 1) add(r.name, n, r.id);
      bots.push(id);
    }
    db.exec('COMMIT');
    const kept = BOTS * REPOS * PRS;
    assert.equal(all(), kept);
    const best = async (fn) => { let ms = Infinity; for (let n = 0; n < 5; n += 1) { const from = performance.now(); await fn(n); ms = Math.min(ms, performance.now() - from); } return ms; };

    // 받기는 줄만 보고, 볼 봇이 없는 PR 줄은 30초 정리가 치워요
    add('nobody/repo', 1, 80001);
    add('org-1/repo-0', 99); // 번호를 아는 이름에 번호 없이 적힌 줄
    const claim = await best(() => w.claim());
    assert.equal(all(), kept + 2);
    const tick = await best((n) => { add('nobody/repo', 100 + n); w.srv.svcTick(w.now); });
    assert.equal(all(), kept);
    const drop = await best((n) => w.ok('DELETE', `/api/svc-bots/${bots[n]}/connectors/github`));
    await w.idle();
    assert.equal(all(), kept - 5 * REPOS * PRS);
    t.diagnostic(`받기 ${claim.toFixed(1)}ms · 30초 정리 ${tick.toFixed(1)}ms · 봇에서 빼기 ${drop.toFixed(1)}ms`);
    assert.ok(claim < LIMIT_MS && tick < LIMIT_MS && drop < LIMIT_MS, `받기 ${claim} · 정리 ${tick} · 빼기 ${drop}`);
  } finally { await w.close(); }
});
