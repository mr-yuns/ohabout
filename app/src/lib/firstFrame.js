// 고른 동영상 파일의 첫 장면을 화면에서 바로 그려요(큰 동영상은 메인에 다 넘기기까지 몇 초가 걸려서). 파일은 필요한 만큼만 읽혀요.
// 이 Mac 의 화면이 풀 수 없는 형식이거나 오래 걸리면 null 이고, 그때는 메인이 만든 것(videoFit.js 의 사건)을 기다려요.
const EDGE = 360;
const WAIT = 5000;
/** → JPEG(base64) | null */
export async function firstFrame(file) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  let late;
  try {
    Object.assign(video, { muted: true, playsInline: true, preload: 'auto' });
    await new Promise((done, fail) => {
      late = setTimeout(() => fail(new Error('late')), WAIT);
      video.onloadeddata = () => { if (video.seeking) video.onseeked = done; else done(); };
      video.onerror = () => fail(new Error('video'));
      video.src = `${url}#t=0.1`; // 맨 처음이 검은 동영상이 많아 조금 뒤의 장면으로
    });
    const [w, h] = [video.videoWidth, video.videoHeight];
    if (!w || !h) return null;
    const scale = Math.min(1, EDGE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.6).split(',')[1] || null;
  } catch {
    return null;
  } finally {
    clearTimeout(late);
    video.removeAttribute('src');
    video.load?.();
    URL.revokeObjectURL(url);
  }
}
