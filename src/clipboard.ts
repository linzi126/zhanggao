/**
 * 复制文字到剪贴板。手机浏览器（含微信内置浏览器、旧版 iOS Safari）对剪贴板接口支持不一，
 * 先用同步的 execCommand（必须在点击事件内同步执行才有效），不行再用 navigator.clipboard。
 * 返回是否复制成功；失败时调用方应把文字直接显示出来，让用户长按复制或用系统分享。
 */
export async function copyText(text: string): Promise<boolean> {
  if (legacyCopy(text)) return true
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

function legacyCopy(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px'
  document.body.appendChild(area)
  const active = document.activeElement as HTMLElement | null
  try {
    area.select(); area.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch { return false } finally { area.remove(); active?.focus?.({ preventScroll: true }) }
}
