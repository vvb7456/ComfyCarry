import { useToast } from '@/composables/useToast'
import { useI18n } from 'vue-i18n'
import { copyTextToClipboard } from '@/utils/clipboard'

export interface CopyOptions {
  silent?: boolean
  successMessage?: string
  failureMessage?: string
}

export function useClipboard() {
  const { toast } = useToast()
  const { t } = useI18n({ useScope: 'global' })

  async function copy(text: string, options: CopyOptions = {}): Promise<boolean> {
    if (!text) {
      if (!options.silent) {
        toast(t('common.clipboard_empty'), 'warning')
      }
      return false
    }
    const ok = await copyTextToClipboard(text)
    if (!options.silent) {
      toast(
        ok ? (options.successMessage ?? t('common.clipboard_copied')) : (options.failureMessage ?? t('common.clipboard_failed')),
        ok ? 'success' : 'error',
      )
    }
    return ok
  }

  return { copy }
}
