import { useGenerateStore, type LoraEntry, type RefItem } from '@/stores/generate'
import { useGenerateQueueStore } from '@/stores/generateQueue'
import { useBackgroundRunStore } from '@/stores/backgroundRun'
import { useDownloadsStore } from '@/stores/downloads'
import { MODEL_TYPES } from '@/config/model-types'
import router from '@/router'

export interface GenerateReadyState {
  ready: boolean
  gateState: 'checking' | 'ready' | 'offline' | 'starting' | 'error'
  optionsReady: boolean
  stateFailed: boolean
  frozen: boolean
  reason?: string
}

export interface DetailedSubmitResult {
  ok: boolean
  prompt_id?: string
  mode: 'normal' | 'background' | 'live'
  errors: string[]
  warnings: string[]
  error?: string
}

export interface GenerateExecutor {
  getReadyState: () => GenerateReadyState
  waitUntilReady: (timeoutMs?: number) => Promise<GenerateReadyState>
  submit: (opts?: { mode?: 'normal' | 'background' | 'live' }) => Promise<DetailedSubmitResult>
  interrupt: () => Promise<boolean>
  refreshOptions: () => Promise<void>
}

export type RefreshHookScope = 'local_models' | 'wildcards'
export type RefreshHookFn = () => void | Promise<void>

export interface UiToolExecutionResult {
  ok: boolean
  result?: Record<string, unknown>
  error?: string
}

let generateExecutor: GenerateExecutor | null = null
const readyListeners = new Set<() => void>()
const refreshHooks: Record<RefreshHookScope, Set<RefreshHookFn>> = {
  local_models: new Set(),
  wildcards: new Set(),
}

/**
 * 生图页挂载时注册执行器；卸载时调用返回的注销函数。
 */
export function registerGenerateExecutor(executor: GenerateExecutor): () => void {
  generateExecutor = executor
  for (const listener of readyListeners) listener()
  readyListeners.clear()
  return () => {
    if (generateExecutor === executor) {
      generateExecutor = null
    }
  }
}

/**
 * 局部非全局状态页面/组件挂载时注册刷新钩子；卸载时调用返回的注销函数。
 */
export function registerRefreshHook(scope: RefreshHookScope, fn: RefreshHookFn): () => void {
  refreshHooks[scope].add(fn)
  return () => {
    refreshHooks[scope].delete(fn)
  }
}

export function getGenerateExecutor(): GenerateExecutor | null {
  return generateExecutor
}

export function getTurnContextHint(): { route?: string; tab?: string; model_type?: string } | undefined {
  try {
    const cur = router.currentRoute.value
    const rawPath = (cur?.path || '').replace(/^\/+/, '').trim()
    const route = rawPath || (typeof cur?.name === 'string' ? cur.name : '')
    const rawTab = cur?.query?.tab
    const tab = typeof rawTab === 'string' ? rawTab.trim() : ''
    let modelType = ''
    if (route === 'generate' || route.startsWith('generate/')) {
      const genStore = useGenerateStore()
      if (typeof genStore.activeModelType === 'string' && genStore.activeModelType.trim()) {
        modelType = genStore.activeModelType.trim()
      }
    }
    if (!route && !tab && !modelType) return undefined
    return {
      ...(route ? { route } : {}),
      ...(tab ? { tab } : {}),
      ...(modelType ? { model_type: modelType } : {}),
    }
  } catch {
    return undefined
  }
}

async function waitForGenerateExecutorMount(timeoutMs: number): Promise<GenerateExecutor | null> {
  if (generateExecutor) return generateExecutor
  return new Promise<GenerateExecutor | null>((resolve) => {
    let settled = false
    const onMounted = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      readyListeners.delete(onMounted)
      resolve(generateExecutor)
    }
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      readyListeners.delete(onMounted)
      resolve(generateExecutor)
    }, timeoutMs)
    readyListeners.add(onMounted)
  })
}

async function ensureGenerateReady(timeoutMs = 10_000): Promise<{
  ok: boolean
  executor?: GenerateExecutor
  state?: GenerateReadyState
  error?: string
}> {
  const deadline = Date.now() + timeoutMs
  const current = router.currentRoute.value
  if (current.name !== 'generate') {
    await router.push('/generate/image')
  }

  const remainingForMount = Math.max(500, deadline - Date.now())
  const exec = await waitForGenerateExecutorMount(remainingForMount)
  if (!exec) {
    return {
      ok: false,
      error: 'Generate page failed to initialize in time.',
    }
  }

  const remainingForReady = Math.max(500, deadline - Date.now())
  const state = await exec.waitUntilReady(remainingForReady)
  if (!state.ready) {
    return {
      ok: false,
      executor: exec,
      state,
      error: state.reason || describeNotReady(state),
    }
  }

  return { ok: true, executor: exec, state }
}

function describeNotReady(state: GenerateReadyState): string {
  if (state.stateFailed) return 'Failed to load generate workspace state from server.'
  if (state.gateState === 'offline') return 'ComfyUI is offline. Please start ComfyUI first.'
  if (state.gateState === 'starting') return 'ComfyUI is still starting up. Please try again shortly.'
  if (state.gateState === 'error') return 'Failed to check ComfyUI status.'
  return 'Generate page is still loading options and workspace state (timed out).'
}

function buildGenerateStateSummary() {
  const gen = useGenerateStore()
  const queue = useGenerateQueueStore()
  const bg = useBackgroundRunStore()
  const state = gen.currentState
  if (!state) {
    return null
  }
  const activeCns: Record<string, unknown> = {}
  for (const [k, cn] of Object.entries(state.controlNets || {})) {
    if (cn.enabled || cn.image || cn.model) {
      activeCns[k] = {
        enabled: cn.enabled,
        model: cn.model,
        strength: cn.strength,
        start: cn.start,
        end: cn.end,
        image: cn.image,
      }
    }
  }

  return {
    active_task: gen.activeTask,
    active_model_type: gen.activeModelType,
    mode: state.video?.mode ?? state.mode,
    fast: state.fast,
    checkpoint: state.checkpoint,
    unet: state.unet,
    unet_high: state.unetHigh,
    unet_low: state.unetLow,
    clip: state.clip,
    clip2: state.clip2,
    vae: state.vae,
    vae_override: state.vaeOverride,
    audio_vae: state.audioVae,
    clip_skip: state.clipSkip,
    positive: state.positive,
    negative: state.negative,
    resolution: state.video ? state.video.resolution : state.resolution,
    width: state.video ? state.video.width : state.width,
    height: state.video ? state.video.height : state.height,
    steps: state.steps,
    cfg: state.cfg,
    sampler: state.sampler,
    scheduler: state.scheduler,
    seed_mode: state.seedMode,
    seed_value: state.seedValue,
    batch: state.batch,
    prefix: state.prefix,
    format: state.format,
    run_mode: state.runMode,
    max_iterations: state.maxIterations,
    loras: state.loras.map(l => ({ ...l })),
    i2i: state.i2i.enabled || state.i2i.image ? { ...state.i2i } : { enabled: false },
    control_nets: activeCns,
    hires: state.hires.enabled ? { ...state.hires } : { enabled: false },
    upscale: state.upscale.enabled ? { ...state.upscale } : { enabled: false },
    face_detailer: state.faceDetailer.enabled ? { ...state.faceDetailer } : { enabled: false },
    refs: state.refs,
    video: state.video ? { ...state.video } : undefined,
    missing_refs: gen.missingRefs
      .filter(m => m.arch === gen.activeModelType)
      .map(m => ({ arch: m.arch, field: m.field, name: m.name, path: m.path })),
    ...(gen.missingRefs.some(m => m.arch !== gen.activeModelType)
      ? {
          other_arch_missing_refs: gen.missingRefs
            .filter(m => m.arch !== gen.activeModelType)
            .map(m => ({ arch: m.arch, field: m.field, name: m.name, path: m.path })),
        }
      : {}),
    queue_count: queue.queueCount,
    background_run: {
      state: bg.state,
      iteration: bg.iteration,
      max_iterations: bg.maxIterations,
    },
  }
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function asBoolean(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
}

const ROUTE_MAP: Record<string, string> = {
  dashboard: '/dashboard',
  overview: '/dashboard',
  comfyui: '/comfyui',
  plugins: '/comfyui',
  generate: '/generate/image',
  'generate/image': '/generate/image',
  models: '/models',
  downloads: '/models',
  tunnel: '/tunnel',
  jupyter: '/jupyter',
  agent: '/agent',
  sync: '/sync',
  ssh: '/ssh',
  settings: '/settings',
}

async function handleGetContext(): Promise<UiToolExecutionResult> {
  const r = router.currentRoute.value
  const genReady = generateExecutor?.getReadyState() ?? {
    ready: false,
    gateState: 'checking' as const,
    optionsReady: false,
    stateFailed: false,
    frozen: useBackgroundRunStore().state === 'running',
  }

  return {
    ok: true,
    result: {
      route: {
        name: String(r.name ?? ''),
        path: r.path,
        full_path: r.fullPath,
        query: r.query,
      },
      page_title: typeof document !== 'undefined' ? document.title : '',
      generate_ready: genReady,
      generate: buildGenerateStateSummary(),
    },
  }
}

let navigateQueue: Promise<unknown> = Promise.resolve()

async function runNavigateNow(args: Record<string, unknown>): Promise<UiToolExecutionResult> {
  const rawTarget = (asString(args.route) ?? asString(args.page) ?? asString(args.path) ?? '').trim()
  if (!rawTarget) {
    return { ok: false, error: 'Missing required parameter: route (or page/path).' }
  }

  const normalizedKey = rawTarget.replace(/^\/+/, '').toLowerCase()
  const targetPath = ROUTE_MAP[normalizedKey] ?? (rawTarget.startsWith('/') ? rawTarget : '')
  if (!targetPath) {
    return {
      ok: false,
      error: `Unknown route "${rawTarget}". Valid routes: ${Object.keys(ROUTE_MAP).filter(k => !k.includes('/')).join(', ')}.`,
    }
  }

  const query: Record<string, string> = {}
  const extraQuery = asRecord(args.query)
  if (extraQuery) {
    for (const [k, v] of Object.entries(extraQuery)) {
      if (v !== undefined && v !== null) query[k] = String(v)
    }
  }
  const tab = asString(args.tab)
  if (tab) query.tab = tab
  else if (normalizedKey === 'plugins') query.tab = 'plugins'

  const type = asString(args.type)
  if (type) query.type = type

  const panel = asString(args.panel)
  if (panel) query.panel = panel
  else if (normalizedKey === 'downloads') query.panel = 'downloads'

  await router.push({ path: targetPath, query })
  const current = router.currentRoute.value
  return {
    ok: true,
    result: {
      navigated: true,
      route: {
        name: String(current.name ?? ''),
        path: current.path,
        full_path: current.fullPath,
        query: current.query,
      },
    },
  }
}

async function handleNavigate(args: Record<string, unknown>): Promise<UiToolExecutionResult> {
  const next = navigateQueue.then(() => runNavigateNow(args), () => runNavigateNow(args))
  navigateQueue = next.catch(() => undefined)
  return next
}

async function handleGenerateSetParams(rawArgs: Record<string, unknown>): Promise<UiToolExecutionResult> {
  const extra = asRecord(rawArgs.extra)
  const args: Record<string, unknown> = extra ? { ...extra, ...rawArgs } : rawArgs
  const ready = await ensureGenerateReady(10_000)
  if (!ready.ok) {
    return { ok: false, error: ready.error }
  }
  if (ready.state?.frozen) {
    return {
      ok: false,
      error: 'Background generation is currently running and the workspace is frozen. Stop background generation before changing parameters.',
    }
  }

  const gen = useGenerateStore()
  const updated: string[] = []

  // 1. 切换架构/任务/模式
  const modelType = asString(args.model_type) ?? asString(args.arch)
  const mode = asString(args.mode)
  const task = asString(args.task)?.toLowerCase()
  if (modelType) {
    if (!MODEL_TYPES[modelType]) {
      return {
        ok: false,
        error: `Unknown model_type "${modelType}". Available: ${Object.keys(MODEL_TYPES).join(', ')}`,
      }
    }
    gen.switchModelType(modelType, mode)
    updated.push('model_type')
    if (mode !== undefined) updated.push('mode')
  }
  if (task === 'image' || task === 'video') {
    if (!modelType) {
      gen.activeTask = task
      updated.push('task')
    }
  } else if (task === 'txt2img' || task === 't2i') {
    if (!modelType) gen.activeTask = 'image'
    if (gen.activeTask === 'image') {
      gen.currentState.i2i.enabled = false
      updated.push('task', 'i2i.enabled')
    }
  } else if (task === 'img2img' || task === 'i2i') {
    if (!modelType) gen.activeTask = 'image'
    if (gen.activeTask === 'image') {
      gen.currentState.i2i.enabled = true
      gen.currentState.i2i.mode = 'i2i'
      updated.push('task', 'i2i')
    }
  } else if (task === 'inpaint') {
    if (!modelType) gen.activeTask = 'image'
    if (gen.activeTask === 'image') {
      gen.currentState.i2i.enabled = true
      gen.currentState.i2i.mode = 'inpaint'
      updated.push('task', 'i2i')
    }
  }
  if (!modelType && mode !== undefined) {
    gen.setMode(mode)
    updated.push('mode')
  }

  const fast = asBoolean(args.fast)
  if (fast !== undefined) {
    gen.setFast(fast)
    updated.push('fast')
  }

  const state = gen.currentState

  // 2. 底模与拆分件
  const checkpoint = asString(args.checkpoint)
  if (checkpoint !== undefined) {
    state.checkpoint = checkpoint
    if (checkpoint) state.unet = ''
    updated.push('checkpoint')
  }
  const unet = asString(args.unet)
  if (unet !== undefined) {
    state.unet = unet
    if (unet) state.checkpoint = ''
    updated.push('unet')
  }
  const unetHigh = asString(args.unet_high) ?? asString(args.unetHigh)
  if (unetHigh !== undefined) { state.unetHigh = unetHigh; updated.push('unet_high') }
  const unetLow = asString(args.unet_low) ?? asString(args.unetLow)
  if (unetLow !== undefined) { state.unetLow = unetLow; updated.push('unet_low') }
  const clip = asString(args.clip)
  if (clip !== undefined) { state.clip = clip; updated.push('clip') }
  const clip2 = asString(args.clip2)
  if (clip2 !== undefined) { state.clip2 = clip2; updated.push('clip2') }
  const vae = asString(args.vae)
  if (vae !== undefined) { state.vae = vae; updated.push('vae') }
  const vaeOverride = asString(args.vae_override) ?? asString(args.vaeOverride)
  if (vaeOverride !== undefined) { state.vaeOverride = vaeOverride; updated.push('vae_override') }
  const audioVae = asString(args.audio_vae) ?? asString(args.audioVae)
  if (audioVae !== undefined) { state.audioVae = audioVae; updated.push('audio_vae') }
  const clipSkip = asNumber(args.clip_skip ?? args.clipSkip)
  if (clipSkip !== undefined) {
    state.clipSkip = Math.max(1, Math.min(4, Math.round(clipSkip)))
    updated.push('clip_skip')
  }

  // 3. 正反面提示词
  const positive = asString(args.positive) ?? asString(args.positive_prompt)
  if (positive !== undefined) {
    state.positive = positive
    state.positiveDisabled = []
    updated.push('positive')
  }
  const negative = asString(args.negative) ?? asString(args.negative_prompt)
  if (negative !== undefined) {
    state.negative = negative
    state.negativeDisabled = []
    updated.push('negative')
  }

  // 4. 分辨率与采样参数
  const resolution = asString(args.resolution)
  const width = asNumber(args.width)
  const height = asNumber(args.height)
  if (state.video) {
    if (resolution !== undefined) {
      const trimmedRes = resolution.trim()
      state.video.resolution = trimmedRes
      const match = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(trimmedRes)
      if (match) {
        state.video.width = Number(match[1])
        state.video.height = Number(match[2])
      }
      updated.push('video.resolution')
    }
    if (width !== undefined) { state.video.width = Math.round(width); updated.push('video.width') }
    if (height !== undefined) { state.video.height = Math.round(height); updated.push('video.height') }
  } else {
    if (resolution !== undefined) {
      state.resolution = resolution
      const match = /^(\d+)x(\d+)$/i.exec(resolution)
      if (match) {
        state.width = Number(match[1])
        state.height = Number(match[2])
      }
      updated.push('resolution')
    }
    if (width !== undefined) {
      state.width = Math.round(width)
      if (resolution === undefined) state.resolution = 'custom'
      updated.push('width')
    }
    if (height !== undefined) {
      state.height = Math.round(height)
      if (resolution === undefined) state.resolution = 'custom'
      updated.push('height')
    }
  }

  const scheduler = asString(args.scheduler)
  if (scheduler !== undefined) {
    gen.setScheduler(scheduler)
    updated.push('scheduler')
  }
  const steps = asNumber(args.steps)
  if (steps !== undefined) { state.steps = Math.max(1, Math.round(steps)); updated.push('steps') }
  const cfg = asNumber(args.cfg)
  if (cfg !== undefined) { state.cfg = cfg; updated.push('cfg') }
  const sampler = asString(args.sampler)
  if (sampler !== undefined) { state.sampler = sampler; updated.push('sampler') }

  const seedMode = asString(args.seed_mode) ?? asString(args.seedMode)
  if (seedMode === 'random' || seedMode === 'fixed') {
    state.seedMode = seedMode
    updated.push('seed_mode')
  }
  const seedVal = asNumber(args.seed_value ?? args.seedValue ?? args.seed)
  if (seedVal !== undefined) {
    if (seedVal < 0) {
      state.seedMode = 'random'
      updated.push('seed_mode')
    } else {
      state.seedValue = Math.floor(seedVal)
      if (seedMode === undefined) state.seedMode = 'fixed'
      updated.push('seed_value')
    }
  }

  const topDenoise = asNumber(args.denoise)
  if (topDenoise !== undefined) {
    state.i2i.denoise = topDenoise
    updated.push('i2i.denoise')
  }

  const batch = asNumber(args.batch ?? args.batch_size)
  if (batch !== undefined) { state.batch = Math.max(1, Math.round(batch)); updated.push('batch') }
  const prefix = asString(args.prefix) ?? asString(args.save_prefix)
  if (prefix !== undefined) { state.prefix = prefix; updated.push('prefix') }
  const format = asString(args.format) ?? asString(args.output_format)
  if (format !== undefined) { state.format = format; updated.push('format') }
  const runMode = asString(args.run_mode) ?? asString(args.runMode)
  if (runMode === 'normal' || runMode === 'live' || runMode === 'background') {
    state.runMode = runMode
    updated.push('run_mode')
  }
  const maxIter = asNumber(args.max_iterations ?? args.maxIterations)
  if (maxIter !== undefined) { state.maxIterations = Math.max(0, Math.round(maxIter)); updated.push('max_iterations') }

  // 5. LoRA 增删改
  if (Array.isArray(args.loras)) {
    const parsed: LoraEntry[] = []
    for (const raw of args.loras) {
      const item = asRecord(raw)
      if (!item || typeof item.name !== 'string' || !item.name.trim()) continue
      const apply = item.apply === 'high' || item.apply === 'low' || item.apply === 'both' ? item.apply : undefined
      parsed.push({
        name: item.name.trim(),
        strength: asNumber(item.strength ?? item.strength_model) ?? 1,
        enabled: asBoolean(item.enabled) ?? true,
        ...(apply ? { apply } : {}),
      })
    }
    state.loras = parsed
    updated.push('loras')
  }
  const addLora = asRecord(args.add_lora)
  if (addLora && typeof addLora.name === 'string' && addLora.name.trim()) {
    const name = addLora.name.trim()
    const existing = state.loras.find(l => l.name === name)
    const strength = asNumber(addLora.strength) ?? 1
    const enabled = asBoolean(addLora.enabled) ?? true
    const apply = addLora.apply === 'high' || addLora.apply === 'low' || addLora.apply === 'both' ? addLora.apply : undefined
    if (existing) {
      existing.strength = strength
      existing.enabled = enabled
      if (apply) existing.apply = apply
    } else {
      state.loras = [...state.loras, { name, strength, enabled, ...(apply ? { apply } : {}) }]
    }
    updated.push('loras')
  }
  const removeLora = asString(args.remove_lora)
  if (removeLora) {
    state.loras = state.loras.filter(l => l.name !== removeLora)
    updated.push('loras')
  }

  // 6. 图生图 / ControlNet / 参考图 / 视频 / 高清修复 / 放大 / 面部修复
  const i2i = asRecord(args.i2i)
  if (i2i) {
    if (asBoolean(i2i.enabled) !== undefined) state.i2i.enabled = asBoolean(i2i.enabled)!
    if (i2i.image !== undefined) state.i2i.image = typeof i2i.image === 'string' ? i2i.image : null
    if (asNumber(i2i.denoise) !== undefined) state.i2i.denoise = asNumber(i2i.denoise)!
    if (i2i.mode === 'i2i' || i2i.mode === 'inpaint') state.i2i.mode = i2i.mode
    if (i2i.mask !== undefined) state.i2i.mask = typeof i2i.mask === 'string' ? i2i.mask : null
    if (asNumber(i2i.grow_mask_by ?? i2i.growMaskBy) !== undefined) {
      state.i2i.growMaskBy = Math.round(asNumber(i2i.grow_mask_by ?? i2i.growMaskBy)!)
    }
    updated.push('i2i')
  }

  const cns = asRecord(args.control_nets) ?? asRecord(args.controlnets)
  if (cns) {
    for (const [cnKey, rawCn] of Object.entries(cns)) {
      const target = state.controlNets[cnKey]
      const patch = asRecord(rawCn)
      if (!target || !patch) continue
      if (asBoolean(patch.enabled) !== undefined) target.enabled = asBoolean(patch.enabled)!
      if (asString(patch.model) !== undefined) target.model = asString(patch.model)!
      if (asNumber(patch.strength) !== undefined) target.strength = asNumber(patch.strength)!
      if (asNumber(patch.start) !== undefined) target.start = asNumber(patch.start)!
      if (asNumber(patch.end) !== undefined) target.end = asNumber(patch.end)!
      if (patch.image !== undefined) target.image = typeof patch.image === 'string' ? patch.image : null
      updated.push(`control_nets.${cnKey}`)
    }
  }

  const hires = asRecord(args.hires)
  if (hires) {
    if (asBoolean(hires.enabled) !== undefined) state.hires.enabled = asBoolean(hires.enabled)!
    if (asNumber(hires.scale) !== undefined) state.hires.scale = asNumber(hires.scale)!
    if (asNumber(hires.denoise) !== undefined) state.hires.denoise = asNumber(hires.denoise)!
    if (asNumber(hires.steps) !== undefined) state.hires.steps = Math.round(asNumber(hires.steps)!)
    if (asNumber(hires.cfg) !== undefined) state.hires.cfg = asNumber(hires.cfg)!
    if (asString(hires.sampler) !== undefined) state.hires.sampler = asString(hires.sampler)!
    if (asString(hires.scheduler) !== undefined) state.hires.scheduler = asString(hires.scheduler)!
    updated.push('hires')
  }

  const upscale = asRecord(args.upscale)
  if (upscale) {
    if (asBoolean(upscale.enabled) !== undefined) state.upscale.enabled = asBoolean(upscale.enabled)!
    if (asNumber(upscale.factor) !== undefined) state.upscale.factor = asNumber(upscale.factor)!
    if (upscale.engine === 'aurasr' || upscale.engine === 'seedvr2') state.upscale.engine = upscale.engine
    if (asString(upscale.svr_model ?? upscale.svrModel) !== undefined) {
      state.upscale.svrModel = asString(upscale.svr_model ?? upscale.svrModel)!
    }
    updated.push('upscale')
  }

  const faceDetailer = asRecord(args.face_detailer) ?? asRecord(args.faceDetailer)
  if (faceDetailer) {
    if (asBoolean(faceDetailer.enabled) !== undefined) state.faceDetailer.enabled = asBoolean(faceDetailer.enabled)!
    if (asNumber(faceDetailer.denoise) !== undefined) state.faceDetailer.denoise = asNumber(faceDetailer.denoise)!
    if (asNumber(faceDetailer.steps) !== undefined) state.faceDetailer.steps = Math.round(asNumber(faceDetailer.steps)!)
    if (asString(faceDetailer.prompt) !== undefined) state.faceDetailer.prompt = asString(faceDetailer.prompt)!
    updated.push('face_detailer')
  }

  if (Array.isArray(args.refs)) {
    const refs: RefItem[] = []
    for (const raw of args.refs) {
      const r = asRecord(raw)
      if (!r || typeof r.name !== 'string') continue
      const type = r.type === 'video' || r.type === 'audio' ? r.type : 'image'
      refs.push({ type, name: r.name })
    }
    if (state.video) state.video.refs = refs
    else state.refs = refs
    updated.push('refs')
  }

  const video = asRecord(args.video)
  if (video && state.video) {
    if (video.mode === 't2v' || video.mode === 'i2v' || video.mode === 'ref') state.video.mode = video.mode
    if (asString(video.ref_image ?? video.refImage) !== undefined) {
      state.video.refImage = asString(video.ref_image ?? video.refImage)!
    }
    if (asString(video.last_image ?? video.lastImage) !== undefined) {
      state.video.lastImage = asString(video.last_image ?? video.lastImage)!
    }
    if (asNumber(video.duration_s ?? video.durationS) !== undefined) {
      state.video.durationS = asNumber(video.duration_s ?? video.durationS)!
    }
    const videoRes = asString(video.resolution)
    if (videoRes !== undefined) {
      const trimmedRes = videoRes.trim()
      state.video.resolution = trimmedRes
      const match = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(trimmedRes)
      if (match) {
        state.video.width = Number(match[1])
        state.video.height = Number(match[2])
      }
    }
    if (asNumber(video.width) !== undefined) state.video.width = Math.round(asNumber(video.width)!)
    if (asNumber(video.height) !== undefined) state.video.height = Math.round(asNumber(video.height)!)
    updated.push('video')
  }

  return {
    ok: true,
    result: {
      updated_fields: [...new Set(updated)],
      state: buildGenerateStateSummary(),
    },
  }
}

async function handleGenerateSubmit(args: Record<string, unknown>): Promise<UiToolExecutionResult> {
  const ready = await ensureGenerateReady(10_000)
  if (!ready.ok || !ready.executor) {
    return { ok: false, error: ready.error || 'Generate page is not ready.' }
  }
  if (ready.state?.frozen) {
    return {
      ok: false,
      error: 'Background generation is already running. Stop it before submitting a new task.',
    }
  }

  const rawMode = asString(args.mode)
  const mode: 'normal' | 'background' | 'live' =
    rawMode === 'background' || asBoolean(args.background)
      ? 'background'
      : rawMode === 'live'
        ? 'live'
        : 'normal'

  const res = await ready.executor.submit({ mode })
  if (!res.ok) {
    return {
      ok: false,
      error: res.error || res.errors.join('; ') || 'Generate submission failed.',
      result: {
        submitted: false,
        mode: res.mode,
        errors: res.errors,
        warnings: res.warnings,
      },
    }
  }

  return {
    ok: true,
    result: {
      submitted: true,
      mode: res.mode,
      prompt_id: res.prompt_id ?? null,
      warnings: res.warnings,
    },
  }
}

async function handleGenerateInterrupt(args: Record<string, unknown>): Promise<UiToolExecutionResult> {
  const target = asString(args.target) ?? 'auto'
  const clearQueue = asBoolean(args.clear_queue) ?? false
  const deleteIds = Array.isArray(args.delete_prompt_ids)
    ? args.delete_prompt_ids.map(v => String(v).trim()).filter(Boolean)
    : []

  const bg = useBackgroundRunStore()
  const queue = useGenerateQueueStore()
  let stoppedBackground = false
  let stoppedComfyui = false
  let clearedQueue = false
  const deletedPromptIds: string[] = []
  const runningPromptIds: string[] = []
  const notFoundPromptIds: string[] = []
  const deleteErrors: Record<string, string> = {}

  // 1. 若需要停止后台连跑，先置停 worker，避免它在清队列/中断期间继续提交新任务。
  if (target === 'background' || (target === 'auto' && bg.state === 'running')) {
    stoppedBackground = await bg.stop()
  }

  // 2. 清队列或删待执行项必须在 interrupt 之前，防止当前任务中断瞬间下一条 pending 抢跑进入运行态。
  if (clearQueue) {
    const res = await fetch('/api/comfyui/queue', { method: 'DELETE' })
    clearedQueue = res.ok
    if (!res.ok) {
      deleteErrors._clear = `HTTP ${res.status}`
    }
  } else if (deleteIds.length > 0) {
    // ComfyUI /queue delete 仅对 queue_pending 生效且对运行中/不存在的 ID 仍返回 200，需先核对当前队列。
    let runningSet: Set<string> | null = null
    let pendingSet: Set<string> | null = null
    try {
      const qRes = await fetch('/api/comfyui/queue')
      if (qRes.ok) {
        const qData = await qRes.json() as {
          queue_running?: unknown[][]
          queue_pending?: unknown[][]
          error_key?: string
        }
        if (!qData.error_key) {
          runningSet = new Set(
            (Array.isArray(qData.queue_running) ? qData.queue_running : [])
              .map(item => (Array.isArray(item) && item[1] !== undefined ? String(item[1]) : ''))
              .filter(Boolean),
          )
          pendingSet = new Set(
            (Array.isArray(qData.queue_pending) ? qData.queue_pending : [])
              .map(item => (Array.isArray(item) && item[1] !== undefined ? String(item[1]) : ''))
              .filter(Boolean),
          )
        }
      }
    } catch {
      // 队列拉取失败时降级直接请求删除
    }

    for (const pid of deleteIds) {
      if (runningSet?.has(pid)) {
        runningPromptIds.push(pid)
        deleteErrors[pid] = 'Prompt is currently running; use target="comfyui" to interrupt it.'
        continue
      }
      if (pendingSet && !pendingSet.has(pid)) {
        notFoundPromptIds.push(pid)
        deleteErrors[pid] = 'Prompt not found in queue_pending.'
        continue
      }
      const res = await fetch(`/api/comfyui/queue/${encodeURIComponent(pid)}`, { method: 'DELETE' })
      if (res.ok) {
        deletedPromptIds.push(pid)
      } else {
        deleteErrors[pid] = `HTTP ${res.status}`
      }
    }
  }

  // 3. 最后中断当前正在运行的 ComfyUI 任务。
  if (target === 'comfyui' || (target === 'auto' && !stoppedBackground)) {
    if (generateExecutor) {
      stoppedComfyui = await generateExecutor.interrupt()
    } else {
      const res = await fetch('/api/comfyui/interrupt', { method: 'POST' })
      stoppedComfyui = res.ok
    }
  }

  if (clearQueue || deleteIds.length > 0 || stoppedComfyui) {
    void queue.loadQueue().catch(() => {})
  }

  const anyActionRequested = target !== 'none' || clearQueue || deleteIds.length > 0
  const anySucceeded = stoppedBackground || stoppedComfyui || clearedQueue || deletedPromptIds.length > 0
  const ok = anyActionRequested ? (anySucceeded && Object.keys(deleteErrors).length === 0) : true

  const errorMessage = runningPromptIds.length > 0
    ? 'Target prompt is currently running and cannot be removed via delete_prompt_ids; use target="comfyui" to interrupt it.'
    : 'Failed to interrupt generation or update queue.'

  return {
    ok,
    result: {
      stopped_background: stoppedBackground,
      stopped_comfyui: stoppedComfyui,
      cleared_queue: clearedQueue,
      ...(deletedPromptIds.length > 0 ? { deleted_prompt_ids: deletedPromptIds } : {}),
      ...(runningPromptIds.length > 0 ? { running_prompt_ids: runningPromptIds } : {}),
      ...(notFoundPromptIds.length > 0 ? { not_found_prompt_ids: notFoundPromptIds } : {}),
      ...(Object.keys(deleteErrors).length > 0 ? { errors: deleteErrors } : {}),
    },
    ...(ok ? {} : { error: errorMessage }),
  }
}

export async function refreshViews(scopes: string[] | string = 'all'): Promise<UiToolExecutionResult> {
  const list = Array.isArray(scopes)
    ? scopes.map(v => String(v))
    : [String(scopes)]

  const allTargets = [
    'queue',
    'history',
    'downloads',
    'favorites',
    'generate_options',
    'local_models',
    'wildcards',
    'background_run',
  ]
  const resolved = list.includes('all') ? allTargets : list
  const refreshed: string[] = []
  const errors: Record<string, string> = {}

  const queue = useGenerateQueueStore()
  const downloads = useDownloadsStore()
  const bg = useBackgroundRunStore()

  for (const t of resolved) {
    try {
      if (t === 'queue') {
        await queue.loadQueue()
        refreshed.push(t)
      } else if (t === 'history') {
        await queue.loadHistory()
        refreshed.push(t)
      } else if (t === 'downloads') {
        await downloads.refreshStatus()
        refreshed.push(t)
      } else if (t === 'favorites') {
        await downloads.loadFavorites(true)
        refreshed.push(t)
      } else if (t === 'background_run') {
        await bg.refresh()
        refreshed.push(t)
      } else if (t === 'generate_options') {
        if (generateExecutor) {
          await generateExecutor.refreshOptions()
          refreshed.push(t)
        }
      } else if (t === 'local_models' || t === 'wildcards') {
        const hooks = [...refreshHooks[t]]
        await Promise.all(hooks.map(fn => fn()))
        if (hooks.length > 0) refreshed.push(t)
      }
    } catch (e: unknown) {
      errors[t] = e instanceof Error ? e.message : String(e)
    }
  }

  return {
    ok: Object.keys(errors).length === 0,
    result: { refreshed, errors },
    ...(Object.keys(errors).length > 0 ? { error: `Some views failed to refresh: ${Object.keys(errors).join(', ')}` } : {}),
  }
}

export async function executeUiTool(
  tool: string,
  rawArgs: Record<string, unknown> = {},
): Promise<UiToolExecutionResult> {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
  try {
    switch (tool) {
      case 'ui_get_context':
        return await handleGetContext()
      case 'ui_navigate':
        return await handleNavigate(args)
      case 'ui_generate_set_params':
        return await handleGenerateSetParams(args)
      case 'ui_generate_submit':
        return await handleGenerateSubmit(args)
      case 'ui_generate_interrupt':
        return await handleGenerateInterrupt(args)
      default:
        return { ok: false, error: `Unknown UI tool: ${tool}` }
    }
  } catch (e: unknown) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
