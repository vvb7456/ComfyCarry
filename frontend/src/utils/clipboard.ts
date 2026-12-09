// `navigator.clipboard.writeText` 仅在安全上下文（HTTPS/localhost）可用；
// 局域网纯 HTTP 访问时 Promise 会 reject，统一降级到 execCommand('copy')。
async function tryNativeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 降级到 execCommand('copy')
  }
  return false
}

function tryLegacyExecCommand(text: string): boolean {
  let ta: HTMLTextAreaElement | null = null
  try {
    ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '0'
    ta.style.left = '0'
    ta.style.width = '1px'
    ta.style.height = '1px'
    ta.style.opacity = '0'
    ta.style.pointerEvents = 'none'
    document.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    ta?.remove()
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false
  return (await tryNativeClipboard(text)) || tryLegacyExecCommand(text)
}
