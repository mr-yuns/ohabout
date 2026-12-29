// 에이전트 입력칸(작업 대화·새 작업 시트)의 이미지 붙여넣기: 채널 입력칸(Composer.jsx)과 같은 세 길이에요.
//   iOS 앱은 앱이 이미지를 읽어 넘기고(onImagePaste), 웹은 paste 이벤트의 파일, Android 는 이미지만 복사돼 있으면 앱이 클립보드를 읽어요(bridge/imageClipboard.js).
import { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { clipboardImageFiles, nativeImagePaste, onImagePaste, readClipboardImage, setPasteTarget } from '../bridge/imageClipboard.js';
import { errorText, haptic } from './parts.jsx';

/**
 * field: 글 칸의 ref · onImages(files): 붙인 이미지 · onProblem(why): 붙이지 못한 까닭 · owner: 이 칸이 가리키는 작업의 쓰던 글(AiDraft)
 * → 글 칸에 줄 { onPaste, onFocus, onBlur }
 */
export function useImagePaste(field, { onImages, onProblem, owner }) {
  const now = useRef(null);
  now.current = { onImages, onProblem, owner };
  const target = useRef(false);
  const aim = (on) => { target.current = on; setPasteTarget(on); };
  useEffect(() => onImagePaste((file, e) => {
    if (!field.current || document.activeElement !== field.current) return;
    if (file) { haptic('tap'); now.current.onImages([file]); } else if (e) now.current.onProblem(errorText(e));
  }), [field]);
  useEffect(() => () => { now.current = null; if (target.current) setPasteTarget(false); }, []);
  const onPaste = (event) => {
    if (nativeImagePaste()) return; // 글자는 웹 화면이 평소처럼 붙여요
    const images = clipboardImageFiles(event);
    const pasted = event.clipboardData?.getData('text/plain') || '';
    if (images.length) {
      event.preventDefault();
      if (pasted) document.execCommand('insertText', false, pasted); // 글과 이미지가 함께 복사돼 있으면 둘 다
      now.current.onImages(images);
      return;
    }
    if (Capacitor.getPlatform() !== 'android' || !Capacitor.isNativePlatform() || (pasted && !/^content:\/\//.test(pasted.trim()))) return;
    event.preventDefault();
    const mine = now.current.owner;
    const here = () => now.current?.owner === mine; // 읽는 사이 다른 작업·다른 계정이 되었으면 붙이지 않아요
    readClipboardImage().then((image) => { if (here()) now.current.onImages([image]); }, (e) => { if (here() && !pasted) now.current.onProblem(errorText(e)); });
  };
  return { onPaste, onFocus: () => aim(true), onBlur: () => aim(false) };
}
