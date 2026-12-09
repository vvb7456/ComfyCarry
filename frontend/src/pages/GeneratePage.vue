<script setup lang="ts">
import { computed, onActivated, onDeactivated, provide, ref, watch, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useExecTracker } from '@/composables/useExecTracker'
import { useComfySSE } from '@/composables/useComfySSE'
import { useToast, provideToastScope, muteToastScope, unmuteToastScope } from '@/composables/useToast'
import { useApiFetch } from '@/composables/useApiFetch'
import { useGenerateStore } from '@/stores/generate'
import { useDownloadsStore } from '@/stores/downloads'
import { useGenerateQueueStore } from '@/stores/generateQueue'
import { useBackgroundRunStore } from '@/stores/backgroundRun'
import { useAgentStore } from '@/stores/agent'
import { registerGenerateExecutor, type DetailedSubmitResult, type GenerateReadyState } from '@/services/agentBridge'
import { useProductTour } from '@/composables/useProductTour'
import { useGenerateOptions } from '@/composables/generate/useGenerateOptions'
import { useComfyGate } from '@/composables/generate/useComfyGate'
import { useTaskRegistry } from '@/composables/generate/useTaskRegistry'
import { useGenerateSubmit } from '@/composables/generate/useGenerateSubmit'
import { useGeneratePreview } from '@/composables/generate/useGeneratePreview'
import { useMissingModels } from '@/composables/generate/useMissingModels'
import { GenerateOptionsKey } from '@/composables/generate/keys'
import { MODEL_TYPES } from '@/config/model-types'
import MsIcon from '@/components/ui/MsIcon.vue'
import ProductTour, { type TourStep } from '@/components/ui/ProductTour.vue'
import Drawer from '@/components/ui/Drawer.vue'
import PageHeaderRow from '@/components/ui/PageHeaderRow.vue'
import DrawerTrigger from '@/components/ui/DrawerTrigger.vue'
import ArchSelector from '@/components/generate/ArchSelector.vue'
import ModelTab from '@/components/generate/ModelTab.vue'
import QueuePanel from '@/components/generate/QueuePanel.vue'
import HistoryPanel from '@/components/generate/HistoryPanel.vue'
import MissingModelsModal from '@/components/generate/MissingModelsModal.vue'
import DownloadDirModal from '@/components/models/DownloadDirModal.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

defineOptions({ name: 'GeneratePage' })

const router = useRouter()
const route = useRoute()

const { t } = useI18n({ useScope: 'global' })
// toast 作用域: 本页被 KeepAlive 常驻, 失活时静音本子树所有提示 (见 useToast),
// 避免切走后仍从"看不见的页面"弹提示。SSE / 善后 / live 续跑一概不受影响。
provideToastScope('generate')
const { toast } = useToast()
const { post } = useApiFetch()
const store = useGenerateStore()
const queueStore = useGenerateQueueStore()
const agentStore = useAgentStore()
// 后台运行 store: frozen 真相在服务端, 不是本地 ref
const bg = useBackgroundRunStore()
const frozen = computed(() => bg.state === 'running')

const gate = useComfyGate()
gate.checkNow()

const gateIcon = computed(() => {
  if (stateFailed.value) return 'error_outline'
  if (gate.state.value === 'error') return 'error_outline'
  if (gate.state.value === 'offline') return 'cloud_off'
  return 'cloud_sync'
})

const gateTitle = computed(() => {
  if (stateFailed.value) return t('generate.gate.state_failed_title')
  const s = gate.state.value
  if (s === 'checking' || (s === 'ready' && !optionsReady.value)) return t('generate.gate.loading_state')
  if (s === 'starting') return t('generate.gate.starting')
  if (s === 'error') return t('generate.gate.backend_error')
  return t('generate.preview.offline_title')
})

const gateMessage = computed(() => {
  if (stateFailed.value) return t('generate.gate.state_failed_desc')
  const s = gate.state.value
  if (s === 'starting' || s === 'offline') return t('generate.preview.offline_desc')
  return undefined
})

/** 配置尚未就绪或需要重新装载时阻止编辑。 */
const overlayVisible = computed(() =>
  gate.state.value !== 'ready' || !optionsReady.value || stateFailed.value,
)

/**
 * 遮罩内是否显示转圈。涵盖 gate 的 checking/starting 与「gate 已就绪但工作区
 * 配置尚未装载完」三种等待态; 可操作/错误态 (offline 的去向链接、装载失败的重试
 * 按钮、配置需重新装载) 不显示, 避免与操作入口并列出现。
 */
const loadingVisible = computed(() => {
  if (stateFailed.value) return false
  const s = gate.state.value
  if (s === 'checking' || s === 'starting') return true
  return s === 'ready' && !optionsReady.value
})

const options = useGenerateOptions()
provide(GenerateOptionsKey, options)

const optionsReady = ref(false)
// 装载失败时阻止默认值自动回写。
const stateFailed = ref(false)

const missingModels = useMissingModels()

// 后端判不出下载文件用途时返回 409 + needs_classification。模型页由页面层的
// DownloadDirModal 承接; 生成页也会提交下载 (缺失弹窗), 同样需要接住 ——
// 否则裁决载荷进 store 后无人展示, 下载静默丢失 (且被 gate 遮罩挡住)。
const downloads = useDownloadsStore()
const dirModalOpen = computed({
  get: () => downloads.pendingClassification !== null,
  set: (v: boolean) => { if (!v) downloads.cancelClassification() },
})

// 产品导览状态。在此处声明而非文件后部: initOptions 在装载完成时要按导入情况
// 标记「已看过」(见下), 若声明在后, 首次装载 (gate 立即可用的场景) 会撞上 TDZ。
const tour = useProductTour('generate_tour_done')

const missingModalOpen = missingModels.visible

async function initOptions(forceRefresh = false) {
  if (forceRefresh) {
    await options.refresh()
  } else {
    await options.load()
  }
  if (!options.loaded.value) return
  if (optionsReady.value) return
  // 装载失败时不得开启自动保存，否则默认值会覆盖服务端。
  const { outcome } = await store.restore({
    samplerExists: (name) => options.samplers.value.includes(name),
    schedulerExists: (name) => options.schedulers.value.includes(name),
  })
  if (outcome === 'failed') {
    stateFailed.value = true
    return
  }
  stateFailed.value = false
  // 导入缺失提示只在恢复配置后检查，日常切换功能使用各模块的依赖栏。
  await missingModels.checkImported()
  // 带工作区状态的导入视为「这个实例是从别处搬过来的」—— 用户已经会用本页,
  // 不再自动弹导览, 直接永久标记为已完成 (手动入口仍随时可用)。
  // 判据用指纹表而非 modelStates: 它只在导入路径上写入 (随配置包附带),
  // 本地长期使用不会产生, 因此不会误伤正常用户。
  if (missingModels.imported.value) {
    tour.markDone()
    clearTourAutoTimer()
  }
  store.enableAutoSave()
  optionsReady.value = true
  // 装载完成后才排定导览: 「是否导入过」此刻才确定, 早于此的定时器会先弹
  // 再标记, 导入过的用户仍会看到引导 (见 scheduleTourAuto 的说明)。
  scheduleTourAuto()
}

/** 重试装载 (失败遮罩上的按钮) */
function retryLoadState() {
  stateFailed.value = false
  optionsReady.value = false
  void initOptions(false)
}

watch(() => gate.state.value, (newState) => {
  if (newState === 'ready') {
    // Force refresh if we previously loaded stale data while offline
    initOptions(options.loaded.value && !optionsReady.value)
  }
}, { immediate: true })

onActivated(() => {
  unmuteToastScope('generate')
  if (optionsReady.value) options.refresh()
  gate.checkNow()
  // KeepAlive 切回来重拉后台运行状态 (服务端为准, 避免刷新瞬间闪可编辑)
  bg.refresh()
})

const drawerOpen = ref(false)
const drawerEverOpened = ref(false)

function openDrawer() {
  drawerOpen.value = true
  if (!drawerEverOpened.value) drawerEverOpened.value = true
  queueStore.loadQueue()
  if (queueStore.historyDirty || !queueStore.historyLoaded) {
    queueStore.loadHistory()
  }
}

watch(
  () => route.query.panel,
  (panel) => {
    if (panel === 'queue' || panel === 'history') {
      openDrawer()
    }
  },
  { immediate: true },
)

onActivated(() => {
  if (route.query.panel === 'queue' || route.query.panel === 'history') {
    openDrawer()
  }
})

watch(drawerOpen, (open) => {
  if (!open && route.query.panel) {
    const q = { ...route.query }
    delete q.panel
    router.replace({ query: q })
  }
})

// KeepAlive 下切走是 onDeactivated 而非 onUnmounted: 抽屉随页面失活关闭,
// 顺带释放 Drawer 的 body 滚动锁 (其 watch close 分支 / onUnmounted 都不会在
// deactivation 时触发), 避免遮罩与滚动锁泄漏到目标页。
// 同时静音本页 toast 作用域 —— SSE 与 live 续跑照常, 只是不再从看不见的页面弹
// 过程性提示 (error 仍放行, 见 useToast)。
// 只要 start 过（走完/跳过/中途切页）就不再自动触发, 手动入口随时可用。
onDeactivated(() => {
  muteToastScope('generate')
  drawerOpen.value = false
  // 导览随页面失活终止（与 drawerOpen 同处; 规范 §8 KeepAlive 切页）,
  // 避免洞/气泡遮罩残留到目标页 —— 标记已由 start 写入, 重进不再自动触发。
  // 同时清掉待触发的自动导览延时器: KeepAlive 切页走失活不走红卸载,
  // 不清的话延时器到点会在别的页面上把遮罩弹出来
  tour.stop()
  clearTourAutoTimer()
})

const tourSteps = computed<TourStep[]>(() => {
  const isNatural = store.currentConfig.promptStyle === 'natural'
  const steps: TourStep[] = [
    { title: t('generate.tour.steps.welcome.title'), body: t('generate.tour.steps.welcome.body') },
    { target: '[data-tour="gen-arch"]', placement: 'bottom',
      title: t('generate.tour.steps.task.title'), body: t('generate.tour.steps.task.body') },
    { target: '[data-tour="gen-prompt-body"]', placement: 'bottom',
      title: t('generate.tour.steps.prompt.title'), body: t('generate.tour.steps.prompt.body') },
  ]
  if (!isNatural) {
    steps.push({
      target: '[data-tour="gen-prompt-tools"]', placement: 'bottom',
      title: t('generate.tour.steps.prompt_tools.title'), body: t('generate.tour.steps.prompt_tools.body'),
    })
  }
  steps.push(
    { target: '[data-tour="gen-basic"], [data-tour="gen-dep"]', placement: 'bottom',
      title: t('generate.tour.steps.basic.title'), body: t('generate.tour.steps.basic.body') },
    { target: '[data-tour="gen-advanced"]', placement: 'top',
      title: t('generate.tour.steps.advanced.title'), body: t('generate.tour.steps.advanced.body') },
    { target: '[data-tour="gen-modules"]', placement: 'top',
      title: t('generate.tour.steps.modules.title'), body: t('generate.tour.steps.modules.body') },
    { target: '[data-tour="gen-run"]', placement: 'bottom',
      title: t('generate.tour.steps.run.title'), body: t('generate.tour.steps.run.body') },
    { target: '[data-tour="gen-preview"]', placement: 'left',
      title: t('generate.tour.steps.preview.title'), body: t('generate.tour.steps.preview.body') },
    { target: '[data-tour="gen-queue"]', placement: 'bottom',
      title: t('generate.tour.steps.queue.title'), body: t('generate.tour.steps.queue.body') },
  )
  return steps
})

function onTourClose(_reason: 'skip' | 'finish') {}

// 手动入口: 抽屉开着先关（规范 §8, 避免遮罩与抽屉叠层; 自动触发路径已在
// watch 内检查 drawerOpen, 这里覆盖手动点击的场景）
function openTour() {
  if (drawerOpen.value) drawerOpen.value = false
  tour.start()
}

// 四条件同时满足才触发: gate ready && 非 frozen && 未看过 && 本会话未触发过。
// 延迟约 600ms 等页面渲染稳定; 会话内一次性标志防 gate 反复 ready 重触发。
let tourAutoFired = false
let tourAutoTimer: ReturnType<typeof setTimeout> | null = null

function clearTourAutoTimer() {
  if (tourAutoTimer) {
    clearTimeout(tourAutoTimer)
    tourAutoTimer = null
  }
}

function scheduleTourAuto() {
  // 装载结果未出时不排定: 「是否曾导入过配置」要等装载完才知道, 早于它的
  // 定时器会先弹出导览、之后才写入已完成标记 —— 导入过的用户仍会看到引导。
  // 装载完成后由 initOptions 调用本函数重新排定。
  if (!optionsReady.value) return
  if (gate.state.value !== 'ready') return
  clearTourAutoTimer()
  tourAutoTimer = setTimeout(() => {
    tourAutoTimer = null
    // frozen 时机上后于 gate ready (后台运行先起): 触发瞬间再判一次
    if (gate.state.value !== 'ready' || frozen.value || tour.isDone.value || tourAutoFired) return
    // AI 接管界面期间禁止弹出导览遮罩 (--z-tour 高于 AI 浮窗与接管条)
    if (agentStore.isTakeoverActive) return
    // 抽屉开着时不弹 (URL ?panel=queue 直达场景), 避免遮罩与抽屉叠层
    if (drawerOpen.value) return
    tourAutoFired = true
    tour.start()
  }, 600)
}

watch(
  () => agentStore.isTakeoverActive,
  (active) => {
    if (active) {
      clearTourAutoTimer()
      if (tour.active.value) tour.stop()
    }
  },
)

watch(
  () => gate.state.value,
  (state) => {
    if (state === 'ready') scheduleTourAuto()
  },
  { immediate: true },
)

// 切回本页时若仍未看过导览, 重起延时器（失活时被清掉的那次）,
// 保留「首次进入自动引导」的语义
onActivated(() => {
  if (!tourAutoFired) scheduleTourAuto()
})

onBeforeUnmount(clearTourAutoTimer)

// 下载补齐文件后自愈缺失标记: 某资源「刚变为 installed」(磁盘上有了) → 拉最新
// 清单 → 按 restore 同款判据清掉已存在的引用。
// missingRefs 是 restore 快照, 不复核 LoRA 卡片/缺失弹窗会永远停在缺失态。
let reconciling = false
let reconcilePending = false
async function reconcileDownloads() {
  if (!optionsReady.value) return
  if (reconciling) { reconcilePending = true; return }
  reconciling = true
  try {
    do {
      reconcilePending = false
      await options.refresh()
      await store.checkMissingFiles()
    } while (reconcilePending)
  } finally {
    reconciling = false
  }
}
watch(
  () => new Set(downloads.tasks.filter(task => task.status === 'complete').map(task => task.download_id)),
  (ids, previous) => {
    if ([...ids].some(id => !previous.has(id))) void reconcileDownloads().catch(() => {})
  },
)

const queueCount = computed(() => queueStore.queueCount)
const isExecuting = computed(() => !!execState.value)

const tracker = useExecTracker()
const execState = computed(() => tracker.state.value)

const taskRegistry = useTaskRegistry()
const preview = useGeneratePreview()

const { submitting, submit, submitDetailed, validate, validateDetailed, buildPayload } = useGenerateSubmit(
  execState,
  options,
  () => void activeTabRef()?.guideToProblem(),
)

function formatAgentValidationMessage(key: string, params?: Record<string, unknown>): string {
  if (key === 'generate.confirm.modules_not_enabled.message') {
    return `image_set_but_disabled(${String(params?.modules ?? '')})`
  }
  if (key === 'generate.msg.wait_workflow') {
    return 'workflow_running: wait or interrupt current run'
  }
  if (key === 'generate.confirm.inpaint_no_mask.message') {
    return 'inpaint_missing_mask'
  }
  const shortKey = key.replace(/^generate\.(?:err|error|errors|msg|confirm|gate)\./, '').replace(/\.message$/, '')
  if (!params) return shortKey
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => `${k}=${String(v)}`)
  return parts.length > 0 ? `${shortKey}(${parts.join(', ')})` : shortKey
}

function getReadyState(): GenerateReadyState {
  const gs = gate.state.value
  const ready = gs === 'ready' && optionsReady.value && !stateFailed.value
  let reason: string | undefined
  if (stateFailed.value) reason = 'Failed to load generate workspace state from server.'
  else if (gs === 'offline') reason = 'ComfyUI is offline. Please start ComfyUI first.'
  else if (gs === 'starting') reason = 'ComfyUI is still starting up. Please try again shortly.'
  else if (gs === 'error') reason = 'Failed to check ComfyUI status.'
  return {
    ready,
    gateState: gs,
    optionsReady: optionsReady.value,
    stateFailed: stateFailed.value,
    frozen: frozen.value,
    reason,
  }
}

const pendingReadyCleanups = new Set<() => void>()

function waitUntilReady(timeoutMs = 10_000): Promise<GenerateReadyState> {
  const isTerminal = (s: GenerateReadyState) =>
    s.ready || s.stateFailed || s.gateState === 'offline' || s.gateState === 'error'
  const current = getReadyState()
  if (isTerminal(current)) {
    return Promise.resolve(current)
  }
  void gate.checkNow()
  const afterCheck = getReadyState()
  if (isTerminal(afterCheck)) {
    return Promise.resolve(afterCheck)
  }
  return new Promise<GenerateReadyState>((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopWatch: (() => void) | null = null

    const finish = () => {
      if (settled) return
      settled = true
      pendingReadyCleanups.delete(finish)
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      if (stopWatch) {
        stopWatch()
        stopWatch = null
      }
      resolve(getReadyState())
    }

    pendingReadyCleanups.add(finish)
    timer = setTimeout(finish, timeoutMs)
    stopWatch = watch(
      [() => gate.state.value, optionsReady, stateFailed],
      () => {
        if (isTerminal(getReadyState())) {
          finish()
        }
      },
    )
  })
}

async function submitFromAgent(opts?: { mode?: 'normal' | 'background' | 'live' }): Promise<DetailedSubmitResult> {
  const mode = opts?.mode ?? 'normal'
  if (mode === 'background') {
    stopLiveLoop()
    const check = await validateDetailed({
      skipConfirm: true,
      silent: true,
      translate: formatAgentValidationMessage,
      rawModuleKeys: true,
    })
    if (!check.ok) {
      return { ok: false, mode, errors: check.errors, warnings: check.warnings, error: check.errors.join('; ') }
    }
    const payload = buildPayload({ randomSeedWriteback: false })
    const startRes = await bg.start(payload, { max_iterations: store.currentState.maxIterations }, { silent: true })
    if (startRes.httpError) {
      const msg = startRes.error || 'Failed to start background generation.'
      return { ok: false, mode, errors: [msg], warnings: check.warnings, error: msg }
    }
    if (bg.state === 'running') {
      return { ok: true, mode, errors: [], warnings: check.warnings }
    }
    const reasonDetail =
      bg.stopReason?.detail ||
      (bg.stopReason?.error_key ? formatAgentValidationMessage(bg.stopReason.error_key) : '') ||
      bg.stopReason?.code ||
      'Failed to start background generation.'
    return { ok: false, mode, errors: [reasonDetail], warnings: check.warnings, error: reasonDetail }
  }

  cancelLiveRerun()
  liveLoopActive = mode === 'live'
  const res = await submitDetailed({
    skipConfirm: true,
    silent: true,
    translate: formatAgentValidationMessage,
    rawModuleKeys: true,
  })
  if (res.ok && res.prompt_id) {
    taskRegistry.registerTask(res.prompt_id, 'main', undefined, 'agent')
    preview.clearPreview()
    return { ok: true, mode, prompt_id: res.prompt_id, errors: [], warnings: res.warnings }
  }
  liveLoopActive = false
  return { ok: false, mode, errors: res.errors, warnings: res.warnings, error: res.error }
}

const unregisterGenerateExecutor = registerGenerateExecutor({
  getReadyState,
  waitUntilReady,
  submit: submitFromAgent,
  interrupt: async () => {
    stopLiveLoop()
    const ok = await post('/api/comfyui/interrupt', undefined, { silent: true })
    return Boolean(ok)
  },
  refreshOptions: async () => {
    await options.refresh()
    if (optionsReady.value) await store.checkMissingFiles()
  },
  getGenerateOptions: () => ({
    loaded: options.loaded.value,
    samplers: options.samplers.value,
    schedulers: options.schedulers.value,
    checkpoints: options.checkpoints.value.map(m => m.name),
    unets: options.unets.value.map(m => m.name),
    clips: options.clips.value.map(m => m.name),
    vaes: options.vaes.value.map(m => m.name),
    loras: options.loras.value.map(m => m.name),
  }),
  getDependencySnapshot: async (opts) => {
    const tab = activeTabRef()
    if (!tab?.getDependencySnapshot) return {}
    return tab.getDependencySnapshot(opts)
  },
})

onBeforeUnmount(() => {
  unregisterGenerateExecutor()
  for (const cleanup of [...pendingReadyCleanups]) {
    cleanup()
  }
  pendingReadyCleanups.clear()
})

async function handleRun(mode: string) {
  // 分流: background 模式走后台 start; 其余走现有 submit() 路径
  if (mode === 'background') {
    stopLiveLoop()
    if (!(await validate())) {
      return
    }
    const payload = buildPayload({ randomSeedWriteback: false })
    await bg.start(payload, { max_iterations: store.currentState.maxIterations })
    // start 失败 (409 队列非空 / 已在运行) 时 useApiFetch 已 toast 过错误且 state 仍为 idle,
    // 此处不能无条件报成功, 否则错误与成功两个 toast 同时出现。
    if (bg.state === 'running') toast(t('generate.background.toast_started'), 'success')
    return
  }
  cancelLiveRerun()
  liveLoopActive = mode === 'live'
  const promptId = await submit()
  if (promptId) {
    taskRegistry.registerTask(promptId, 'main')
    preview.clearPreview()
  } else {
    liveLoopActive = false
  }
}

let liveLoopActive = false
let liveRerunTimer: ReturnType<typeof setTimeout> | null = null

function scheduleLiveRerun() {
  cancelLiveRerun()
  liveRerunTimer = setTimeout(() => {
    liveRerunTimer = null
    if (liveLoopActive && store.currentState.runMode === 'live' && !execState.value) {
      handleRun('live')
    }
  }, 500)
}

function cancelLiveRerun() {
  if (liveRerunTimer) {
    clearTimeout(liveRerunTimer)
    liveRerunTimer = null
  }
}

function stopLiveLoop() {
  liveLoopActive = false
  cancelLiveRerun()
}

watch(
  [() => store.activeModelType, () => store.currentState.runMode],
  ([, mode], [prevModel]) => {
    if (mode !== 'live' || (prevModel && prevModel !== store.activeModelType)) {
      stopLiveLoop()
    }
  },
)

onBeforeUnmount(stopLiveLoop)

async function handleStop() {
  stopLiveLoop()
  // 失败已由 useApiFetch 提示; 不要再报"已发送", 否则错误 + 成功两条并存
  if (!await post('/api/comfyui/interrupt')) return
  toast(t('generate.msg.interrupt_sent'), 'info')
}

const VIDEO_RE = /\.(mp4|webm|mov|mkv|avi)$/i

interface MakeVideoPayload {
  filename: string
  subfolder: string
  type: string
  prompt_id: string
  animated: boolean
}

async function handleMakeVideo(payload: MakeVideoPayload) {
  // 视频产物不能作为起始画面 (i2v 需要静图) — 不切走, 只说明原因
  if (payload.animated || VIDEO_RE.test(payload.filename)) {
    toast(t('generate.video.start_frame_not_image'), 'warning')
    return
  }
  const TARGET = 'wan22_i2v'
  store.switchModelType(TARGET)

  const copied = await post<{ filename: string }>('/api/generate/copy-output-image', {
    filename: payload.filename,
    subfolder: payload.subfolder || '',
    type: payload.type || 'output',
  })
  if (!copied) return

  // 取回与上传是异步的 (数百毫秒~数秒), 期间用户可能切走条目或切回图像任务 ——
  // 此时 store.currentState 已不是目标条目, 直接写会把参考图写到别处 (或静默丢弃却提示成功)。
  // 故按 key 定位目标 state, 而非依赖"当前"状态。
  const target = store.modelStates[TARGET]
  if (!target?.video) {
    toast(`${t('generate.history.make_video')}: ${t('generate.errors.state_lost')}`, 'error')
    return
  }
  target.video.refImage = copied.filename
  // 分辨率切到「贴合起始画面」哨兵。VideoSettings 挂载/收到尺寸后会重算实际宽高;
  // 这里先写哨兵, 保证即使用户此刻不在该 tab, 状态也已表达「按这张图的比例出片」。
  target.video.resolution = 'ref'

  // 用户在等待期间切走了 → 图已备好但不在眼前, 提示里说明去向, 不假装无事发生
  if (store.activeModelType !== TARGET || store.activeTask !== 'video') {
    toast(t('generate.history.make_video_ready_elsewhere'), 'info')
    return
  }
  toast(t('generate.history.make_video'), 'success')
}

const modelTabRefs: Record<string, InstanceType<typeof ModelTab> | null> = {}

function activeTabRef() {
  // 按 store 的模型类型路由: 队列/历史已移入常驻抽屉, 不再占用 activeTab;
  // 预处理/打标完成回调仍须送达发起任务的模型 tab (store.activeModelType)
  return modelTabRefs[store.activeModelType] ?? null
}

function handleRegisterTask(promptId: string, type: 'preprocess' | 'tag', subtype: string) {
  taskRegistry.registerTask(promptId, type, subtype)
}

function onPreprocessComplete(cnType: string, success: boolean) {
  activeTabRef()?.handlePreprocessDone(cnType, success)
}

// All events flow through to the tracker so the button always reflects ComfyUI
// real state. Auxiliary task completion (preprocess, tag) is handled via routing
// but NOT suppressed — only the "aftermath" (toast, fetch) is selective.
let lastRoutedType: string | null = null

const sse = useComfySSE(tracker, {
  onBeforeTracker(evt) {
    const promptId = (evt.data?.prompt_id as string) || ''
    if (!promptId) { lastRoutedType = null; return false }

    const routed = taskRegistry.routeEvent(evt)
    const backendTaskKind = typeof evt.data?.task_kind === 'string' && evt.data.task_kind
      ? evt.data.task_kind
      : null
    lastRoutedType = routed?.target.type ?? (backendTaskKind && backendTaskKind !== 'main' ? backendTaskKind : null)

    if (routed && routed.target.type !== 'main') {
      if (evt.type === 'execution_done' || evt.type === 'execution_error' || evt.type === 'execution_interrupted') {
        const success = evt.type === 'execution_done'
        if (routed.target.type === 'preprocess' && routed.target.subtype) {
          onPreprocessComplete(routed.target.subtype as 'pose' | 'canny' | 'depth', success)
        } else if (routed.target.type === 'tag') {
          activeTabRef()?.handleTagDone(success)
        }
      }
    }

    return false // let ALL events through to tracker
  },

  onEvent(evt, result) {
    if (evt.type === 'status') {
      queueStore.loadQueue()
    }

    // 由事件驱动而非提交响应驱动: 后台模式的 prompt 由服务端 worker 提交, 前端根本不走
    // handleRun; live 模式下提交响应与 execution_start 的先后是竞态 (实测差 2~50ms)。
    if (evt.type === 'execution_start') {
      preview.clearPreview()
    }

    // 实时预览帧。ComfyUI 单队列串行, 同一时刻只有一个 prompt 在跑, 且预览帧是不带
    // prompt_id 的裸二进制帧 (BinaryEventTypes.PREVIEW_IMAGE) —— 无从归属也无需归属:
    // 有执行态就是"当前这一轮", 不管是本页提交、后台 worker 提交还是 ComfyUI 原生 UI 提交。
    // (旧实现按 taskRegistry 的 main 任务状态设闸门, 注册晚于 execution_start 时整轮丢帧。)
    if (evt.type === 'preview_image' && evt.data?.b64 && execState.value) {
      const mime = (evt.data.mime as string) || 'image/jpeg'
      preview.setLivePreview(`data:${mime};base64,${evt.data.b64}`)
    }

    if (result?.finished) {
      // 终态提示 (完成 / 中断 / 出错) 由 App 级 useExecNotifications 统一发出。
      // 这里只保留善后: 产物拉取、队列/历史刷新、live 续跑 —— 页面失活期间照常执行,
      // live 模式切走后继续自动续跑正是靠它 (设计意图, 不要在这里加可见性判断)。
      const isMain = !lastRoutedType || lastRoutedType === 'main'

      if (isMain) {
        if (result.type === 'execution_done') {
          const promptId = (evt.data?.prompt_id as string) || ''
          if (promptId) preview.fetchOutputImages(promptId, { silentIfEmpty: lastRoutedType !== 'main' })
          queueStore.loadQueue()
          if (drawerOpen.value) queueStore.loadHistory()
          else queueStore.markHistoryDirty()
          if (lastRoutedType === 'main' && liveLoopActive && store.currentState.runMode === 'live') {
            scheduleLiveRerun()
          }
        } else if (result.type === 'execution_interrupted') {
          preview.clearPreview()
          queueStore.loadQueue()
          if (drawerOpen.value) queueStore.loadHistory()
          else queueStore.markHistoryDirty()
          stopLiveLoop()
        } else if (result.type === 'execution_error') {
          preview.clearPreview()
          queueStore.loadQueue()
          stopLiveLoop()
        }
      }
      taskRegistry.cleanup()
    }
  },
})

sse.start()
</script>

<template>
  <div class="page-body">
    <div v-if="overlayVisible" class="gen-gate-overlay">
      <EmptyState
        :icon="gateIcon"
        :title="gateTitle"
        :message="gateMessage"
      >
        <BaseButton v-if="stateFailed" size="sm" @click="retryLoadState">
          {{ t('common.btn.retry') }}
        </BaseButton>
        <router-link v-else-if="gate.state.value === 'offline'" to="/comfyui" class="gen-gate-link">
          {{ t('generate.gate.go_comfyui') }}
          <MsIcon name="open_in_new" color="none" />
        </router-link>
        <div v-if="loadingVisible" class="gen-gate-spinner">
          <div class="gate-spinner" />
        </div>
      </EmptyState>
    </div>

    <template v-else>
      <!-- ═══ 顶栏: 内容生成 ① │ 架构与工作流选择器 ··· [队列/历史 ②] ═══ -->
      <PageHeaderRow :title="t('generate.title')">
        <!-- 产品导览手动入口: 裸 icon (省宽度), 纯前端覆盖层不因 frozen 禁用 -->
        <template #title-extra>
          <BaseButton
            variant="ghost"
            size="xs"
            icon-only
            :aria-label="t('generate.tour.open_aria')"
            @click="openTour"
          >
            <MsIcon name="help_outline" />
          </BaseButton>
        </template>

        <ArchSelector
          data-tour="gen-arch"
          :disabled="frozen"
        />

        <template #actions>
          <span
            v-if="store.saveError"
            class="gen-save-warn"
            :title="t('generate.gate.save_state_failed')"
          >
            <MsIcon name="cloud_off" size="xs" />
          </span>
          <DrawerTrigger
            data-tour="gen-queue"
            icon="history"
            :label="t('generate.header.queue_history')"
            :badge="queueCount"
            :pulse="isExecuting"
            @click="openDrawer"
          />
        </template>
      </PageHeaderRow>

      <div
        v-for="mt in Object.keys(MODEL_TYPES)"
        :key="mt"
        v-show="store.activeModelType === mt"
      >
        <ModelTab
          :ref="(el) => { modelTabRefs[mt] = (el as InstanceType<typeof ModelTab>) || null }"
          :model-type="mt"
          :exec-state="execState"
          :elapsed="tracker.elapsed.value"
          :submitting="submitting"
          :preview-images="preview.images.value"
          :preview-loading="preview.loading.value"
          :preview-current="preview.currentPreview.value"
          :frozen="frozen"
          @run="handleRun"
          @stop="handleStop"
          @register-task="handleRegisterTask"
        />
      </div>

      <!-- ═══ 队列/历史抽屉 (常驻挂载 Drawer, slot 内容首开才挂载) ═══ -->
      <!-- Drawer 组件本身常驻 (Teleport), 但 slot 内容 v-if="drawerEverOpened"
           首次打开才挂载 QueuePanel/HistoryPanel (其 onMounted 自行从 store 取数)。 -->
      <Drawer v-model="drawerOpen" :title="t('generate.header.queue_history')" icon="history">
        <template v-if="drawerEverOpened">
          <QueuePanel
            :exec-state="execState"
            :elapsed="tracker.elapsed.value"
          />
          <HistoryPanel @make-video="handleMakeVideo" />
        </template>
      </Drawer>

      <!-- 产品导览: gate 空态不出现（挂在 v-else 分支内） -->
      <ProductTour v-model="tour.active.value" :steps="tourSteps" @close="onTourClose" />
    </template>

    <!-- 导入配置后的缺失依赖提示（有缺失才弹; 独立于 gate 分支,
         因为导入后用户可能已经关闭过它而页面仍在用） -->
    <MissingModelsModal
      v-model="missingModalOpen"
      :downloadable="missingModels.downloadable.value"
      :unavailable="missingModels.unavailable.value"
      @fallback="missingModels.ignoreAndFallback()"
    />

    <DownloadDirModal
      v-model="dirModalOpen"
      :civitai-url="downloads.pendingClassification?.civitaiUrl || ''"
      :pending-files="downloads.pendingClassification?.files || []"
      :dir-options="downloads.pendingClassification?.dirOptions || []"
      @confirm="downloads.resolveClassification"
    />
  </div>
</template>

<style scoped>
.gen-gate-overlay {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 400px;
}
.gen-gate-link {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  font-size: .85rem;
  color: var(--ac);
  text-decoration: none;
}
.gen-gate-link:hover { text-decoration: underline; }
.gen-gate-spinner {
  display: flex;
  justify-content: center;
}
.gate-spinner {
  width: 24px;
  height: 24px;
  border: 2px solid var(--bd);
  border-top-color: var(--ac);
  border-radius: 50%;
  animation: gate-spin 0.8s linear infinite;
}
@keyframes gate-spin { to { transform: rotate(360deg); } }

/* 未保存提示: 保存失败且仍在重试时点亮, 不弹 toast (后台行为, 避免刷屏) */
.gen-save-warn {
  display: inline-flex;
  align-items: center;
  color: var(--c-caution);
}
</style>
