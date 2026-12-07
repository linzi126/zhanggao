import { MAX_AVATAR_CHARS } from './domain'

/** 居中裁成正方形，缩到 128×128，优先 WebP（不支持时 JPEG），逐步降低质量直到不超过上限。原图不保存。 */
export async function makeAvatar(file: File, size = 128): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件')
  if (file.size > 30 * 1024 * 1024) throw new Error('图片过大，请选择30MB以内的照片')
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file) } catch { throw new Error('无法读取这张图片，请换一张试试') }
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持图片处理')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size)
  bitmap.close()
  for (const quality of [0.85, 0.7, 0.55, 0.4]) {
    let url = canvas.toDataURL('image/webp', quality)
    if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', quality)
    if (url.length <= MAX_AVATAR_CHARS) return url
  }
  throw new Error('头像压缩后仍然过大，请换一张图片')
}
