// 배포 스크립트(deploy.sh)의 순서와 되돌리기 분기를 모의 실행으로 확인합니다.
// 실제 서버에는 아무것도 보내지 않습니다: 가짜 ssh(명령을 임시 폴더에서 실행)와 가짜 docker·chown·sleep·curl 을 PATH 앞에 둡니다.
// 가짜 docker 는 컨테이너·이미지 상태를 폴더에 적어 두고, 부른 명령을 차례로 기록합니다.
// bash 가 없는 곳(예: alpine 컨테이너)에서는 건너뜁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createRoomServer } from '../src/server.js';
import { openDb } from '../src/db.js';
import { lockSecret, openSecret, openSvcSecretKey, rotateSvcSecretKey } from '../src/svcSeal.js';

const SCRIPT = fileURLToPath(new URL('../deploy.sh', import.meta.url));
// 모의 배포가 묶어 보내는 체크아웃: 소개 사이트의 영상·그림(약 180MB)만 뺀 사본. 그것까지 넣으면 배포 한 번마다 묶고 풀고 복사하느라 몇 초씩 걸리고 사본이 쌓여요.
// 진짜 체크아웃을 그대로 보내는 것은 아래 '배포 순서' 시험이 봐요.
const MEDIA = join('src', 'ohabout-site', 'media');
let light = '';
function lightScript() {
  if (light) return light;
  const [from, to] = [dirname(SCRIPT), join(mkdtempSync(join(tmpdir(), 'ohabout-checkout-')), 'server')];
  mkdirSync(to);
  for (const name of ['deploy.sh', 'Dockerfile', 'package.json', 'package-lock.json']) copyFileSync(join(from, name), join(to, name));
  cpSync(join(from, 'src'), join(to, 'src'), { recursive: true, filter: (path) => path !== join(from, MEDIA) });
  return (light = join(to, 'deploy.sh'));
}
const NAME = 'ohabout';
const IMG = 'ohabout-server';
// 예전 제품 이름으로 만든 운영 서버(/srv/<옛 이름> 실제 폴더 + 같은 이름의 컨테이너, /srv/ohabout 없음)를 흉내 내는 이름
const OLD = 'previous';
const HAS_BASH = spawnSync('bash', ['-c', 'exit 0']).status === 0;
const opts = { skip: HAS_BASH ? false : 'bash 가 없어 배포 스크립트 모의 실행을 건너뜀' };

const FAKE_DOCKER = `#!/bin/bash
S="$MOCK_STATE"
echo "docker $*" >> "$S/log"
fail() { [[ ",\${MOCK_FAIL:-}," == *",$1,"* ]]; }
interrupt_at() {
  [ "$1" = "\${MOCK_CUTOVER_POINT:-start}" ] || return 0
  case "\${MOCK_CUTOVER_SIGNAL:-}" in HUP|TERM) kill -s "$MOCK_CUTOVER_SIGNAL" "$PPID" ;; esac
}
resolve() { if [ -f "$S/images/$1" ]; then cat "$S/images/$1"; else echo "$1"; fi; }
new_image="\${MOCK_NEW_IMAGE:-sha256:new}"
last="\${@: -1}"
# -v <폴더>/data:/data 로 붙인 폴더를 찾습니다.
data_of() { local a; for a in "$@"; do case "$a" in *:/data:ro) echo "\${a%:/data:ro}"; return ;; *:/data) echo "\${a%:/data}"; return ;; esac; done; }
case "$1" in
  info) echo "\${MOCK_LOG_DRIVER:-json-file}" ;;
  build) fail build && exit 1; echo "$new_image" > "$S/images/$4"; echo built ;;
  load) fail candidate_load && exit 1; cat >/dev/null
    # 불러온 이미지의 태그와 ID(MOCK_LOADED_ID: containerd 저장소처럼 시험 기록과 다른 ID 를 흉내 냄)
    echo "\${MOCK_LOADED_ID:-$MOCK_CANDIDATE_ID}" > "$S/images/ohabout-candidate:$MOCK_CANDIDATE_COMMIT"
    echo "Loaded image: ohabout-candidate:$MOCK_CANDIDATE_COMMIT" ;;
  image)
    case "$*" in *'.Config.Env'*) cat "$S/image-env"; exit 0 ;; esac
    case "$*" in *'.Config.Labels'*) echo "$MOCK_CANDIDATE_COMMIT"; exit 0 ;; esac
    [ -f "$S/images/$last" ] || exit 1; cat "$S/images/$last" ;;
  images) ls "$S/images" | grep "^$last:" ;;
  tag) resolve "$2" > "$S/images/$3" ;;
  rmi) rm -f "$S/images/$2" ;;
  inspect)
    [ -d "$S/containers/$last" ] || exit 1
    case "$*" in
      *'PortBindings'*) cat "$S/containers/$last/ports" 2>/dev/null ;;
      *'.Image'*) cat "$S/containers/$last/image" ;;
      *'.State.Running'*) cat "$S/containers/$last/running" ;;
      *'.Mounts'*) cat "$S/containers/$last/data" ;;
      *'.Config.Env'*) cat "$S/containers/$last/env" ;;
    esac ;;
  create)
    fail create && { echo "가짜 오류: 옵션을 받지 않음" >&2; exit 1; }
    if [[ "$*" == *"--log-opt"* ]] && [ "\${MOCK_LOG_DRIVER:-json-file}" = journald ]; then echo "unknown log opt 'max-size' for journald log driver" >&2; exit 1; fi
    name=""; prev=""; envfile=""
    for a in "$@"; do [ "$prev" = "--name" ] && name="$a"; [ "$prev" = "--env-file" ] && envfile="$a"; prev="$a"; done
    if [ -n "$envfile" ] && [ ! -f "$envfile" ]; then echo "open $envfile: no such file or directory" >&2; exit 1; fi
    [ "$name" = "$MOCK_NAME-new" ] && [ -f "$S/created-once" ] && fail create2 && { echo "가짜 오류: 다시 만들기 실패" >&2; exit 1; }
    touch "$S/created-once"
    mkdir -p "$S/containers/$name"; resolve "$last" > "$S/containers/$name/image"; echo false > "$S/containers/$name/running"
    data_of "$@" > "$S/containers/$name/data"; echo "$envfile" > "$S/containers/$name/envfile"
    # 컨테이너의 환경 변수: 이미지가 넣는 것 + room.env 의 줄 + -e 로 준 것
    { cat "$S/image-env"; [ -n "$envfile" ] && grep -v '^#' "$envfile"; prev=""; for a in "$@"; do [ "$prev" = "-e" ] && echo "$a"; prev="$a"; done; } > "$S/containers/$name/env" ;;
  run)
    case "$*" in
      *'src/recoverAccountDeletions.js --state'*) fail deletion_state && exit 1; d="$(data_of "$@")"
        if [ -n "\${MOCK_DELETION_STATE:-}" ]; then echo "$MOCK_DELETION_STATE"; elif [ -e "$d/account-deletions-rooms.db.sqlite" ]; then echo required; else echo legacy; fi ;;
      *'src/recoverAccountDeletions.js --capability'*) fail deletion_unsupported && exit 1; echo account-deletion-recovery-v1 ;;
      *'src/recoverAccountDeletions.js --apply'*) fail deletion_apply && exit 1; d="$(data_of "$@")"
        [ -f "$d/account-deletions-rooms.db.sqlite" ] || exit 1
        echo "삭제 기록 재적용" >> "$d/replayed-deletions" ;;
      *--check*) fail check && { echo "설정 오류: 가짜" >&2; exit 1; }; echo "설정 확인: 문제없어요." ;;
      *'assertLegacyBotsRetired'*) if [ -n "\${MOCK_PREFLIGHT:-}" ]; then
        d="$(data_of "$@")"; cd "$MOCK_PREFLIGHT" || exit 1; ROOM_DB="$d/rooms.db" node --no-warnings -e "$last" || exit 1
        fi ;;
      *'/*count*/'*) fail count && exit 1; d="$(data_of "$@")"; [ -f "$d/rooms.db" ] || exit 1; cat "$d/counts" ;;
      # 정리·전환 대상 수: "정리대상방 그방들의글 공개방 지운방누계" + 정리 켜짐(일회용 컨테이너에는 설정이 없어 늘 1)
      *'/*purge*/'*) fail purge && exit 1; echo "\${MOCK_PURGE_BEFORE:-0 0 0 0} 1" ;;
      *'/*snapshot*/'*) fail snapshot && exit 1
        d="$(data_of "$@")"; out="$(echo "$*" | grep -o "/data/backups/pre-deploy-[0-9-]*\\.db" | head -1)"
        mkdir -p "$d/backups"; cp "$d/rooms.db" "$d\${out#/data}" ;;
      *'/*bump*/'*) fail bump && exit 1; d="$(data_of "$@")"; echo "번호 올림" >> "$d/seq-bumped" ;;
    esac ;;
  stop) fail stop && exit 1; echo false > "$S/containers/$last/running"; interrupt_at stop ;;
  start)
    d="$(cat "$S/containers/$last/data")"
    # 실제 Docker 처럼, 붙일 폴더가 없으면 뜨지 않습니다.
    [ -d "$d" ] || { echo "bind source path does not exist: $d" >&2; exit 1; }
    if [ "$(cat "$S/containers/$last/image")" = "$new_image" ]; then
      fail start && exit 1
      if [ -n "\${MOCK_ROTATED_DB:-}" ]; then
        cp "$MOCK_ROTATED_DB" "$d/rooms.db"
        cp "$MOCK_ROTATED_DB.svc-secret.key" "$d/rooms.db.svc-secret.key"
        rm -f "$d/rooms.db.svc-secret.key.next"
      fi
      if [ -n "\${MOCK_NEW_KEY_ONLY:-}" ]; then echo fixture > "$d/rooms.db.svc-secret.key"; fi
      if [ -n "\${MOCK_TOUCH_DB:-}" ]; then echo "새 서버가 바꾼 내용" >> "$d/rooms.db"; fi
      if [ -n "\${MOCK_RECREATE:-}" ]; then mkdir -p "$MOCK_RECREATE"; echo x > "$MOCK_RECREATE/leftover"; fi
    fi
    echo true > "$S/containers/$last/running"
    if [ "$(cat "$S/containers/$last/image")" = "$new_image" ]; then
      if [ "\${MOCK_LOSE_OUTPUT:-0}" = 1 ]; then
        touch "$S/started"
        for _ in $(seq 1 200); do [ ! -f "$S/output-closed" ] || break; /bin/sleep 0.05; done
        test -f "$S/output-closed" || exit 1
      fi
      interrupt_at start
    fi ;;
  rename)
    mv "$S/containers/$2" "$S/containers/$3" || exit 1
    case "$2" in
      "$MOCK_NAME") interrupt_at rename-old; fail rename_old_response && exit 1 ;;
      "$MOCK_NAME-new") interrupt_at rename-new; fail rename_new_response && exit 1 ;;
    esac ;;
  rm) rm -rf "$S/containers/$last" ;;
  exec)
    case "$*" in
      *'/*health*/'*) fail health && exit 1; exit 0 ;;
      *'/*count*/'*) fail count2 && exit 1
        if [ -n "\${MOCK_COUNT_AFTER:-}" ]; then echo "$MOCK_COUNT_AFTER"; else cat "$(cat "$S/containers/$2/data")/counts" 2>/dev/null || echo "0 0 0"; fi ;;
      # 새 컨테이너 안에서 센 값: 정리 켜짐은 그 컨테이너의 환경 변수(room.env)에 ROOM_PURGE_EMPTY=0 이 없는지
      *'/*purge*/'*) fail purge2 && exit 1
        on=1; grep -qx 'ROOM_PURGE_EMPTY=0' "$S/containers/$2/env" && on=0
        echo "\${MOCK_PURGE_AFTER:-\${MOCK_PURGE_BEFORE:-0 0 0 0}} $on" ;;
    esac ;;
  ps)
    # 이름만 묻는 목록: -a 면 모든 컨테이너, 아니면 돌고 있는 것만
    if [[ "$*" == *'{{.Names}}'* ]] && [[ "$*" != *'--filter'* ]] && [[ "$*" != *'.Status'* ]]; then
      for c in "$S/containers"/*; do [ -d "$c" ] || continue; if [[ " $* " == *" -a "* ]] || [ "$(cat "$c/running")" = true ]; then basename "$c"; fi; done
    else echo "(가짜 $1 $last)"; fi ;;
  logs) echo "(가짜 $1 $last)" ;;
esac
exit 0
`;
// 가짜 서버 한 대를 만듭니다.
//   layout: 'new' 이미 배포된 서버(ohabout 컨테이너가 돌고 있음), 'none' 아무것도 없는 새 서버,
//           'old' 예전 이름의 서버(/srv/<옛 이름> 실제 폴더를 같은 이름의 컨테이너가 쓰고 있음, /srv/ohabout 은 없음)
//   extras: backups·room.env·tls 도 둘지
//   env: 지금 컨테이너에 손으로 더해 둔 환경 변수("이름=값")
function world({ layout = 'new', extras = false, env = [], previousName = NAME } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-deploy-'));
  const base = join(root, 'srv', 'ohabout');
  const oldBase = join(root, 'srv', OLD);
  const state = join(root, 'state');
  const bin = join(root, 'bin');
  for (const d of [join(root, 'srv'), join(state, 'images'), join(state, 'containers'), bin]) mkdirSync(d, { recursive: true });
  writeFileSync(join(state, 'log'), '');
  const tool = (name, body) => { writeFileSync(join(bin, name), body); chmodSync(join(bin, name), 0o755); };
  tool('docker', FAKE_DOCKER);
  tool('flock', '#!/bin/bash\nprintf "%s\\n" "$*" > "$MOCK_STATE/flock-call"\n' +
    '[ "$1 $2 $3 $4 $5" = "-n -E 75 -F /run/lock/ohabout-server-deploy.lock" ] || exit 1\n' +
    '[ "${MOCK_DEPLOY_LOCK_BUSY:-0}" = 0 ] || exit 75\nshift 5\nexec "$@"\n');
  tool('chown', '#!/bin/bash\necho "chown $*" >> "$MOCK_STATE/log"\n');
  // 시험에서는 파일 소유자를 uid 1000 으로 바꿀 수 없어서, 소유자를 묻는 find 만 "모두 1000 의 것"으로 답합니다(MOCK_TLS_OWNER=other 면 아닌 것으로).
  tool('find', '#!/bin/bash\nif [[ " $* " == *" -uid "* ]]; then [ "${MOCK_TLS_OWNER:-}" = other ] && echo "$1/cert.pem"; exit 0; fi\nfor real in /usr/bin/find /bin/find; do [ -x "$real" ] && exec "$real" "$@"; done\n');
  tool('sleep', '#!/bin/bash\nexit 0\n');
  tool('curl', '#!/bin/bash\necho "curl $*" >> "$MOCK_STATE/log"\nif [ -n "${MOCK_HEALTH:-}" ]; then echo "$MOCK_HEALTH"; else echo \'{"ok":true,"appVersion":"0.4.0"}\'; fi\n');
  // 시각을 고정해 "같은 초에 두 번 배포"를 만들 때 씁니다(MOCK_DATE).
  tool('date', '#!/bin/bash\nif [ -n "${MOCK_DATE:-}" ] && [[ "${1:-}" == +* ]]; then echo "$MOCK_DATE"; exit 0; fi\nfor real in /bin/date /usr/bin/date; do [ -x "$real" ] && exec "$real" "$@"; done\n');
  tool('fake-ssh', '#!/bin/bash\n# 가짜 ssh: 둘째 인자의 명령을 이 Mac 에서 실행합니다(표준 입력은 그대로 넘김).\nexec bash -c "$2"\n');
  const IMAGE_ENV = 'PATH=/usr/local/bin:/usr/bin\nNODE_VERSION=22.11.0\nPORT=4610\nHOST=0.0.0.0\nROOM_DB=/data/rooms.db\nROOM_DOWNLOADS=/downloads\n';
  writeFileSync(join(state, 'image-env'), IMAGE_ENV);
  const seed = (dir, container, image) => {
    mkdirSync(join(dir, 'data', 'files', '1'), { recursive: true });
    mkdirSync(join(dir, 'downloads'), { recursive: true });
    writeFileSync(join(dir, 'data', 'rooms.db'), '배포 전 DB 내용');
    writeFileSync(join(dir, 'data', 'rooms.db-wal'), '배포 전 WAL');
    writeFileSync(join(dir, 'data', 'counts'), '10 19 761\n');
    writeFileSync(join(dir, 'data', 'files', '1', 'attached'), '첨부');
    writeFileSync(join(dir, 'downloads', 'version.json'), '{}');
    mkdirSync(join(state, 'containers', container));
    writeFileSync(join(state, 'containers', container, 'image'), 'sha256:old\n');
    writeFileSync(join(state, 'containers', container, 'running'), 'true\n');
    writeFileSync(join(state, 'containers', container, 'data'), `${join(dir, 'data')}\n`);
    writeFileSync(join(state, 'containers', container, 'env'), `${IMAGE_ENV}${env.join('\n')}\n`);
    writeFileSync(join(state, 'images', `${image}:latest`), 'sha256:old\n');
  };
  if (layout === 'old') {
    seed(oldBase, OLD, `${OLD}-server`);
    writeFileSync(join(state, 'containers', OLD, 'ports'), '8768 \n');
    writeFileSync(join(oldBase, 'room.env'), 'PUBLIC_URL=https://room.example.com\n');
    mkdirSync(join(oldBase, 'push'));
    writeFileSync(join(oldBase, 'push', 'AuthKey.p8'), '알림 키');
    writeFileSync(join(oldBase, 'data', 'rooms.db.svc-secret.key'), '서비스 봇 열쇠');
  }
  if (layout === 'new') {
    seed(base, previousName, previousName === NAME ? IMG : `${previousName}-server`);
    if (extras) {
      mkdirSync(join(base, 'backups', 'pre-deploy-20250101-000000'), { recursive: true });
      writeFileSync(join(base, 'room.env'), 'PUBLIC_URL=https://room.example.com\n');
      mkdirSync(join(base, 'tls'));
    }
  }
  const read = (...p) => readFileSync(join(...p), 'utf8').trim();
  return {
    root, base, oldBase, state,
    run(env = {}, args = [], script = lightScript()) {
      writeFileSync(join(state, 'log'), '');
      rmSync(join(state, 'created-once'), { force: true });
      const r = spawnSync('bash', [script, ...args], {
        encoding: 'utf8',
        env: {
          PATH: `${bin}:${process.env.PATH}`, HOME: root, ROOM_SSH: join(bin, 'fake-ssh'), ROOM_BASE: base,
          // 정상이 될 배포는 넉넉히 기다려요(바쁜 기계에서 2초를 넘겨 되돌아가지 않게). 되면 바로 넘어가 느려지지 않음
          ROOM_HEALTH_WAIT: String(env.MOCK_FAIL || '').includes('health') ? '2' : '30',
          ROOM_HOST: 'deploy@room.test', ROOM_URL: 'https://room.test',
          MOCK_STATE: state, MOCK_NAME: NAME, ...env,
        },
      });
      return { code: r.status, out: `${r.stdout}${r.stderr}`, calls: read(state, 'log').split('\n').filter((l) => l.startsWith('docker ')).map((l) => l.slice(7)) };
    },
    env: (name) => read(state, 'containers', name, 'env').split('\n'),
    container: (name) => (existsSync(join(state, 'containers', name)) ? { image: read(state, 'containers', name, 'image'), running: read(state, 'containers', name, 'running') === 'true', data: read(state, 'containers', name, 'data') } : null),
    containers: () => readdirSync(join(state, 'containers')).sort(),
    image: (tag) => (existsSync(join(state, 'images', tag)) ? read(state, 'images', tag) : null),
    images: () => readdirSync(join(state, 'images')).sort(),
    db: (dir) => read(dir, 'data', 'rooms.db'),
    ls: (dir) => (existsSync(dir) ? readdirSync(dir).sort() : null),
  };
}
// 명령이 불린 순서를 확인하는 도구: 각 조각이 처음 나오는 자리를 찾습니다.
const at = (calls, part) => calls.findIndex((c) => c.includes(part));
const untouched = (w) => {
  assert.deepEqual(w.container(NAME), { image: 'sha256:old', running: true, data: join(w.base, 'data') });
  assert.equal(w.db(w.base), '배포 전 DB 내용');
  assert.equal(readFileSync(join(w.base, 'data', 'files', '1', 'attached'), 'utf8'), '첨부');
  assert.ok(existsSync(join(w.base, 'downloads', 'version.json')));
};

test('다른 배포가 진행 중이면 후보 이미지와 컨테이너, 배포 소스를 건드리지 않는다', opts, (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const pending = join(w.state, 'containers', `${NAME}-new`);
  mkdirSync(pending);
  writeFileSync(join(pending, 'owner'), '첫 배포');
  mkdirSync(join(w.base, 'server'));
  writeFileSync(join(w.base, 'server', 'Dockerfile'), '첫 배포의 소스');
  const archive = join(w.root, 'candidate.tar.gz');
  writeFileSync(archive, '다른 실행의 시험 이미지');
  const anotherBase = join(w.root, 'another-base');
  const result = w.run({
    MOCK_DEPLOY_LOCK_BUSY: '1', ROOM_BASE: anotherBase, ROOM_CANDIDATE_ARCHIVE: archive,
    ROOM_CANDIDATE_IMAGE_ID: `sha256:${'a'.repeat(64)}`, ROOM_CANDIDATE_COMMIT: 'b'.repeat(40),
  });
  assert.notEqual(result.code, 0, result.out);
  assert.match(result.out, /다른 서버 배포가 진행 중/);
  assert.match(readFileSync(join(w.state, 'flock-call'), 'utf8'), /\/run\/lock\/ohabout-server-deploy\.lock/);
  assert.deepEqual(result.calls, []);
  assert.equal(readFileSync(join(pending, 'owner'), 'utf8'), '첫 배포');
  assert.equal(readFileSync(join(w.base, 'server', 'Dockerfile'), 'utf8'), '첫 배포의 소스');
  assert.equal(existsSync(anotherBase), false, '잠금을 얻기 전에는 서버 폴더를 만들지 않음');
  assert.deepEqual(w.ls(w.root).filter(name => name.startsWith('.ohabout-deploy-input.')), []);
  untouched(w);
});

test('Docker가 이름을 바꾼 뒤 응답을 잃으면 실제 컨테이너 이름을 보고 이전 서버를 복구한다', opts, (t) => {
  for (const failure of ['rename_old_response', 'rename_new_response']) {
    const w = world();
    t.after(() => rmSync(w.root, { recursive: true, force: true }));
    const result = w.run({ MOCK_FAIL: failure });
    assert.notEqual(result.code, 0, result.out);
    assert.deepEqual(w.containers(), [NAME], result.out);
    untouched(w);
  }
});

test('전환 중 SSH 출력이 닫혀도 HUP을 받은 원격 복구가 끝까지 진행된다', opts, async (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const bin = join(w.root, 'bin');
  const proc = spawn('bash', [lightScript()], {
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ROOM_SSH: join(bin, 'fake-ssh'), ROOM_BASE: w.base,
      ROOM_HOST: 'deploy@room.test', ROOM_URL: 'https://room.test', ROOM_HEALTH_WAIT: '2', MOCK_STATE: w.state, MOCK_NAME: NAME, MOCK_CUTOVER_SIGNAL: 'HUP', MOCK_TOUCH_DB: '1', MOCK_LOSE_OUTPUT: '1' },
  });
  proc.stdout.resume();
  const exited = new Promise(resolve => proc.once('close', resolve));
  try {
    // Wait for setup on busy runners. The assertion below checks recovery after the signal, not startup speed.
    const startupDeadline = Date.now() + 30_000;
    while (!existsSync(join(w.state, 'started')) && proc.exitCode === null && proc.signalCode === null && Date.now() < startupDeadline) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(existsSync(join(w.state, 'started')), '후보가 기동된 때 출력 파이프를 닫아야 합니다.');
    proc.stdout.destroy();
    writeFileSync(join(w.state, 'output-closed'), '1');
    assert.equal(await exited, 129);
    assert.deepEqual(w.containers(), [NAME], readFileSync(join(w.state, 'log'), 'utf8'));
    untouched(w);
  } finally {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM');
  }
});

test('전환 중 HUP이나 TERM을 받으면 DB를 복원하고 이전 컨테이너를 다시 띄운다', opts, (t) => {
  for (const [signal, code, point] of [['HUP', 129, 'start'], ['TERM', 143, 'start'],
    ['HUP', 129, 'stop'], ['TERM', 143, 'rename-old'], ['TERM', 143, 'rename-new']]) {
    const w = world();
    t.after(() => rmSync(w.root, { recursive: true, force: true }));
    const result = w.run({ MOCK_CUTOVER_SIGNAL: signal, MOCK_CUTOVER_POINT: point, MOCK_TOUCH_DB: '1' });
    assert.equal(result.code, code, result.out);
    assert.match(result.out, /이전 컨테이너.*다시 띄웠어요/);
    assert.equal(result.calls.filter(call => call === `start ${NAME}`).length, point === 'start' ? 2 : 1, result.calls.join('\n'));
    assert.equal(w.image(`${IMG}:latest`), 'sha256:old');
    assert.deepEqual(w.containers(), [NAME]);
    untouched(w);
  }
});

test('배포 순서: 멈추기 전에 확인을 끝내고, 멈춘 뒤 이름만 바꿔 두고 → 새 것 띄우고 → 상태·수 확인 → 그 뒤에 옛 것을 지움', opts, () => {
  const w = world({ layout: 'new', extras: true });
  const r = w.run({}, [], SCRIPT);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(readdirSync(join(w.base, 'server', MEDIA)), readdirSync(join(dirname(SCRIPT), MEDIA)), '소개 사이트의 영상도 함께 감');
  const stop = at(r.calls, `stop -t 10 ${NAME}`);
  assert.ok(stop > 0, r.calls.join('\n'));
  for (const part of ['build -q', 'src/server.js --check', `create --name ${NAME}-new`, 'info --format', '/*count*/', '/*snapshot*/']) {
    const i = at(r.calls, part);
    assert.ok(i >= 0 && i < stop, `멈추기 전에 해야 함: ${part}`);
  }
  const maintenance = r.calls.find((cmd) => cmd.includes('src/pruneDeploymentBackups.js'));
  assert.ok(maintenance?.includes('--network none'));
  assert.ok(maintenance.includes(`${w.base}/backups:/deployment-backups`));
  assert.ok(!maintenance.includes('--env-file') && !maintenance.includes('/data:'));
  const creates = r.calls.filter((c) => c.startsWith('create'));
  assert.equal(creates.length, 1);
  assert.ok(creates[0].includes(`${join(w.base, 'data')}:/data`) && creates[0].includes(`${join(w.base, 'downloads')}:/downloads:ro`));
  assert.ok(creates[0].includes(`--env-file ${join(w.base, 'room.env')}`) && creates[0].includes(`${join(w.base, 'tls')}:/tls:ro`));
  const order = [`rename ${NAME} ${NAME}-old`, `rename ${NAME}-new ${NAME}`, `start ${NAME}`, '/*health*/', `exec ${NAME} node --no-warnings -e /*count*/`, `rm ${NAME}-old`].map((p) => at(r.calls, p));
  assert.ok(order.every((i) => i > stop), r.calls.join('\n'));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.deepEqual(w.container(NAME), { image: 'sha256:new', running: true, data: join(w.base, 'data') });
  assert.deepEqual(w.containers(), [NAME]);
  assert.deepEqual(w.ls(w.base), ['backups', 'data', 'downloads', 'room.env', 'server', 'tls']);
  assert.equal(w.db(w.base), '배포 전 DB 내용');
  assert.equal(readFileSync(join(w.base, 'data', 'files', '1', 'attached'), 'utf8'), '첨부');
  // 배포 전 사본(멈추기 전의 사본, 멈춘 뒤의 파일 사본)
  const copy = w.ls(join(w.base, 'backups')).filter((n) => n !== 'pre-deploy-20250101-000000');
  assert.equal(copy.length, 1);
  assert.deepEqual(w.ls(join(w.base, 'backups', copy[0])), ['online-snapshot.db', 'rooms.db', 'rooms.db-wal']);
  assert.equal(w.image(`${IMG}:latest`), 'sha256:new');
  assert.equal(w.image(`${IMG}:prev`), 'sha256:old');
  assert.equal(w.images().filter((t) => t.startsWith(`${IMG}:prev-`)).length, 1);
  assert.match(r.out, /사람·방·글 수 확인: 바꾸기 전 10 19 761 → 새 서버 10 19 761/);
  // 컨테이너 옵션: 포트는 127.0.0.1 에만 묶음(바깥 접속은 Caddy 가 받음)
  for (const opt of ['--read-only', '--cap-drop ALL', '--security-opt no-new-privileges', '--memory 1g', '--pids-limit 200', '--log-opt max-size=10m', '--restart unless-stopped', '-p 127.0.0.1:8768:4610']) assert.ok(creates[0].includes(opt), opt);
  assert.ok(!creates[0].includes(' -p 8768:4610'), '0.0.0.0 로 열지 않음');
  assert.match(readFileSync(join(w.state, 'log'), 'utf8'), /chown -R 1000:1000 .*\/data\n/);
  // 옛 컨테이너를 지우기 전에 그 로그를 data/logs 에 남김
  const logs = w.ls(join(w.base, 'data', 'logs'));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^\d{8}-\d{6}-old\.log$/);
  assert.equal(readFileSync(join(w.base, 'data', 'logs', logs[0]), 'utf8').trim(), `(가짜 logs ${NAME}-old)`);
  assert.ok(at(r.calls, `logs --timestamps ${NAME}-old`) < at(r.calls, `rm ${NAME}-old`));
  // 주소와 포트는 환경 변수로 바꿈
  const w2 = world({ layout: 'new' });
  const r2 = w2.run({ ROOM_PORT: '9000', ROOM_URL: 'https://room.example.com' });
  assert.equal(r2.code, 0, r2.out);
  assert.ok(r2.calls.some((c) => c.startsWith('create') && c.includes('-p 127.0.0.1:9000:4610')));
});

test('검증한 이미지 ID와 커밋이 맞으면 운영 호스트에서 빌드하지 않고 해당 이미지를 올린다', opts, () => {
  const w = world({ layout: 'new' });
  const archive = join(w.root, 'stage-image.tar.gz');
  const id = 'sha256:' + 'b'.repeat(64);
  const commit = 'a'.repeat(40);
  writeFileSync(archive, '검증한 컨테이너 전송 사본');
  const r = w.run({ ROOM_CANDIDATE_ARCHIVE: archive, ROOM_CANDIDATE_IMAGE_ID: id, ROOM_CANDIDATE_COMMIT: commit,
    MOCK_CANDIDATE_ID: id, MOCK_CANDIDATE_COMMIT: commit });
  assert.equal(r.code, 0, r.out);
  assert.ok(r.calls.some((call) => call.startsWith('load')));
  assert.ok(!r.calls.some((call) => call.startsWith('build')));
  assert.equal(w.container(NAME).image, id);
  assert.equal(w.image(IMG + ':latest'), id);
});

test('containerd 저장소처럼 불러온 이미지의 ID 가 시험 기록과 달라도, 같은 파일·태그·커밋이면 그 이미지를 올린다', opts, () => {
  const w = world({ layout: 'new' });
  const archive = join(w.root, 'stage-image.tar.gz');
  const id = 'sha256:' + 'b'.repeat(64);
  const loaded = 'sha256:' + 'd'.repeat(64);
  const commit = 'a'.repeat(40);
  writeFileSync(archive, '검증한 컨테이너 전송 사본');
  const r = w.run({ ROOM_CANDIDATE_ARCHIVE: archive, ROOM_CANDIDATE_IMAGE_ID: id, ROOM_CANDIDATE_COMMIT: commit,
    MOCK_CANDIDATE_ID: id, MOCK_CANDIDATE_COMMIT: commit, MOCK_LOADED_ID: loaded });
  assert.equal(r.code, 0, r.out);
  assert.ok(!r.calls.some((call) => call.startsWith('build')));
  assert.equal(w.container(NAME).image, loaded);
});

test('서버가 받은 이미지 파일이 시험한 파일과 다르면 기존 서버를 중지하지 않는다', opts, () => {
  const w = world({ layout: 'new' });
  const archive = join(w.root, 'stage-image.tar.gz');
  const id = 'sha256:' + 'b'.repeat(64);
  const commit = 'a'.repeat(40);
  writeFileSync(archive, '검증한 컨테이너 전송 사본');
  // 가짜 ssh 가 올리는 도중 내용을 바꿔 전송 중 변조를 흉내 냄
  const ssh = join(w.root, 'bin', 'fake-ssh');
  writeFileSync(ssh, '#!/bin/bash\ncase "$2" in *"cat > "*candidate.tar.gz*) printf "%s" "변조" | bash -c "$2"; exit ;; esac\nexec bash -c "$2"\n');
  const r = w.run({ ROOM_CANDIDATE_ARCHIVE: archive, ROOM_CANDIDATE_IMAGE_ID: id, ROOM_CANDIDATE_COMMIT: commit,
    MOCK_CANDIDATE_ID: id, MOCK_CANDIDATE_COMMIT: commit });
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /시험한 파일과 달라요/);
  assert.ok(!r.calls.some((call) => call.startsWith('load') || call.startsWith('stop')));
  untouched(w);
});

test('검증 이미지의 커밋이 다르면 기존 서버를 중지하지 않는다', opts, () => {
  const w = world({ layout: 'new' });
  const archive = join(w.root, 'stage-image.tar.gz');
  const id = 'sha256:' + 'b'.repeat(64);
  writeFileSync(archive, '다른 커밋의 컨테이너 전송 사본');
  const r = w.run({ ROOM_CANDIDATE_ARCHIVE: archive, ROOM_CANDIDATE_IMAGE_ID: id, ROOM_CANDIDATE_COMMIT: 'a'.repeat(40),
    MOCK_CANDIDATE_ID: id, MOCK_CANDIDATE_COMMIT: 'c'.repeat(40) });
  assert.notEqual(r.code, 0, r.out);
  assert.ok(!r.calls.some((call) => call.startsWith('stop')));
  assert.equal(w.container(NAME).image, 'sha256:old');
  assert.equal(w.container(NAME).running, true);
});

test('상위 폴더(/srv)에 쓸 수 없어도, 이미 있는 서버 폴더 안에 입력을 올려 배포하고 입력 폴더를 남기지 않는다', opts, (t) => {
  const w = world({ layout: 'new', extras: true });
  const srv = join(w.root, 'srv');
  chmodSync(srv, 0o555); // 운영 호스트의 /srv 처럼 배포 계정이 쓸 수 없게
  t.after(() => { chmodSync(srv, 0o755); rmSync(w.root, { recursive: true, force: true }); });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.ok(at(r.calls, `create --name ${NAME}-new`) >= 0, r.calls.join('\n'));
  assert.deepEqual(w.ls(srv).filter((name) => name.startsWith('.')), []);
  assert.deepEqual(w.ls(w.base).filter((name) => name.startsWith('.deploy-input.')), []);
});

test('아무것도 없는 새 서버: 멈출 것 없이 처음 올리고 room.env 를 만듦', opts, () => {
  const fresh = world({ layout: 'none' });
  const f = fresh.run();
  assert.equal(f.code, 0, f.out);
  assert.deepEqual(fresh.container(NAME), { image: 'sha256:new', running: true, data: join(fresh.base, 'data') });
  assert.ok(!f.calls.some((c) => c.startsWith('stop') || c.includes('/*count*/')));
  assert.equal(fresh.image(`${IMG}:prev`), null);
  assert.deepEqual(fresh.ls(fresh.base), ['backups', 'data', 'downloads', 'room.env', 'server']);
  assert.ok(!/ALLOWED_DOMAIN/.test(readFileSync(join(fresh.base, 'room.env'), 'utf8')), '회사 기본값을 넣지 않음');
});

test('지금 컨테이너가 쓰는 data 폴더가 다르면 멈춤(빈 DB 로 띄우지 않게)', opts, () => {
  const w = world({ layout: 'new' });
  writeFileSync(join(w.state, 'containers', NAME, 'data'), '/somewhere/else/data\n');
  const r = w.run();
  assert.notEqual(r.code, 0);
  assert.match(r.out, /쓰는 data 폴더\(\/somewhere\/else\/data\)가 DB 를 찾은 곳/);
  assert.ok(!r.calls.some((c) => c.startsWith('stop')));
});

test('예전 이름의 서버(실제 옛 폴더, /srv/ohabout 없음): 옛 컨테이너를 멈추고 백업을 확인한 뒤 폴더를 옮겨 ohabout으로 전환하고, 다시 실행해도 됨', opts, (t) => {
  const w = world({ layout: 'old' });
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  assert.equal(existsSync(w.base), false);
  const result = w.run({ ROOM_MOVE_FROM: w.oldBase });
  assert.equal(result.code, 0, result.out);
  assert.equal(existsSync(w.oldBase), false);
  assert.equal(w.db(w.base), '배포 전 DB 내용');
  assert.equal(readFileSync(join(w.base, 'data', 'files', '1', 'attached'), 'utf8'), '첨부');
  const stop = at(result.calls, `stop -t 10 ${OLD}`);
  assert.ok(stop >= 0 && stop < at(result.calls, 'build -q'), '폴더를 옮기기 전에 옛 컨테이너를 멈춤');
  assert.ok(result.calls.includes(`rename ${OLD} ${OLD}-old`));
  assert.deepEqual(w.containers(), [NAME]);
  assert.deepEqual(w.container(NAME), { image: 'sha256:new', running: true, data: join(w.base, 'data') });
  assert.equal(w.image(IMG + ':prev'), 'sha256:old');
  const moved = w.ls(join(w.base, 'backups')).find((name) => name.startsWith('pre-move-'));
  assert.ok(moved, result.out);
  assert.deepEqual(w.ls(join(w.base, 'backups', moved)), ['push', 'room.env', 'rooms.db', 'rooms.db-wal', 'rooms.db.svc-secret.key']);
  assert.equal(readFileSync(join(w.base, 'backups', moved, 'rooms.db.svc-secret.key'), 'utf8'), '서비스 봇 열쇠');
  assert.match(result.out, /옮기기 전 백업\(DB·서비스 봇 열쇠·room\.env·push·tls, 원본과 같음을 확인\)/);
  assert.match(result.out, /옛 폴더를 옮겼어요/);
  assert.deepEqual(w.ls(w.root).filter((name) => name.startsWith('.ohabout-deploy-input.')), []);
  // 다시 실행해도 됨: 옛 폴더가 없으면 옮기지 않고 그대로 배포
  const again = w.run({ ROOM_MOVE_FROM: w.oldBase });
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /이미 옮긴 것으로 보고 이어 가요/);
  assert.equal(w.db(w.base), '배포 전 DB 내용');
  assert.deepEqual(w.containers(), [NAME]);
});

test('지난 실행이 남긴 빈 /srv/ohabout 은 옮기기를 막지 않고, 두 폴더에 모두 자료가 있으면 아무것도 멈추지 않고 끝남', opts, (t) => {
  const w = world({ layout: 'old' });
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  mkdirSync(join(w.base, '.deploy-input.leftover', 'source'), { recursive: true });
  const r = w.run({ ROOM_MOVE_FROM: w.oldBase });
  assert.equal(r.code, 0, r.out);
  assert.equal(existsSync(w.oldBase), false);
  assert.equal(w.db(w.base), '배포 전 DB 내용');
  assert.ok(!w.ls(w.base).includes('.deploy-input.leftover'));

  const both = world({ layout: 'old' });
  t.after(() => rmSync(both.root, { recursive: true, force: true }));
  mkdirSync(join(both.base, 'data'), { recursive: true });
  writeFileSync(join(both.base, 'data', 'rooms.db'), '다른 DB');
  const r2 = both.run({ ROOM_MOVE_FROM: both.oldBase });
  assert.notEqual(r2.code, 0);
  assert.match(r2.out, /모두 자료가 있어요/);
  assert.ok(!r2.calls.some((c) => c.startsWith('stop')));
  assert.equal(both.db(both.oldBase), '배포 전 DB 내용');
  assert.equal(both.container(OLD).running, true);
});

test('ROOM_MOVE_FROM 없이 예전 이름의 서버가 같은 포트로 돌면 서버 폴더를 만들지 않고 멈춤', opts, (t) => {
  const w = world({ layout: 'old' });
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const r = w.run();
  assert.notEqual(r.code, 0);
  assert.match(r.out, new RegExp(`다른 컨테이너\\(${OLD}\\)가 포트 8768 로 돌고 있어요[\\s\\S]*ROOM_MOVE_FROM`));
  assert.ok(!r.calls.some((c) => c.startsWith('stop') || c.startsWith('build')));
  assert.equal(existsSync(join(w.base, 'data')), false);
  assert.equal(w.container(OLD).running, true);
  assert.equal(w.db(w.oldBase), '배포 전 DB 내용');
});

test('폴더를 옮긴 뒤 실패하면: 전환 전이면 폴더를 되돌리고 옛 컨테이너를 다시 띄우며, 전환 뒤면 DB 를 사본으로 되돌린 다음 폴더를 되돌림', opts, (t) => {
  for (const MOCK_FAIL of ['check', 'create']) {
    const w = world({ layout: 'old' });
    t.after(() => rmSync(w.root, { recursive: true, force: true }));
    const r = w.run({ ROOM_MOVE_FROM: w.oldBase, MOCK_FAIL });
    assert.notEqual(r.code, 0, MOCK_FAIL);
    assert.match(r.out, /폴더를 원래 자리로 되돌리고 옛 컨테이너\(previous\)를 다시 띄웠어요/);
    assert.equal(existsSync(w.base), false, MOCK_FAIL);
    assert.equal(w.db(w.oldBase), '배포 전 DB 내용');
    assert.deepEqual(w.containers(), [OLD]);
    assert.deepEqual(w.container(OLD), { image: 'sha256:old', running: true, data: join(w.oldBase, 'data') });
    assert.ok(w.ls(join(w.oldBase, 'backups')).some((n) => n.startsWith('pre-move-')));
  }
  const w = world({ layout: 'old' });
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const r = w.run({ ROOM_MOVE_FROM: w.oldBase, MOCK_FAIL: 'health', MOCK_TOUCH_DB: '1' });
  assert.notEqual(r.code, 0);
  assert.equal(existsSync(w.base), false);
  assert.equal(w.db(w.oldBase), '배포 전 DB 내용');
  assert.deepEqual(w.containers(), [OLD]);
  assert.deepEqual(w.container(OLD), { image: 'sha256:old', running: true, data: join(w.oldBase, 'data') });
  assert.ok(r.calls.includes(`rename ${OLD}-old ${OLD}`));
  assert.match(r.out, /폴더를 원래 자리\(.*\)로 되돌렸어요/);
});

test('ROOM_HOST·ROOM_URL 이 없으면 아무것도 하지 않고 멈춤', opts, (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  for (const env of [{ ROOM_HOST: '' }, { ROOM_URL: '' }]) {
    const r = w.run(env);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /ROOM_HOST.*ROOM_URL.*꼭 지정/);
    assert.deepEqual(r.calls, []);
  }
});

test('ROOM_MOVE_FROM 은 절대 경로만 받음', opts, (t) => {
  const w = world({ layout: 'new' });
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  assert.notEqual(w.run({ ROOM_MOVE_FROM: 'relative/path' }).code, 0);
});

test('배포 스크립트: 문법 확인(bash -n)', opts, () => {
  assert.equal(spawnSync('bash', ['-n', SCRIPT]).status, 0);
});

test('삭제 기록을 적용할 수 있는 이전 이미지는 복원 사본과 최신 삭제 기록을 처리한 뒤에 시작한다', opts, (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const journal = join(w.base, 'data', 'account-deletions-rooms.db.sqlite');
  const key = join(w.base, 'data', 'rooms.db.signup-grant.key');
  writeFileSync(journal, 'latest deletion fixture');
  writeFileSync(key, 'same login proof fixture');
  const result = w.run({ MOCK_FAIL: 'health', MOCK_TOUCH_DB: '1' });
  assert.equal(result.code, 1, result.out);
  const recovery = at(result.calls, 'src/recoverAccountDeletions.js --apply');
  const restarted = result.calls.lastIndexOf(`start ${NAME}`);
  assert.ok(recovery > at(result.calls, '/*bump*/') && restarted > recovery, result.calls.join('\n'));
  assert.match(result.calls[recovery], /sha256:old/);
  assert.equal(readFileSync(journal, 'utf8'), 'latest deletion fixture');
  assert.equal(readFileSync(key, 'utf8'), 'same login proof fixture');
  for (const dir of w.ls(join(w.base, 'backups'))) {
    assert.equal(existsSync(join(w.base, 'backups', dir, 'rooms.db.signup-grant.key')), false);
  }
  assert.ok(existsSync(join(w.base, 'data', 'replayed-deletions')));
  assert.equal(w.container(NAME).image, 'sha256:old');
  assert.equal(w.container(NAME).running, true);
});

test('이전 이미지에 삭제 복원 기능이 없으면 현재 DB와 삭제 기록을 보존하고 이전 서버를 띄우지 않는다', opts, (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const journal = join(w.base, 'data', 'account-deletions-rooms.db.sqlite');
  writeFileSync(journal, 'latest deletion fixture');
  const result = w.run({ MOCK_FAIL: 'health,deletion_unsupported', MOCK_TOUCH_DB: '1' });
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /이전 이미지가 계정 삭제 기록의 복원을 지원하지 않아요/);
  assert.equal(result.calls.filter((cmd) => cmd === `start ${NAME}`).length, 1);
  assert.equal(w.container(`${NAME}-old`).running, false);
  assert.match(w.db(w.base), /새 서버가 바꾼 내용/);
  assert.equal(readFileSync(journal, 'utf8'), 'latest deletion fixture');
  assert.doesNotMatch(result.out, /docker rename .*&& docker start/);
});

test('삭제 기록 재적용이 실패하거나 삭제 기록 상태를 읽지 못하면 이전 서버를 띄우지 않는다', opts, (t) => {
  for (const problem of ['deletion_apply', 'deletion_state']) {
    const w = world();
    t.after(() => rmSync(w.root, { recursive: true, force: true }));
    writeFileSync(join(w.base, 'data', 'account-deletions-rooms.db.sqlite'), 'latest deletion fixture');
    const result = w.run({ MOCK_FAIL: `health,${problem}`, MOCK_TOUCH_DB: '1' });
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /계정 삭제 기록을 확인|계정 삭제 기록을 다시 적용/);
    assert.equal(result.calls.filter((cmd) => cmd === `start ${NAME}`).length, 1);
    assert.equal(w.container(`${NAME}-old`).running, false);
  }
});

test('사용 중인 옛 서비스 봇이나 다른 DB 경로는 기존 서버를 멈추기 전에 거절한다', opts, (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const file = join(w.base, 'data', 'rooms.db');
  rmSync(file);
  rmSync(file + '-wal');
  const fixture = new DatabaseSync(file);
  fixture.exec('CREATE TABLE bot_events (id INTEGER); INSERT INTO bot_events VALUES (1)');
  fixture.close();
  const before = readFileSync(file);
  const result = w.run({ MOCK_PREFLIGHT: fileURLToPath(new URL('../', import.meta.url)) });
  assert.notEqual(result.code, 0, result.out);
  assert.match(result.out, /대기 사건 1건/);
  assert.ok(!result.calls.some((c) => c.startsWith('stop')));
  assert.equal(w.container(NAME).running, true);
  assert.deepEqual(readFileSync(file), before);
  writeFileSync(join(w.base, 'room.env'), 'ROOM_DB=/data/other.db\n');
  const custom = w.run();
  assert.notEqual(custom.code, 0, custom.out);
  assert.match(custom.out, /ROOM_DB=/);
  assert.ok(!custom.calls.some((c) => c.startsWith('stop')));
});

test('전환 실패 시 원래 이름·DB·서비스 봇 키를 복구하고 기존 연결로 서버를 다시 시작한다', opts, async (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  const dbPath = join(w.base, 'data', 'rooms.db'), rotatedPath = join(w.root, 'rotated.db');
  rmSync(dbPath);
  rmSync(dbPath + '-wal');
  const db = openDb(dbPath);
  const { key } = openSvcSecretKey(db, dbPath);
  db.prepare("INSERT INTO svc_connections(id, scope, provider, secret_enc, created_at, updated_at) VALUES (1, 'server', 'fixture', ?, 0, 0)")
    .run(lockSecret(key, 'svcconn:1', 'fixture only'));
  db.prepare('VACUUM INTO ?').run(rotatedPath);
  db.close();
  copyFileSync(dbPath + '.svc-secret.key', rotatedPath + '.svc-secret.key');
  const rotated = new DatabaseSync(rotatedPath);
  assert.equal(rotateSvcSecretKey(rotated, rotatedPath).relocked, 1);
  rotated.close();
  writeFileSync(dbPath + '.svc-secret.key.next', Buffer.alloc(32, 42), { mode: 0o600 });
  const result = w.run({ MOCK_FAIL: 'health', MOCK_ROTATED_DB: rotatedPath, MOCK_PREFLIGHT: fileURLToPath(new URL('../', import.meta.url)) });
  assert.notEqual(result.code, 0, result.out);
  assert.deepEqual(w.containers(), [NAME]);
  assert.equal(w.container(NAME).running, true);
  assert.ok(result.calls.includes(`rename ${NAME}-old ${NAME}`));
  const failed = w.ls(join(w.base, 'backups')).find((name) => name.startsWith('failed-'));
  assert.ok(failed, result.out);
  const failedPath = join(w.base, 'backups', failed, 'rooms.db');
  assert.deepEqual(readFileSync(dbPath + '.svc-secret.key.next'), Buffer.alloc(32, 42));
  assert.deepEqual(readFileSync(dbPath + '.svc-secret.key'), key);
  assert.notDeepEqual(readFileSync(failedPath + '.svc-secret.key'), key);
  for (const path of [dbPath, failedPath]) {
    assert.equal(statSync(path + '.svc-secret.key').mode & 0o777, 0o600);
    const stored = new DatabaseSync(path);
    assert.equal(openSecret(openSvcSecretKey(stored, path).key, 'svcconn:1', stored.prepare('SELECT secret_enc FROM svc_connections WHERE id = 1').get().secret_enc), 'fixture only');
    stored.close();
  }
  const restored = createRoomServer({ dbPath, backupDir: '' });
  try {
    await new Promise((resolve) => restored.server.listen(0, '127.0.0.1', resolve));
    const response = await fetch(`http://127.0.0.1:${restored.server.address().port}/api/health`);
    assert.equal((await response.json()).healthy, true);
  } finally {
    await restored.close();
    restored.db.close();
  }
  const empty = world();
  t.after(() => rmSync(empty.root, { recursive: true, force: true }));
  const keyOnly = empty.run({ MOCK_FAIL: 'health', MOCK_NEW_KEY_ONLY: '1' });
  assert.notEqual(keyOnly.code, 0);
  assert.equal(existsSync(join(empty.base, 'data', 'rooms.db.svc-secret.key')), false);
  const quarantined = empty.ls(join(empty.base, 'backups')).find((name) => name.startsWith('failed-'));
  assert.ok(existsSync(join(empty.base, 'backups', quarantined, 'rooms.db.svc-secret.key')));
});

test('계정 삭제를 처음 켤 때 기존 이미지의 복원 기능을 서버 중단 전에 확인한다', opts, (t) => {
  const w = world();
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  writeFileSync(join(w.base, 'room.env'), 'ROOM_ACCOUNT_DELETION=1\r\n');
  const refused = w.run({ MOCK_FAIL: 'deletion_unsupported' });
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /삭제 접수를 끈 설정으로 복원 지원 서버를 먼저 배포/);
  assert.equal(at(refused.calls, `stop -t 10 ${NAME}`), -1);
  assert.equal(w.container(NAME).running, true);
  const supported = w.run();
  assert.equal(supported.code, 0, supported.out);
  const check = at(supported.calls, 'src/recoverAccountDeletions.js --capability');
  assert.ok(check >= 0 && check < at(supported.calls, `stop -t 10 ${NAME}`));
});

test('두 번째 배포부터: ohabout 컨테이너를 새 이미지로 바꿈', opts, () => {
  const w = world({ layout: 'new' });
  assert.equal(w.run().code, 0);
  const r = w.run({ MOCK_NEW_IMAGE: 'sha256:newer' });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.filter((c) => c.startsWith('create')).length, 1);
  assert.ok(at(r.calls, `stop -t 10 ${NAME}`) > 0);
  assert.ok(at(r.calls, `rename ${NAME} ${NAME}-old`) > 0);
  assert.deepEqual(w.container(NAME), { image: 'sha256:newer', running: true, data: join(w.base, 'data') });
  assert.deepEqual(w.containers(), [NAME]);
  assert.equal(w.db(w.base), '배포 전 DB 내용');
  // :prev 는 직전 이미지, 처음 이미지는 시각 태그로 남음
  assert.equal(w.image(`${IMG}:prev`), 'sha256:new');
  assert.ok(w.images().filter((t) => t.startsWith(`${IMG}:prev-`)).map((t) => w.image(t)).includes('sha256:old'));
  // 같은 코드를 다시 올리면 :prev 를 건드리지 않음
  assert.equal(w.run({ MOCK_NEW_IMAGE: 'sha256:newer' }).code, 0);
  assert.equal(w.image(`${IMG}:prev`), 'sha256:new');
});

test('수가 다름: 새 서버의 사람·방·글 수가 줄었으면(빈 DB 로 뜸) 되돌리고 옛 컨테이너를 다시 띄움', opts, () => {
  const w = world({ layout: 'new' });
  const r = w.run({ MOCK_COUNT_AFTER: '0 0 0' });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /사람·방·글 수\(0 0 0\)가 바꾸기 전\(10 19 761\)보다 적어요/);
  untouched(w);
  assert.deepEqual(w.containers(), [NAME]);
  assert.equal(w.image(`${IMG}:latest`), 'sha256:old'); // :latest 는 성공했을 때만 바뀜
  assert.equal(w.images().filter((t) => t.startsWith(`${IMG}:failed-`)).length, 1);
  // 그사이 새 글이 올라와 늘어난 것은 괜찮음
  const w2 = world({ layout: 'new' });
  const r2 = w2.run({ MOCK_COUNT_AFTER: '10 19 763' });
  assert.equal(r2.code, 0, r2.out);
  // 글 수 하나만 줄어도 되돌림
  const w3 = world({ layout: 'new' });
  assert.notEqual(w3.run({ MOCK_COUNT_AFTER: '10 19 760' }).code, 0);
  untouched(w3);
  // 새 서버에서 수를 세지 못해도 되돌림
  const w4 = world({ layout: 'new' });
  assert.notEqual(w4.run({ MOCK_FAIL: 'count2' }).code, 0);
  untouched(w4);
});

test('새 서버가 정상이 아님: 새 서버가 DB 를 바꿨으면 사본으로 되돌린 뒤 옛 컨테이너를 띄움', opts, () => {
  const w = world({ layout: 'new' });
  const r = w.run({ MOCK_FAIL: 'health', MOCK_TOUCH_DB: '1' });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /\/api\/health 가 2초 안에 정상이 되지 않았어요/);
  assert.match(r.out, /배포 전 사본으로 되돌렸어요/);
  untouched(w);
  assert.equal(readFileSync(join(w.base, 'data', 'rooms.db-wal'), 'utf8'), '배포 전 WAL');
  const failed = w.ls(join(w.base, 'backups')).find((n) => n.startsWith('failed-'));
  assert.match(readFileSync(join(w.base, 'backups', failed, 'rooms.db'), 'utf8'), /새 서버가 바꾼 내용/); // 바뀐 DB 는 따로 남김
  // 되돌린 DB 의 글·방 번호를 올린 뒤에 옛 컨테이너를 띄움(새 서버가 그사이 쓴 번호를 다시 쓰지 않게)
  assert.match(r.out, /번호를 1000000 올렸어요/);
  assert.ok(existsSync(join(w.base, 'data', 'seq-bumped')));
  assert.ok(at(r.calls, '/*bump*/') < r.calls.lastIndexOf(`start ${NAME}`), r.calls.join('\n'));
  // 후보 로그와 접속이 끊겨도 읽을 수 있는 복귀 기록을 남김
  const logs = w.ls(join(w.base, 'data', 'logs'));
  assert.equal(logs.length, 2);
  const failedLog = logs.find(name => name.endsWith('-failed-new.log'));
  const rollbackLog = logs.find(name => name.endsWith('-deploy-rollback.log'));
  assert.ok(failedLog && rollbackLog);
  assert.equal(readFileSync(join(w.base, 'data', 'logs', failedLog), 'utf8').trim(), `(가짜 logs ${NAME})`);
  assert.match(readFileSync(join(w.base, 'data', 'logs', rollbackLog), 'utf8'), /이전 컨테이너.*다시 띄웠어요/);
  // 새 컨테이너가 아예 뜨지 않은 경우: DB 는 그대로(번호도 올리지 않음)
  const w2 = world({ layout: 'new' });
  const r2 = w2.run({ MOCK_FAIL: 'start' });
  assert.notEqual(r2.code, 0);
  assert.match(r2.out, /DB 는 그대로 뒀어요/);
  untouched(w2);
  assert.ok(!w2.ls(join(w2.base, 'backups')).some((n) => n.startsWith('failed-')));
  assert.ok(!existsSync(join(w2.base, 'data', 'seq-bumped')));
  // 번호를 올리지 못해도 옛 컨테이너는 띄우고, 손으로 할 일을 알림
  const w3 = world({ layout: 'new' });
  const r3 = w3.run({ MOCK_FAIL: 'health,bump', MOCK_TOUCH_DB: '1' });
  assert.notEqual(r3.code, 0);
  assert.match(r3.out, /번호를 올리지 못했어요/);
  assert.equal(w3.container(NAME).running, true);
  assert.equal(w3.container(NAME).image, 'sha256:old');
});

test('켤 때의 정리 확인: 배포 전에 정리·전환 대상 수를 알리고, 정리가 꺼져 있는데 지운 방이 늘었거나 켜져 있는데 대상 수보다 많이 지웠으면 되돌림', opts, () => {
  const live = (w) => assert.deepEqual(w.container(NAME), { image: 'sha256:old', running: true, data: join(w.base, 'data') });
  // 정리 켜짐(기본): 늘어난 수가 배포 전 대상 수와 같으면 통과. 대상 수·전환 대상 수를 알림(방 번호·제목 없음)
  const w = world({ layout: 'new' });
  const r = w.run({ MOCK_PURGE_BEFORE: '2 15 3 4', MOCK_PURGE_AFTER: '0 0 0 6' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /켤 때의 정리 대상\(구성원이 없는 보관되지 않은 방\): 방 2개·글 15개/);
  assert.match(r.out, /초대 전용으로 전환할 옛 공개 방: 3개/);
  assert.match(r.out, /새 서버가 켜지며 지운 방: 2개 \(정리 켜짐, 배포 전 대상 2개\)/);
  // 세는 것은 읽기 전용 일회용 컨테이너(멈추기 전)와 새 컨테이너 안(띄운 뒤)
  assert.ok(r.calls.some((c) => c.startsWith('run --rm --read-only') && c.includes('/*purge*/')));
  assert.ok(at(r.calls, '/*purge*/') < at(r.calls, `stop -t 10 ${NAME}`));
  assert.ok(at(r.calls, `exec ${NAME} node --no-warnings -e /*purge*/`) > at(r.calls, `start ${NAME}`));
  // 켜짐인데 덜 지웠거나(일부 방 실패) 하나도 안 지웠어도 통과
  for (const after of ['1 9 0 5', '2 15 0 4']) {
    const ok = world({ layout: 'new' });
    const out = ok.run({ MOCK_PURGE_BEFORE: '2 15 3 4', MOCK_PURGE_AFTER: after });
    assert.equal(out.code, 0, out.out);
  }
  // 켜짐인데 대상 수보다 많이 지웠으면 되돌림(옛 컨테이너가 다시 돎)
  const w2 = world({ layout: 'new' });
  const r2 = w2.run({ MOCK_PURGE_BEFORE: '2 15 3 4', MOCK_PURGE_AFTER: '0 0 0 7' });
  assert.notEqual(r2.code, 0);
  assert.match(r2.out, /지운 방 수\(3개\)가 배포 전에 센 정리 대상\(2개\)보다 많아요/);
  live(w2);
  assert.equal(w2.db(w2.base), '배포 전 DB 내용');
  // 정리 꺼짐(room.env 에 ROOM_PURGE_EMPTY=0): 지운 방 수가 그대로면 통과, 늘었으면 되돌림
  const off = () => { const x = world({ layout: 'new' }); writeFileSync(join(x.base, 'room.env'), 'ROOM_PURGE_EMPTY=0\n'); return x; };
  const w3 = off();
  const r3 = w3.run({ MOCK_PURGE_BEFORE: '2 15 3 4' });
  assert.equal(r3.code, 0, r3.out);
  assert.match(r3.out, /새 서버가 켜지며 지운 방: 0개 \(정리 꺼짐, 배포 전 대상 2개\)/);
  const w4 = off();
  const r4 = w4.run({ MOCK_PURGE_BEFORE: '2 15 3 4', MOCK_PURGE_AFTER: '0 0 0 6' });
  assert.notEqual(r4.code, 0);
  assert.match(r4.out, /정리가 꺼져 있는데.*지운 방 수가 2개 늘었어요/);
  live(w4);
  // 세지 못하면: 멈추기 전에는 그대로 끝나고(옛 것 그대로), 띄운 뒤에는 되돌림
  const w5 = world({ layout: 'new' });
  const r5 = w5.run({ MOCK_FAIL: 'purge' });
  assert.notEqual(r5.code, 0);
  assert.ok(!r5.calls.some((c) => c.startsWith('stop')));
  const w6 = world({ layout: 'new' });
  assert.notEqual(w6.run({ MOCK_FAIL: 'purge2' }).code, 0);
  live(w6);
});

test('정리·전환 대상 세기(PURGE_JS): 표가 없는 옛 DB 는 모두 0, 정리 켜짐은 ROOM_PURGE_EMPTY=0 일 때만 0 (실제 방으로 세는 시험은 inviteOnly.test.js)', async () => {
  const js = readFileSync(SCRIPT, 'utf8').match(/^PURGE_JS="(.*)"$/m)[1];
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-purge-js-'));
  const file = join(dir, 'rooms.db');
  new DatabaseSync(file).close();
  const run = (ROOM_PURGE_EMPTY) => new Promise((resolve, reject) => execFile(process.execPath, ['--no-warnings', '-e', js], { env: { ...process.env, ROOM_DB: file, ROOM_PURGE_EMPTY } }, (e, stdout) => (e ? reject(e) : resolve(stdout.trim()))));
  try {
    assert.deepEqual([await run(''), await run('1'), await run('0')], ['0 0 0 0 1', '0 0 0 0 1', '0 0 0 0 0']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('되돌린 뒤 번호 올리기(BUMP_JS): 실제 SQLite DB 에서 글·방·공간 번호가 올라가 새 줄이 그 뒤 번호를 받음', async () => {
  const js = readFileSync(SCRIPT, 'utf8').match(/^BUMP_JS="(.*)"$/m)[1].replace('$SEQ_BUMP', '1000000');
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-bump-'));
  const file = join(dir, 'rooms.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, x TEXT); CREATE TABLE rooms (id INTEGER PRIMARY KEY AUTOINCREMENT, x TEXT);');
  db.exec("INSERT INTO messages (x) VALUES ('a'), ('b'); INSERT INTO rooms (x) VALUES ('r');");
  db.close();
  const out = await new Promise((resolve, reject) => execFile(process.execPath, ['--no-warnings', '-e', js], { env: { ...process.env, ROOM_DB: file } }, (e, stdout) => (e ? reject(e) : resolve(stdout))));
  assert.equal(out.trim(), '2');
  const again = new DatabaseSync(file);
  assert.equal(Number(again.prepare("INSERT INTO messages (x) VALUES ('c')").run().lastInsertRowid), 1000003);
  assert.equal(Number(again.prepare("INSERT INTO rooms (x) VALUES ('s')").run().lastInsertRowid), 1000002);
  again.close();
  rmSync(dir, { recursive: true, force: true });
});

const healthScript = () => readFileSync(SCRIPT, 'utf8').match(/^HEALTH_JS="\$\(cat <<'JS'\n([\s\S]+?)\nJS$/m)[1];

test('새 서버 상태 확인(HEALTH_JS): healthy:true 일 때만 정상(ok 만으로는 정상이 아님)', async () => {
  const js = healthScript();
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const check = () => new Promise((resolve) => execFile(process.execPath, ['--no-warnings', '-e', js], { env: { ...process.env, PORT: String(srv.server.address().port), ROOM_TLS_CERT: '' } }, (e) => resolve(e ? e.code : 0)));
  assert.equal(await check(), 0);
  srv.db.exec("INSERT OR IGNORE INTO health_probe (id, at) VALUES (1, 'x'); CREATE TRIGGER fail_probe BEFORE UPDATE ON health_probe BEGIN SELECT RAISE(ABORT, 'probe'); END;");
  assert.equal(await check(), 1);
  await srv.close();
});

test('새 서버 상태 확인이 HTTP 응답 도중 멈추면 정해진 시간 안에 실패로 돌아온다', async (t) => {
  const js = healthScript();
  let requested = false;
  const server = createServer((request, response) => {
    requested = request.url === '/api/health';
    response.write('{"healthy":true');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const result = await new Promise((resolve) => execFile(process.execPath, ['--no-warnings', '-e', js, '300'], {
    timeout: 3000,
    env: { ...process.env, PORT: String(server.address().port), ROOM_TLS_CERT: '' },
  }, (error) => resolve({ code: error?.code ?? 0, signal: error?.signal ?? null })));
  assert.equal(requested, true);
  assert.deepEqual(result, { code: 1, signal: null });
});

test('로그 파일은 최근 10개만 남김', opts, () => {
  const w = world({ layout: 'new' });
  const dir = join(w.base, 'data', 'logs');
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= 12; i += 1) writeFileSync(join(dir, `20250101-0000${String(i).padStart(2, '0')}-old.log`), 'x');
  writeFileSync(join(dir, 'note.txt'), '로그가 아닌 파일은 그대로');
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  const left = w.ls(dir);
  assert.equal(left.filter((n) => n.endsWith('.log')).length, 10);
  assert.ok(left.includes('note.txt'));
  assert.ok(!left.includes('20250101-000001-old.log') && !left.includes('20250101-000003-old.log'));
  assert.ok(left.some((n) => !n.startsWith('2025') && n.endsWith('-old.log')), '이번 배포의 로그는 남음');
});

test('멈추기 전의 확인에서 실패하면: 옛 컨테이너·폴더를 건드리지 않고 끝남(이미지·설정·옵션·수 세기·사본)', opts, () => {
  for (const MOCK_FAIL of ['build', 'check', 'create', 'count', 'snapshot']) {
    const w = world({ layout: 'new' });
    const r = w.run({ MOCK_FAIL });
    assert.notEqual(r.code, 0, MOCK_FAIL);
    assert.ok(!r.calls.some((c) => c.startsWith('stop') || c.startsWith('rename')), `${MOCK_FAIL}: 멈추지 않음`);
    untouched(w);
    assert.deepEqual(w.containers(), [NAME], `${MOCK_FAIL}: 만들다 만 컨테이너를 남기지 않음`);
    assert.match(r.out, /옛 컨테이너는 멈추지 않았고 서비스는 그대로예요/);
  }
  // 컨테이너는 있는데 DB 파일이 어디에도 안 보이면 멈춤
  const w = world({ layout: 'new' });
  rmSync(join(w.base, 'data', 'rooms.db'));
  const r = w.run();
  assert.notEqual(r.code, 0);
  assert.match(r.out, /rooms\.db 가 안 보여요/);
  assert.ok(!r.calls.some((c) => c.startsWith('stop') || c.startsWith('build')));
  // 인증서 폴더의 소유자가 컨테이너 계정이 아니면 멈춤
  const w3 = world({ layout: 'new', extras: true });
  const r3 = w3.run({ MOCK_TLS_OWNER: 'other' });
  assert.notEqual(r3.code, 0);
  assert.match(r3.out, /인증서·키 소유자가 uid 1000 이 아니라/);
  assert.ok(!r3.calls.some((c) => c.startsWith('stop')));
  // 지난 배포가 남긴 컨테이너(-old)가 있으면 멈춤
  for (const left of [`${NAME}-old`]) {
    const w2 = world({ layout: 'new' });
    mkdirSync(join(w2.state, 'containers', left));
    const r2 = w2.run();
    assert.notEqual(r2.code, 0);
    assert.match(r2.out, new RegExp(`docker rm ${left}`));
    assert.ok(!r2.calls.some((c) => c.startsWith('stop')));
  }
});

test('실패하면: 옛 컨테이너를 다시 띄우고 DB 를 정함', opts, () => {
  // 띄우기 실패 → DB 그대로
  const w = world({ layout: 'new' });
  const r = w.run({ MOCK_FAIL: 'start' });
  assert.notEqual(r.code, 0);
  assert.deepEqual(w.container(NAME), { image: 'sha256:old', running: true, data: join(w.base, 'data') });
  assert.deepEqual(w.containers(), [NAME]);
  assert.match(r.out, /DB 는 그대로 뒀어요/);
  assert.match(r.out, /직접 확인할 명령/);
  // 상태 확인 실패 + 새 서버가 DB 를 바꿈 → 사본으로
  const w2 = world({ layout: 'new' });
  const r2 = w2.run({ MOCK_FAIL: 'health', MOCK_TOUCH_DB: '1' });
  assert.notEqual(r2.code, 0);
  assert.equal(w2.db(w2.base), '배포 전 DB 내용');
  assert.deepEqual(w2.container(NAME), { image: 'sha256:old', running: true, data: join(w2.base, 'data') });
  // 멈추다 실패 → 다시 띄우고 DB 는 건드리지 않음
  const w3 = world({ layout: 'new' });
  assert.notEqual(w3.run({ MOCK_FAIL: 'stop' }).code, 0);
  assert.deepEqual(w3.container(NAME), { image: 'sha256:old', running: true, data: join(w3.base, 'data') });
  assert.ok(!w3.ls(join(w3.base, 'backups')).some((n) => n.startsWith('failed-')));
});

test('Docker 로그 방식이 --log-opt 을 받지 않으면: 그 옵션을 빼고 띄움', opts, () => {
  const w = world({ layout: 'new' });
  const r = w.run({ MOCK_LOG_DRIVER: 'journald' });
  assert.equal(r.code, 0, r.out);
  assert.ok(r.calls.filter((c) => c.startsWith('create')).every((c) => !c.includes('--log-opt')));
  assert.match(r.out, /로그 크기 옵션\(--log-opt\)은 빼고/);
});

// Run the unmodified deployment and updater verification code in a fixture checkout with a fresh signing key.
function signedMacRelease(w) {
  const stage = join(w.root, 'checkout', 'server');
  const downloads = join(stage, 'downloads'), electron = join(stage, '..', 'app', 'electron');
  mkdirSync(downloads, { recursive: true });
  mkdirSync(join(stage, 'scripts'));
  mkdirSync(electron, { recursive: true });
  writeFileSync(join(stage, 'deploy.sh'), readFileSync(SCRIPT));
  writeFileSync(join(stage, 'scripts', 'stage-signed-mac.mjs'), readFileSync(new URL('../scripts/stage-signed-mac.mjs', import.meta.url)));
  writeFileSync(join(electron, 'update.mjs'), readFileSync(new URL('../../app/electron/update.mjs', import.meta.url)));
  writeFileSync(join(electron, 'localError.mjs'), readFileSync(new URL('../../app/electron/localError.mjs', import.meta.url)));
  // update.mjs 가 쓰는 번역 모음과 그 도우미(app/core)도 같은 자리에 둠(실제 체크아웃에는 이미 있음)
  cpSync(new URL('../../app/core', import.meta.url), join(stage, '..', 'app', 'core'), { recursive: true });
  const keys = generateKeyPairSync('ed25519');
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  writeFileSync(join(electron, 'releaseKey.mjs'), `export const RELEASE_PUBLIC_KEYS = [${JSON.stringify(publicKey)}];`);
  const file = 'ohabout-0.4.0-arm64.zip', bytes = Buffer.from('new-zip');
  writeFileSync(join(downloads, file), bytes);
  const metadata = { version: '0.4.0', file, arch: 'arm64', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  function writeSigned(fields = {}, signer = keys.privateKey) {
    const json = JSON.stringify({ ...metadata, ...fields }) + '\n';
    writeFileSync(join(downloads, 'version.json'), json);
    writeFileSync(join(downloads, 'version.json.sig'), sign(null, Buffer.from(json), signer).toString('base64'));
  }
  writeSigned();
  const run = (env = {}) => spawnSync('bash', [join(stage, 'deploy.sh'), 'app'], {
    encoding: 'utf8', env: { ...process.env, PATH: `${join(w.root, 'bin')}:${process.env.PATH}`, HOME: w.root,
      ROOM_SSH: join(w.root, 'bin', 'fake-ssh'), ROOM_BASE: w.base, ROOM_HOST: 'deploy@room.test', ROOM_URL: 'https://room.test',
      MOCK_STATE: w.state, ...env },
  });
  return { downloads, file, bytes, writeSigned, run };
}

test('Mac 배포는 서명·파일명·용량·해시가 맞는 동일 사본만 게시한다', opts, () => {
  const w = world({ layout: 'new' });
  const { downloads, file, bytes, writeSigned, run } = signedMacRelease(w);
  const target = join(w.base, 'downloads'), names = [file, 'version.json', 'version.json.sig'];
  for (const name of ['oldapp-0.3.9-arm64.zip', 'previous-0.3.8-arm64.zip', 'ohabout-0.3.9-arm64.zip']) writeFileSync(join(target, name), 'old');
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(w.ls(target), names);
  const baseline = names.map(name => readFileSync(join(target, name)));
  const invalid = [
    () => rmSync(join(downloads, 'version.json.sig')),
    () => writeFileSync(join(downloads, 'version.json.sig'), 'not-a-signature'),
    () => writeSigned({}, generateKeyPairSync('ed25519').privateKey),
    () => writeFileSync(join(downloads, 'version.json'), '{}'),
    () => writeSigned({ file: 'Other-0.4.0-arm64.zip' }),
    () => writeSigned({ file: 'ohabout-0.4.1-arm64.zip' }),
    () => writeSigned({ arch: 'x64' }),
    () => writeSigned({ size: bytes.length + 1 }),
    () => writeFileSync(join(downloads, file), Buffer.alloc(bytes.length, 42)),
  ];
  for (const corrupt of invalid) {
    writeFileSync(join(downloads, file), bytes);
    writeSigned();
    corrupt();
    const bad = run({ ROOM_SSH: '/bin/false' });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /서명된 Mac 배포물을 확인하지 못했습니다/);
    assert.deepEqual(names.map(name => readFileSync(join(target, name))), baseline);
  }
  writeFileSync(join(downloads, file), bytes);
  writeSigned();
  const empty = world({ layout: 'none' });
  const early = run({ ROOM_BASE: empty.base, MOCK_STATE: empty.state });
  assert.notEqual(early.status, 0, '서버 폴더가 없으면 앱 파일만 먼저 올리지 않음(옛 폴더 옮기기를 막지 않게)');
  assert.match(early.stderr, /서버 폴더.*가 아직 없어요/);
  assert.equal(existsSync(empty.base), false);
  mkdirSync(empty.base);
  const first = run({ ROOM_BASE: empty.base, MOCK_STATE: empty.state });
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(empty.ls(join(empty.base, 'downloads')), names);
});

test('배포할 소스를 묶거나 풀지 못하면 까닭을 보이고, 서버를 건드리지 않고 끝남', opts, (t) => {
  const real = ['/usr/bin/tar', '/bin/tar'].find((p) => existsSync(p));
  for (const [flag, why] of [['czf', '묶다가 막힘'], ['xzf', '풀다가 막힘']]) {
    const w = world({ layout: 'new' });
    t.after(() => rmSync(w.root, { recursive: true, force: true }));
    writeFileSync(join(w.root, 'bin', 'tar'), `#!/bin/bash\n[ "$1" = ${flag} ] || exec ${real} "$@"\n[ "$1" = czf ] || cat >/dev/null\necho '${why}' >&2\nexit 1\n`, { mode: 0o755 });
    const r = w.run();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(why));
    assert.match(r.out, /소스를 서버로 보내지 못했어요/);
    assert.deepEqual(r.calls, []);
    untouched(w);
    assert.deepEqual(w.ls(w.base).filter((n) => n.startsWith('.deploy-input')), [], '올리던 폴더를 치움');
  }
});

test('받는 tar 가 끝 표시를 보고 먼저 끝나도, 보내는 쪽이 뒤에 채우는 0을 마저 받아 배포가 이어짐', opts, (t) => {
  const real = ['/usr/bin/tar', '/bin/tar'].find((p) => existsSync(p));
  const w = world({ layout: 'new' });
  t.after(() => rmSync(w.root, { recursive: true, force: true }));
  writeFileSync(join(w.root, 'bin', 'tar'), `#!/bin/bash\n[ "$1" = czf ] || exec ${real} "$@"\n${real} "$@" || exit 1\n/bin/sleep 1\nexec head -c 512 /dev/zero\n`, { mode: 0o755 });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
});

test('같은 초에 두 번 배포해도 이름표가 겹치지 않음: 이전 이미지 태그와 DB 사본이 덮이지 않음', opts, () => {
  // 검토 때의 재현: Linux 에서는 가짜 배포 두 번이 같은 초에 끝나 :prev-<시각> 이 덮였음. 시각을 고정해 늘 같은 초가 되게 함.
  const w = world({ layout: 'new' });
  const fixed = { MOCK_DATE: '20261111-101010' };
  const first = w.run(fixed);
  assert.equal(first.code, 0, first.out);
  const second = w.run({ ...fixed, MOCK_NEW_IMAGE: 'sha256:newer' });
  assert.equal(second.code, 0, second.out);
  const third = w.run({ ...fixed, MOCK_NEW_IMAGE: 'sha256:newest' });
  assert.equal(third.code, 0, third.out);
  assert.equal(w.image(`${IMG}:prev-20261111-101010`), 'sha256:old');
  assert.equal(w.image(`${IMG}:prev-20261111-101010-2`), 'sha256:new');
  assert.equal(w.image(`${IMG}:prev-20261111-101010-3`), 'sha256:newer');
  assert.equal(w.image(`${IMG}:prev`), 'sha256:newer');
  assert.deepEqual(w.ls(join(w.base, 'backups')), ['pre-deploy-20261111-101010', 'pre-deploy-20261111-101010-2', 'pre-deploy-20261111-101010-3']);
  // 실패한 배포의 이름표도 겹치지 않음
  const failed = w.run({ ...fixed, MOCK_NEW_IMAGE: 'sha256:bad', MOCK_FAIL: 'health' });
  assert.notEqual(failed.code, 0);
  assert.equal(w.image(`${IMG}:failed-20261111-101010-4`), 'sha256:bad');
  assert.equal(w.image(`${IMG}:prev-20261111-101010-3`), 'sha256:newer');
});

test('이미지 태그 정리: 실패한 이미지는 최근 3개, 이전 이미지는 최근 5개만 남기고, 확인 단계에서 멈춘 배포는 태그를 남기지 않음', opts, () => {
  const w = world({ layout: 'new' });
  // 멈추기 전에 실패한 배포: 태그가 늘지 않음
  for (const MOCK_FAIL of ['check', 'create', 'count']) assert.notEqual(w.run({ MOCK_FAIL }).code, 0);
  assert.deepEqual(w.images(), [`${IMG}:latest`]);
  // 띄운 뒤 실패한 배포 5번: failed 는 3개만
  for (let i = 1; i <= 5; i += 1) assert.notEqual(w.run({ MOCK_DATE: `20261111-00000${i}`, MOCK_NEW_IMAGE: `sha256:bad${i}`, MOCK_FAIL: 'health' }).code, 0);
  assert.deepEqual(w.images().filter((t) => t.includes(':failed-')), [3, 4, 5].map((i) => `${IMG}:failed-20261111-00000${i}`));
  assert.deepEqual(w.container(NAME), { image: 'sha256:old', running: true, data: join(w.base, 'data') });
  // 성공한 배포 7번: prev 는 5개만
  for (let i = 1; i <= 7; i += 1) assert.equal(w.run({ MOCK_DATE: `20261111-0001${String(i).padStart(2, '0')}`, MOCK_NEW_IMAGE: `sha256:v${i}` }).code, 0);
  assert.equal(w.images().filter((t) => t.includes(':prev-')).length, 5);
  assert.equal(w.image(`${IMG}:prev`), 'sha256:v6');
  assert.equal(w.image(`${IMG}:latest`), 'sha256:v7');
});

test('설정 옮겨 적기: room.env 가 없으면 지금 컨테이너에 넣어 준 환경 변수를 room.env(600)로 한 번 만들어 넘기고, 값은 출력하지 않음', opts, () => {
  const w = world({ layout: 'new', env: ['TRUST_PROXY=1', 'ROOM_FILES_MAX_MB=2048', 'ROOM_SOME_TOKEN=hunter2-secret'] });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  const file = join(w.base, 'room.env');
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(lines.sort(), ['ROOM_FILES_MAX_MB=2048', 'ROOM_SOME_TOKEN=hunter2-secret', 'TRUST_PROXY=1']); // 이미지가 넣는 PATH·NODE_VERSION·PORT 는 뺌
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.match(r.out, /옮겨 적은 설정: ROOM_FILES_MAX_MB ROOM_SOME_TOKEN TRUST_PROXY/); // 이름만
  assert.ok(!r.out.includes('hunter2-secret') && !r.out.includes('2048'), '값은 출력하지 않음');
  // 새 컨테이너에 그대로 넘어감(고정값 -e 는 붙이지 않음)
  const creates = r.calls.filter((c) => c.startsWith('create'));
  assert.ok(creates.every((c) => c.includes('--env-file') && !c.includes(' -e ')));
  for (const v of ['TRUST_PROXY=1', 'ROOM_FILES_MAX_MB=2048', 'ROOM_SOME_TOKEN=hunter2-secret']) assert.ok(w.env(NAME).includes(v), v);
  // 다음 배포부터는 room.env 가 기준(다시 만들지 않음)
  const before = readFileSync(file, 'utf8');
  const again = w.run({ MOCK_NEW_IMAGE: 'sha256:newer' });
  assert.equal(again.code, 0, again.out);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.ok(!again.out.includes('설정 파일을 만들었어요'));
});

test('설정: room.env 가 이미 있으면 그 파일이 기준. 컨테이너에만 있는 설정은 이름을 알리고, 고정 기본값은 덧붙이지 않음', opts, () => {
  const w = world({ layout: 'new', extras: true, env: ['TRUST_PROXY=1'] }); // room.env 에는 PUBLIC_URL 만 있음
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /room\.env 에는 없는 설정이 있어요\(이번 배포부터 빠져요\): TRUST_PROXY/);
  assert.ok(w.env(NAME).includes('PUBLIC_URL=https://room.example.com'));
  assert.ok(!w.env(NAME).includes('TRUST_PROXY=1'));
  assert.ok(!w.env(NAME).some((e) => e.startsWith('ALLOWED_DOMAIN')), '회사 기본값을 넣지 않음');
  assert.equal(readFileSync(join(w.base, 'room.env'), 'utf8'), 'PUBLIC_URL=https://room.example.com\n'); // 운영자가 만든 파일은 고치지 않음
});

test('앱 파일을 올린 뒤의 확인: 새 앱처럼(X-Room-Proto: 2) 물어, 올린 버전과 다르면 실패로 알림', opts, () => {
  const w = world({ layout: 'new' });
  const { run } = signedMacRelease(w);
  const app = (env = {}) => {
    writeFileSync(join(w.state, 'log'), '');
    const r = run(env);
    return { code: r.status, out: `${r.stdout}${r.stderr}`, log: readFileSync(join(w.state, 'log'), 'utf8') };
  };
  const ok = app();
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.log, /curl .*-H X-Room-Proto: 2 .*\/api\/health/);
  assert.match(ok.out, /올렸어요\. 방 서버가 앱 버전 0\.4\.0 을 알리고 있어요/);
  assert.ok(!ok.out.includes('"appVersion":null'));
  // 서버가 다른 버전(또는 없음)을 알리면 실패
  for (const MOCK_HEALTH of ['{"ok":true,"appVersion":null}', '{"ok":true,"appVersion":"0.3.9"}']) {
    const bad = app({ MOCK_HEALTH });
    assert.notEqual(bad.code, 0, MOCK_HEALTH);
    assert.match(bad.out, /실패: 방 서버가 알리는 앱 버전\((없음|0\.3\.9)\)이 올린 버전\(0\.4\.0\)과 달라요/);
  }
});

test('폰 알림 키 폴더(push): 있으면 설정 확인과 새 컨테이너에 읽기 전용으로 붙이고, 없으면 건너뜀. 소유자가 컨테이너 계정이 아니면 멈춤', opts, () => {
  const w = world({ layout: 'new', extras: true });
  mkdirSync(join(w.base, 'push'));
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  const mount = `${join(w.base, 'push')}:/push:ro`;
  assert.ok(r.calls.find((c) => c.includes('src/server.js --check')).includes(mount), '설정 확인(--check)에서도 키 파일을 읽음');
  assert.ok(r.calls.find((c) => c.startsWith('create')).includes(mount));
  // 폴더가 없으면 붙이지 않음
  const none = world({ layout: 'new', extras: true });
  const r2 = none.run();
  assert.equal(r2.code, 0, r2.out);
  assert.ok(!r2.calls.some((c) => c.includes(':/push')));
  // 소유자가 uid 1000 이 아니면 멈추고 아무것도 바꾸지 않음
  const bad = world({ layout: 'new' });
  mkdirSync(join(bad.base, 'push'));
  const r3 = bad.run({ MOCK_TLS_OWNER: 'other' });
  assert.notEqual(r3.code, 0);
  assert.match(r3.out, /폰 알림 키 소유자가 uid 1000 이 아니라/);
  assert.ok(!r3.calls.some((c) => c.startsWith('stop')));
});
