// 폰에서 열 수 없는 첨부를 OS 공유 시트로 넘기기(C-014, 아이폰·안드로이드 같은 길).
// 공식 플러그인 두 개(@capacitor/filesystem·@capacitor/share)로: 받은 내용을 앱 캐시 폴더의 임시 파일로 쓰고(Directory.Cache, 안드로이드는
// 기존 FileProvider 의 cache-path 로 넘어감) 그 file:// 주소를 공유 시트에 넘겨요. 사람이 단추를 눌렀을 때만 부르고, 넘기는 것은 그 파일 하나예요.
// 임시 파일은 공유 시트가 실패·취소로 끝나면 바로, 다른 앱으로 넘어간 뒤에는 보기 화면을 닫을 때 지워요(안드로이드는 받는 앱이 공유 시트가 끝난 뒤에
// 파일을 읽을 수 있어 바로 지우지 않음). 앱이 중간에 꺼져 남은 것은 다음 공유·앱 시작 때 SHARE_KEEP_MS 가 지난 것만 지우고(받는 앱이 아직 읽는 중일 수 있어
// 최근 것은 남김, 감사 P2-6), 로그아웃하면 모두 지워요(platform.js).
// iOS 데이터 보호 등급: 공식 플러그인(@capacitor/filesystem 8.1.6 의 writeFile 옵션은 path·data·directory·encoding·recursive 뿐)으로는 정할 수 없어
// 앱 기본 등급(잠금 뒤 첫 잠금 해제까지 보호)을 따르고, 캐시 폴더라 iCloud 백업에는 들어가지 않아요.
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const SHARE_DIR = 'share-out';
export const SHARE_KEEP_MS = 10 * 60e3; // 이보다 오래된 임시 폴더만 다음 공유·앱 시작 때 지워요

const defaults = () => ({
  fs: Filesystem,
  share: Share,
  native: (() => { try { return Capacitor.isNativePlatform() && ['ios', 'android'].includes(Capacitor.getPlatform()); } catch { return false; } })(),
  available: (name) => { try { return Capacitor.isPluginAvailable(name); } catch { return false; } },
});

/** 이 폰에서 공유 시트로 파일을 넘길 수 있는지(순수에 가깝게: env 로 바꿔 끼움). 웹 화면·플러그인이 아직 동기화되지 않은 앱은 false. */
export function canShareFiles(env = defaults()) {
  return !!env.native && env.available('Filesystem') && env.available('Share');
}

// 파일 이름: 경로 글자·제어 글자를 빼고 200자까지(받는 앱에 보이는 이름)
export function shareName(name) {
  const clean = String(name || '').replace(/[\u0000-\u001f/\\:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(0, 200);
  return clean || 'attachment';
}

// 바이트 → base64(Filesystem.writeFile 이 받는 모양, 글자 인코딩 없이 쓰면 바이너리로 씀)
export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

const cancelled = (e) => /cancel/i.test(String(e?.message || e?.code || '')) || e?.name === 'AbortError';

/**
 * 남은 임시 폴더 지우기: olderThan(ms)보다 오래된 것만(바뀐 때 mtime 으로 봄), all 이면 모두. 폴더가 없거나 읽지 못하면 조용히 넘어가요.
 */
export async function sweepShared({ all = false, olderThan = SHARE_KEEP_MS, now = Date.now() } = {}, env = defaults()) {
  const { fs } = env;
  if (all) { await fs.rmdir({ path: SHARE_DIR, directory: Directory.Cache, recursive: true }).catch(() => {}); return; }
  let list = [];
  try { list = (await fs.readdir({ path: SHARE_DIR, directory: Directory.Cache }))?.files || []; } catch { return; }
  for (const f of list) {
    const name = typeof f === 'string' ? f : f?.name;
    if (!name || name.includes('/')) continue;
    const at = Number(f?.mtime ?? f?.ctime);
    if (Number.isFinite(at) && at > 0 && now - at < olderThan) continue; // 받는 앱이 아직 읽고 있을 수 있음
    await fs.rmdir({ path: `${SHARE_DIR}/${name}`, directory: Directory.Cache, recursive: true }).catch(() => {});
  }
}

/** 앱 시작(오래된 것만)·로그아웃(모두) 때 부르는 정리. 공유할 수 없는 화면(웹)에서는 아무것도 하지 않아요. */
export function cleanShared({ all = false } = {}, env = defaults()) {
  if (!canShareFiles(env)) return Promise.resolve();
  return sweepShared({ all }, env).catch(() => {});
}

/**
 * 한 파일을 공유 시트로 넘겨요. → { shared: true, cleanup }(cleanup: 보기 화면을 닫을 때 부름) | { shared: false, cancelled }
 * 쓰기·공유가 실패하면 임시 파일을 지우고 오류를 던져요(취소는 오류가 아님).
 */
export async function shareFile({ name, bytes }, env = defaults()) {
  const { fs, share } = env;
  // 지난번에 남은 임시 파일(앱이 꺼졌을 때) 가운데 오래된 것만 먼저 지워요(다른 앱이 아직 읽는 최근 것은 남김)
  await sweepShared({}, env);
  const dir = `${SHARE_DIR}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const remove = () => fs.rmdir({ path: dir, directory: Directory.Cache, recursive: true }).catch(() => {});
  try {
    const { uri } = await fs.writeFile({ path: `${dir}/${shareName(name)}`, data: bytesToBase64(bytes), directory: Directory.Cache, recursive: true });
    await share.share({ title: shareName(name), files: [uri] });
    return { shared: true, cleanup: remove };
  } catch (e) {
    await remove();
    if (cancelled(e)) return { shared: false, cancelled: true };
    throw e;
  }
}
