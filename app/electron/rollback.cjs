// 업데이트 되돌리기(boot.cjs 가 씀, 시험: test/updateRollback.test.mjs). Electron 을 쓰지 않는 순수 모듈입니다.
// 업데이트는 옛 앱을 <앱>.old 로 남겨 둡니다(update.mjs 의 SWAP_SCRIPT). 새 앱이 켜지지 않으면(메인 모듈을 불러오지 못함)
// 사람에게 물은 뒤 이 스크립트로 새 앱을 <앱>.failed 로 치우고 .old 를 제자리에 돌려놓은 뒤 엽니다. 실패하면 새 앱을 그대로 둡니다.
// 경로는 스크립트 글에 끼워 넣지 않고 인자($1 지금 앱의 프로세스 번호, $2 앱 경로)로만 넘깁니다. 지금 앱이 끝나기를 60초까지만 기다립니다.
const ROLLBACK_SCRIPT = [
  'pid="$1"; bundle="$2"',
  'n=0; while kill -0 "$pid" 2>/dev/null; do ((n+=1)); if [ "$n" -ge 200 ]; then exit 1; fi; sleep 0.3; done',
  '[ -d "$bundle.old" ] || exit 1',
  'rm -rf -- "$bundle.failed"',
  'if mv -- "$bundle" "$bundle.failed" && mv -- "$bundle.old" "$bundle"; then open -- "$bundle"; else [ -d "$bundle.failed" ] && [ ! -e "$bundle" ] && mv -- "$bundle.failed" "$bundle"; exit 1; fi',
].join('\n');

const rollbackArgs = ({ pid, bundle }) => ['-c', ROLLBACK_SCRIPT, 'ohabout-rollback', String(Number(pid)), String(bundle)];

module.exports = { ROLLBACK_SCRIPT, rollbackArgs };
