import { ref, reactive, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  WizardConfig, SetupState, GpuInfo, PrebuiltInfo,
  PluginInfo, SyncTemplate, RemoteTypeDef,
  DetectedImageType, SetupStateEnvVars,
} from '@/types/wizard'
import { resetRcloneState } from './wizardRcloneState'
import { resetWizardAgent } from './useWizardAgent'
import { errorMessage } from '@/utils/errorMessage'
import { normalizeAgentConfig } from '@/utils/agentConfig'
import type { ExportedConfig } from '@/types/config-export'
import { createDefaultAgentConfig, type AgentConfig } from '@/types/agent'

function normalizeImportedAgentConfig(raw: Partial<AgentConfig>): AgentConfig {
  const cloned = JSON.parse(JSON.stringify(raw)) as Partial<AgentConfig>
  return normalizeAgentConfig(cloned)
}

const TOTAL_STEPS = 10

function createDefaultConfig(): WizardConfig {
  return {
    password: '',
    tunnel_mode: '',
    cf_api_token: '',
    cf_domain: '',
    cf_subdomain: '',
    public_tunnel_subdomain: '',
    rclone_config_method: 'skip',
    rclone_config_value: '',
    civitai_token: '',
    plugins: [],
    attention: 'default',
    comfyui_args: '',
    ssh_keys: [],
    wizard_sync_rules: [],
    wizard_remotes: [],
    agent_config: createDefaultAgentConfig(),
  }
}

function resetWizardConfig(target: WizardConfig) {
  delete target._imported_sync_rules
  delete target._imported_sync_rules_count
  delete target._imported_prompt_settings
  delete target._imported_nsfw
  delete target._imported_favorites
  delete target._imported_history
  delete target._rclone_display_method
  delete target.ssh_pw_follow
  resetWizardAgent()
  Object.assign(target, createDefaultConfig())
}

let _initialized = false
const config = reactive<WizardConfig>(createDefaultConfig())
const currentStep = ref(0)
const gpuInfo = ref<GpuInfo | null>(null)
const supportsAcceleratedAttention = computed(() =>
  Number.parseFloat(gpuInfo.value?.cuda_cap ?? '') >= 8.0
  && prebuiltInfo.value?.sa2 !== false,
)
const prebuiltInfo = ref<PrebuiltInfo | null>(null)
const isColab = computed(() => prebuiltInfo.value?.runtime === 'colab')
const detectedImageType = ref<DetectedImageType>('prebuilt')
const pluginData = ref<PluginInfo[]>([])
const envVars = ref<SetupStateEnvVars>({})
const syncTemplates = ref<SyncTemplate[]>([])
const remoteTypeDefs = ref<Record<string, RemoteTypeDef>>({})
const importedConfig = ref<ExportedConfig | null>(null)
const selectedBackupName = ref('')
const activeTunnelMode = ref('')
const initialManaged = typeof window !== 'undefined'
  && typeof (window as Window & { __CC_ENV__?: { managed?: boolean } }).__CC_ENV__?.managed === 'boolean'
  ? Boolean((window as Window & { __CC_ENV__?: { managed?: boolean } }).__CC_ENV__?.managed)
  : false
const managedTunnel = ref(initialManaged)
const activeTunnelUrls = ref<Record<string, string>>({})
const deployState = ref<'idle' | 'deploying' | 'done' | 'error'>('idle')
const initLoading = ref(true)

export function useWizardState() {
  const { t } = useI18n({ useScope: 'global' })

  const isUnsupported = computed(() =>
    detectedImageType.value === 'unsupported' ||
    detectedImageType.value === 'unsupported-gpu' ||
    detectedImageType.value === 'no-gpu',
  )

  const totalSteps = TOTAL_STEPS

  // ── Init (called once from WizardApp root) ─────────────────

  async function init() {
    if (_initialized) return
    initLoading.value = true
    try {
      const res = await fetch('/api/setup/state')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const state: SetupState = await res.json()

      envVars.value = state.env_vars || {}

      const gpu = state.gpu_info
      gpuInfo.value = gpu || null
      prebuiltInfo.value = state.prebuilt_info || null
      detectedImageType.value = (state.detected_image_type || 'prebuilt') as DetectedImageType

      // Mock mode (?mock=xxx) for debugging
      const mockParam = new URLSearchParams(location.search).get('mock')
      if (mockParam) {
        if (mockParam === 'prebuilt') {
          detectedImageType.value = 'prebuilt'
          prebuiltInfo.value = { version: '3.0', torch: '2.9.1+cu130', cuda_toolkit: '13.0', build_date: '2026-02-20T00:00:00Z' }
        } else if (mockParam === 'unsupported') {
          detectedImageType.value = 'unsupported'
          prebuiltInfo.value = null
          gpuInfo.value = null
        } else if (mockParam === 'unsupported-gpu') {
          detectedImageType.value = 'prebuilt'
          gpuInfo.value = { name: 'Tesla V100-SXM2-16GB', cuda_cap: '7.0', vram_gb: 16 }
        } else if (mockParam === 'no-gpu') {
          detectedImageType.value = 'prebuilt'
          gpuInfo.value = null
        }
      }

      // GPU capability check → override detectedImageType
      if (gpuInfo.value?.cuda_cap) {
        const capability = Number.parseFloat(gpuInfo.value.cuda_cap)
        if (capability > 0 && capability < 7.5) {
          detectedImageType.value = 'unsupported-gpu'
        }
      } else if (!gpuInfo.value && !mockParam) {
        detectedImageType.value = 'no-gpu'
      }

      pluginData.value = state.plugins_available || []
      syncTemplates.value = state.sync_templates || []
      remoteTypeDefs.value = state.remote_type_defs || {}

      activeTunnelMode.value = state.active_tunnel_mode || ''
      managedTunnel.value = state.managed === true
      activeTunnelUrls.value = state.active_tunnel_urls || {}

      // 注意: state 里的 wizard_remotes / wizard_sync_rules 等部署快照字段
      // 不回填 —— 会话外无草稿, 仅在部署中/失败恢复快照时灌入 (_applyDeployPlan)
      config.plugins = state.plugins || pluginData.value.map(p => p.url)

      const ev = envVars.value
      if (ev.password) config.password = ev.password
      if (ev.cf_api_token) config.cf_api_token = ev.cf_api_token
      if (ev.cf_domain) config.cf_domain = ev.cf_domain
      if (ev.cf_subdomain) config.cf_subdomain = ev.cf_subdomain
      if (ev.civitai_token) config.civitai_token = ev.civitai_token

      // ── Deploy state machine ─────────────────────────────
      // 会话外无草稿: 刷新即从 step 0 重来 (仅 env 预填)。唯一要恢复的是
      // 服务端有真实进度的部署 —— 灌回部署计划快照供重试, 并回到部署视图。
      const deployInProgress = state.deploy_started && !state.deploy_completed
      if (deployInProgress || state.deploy_error) {
        _applyDeployPlan(state)
      }
      if (deployInProgress) {
        deployState.value = 'deploying'
      } else if (state.deploy_error) {
        deployState.value = 'error'
        currentStep.value = TOTAL_STEPS - 1
      }

      _initialized = true
    } finally {
      initLoading.value = false
    }
  }

  /** 部署计划快照 → 本地镜像 (仅在部署已启动后刷新页面时调用) */
  function _applyDeployPlan(state: SetupState) {
    if (state.password) config.password = state.password
    if (state.cf_api_token) config.cf_api_token = state.cf_api_token
    if (state.cf_domain) config.cf_domain = state.cf_domain
    if (state.cf_subdomain) config.cf_subdomain = state.cf_subdomain
    if (state.public_tunnel_subdomain) config.public_tunnel_subdomain = state.public_tunnel_subdomain
    if (state.tunnel_mode) config.tunnel_mode = state.tunnel_mode as WizardConfig['tunnel_mode']
    if (state.civitai_token) config.civitai_token = state.civitai_token
    if (!isColab.value) {
      if (state.rclone_config_method && state.rclone_config_method !== 'skip') {
        // 导入链路透传: 'base64' 来自导入 JSON / 设置页导入, wizard 自身只产生 'manual'
        config.rclone_config_method = state.rclone_config_method as WizardConfig['rclone_config_method']
        config._rclone_display_method = state.rclone_config_method
      }
      if (state.wizard_remotes) config.wizard_remotes = state.wizard_remotes
      if (state.wizard_sync_rules) config.wizard_sync_rules = state.wizard_sync_rules
      if (state._imported_sync_rules) {
        config._imported_sync_rules = true
        config._imported_sync_rules_count = state._imported_sync_rules_count || 0
      }
    }
    if (state.plugins) config.plugins = state.plugins
    if (state.attention !== undefined) {
      config.attention = supportsAcceleratedAttention.value ? state.attention : 'default'
    }
    config.comfyui_args = state.comfyui_args || ''
    if (state.ssh_pw_follow !== undefined) config.ssh_pw_follow = state.ssh_pw_follow
    if (state.ssh_keys) config.ssh_keys = state.ssh_keys
    if (state.agent_config) {
      config.agent_config = normalizeImportedAgentConfig(state.agent_config)
    }
  }

  function nextStep() {
    if (currentStep.value === 1) {
      if (!config.password) return false
    }

    if (currentStep.value === 0 && importedConfig.value) {
      currentStep.value = TOTAL_STEPS - 1
      return true
    }

    if (currentStep.value === 2 && isColab.value) {
      currentStep.value = 5
      return true
    }

    // Skip step 4 (sync rules) when leaving step 3 without any remote:
    // 无 wizard_remotes 计划时规则无从谈起; step 3 的「选了 provider 必须创建
    // 成功」由 StepRclone.onNext 拦截, 不在此校验
    if (currentStep.value === 3) {
      if (config.wizard_remotes.length === 0
        && (config.rclone_config_method === 'skip' || !config.rclone_config_method)) {
        currentStep.value = 5
        return true
      }
    }

    if (currentStep.value < TOTAL_STEPS - 1) {
      currentStep.value++
      return true
    }
    return false
  }

  function prevStep() {
    if (currentStep.value === TOTAL_STEPS - 1 && importedConfig.value) {
      currentStep.value = 0
      return true
    }

    // Skip step 4 when going back from step 5 without any remote (mirror of nextStep)
    if (currentStep.value === 5) {
      if (isColab.value) {
        currentStep.value = 2
        return true
      }
      if (config.wizard_remotes.length === 0
        && (config.rclone_config_method === 'skip' || !config.rclone_config_method)) {
        currentStep.value = 3
        return true
      }
    }

    if (currentStep.value > 0) {
      currentStep.value--
      return true
    }
    return false
  }

  function goToStep(n: number) {
    if (n >= 0 && n < TOTAL_STEPS) {
      currentStep.value = n
    }
  }

  function applyImportedConfig(parsed: ExportedConfig, label = ''): { ok: boolean; message: string } {
    if (!parsed || !parsed._version) {
      return { ok: false, message: t('wizard.import.invalid_format') }
    }

    // Reset config before applying new backup so switching slots leaves no stale fields
    resetRcloneState()
    resetWizardConfig(config)
    config.plugins = pluginData.value.map(p => p.url)
    const ev = envVars.value
    if (ev.password) config.password = ev.password
    if (ev.cf_api_token) config.cf_api_token = ev.cf_api_token
    if (ev.cf_domain) config.cf_domain = ev.cf_domain
    if (ev.cf_subdomain) config.cf_subdomain = ev.cf_subdomain
    if (ev.civitai_token) config.civitai_token = ev.civitai_token

    const copy = JSON.parse(JSON.stringify(parsed)) as ExportedConfig
    if (managedTunnel.value) {
      for (const key of [
        'tunnel_mode', 'public_tunnel_subdomain', 'cf_api_token', 'cf_domain', 'cf_subdomain',
        'cf_custom_services', 'cf_suffix_overrides', 'cf_protocol',
      ] as const) delete copy[key]
    }
    if (isColab.value) {
      delete copy.rclone_config_base64
      delete copy.sync_rules
      delete copy.sync_settings
    }

    // Store raw import data — will be applied to backend at deploy time
    importedConfig.value = copy
    selectedBackupName.value = label

    let appliedCount = 0
    if (copy.password) { config.password = copy.password; appliedCount++ }
    if (copy.cf_api_token) { config.cf_api_token = copy.cf_api_token; appliedCount++ }
    if (copy.cf_domain) config.cf_domain = copy.cf_domain
    if (copy.cf_subdomain) config.cf_subdomain = copy.cf_subdomain
    if (copy.civitai_token) { config.civitai_token = copy.civitai_token; appliedCount++ }
    if (copy.rclone_config_base64) {
      config.rclone_config_method = 'base64'
      config._rclone_display_method = 'base64'
      config.rclone_config_value = copy.rclone_config_base64
      appliedCount++
    }
    if (copy.extra_plugins !== undefined || copy.disabled_default_plugins !== undefined) {
      const defaultUrls = pluginData.value.map(p => p.url)
      const disabled = new Set<string>(copy.disabled_default_plugins || [])
      const plugins = defaultUrls.filter(u => !disabled.has(u))
      plugins.push(...(copy.extra_plugins || []))
      config.plugins = plugins
      appliedCount++
    }
    const syncRules = copy.sync_rules
    if (syncRules && syncRules.length > 0) {
      config._imported_sync_rules = true
      config._imported_sync_rules_count = syncRules.length
      appliedCount++
    }
    if (copy.tunnel_mode === 'custom') { config.tunnel_mode = 'custom'; appliedCount++ }
    if (copy.ssh_pw_follow !== undefined) config.ssh_pw_follow = copy.ssh_pw_follow
    if (copy.ssh_keys) config.ssh_keys = copy.ssh_keys
    if (copy.agent_config) {
      config.agent_config = normalizeImportedAgentConfig(copy.agent_config)
      appliedCount++
    }
    // 与设置页导入对齐: 运行时配置与数据类字段不在向导表单中编辑,
    // 由部署时整份转发给 /api/settings/import-config 落库, 这里只统计与展示。
    if (copy.prompt_settings !== undefined) {
      config._imported_prompt_settings = true
      appliedCount++
    }
    if (copy.civitai_nsfw_level !== undefined || copy.civitai_nsfw_blur !== undefined) {
      config._imported_nsfw = true
      appliedCount++
    }
    config.comfyui_args = copy.comfyui_args || ''
    if (config.comfyui_args) {
      appliedCount++
    }
    if (Array.isArray(copy.favorites)) {
      config._imported_favorites = copy.favorites.length
      appliedCount++
    }
    if (Array.isArray(copy.prompt_history)) {
      config._imported_history = copy.prompt_history.length
      appliedCount++
    }

    return { ok: true, message: t('wizard.import.success', { count: appliedCount }) }
  }

  async function handleImportFile(file: File): Promise<{ ok: boolean; message: string }> {
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as ExportedConfig
      return applyImportedConfig(parsed, file.name)
    } catch (e: unknown) {
      return { ok: false, message: `${t('wizard.import.parse_fail')} ${errorMessage(e)}` }
    }
  }

  function selectMode(mode: 'fresh' | 'import') {
    if (mode === 'fresh') {
      importedConfig.value = null
      selectedBackupName.value = ''

      // 服务端草稿在页面加载 (/api/setup/state) 时已重置, 这里只清前端
      // 跨步骤状态 —— 不显式清掉的话, 上一轮的表单残留会漏进 Step 3/4
      resetRcloneState()

      resetWizardConfig(config)

      config.plugins = pluginData.value.map(p => p.url)

      const ev = envVars.value
      if (ev.password) config.password = ev.password
      if (ev.cf_api_token) config.cf_api_token = ev.cf_api_token
      if (ev.cf_domain) config.cf_domain = ev.cf_domain
      if (ev.cf_subdomain) config.cf_subdomain = ev.cf_subdomain
      if (ev.civitai_token) config.civitai_token = ev.civitai_token
    }
  }

  return {
    // State
    config,
    currentStep,
    gpuInfo,
    prebuiltInfo,
    detectedImageType,
    pluginData,
    envVars,
    syncTemplates,
    remoteTypeDefs,
    importedConfig,
    selectedBackupName,
    activeTunnelMode,
    managedTunnel,
    activeTunnelUrls,
    deployState,
    initLoading,

    // Computed
    isUnsupported,
    isColab,
    supportsAcceleratedAttention,
    totalSteps,

    // Actions
    init,
    nextStep,
    prevStep,
    goToStep,
    applyImportedConfig,
    handleImportFile,
    selectMode,
  }
}
