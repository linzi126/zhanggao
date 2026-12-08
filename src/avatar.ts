import { MAX_AVATAR_CHARS } from './domain'

/** 居中裁成正方形，缩到 128×128，优先 WebP（不支持时 JPEG），逐步降低质量直到不超过上限。原图不保存。 */
export async function makeAvatar(file: File, size = 128): Promise<string> {
  // 部分安卓相册返回的文件没有 type，按扩展名判断
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name)) throw new Error('请选择图片文件')
  if (file.size > 30 * 1024 * 1024) throw new Error('图片过大，请选择30MB以内的照片')
  const bitmap = await decode(file)
  const width = 'naturalWidth' in bitmap ? bitmap.naturalWidth : bitmap.width, height = 'naturalHeight' in bitmap ? bitmap.naturalHeight : bitmap.height
  const side = Math.min(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持图片处理')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size)
  if ('close' in bitmap) bitmap.close()
  for (const quality of [0.85, 0.7, 0.55, 0.4]) {
    let url = canvas.toDataURL('image/webp', quality)
    if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', quality)
    if (url.length <= MAX_AVATAR_CHARS) return url
  }
  throw new Error('头像压缩后仍然过大，请换一张图片')
}

/** 先用 createImageBitmap 解码（自动按 EXIF 方向摆正）；手机上超大照片或个别格式失败时，改用 <img> 解码再试一次 */
async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try { return await withTimeout(createImageBitmap(file, { imageOrientation: 'from-image' })) } catch { /* 改用 <img> */ }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image(); img.decoding = 'async'; img.src = url
    await withTimeout(img.decode())
    if (!img.naturalWidth) throw new Error()
    return img
  } catch { throw new Error('无法读取这张图片（可能是 HEIC 等格式），请在相册里换一张或先截图再选') } finally { setTimeout(() => URL.revokeObjectURL(url), 0) }
}

/** 个别手机解码大照片会一直卡住：20秒没结果就当失败，提示换一张 */
function withTimeout<T>(p: Promise<T>, ms = 20_000): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))])
}
