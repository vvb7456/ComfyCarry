import { getCurrentScope, onScopeDispose, ref } from 'vue'
import { copyTextToClipboard } from '@/utils/clipboard'

export function useCopyFeedback<K extends string = string>(durationMs = 1500) {
  const copiedKey = ref<K | null>(null)
  let resetTimer: ReturnType<typeof setTimeout> | null = null

  function clearTimer() {
    if (resetTimer !== null) {
      clearTimeout(resetTimer)
      resetTimer = null
    }
  }

  async function copy(key: K, text: string): Promise<boolean> {
    if (!text) return false
    const ok = await copyTextToClipboard(text)
    if (!ok) return false
    copiedKey.value = key
    clearTimer()
    resetTimer = setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
      resetTimer = null
    }, durationMs)
    return true
  }

  function reset() {
    clearTimer()
    copiedKey.value = null
  }

  if (getCurrentScope()) {
    onScopeDispose(clearTimer)
  }

  return {
    copiedKey,
    copy,
    reset,
  }
}
