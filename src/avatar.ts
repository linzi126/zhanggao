import { MAX_AVATAR_CHARS } from './domain'

/** 头像存 256×256（大头像显示也清晰），优先 WebP（不支持时 JPEG），逐步降低质量直到不超过上限。原图不保存。 */
export const AVATAR_SIZE = 256
export type Decoded = ImageBitmap | HTMLImageElement
export const sizeOf = (img: Decoded) => 'naturalWidth' in img ? { w: img.naturalWidth, h: img.naturalHeight } : { w: img.width, h: img.height }

/** 读取相册照片（检查格式/大小并解码） */
export async function loadPhoto(file: File): Promise<Decoded> {
  // 部分安卓相册返回的文件没有 type，按扩展名判断
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name)) throw new Error('请选择图片文件')
  if (file.size > 30 * 1024 * 1024) throw new Error('图片过大，请选择30MB以内的照片')
  return decode(file)
}

/** 默认裁剪：取正方形；竖拍照片偏上取（脸通常在上半部分） */
export function defaultCrop(img: Decoded) {
  const { w, h } = sizeOf(img), side = Math.min(w, h)
  return { x: (w - side) / 2, y: h > w ? (h - side) * 0.2 : (h - side) / 2, side }
}

/** 把原图的一个正方形区域缩成头像 data URL */
export function renderAvatar(img: Decoded, crop: { x: number; y: number; side: number }, size = AVATAR_SIZE): string {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持图片处理')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, crop.x, crop.y, crop.side, crop.side, 0, 0, size, size)
  for (const quality of [0.85, 0.75, 0.6, 0.45, 0.3]) {
    let url = canvas.toDataURL('image/webp', quality)
    if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', quality)
    if (url.length <= MAX_AVATAR_CHARS) return url
  }
  if (size > 128) return renderAvatar(img, crop, 128)
  throw new Error('头像压缩后仍然过大，请换一张图片')
}

/** 一步完成：读取并按默认位置裁剪 */
export async function makeAvatar(file: File, size = AVATAR_SIZE): Promise<string> {
  const img = await loadPhoto(file)
  try { return renderAvatar(img, defaultCrop(img), size) } finally { if ('close' in img) img.close() }
}

/** 先用 createImageBitmap 解码（自动按 EXIF 方向摆正）；手机上超大照片或个别格式失败时，改用 <img> 解码再试一次 */
async function decode(file: File): Promise<Decoded> {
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
