// 그림 하나를 긴 변 edge 로 줄여 data 주소로(화면은 blob 주소를 그림으로 쓰지 못해요). 일꾼과, 일꾼을 쓸 수 없을 때의 화면이 함께 써요.
export async function shrinkHere({ bytes, mime, edge }) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime })); // 사진에 적힌 방향대로 세워져요
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob(mime === 'image/png' ? { type: mime } : { type: 'image/jpeg', quality: 0.85 });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
