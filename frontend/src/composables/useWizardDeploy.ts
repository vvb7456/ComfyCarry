import { ref, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useWizardState } from './useWizardState'
import { useToast } from './useToast'
import { apiErrorText } from '@/utils/apiError'
import { errorMessage } from '@/utils/errorMessage'
import type { DeployStep, DeployStatus, DeploySSEEvent } from '@/types/wizard'
import type { LogLine } from './useLogStream'

const SSE_RECONNECT_DELAY = 3000

// Shared singleton state for the wizard deploy flow.
// StepConfirm starts the deploy, while WizardDeployView renders it.
// These must observe the same SSE/timer state instead of creating separate refs.
const steps = ref<DeployStep[]>([])
const logLines = ref<LogLine[]>([])
const status = ref<DeployStatus>('idle')
const elapsed = ref('')
const errorMsg = ref('')

let _evtSource: EventSource | null = null
let _elapsedTimer: ReturnType<typeof setInterval> | null = null
let _reconnectTimer: ReturnType<typeof setTimeout> | null = null
let _deployStartTime = 0
let _sseCompleted = false

export function useWizardDeploy() {
  const { t } = useI18n({ useScope: 'global' })
  const { toast } = useToast()
  const { config, deployState, importedConfig } = useWizardState()

  function startElapsedTimer() {
    stopElapsedTimer()
    _deployStartTime = Date.now()
    elapsed.value = t('wizard.deploy.elapsed_initial')
    _elapsedTimer = setInterval(() => {
      const totalSec = Math.floor((Date.now() - _deployStartTime) / 1000)
      const min = Math.floor(totalSec / 60)
      const sec = totalSec % 60
      elapsed.value = min > 0
        ? t('wizard.deploy.elapsed', { time: t('wizard.deploy.elapsed_format', { min, sec }) })
        : t('wizard.deploy.elapsed', { time: t('wizard.deploy.elapsed_sec', { sec }) })
    }, 1000)
  }

  function stopElapsedTimer() {
    if (_elapsedTimer) {
      clearInterval(_elapsedTimer)
      _elapsedTimer = null
    }
  }

  function connectSSE() {
    _sseCompleted = false
    closeSSE()

    // Clear content on reconnect to avoid duplicates (backend replays all)
    steps.value = []
    logLines.value = []

    const evtSource = new EventSource('/api/setup/logs/stream')
    _evtSource = evtSource

    evtSource.onmessage = (event) => {
      let data: DeploySSEEvent
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }

      if (data.type === 'step') {
        const prev = steps.value.find(s => s.status === 'active')
        if (prev) prev.status = 'done'

        steps.value.push({ name: data.name, status: 'active' })
        return
      }

      if (data.type === 'done') {
        _sseCompleted = true
        closeSSE()
        stopElapsedTimer()

        const lastActive = steps.value.find(s => s.status === 'active')
        if (lastActive) {
          lastActive.status = data.ok ? 'done' : 'error'
        }

        if (data.ok) {
          status.value = 'success'
          deployState.value = 'done'

          logLines.value.push({
            text: `${t('wizard.deploy.done_msg')}`,
            className: 'log-info',
          })

        } else {
          status.value = 'error'
          deployState.value = 'error'
          errorMsg.value = data.msg || t('wizard.deploy.failed')

          logLines.value.push({
            text: data.msg || t('wizard.deploy.failed'),
            className: 'log-error',
          })
        }
        return
      }

      if (data.type === 'log') {
        const prefix = data.time ? `${data.time}  ` : ''
        const levelClass = data.level === 'error' ? 'log-error'
          : data.level === 'warn' ? 'log-warn'
            : data.level === 'success' ? 'log-success'
              : data.level === 'output' ? ''
                : ''
        logLines.value.push({
          text: `${prefix}${data.msg}`,
          className: levelClass || undefined,
        })
      }
    }

    evtSource.onerror = () => {
      evtSource.close()
      if (!_sseCompleted) {
        _reconnectTimer = setTimeout(() => connectSSE(), SSE_RECONNECT_DELAY)
      }
    }
  }

  function closeSSE() {
    if (_reconnectTimer) {
      clearTimeout(_reconnectTimer)
      _reconnectTimer = null
    }
    if (_evtSource) {
      _evtSource.close()
      _evtSource = null
    }
  }

  async function startDeploy(retryOnly = false): Promise<{ ok: boolean; error?: string }> {
    // Apply imported config to backend at deploy time (deferred from file upload)
    const isImportedMode = !retryOnly && Boolean(importedConfig.value)
    if (isImportedMode) {
      try {
        const res = await fetch('/api/settings/import-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(importedConfig.value),
        })
        const d = await res.json()
        if (!d.ok) {
          return { ok: false, error: apiErrorText(d, t('wizard.deploy.start_fail')) }
        }
        if (Array.isArray(d.errors) && d.errors.length > 0) {
          toast(d.errors.join('; '), 'warning')
        }
      } catch (e: unknown) {
        return { ok: false, error: `${t('wizard.deploy.request_fail')} ${errorMessage(e)}` }
      }
    }

    // 导入模式下 agent_config 已由 /api/settings/import-config 权威落盘，省略该字段避免二次覆盖。
    const deployPayload = retryOnly
      ? { mode: 'retry' }
      : isImportedMode
        ? (({ agent_config: _omit, ...rest }) => rest)(config)
        : config

    try {
      const res = await fetch('/api/setup/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(deployPayload),
      })
      const d = await res.json()
      if (!d.ok) {
        return { ok: false, error: apiErrorText(d, t('wizard.deploy.start_fail')) }
      }
    } catch (e: unknown) {
        return { ok: false, error: `${t('wizard.deploy.request_fail')} ${errorMessage(e)}` }
    }

    status.value = 'deploying'
    deployState.value = 'deploying'
    errorMsg.value = ''
    startElapsedTimer()
    connectSSE()
    return { ok: true }
  }

  async function retry(): Promise<{ ok: boolean; error?: string }> {
    // 原计划和凭据留在服务端，刷新后的本地镜像不参与重试。
    return startDeploy(true)
  }

  function resume() {
    status.value = 'deploying'
    startElapsedTimer()
    connectSSE()
  }

  onUnmounted(() => {
    closeSSE()
    stopElapsedTimer()
  })

  return {
    steps,
    logLines,
    status,
    elapsed,
    errorMsg,

    startDeploy,
    retry,
    resume,
  }
}
