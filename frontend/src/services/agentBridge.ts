import { LOCKED_8_STEP_SCHEDULERS, useGenerateStore, type LoraEntry, type ModelState, type RefItem } from '@/stores/generate'
import { useGenerateQueueStore } from '@/stores/generateQueue'
import { useBackgroundRunStore } from '@/stores/backgroundRun'
import { useDownloadsStore } from '@/stores/downloads'
import type { AgentTurnContext } from '@/types/agent'
import router from '@/router'
import {
  asBoolean,
  asNumber,
  asRecord,
  asString,
  describeNotReady,
  matchResolutionPreset,
} from './agentBridge/helpers'
import { validateGenerateSetParams } from './agentBridge/generateValidation'
import {
  buildGenerateStateSummary,
  runGenerateInterrupt,
  runGenerateSubmit,
} from './agentBridge/generateActions'

export interface AgentDepFileInfo {
  filename: string
  target_path: string
  sha256?: string
  url?: string
  size_mb?: number
}

export interface AgentDepMissingRow {
  id: string
  label: string
  required?: boolean
  downloading?: boolean
  files: AgentDepFileInfo[]
}

export interface AgentDependencySnapshot {
  missing?: {
    components?: AgentDepMissingRow[]
    control_nets?: Record<string, AgentDepMissingRow[]>
    upscale?: AgentDepMissingRow[]
    face_detailer?: AgentDepMissingRow[]
    tagger?: AgentDepMissingRow[]
  }
  feature_ready?: {
    components: boolean
    upscale: boolean
    face_detailer: boolean
    tagger: boolean
    control_nets?: Record<string, boolean>
  }
}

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
  getGenerateOptions?: () => {
    loaded: boolean
    samplers: string[]
    schedulers: string[]
    checkpoints: string[]
    unets: string[]
    clips: string[]
    vaes: string[]
    loras: string[]
  }
  getDependencySnapshot?: (opts?: { includeFeatureReadiness?: boolean }) => Promise<AgentDependencySnapshot>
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

export function getTurnContextHint(): AgentTurnContext | undefined {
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
    await router.push('/generate')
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

const ROUTE_MAP: Record<string, string> = {
  dashboard: '/dashboard',
  overview: '/dashboard',
  comfyui: '/comfyui',
  plugins: '/comfyui',
  generate: '/generate',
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
      generate: await buildGenerateStateSummary(generateExecutor, { includeFeatureReadiness: true }),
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
  const warnings: string[] = []

  // 前置校验架构与枚举字段，避免非法值写入画布导致提交阶段才暴露错误
  const validationError = validateGenerateSetParams(args, gen, generateExecutor)
  if (validationError) {
    return { ok: false, error: validationError }
  }

  applyTaskAndModelType(args, gen, updated)

  const state = gen.currentState
  applyModelWeightFields(args, state, updated)
  applyPromptFields(args, state, updated)
  applyResolutionAndSamplingFields(args, gen, state, updated, warnings)
  applyLoraFields(args, state, updated)
  applyI2IFields(args, state, updated)
  applyControlNetFields(args, state, updated)
  applyHiResFields(args, state, updated)
  applyUpscaleFields(args, state, updated)
  applyFaceDetailerFields(args, state, updated)
  applyRefsAndVideoFields(args, gen, state, updated)

  return {
    ok: true,
    result: {
      updated_fields: [...new Set(updated)],
      ...(warnings.length > 0 ? { warnings } : {}),
      state: await buildGenerateStateSummary(generateExecutor),
    },
  }
}

type GenerateStore = ReturnType<typeof useGenerateStore>

function applyTaskAndModelType(args: Record<string, unknown>, gen: GenerateStore, updated: string[]): void {
  const modelType = asString(args.model_type) ?? asString(args.arch)
  const mode = asString(args.mode)
  const task = asString(args.task)?.toLowerCase()
  if (modelType) {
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
}

function applyModelWeightFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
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
}

function applyPromptFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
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
}

function applyResolutionAndSamplingFields(
  args: Record<string, unknown>,
  gen: GenerateStore,
  state: ModelState,
  updated: string[],
  warnings: string[],
): void {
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
    if (width !== undefined) {
      state.video.width = Math.round(width)
      updated.push('video.width')
    }
    if (height !== undefined) {
      state.video.height = Math.round(height)
      updated.push('video.height')
    }
    if (resolution === undefined && (width !== undefined || height !== undefined)) {
      state.video.resolution = matchResolutionPreset(gen.currentConfig, state.video.width, state.video.height, true)
    }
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
      updated.push('width')
    }
    if (height !== undefined) {
      state.height = Math.round(height)
      updated.push('height')
    }
    if (resolution === undefined && (width !== undefined || height !== undefined)) {
      state.resolution = matchResolutionPreset(gen.currentConfig, state.width, state.height, false)
    }
  }

  const scheduler = asString(args.scheduler)
  if (scheduler !== undefined) {
    gen.setScheduler(scheduler)
    updated.push('scheduler')
  }
  const steps = asNumber(args.steps)
  if (steps !== undefined) {
    const requestedSteps = Math.max(1, Math.round(steps))
    if (LOCKED_8_STEP_SCHEDULERS.has(state.scheduler)) {
      state.steps = 8
      if (requestedSteps !== 8) {
        warnings.push(`Ignored steps=${requestedSteps}: scheduler "${state.scheduler}" locks steps to 8.`)
      }
    } else {
      state.steps = requestedSteps
      updated.push('steps')
    }
  }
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
  if (batch !== undefined) {
    state.batch = gen.currentConfig?.batchLocked || gen.currentConfig?.mediaType === 'video'
      ? 1
      : Math.min(16, Math.max(1, Math.round(batch)))
    updated.push('batch')
  }
  const prefix = asString(args.prefix) ?? asString(args.save_prefix)
  if (prefix !== undefined) { state.prefix = prefix; updated.push('prefix') }
  const format = asString(args.format) ?? asString(args.output_format)
  if (format !== undefined) {
    const lowerFmt = format.toLowerCase()
    state.format = lowerFmt === 'jpg' ? 'jpeg' : lowerFmt
    updated.push('format')
  }
  const runMode = asString(args.run_mode) ?? asString(args.runMode)
  if (runMode === 'normal' || runMode === 'live' || runMode === 'background') {
    state.runMode = runMode
    updated.push('run_mode')
  }
  const maxIter = asNumber(args.max_iterations ?? args.maxIterations)
  if (maxIter !== undefined) { state.maxIterations = Math.max(0, Math.round(maxIter)); updated.push('max_iterations') }
}

function applyLoraFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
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
}

function applyI2IFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
  const i2i = asRecord(args.i2i)
  if (!i2i) return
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

function applyControlNetFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
  const cns = asRecord(args.control_nets) ?? asRecord(args.controlnets)
  if (!cns) return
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

function applyHiResFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
  const hires = asRecord(args.hires)
  if (!hires) return
  if (asBoolean(hires.enabled) !== undefined) state.hires.enabled = asBoolean(hires.enabled)!
  if (asNumber(hires.scale) !== undefined) state.hires.scale = asNumber(hires.scale)!
  const hiresMethod = asString(hires.upscale_method ?? hires.upscaleMethod)
  if (hiresMethod !== undefined) state.hires.upscaleMethod = hiresMethod
  if (asNumber(hires.denoise) !== undefined) state.hires.denoise = asNumber(hires.denoise)!
  if (asNumber(hires.steps) !== undefined) state.hires.steps = Math.round(asNumber(hires.steps)!)
  if (asNumber(hires.cfg) !== undefined) state.hires.cfg = asNumber(hires.cfg)!
  if (asString(hires.sampler) !== undefined) state.hires.sampler = asString(hires.sampler)!
  if (asString(hires.scheduler) !== undefined) state.hires.scheduler = asString(hires.scheduler)!
  const hiresSeedMode = asString(hires.seed_mode ?? hires.seedMode)
  if (hiresSeedMode === 'random' || hiresSeedMode === 'fixed') {
    state.hires.seedMode = hiresSeedMode
  }
  const hiresSeedVal = asNumber(hires.seed_value ?? hires.seedValue ?? hires.seed)
  if (hiresSeedVal !== undefined) {
    if (hiresSeedVal < 0) {
      state.hires.seedMode = 'random'
    } else {
      state.hires.seedValue = Math.floor(hiresSeedVal)
      if (hiresSeedMode === undefined) state.hires.seedMode = 'fixed'
    }
  }
  updated.push('hires')
}

function applyUpscaleFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
  const upscale = asRecord(args.upscale)
  if (!upscale) return
  if (asBoolean(upscale.enabled) !== undefined) state.upscale.enabled = asBoolean(upscale.enabled)!
  if (asNumber(upscale.factor) !== undefined) state.upscale.factor = asNumber(upscale.factor)!
  if (upscale.engine === 'aurasr' || upscale.engine === 'seedvr2') state.upscale.engine = upscale.engine
  if (asString(upscale.mode) !== undefined) state.upscale.mode = asString(upscale.mode)!
  if (asNumber(upscale.tile) !== undefined) state.upscale.tile = Math.round(asNumber(upscale.tile)!)
  if (asString(upscale.downscale) !== undefined) state.upscale.downscale = asString(upscale.downscale)!
  if (asString(upscale.svr_model ?? upscale.svrModel) !== undefined) {
    state.upscale.svrModel = asString(upscale.svr_model ?? upscale.svrModel)!
  }
  const svrColor = asString(upscale.svr_color_correction ?? upscale.svrColorCorrection)
  if (svrColor !== undefined) state.upscale.svrColorCorrection = svrColor
  const svrInputNoise = asNumber(upscale.svr_input_noise ?? upscale.svrInputNoise)
  if (svrInputNoise !== undefined) state.upscale.svrInputNoise = svrInputNoise
  const svrLatentNoise = asNumber(upscale.svr_latent_noise ?? upscale.svrLatentNoise)
  if (svrLatentNoise !== undefined) state.upscale.svrLatentNoise = svrLatentNoise
  const svrTiledVae = asBoolean(upscale.svr_tiled_vae ?? upscale.svrTiledVae)
  if (svrTiledVae !== undefined) state.upscale.svrTiledVae = svrTiledVae
  updated.push('upscale')
}

function applyFaceDetailerFields(args: Record<string, unknown>, state: ModelState, updated: string[]): void {
  const faceDetailer = asRecord(args.face_detailer) ?? asRecord(args.faceDetailer)
  if (!faceDetailer) return
  if (asBoolean(faceDetailer.enabled) !== undefined) state.faceDetailer.enabled = asBoolean(faceDetailer.enabled)!
  const detModel = asString(faceDetailer.detection_model ?? faceDetailer.detectionModel)
  if (detModel !== undefined) state.faceDetailer.detectionModel = detModel
  const useSam = asBoolean(faceDetailer.use_sam ?? faceDetailer.useSam)
  if (useSam !== undefined) state.faceDetailer.useSam = useSam
  if (asNumber(faceDetailer.denoise) !== undefined) state.faceDetailer.denoise = asNumber(faceDetailer.denoise)!
  if (asNumber(faceDetailer.steps) !== undefined) state.faceDetailer.steps = Math.round(asNumber(faceDetailer.steps)!)
  if (asString(faceDetailer.prompt) !== undefined) state.faceDetailer.prompt = asString(faceDetailer.prompt)!
  if (asNumber(faceDetailer.cfg) !== undefined) state.faceDetailer.cfg = asNumber(faceDetailer.cfg)!
  if (asString(faceDetailer.sampler) !== undefined) state.faceDetailer.sampler = asString(faceDetailer.sampler)!
  if (asString(faceDetailer.scheduler) !== undefined) state.faceDetailer.scheduler = asString(faceDetailer.scheduler)!
  const guideSize = asNumber(faceDetailer.guide_size ?? faceDetailer.guideSize)
  if (guideSize !== undefined) state.faceDetailer.guideSize = Math.round(guideSize)
  const cropFactor = asNumber(faceDetailer.crop_factor ?? faceDetailer.cropFactor)
  if (cropFactor !== undefined) state.faceDetailer.cropFactor = cropFactor
  const bboxThreshold = asNumber(faceDetailer.bbox_threshold ?? faceDetailer.bboxThreshold)
  if (bboxThreshold !== undefined) state.faceDetailer.bboxThreshold = bboxThreshold
  if (asNumber(faceDetailer.feather) !== undefined) state.faceDetailer.feather = Math.round(asNumber(faceDetailer.feather)!)
  updated.push('face_detailer')
}

function applyRefsAndVideoFields(
  args: Record<string, unknown>,
  gen: GenerateStore,
  state: ModelState,
  updated: string[],
): void {
  const resolution = asString(args.resolution)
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
  if (!video || !state.video) return
  if (video.mode === 't2v' || video.mode === 'i2v' || video.mode === 'ref') state.video.mode = video.mode
  if (video.ref_image !== undefined || video.refImage !== undefined) {
    const rawRef = video.ref_image !== undefined ? video.ref_image : video.refImage
    const nextRef = typeof rawRef === 'string' ? rawRef : ''
    state.video.refImage = nextRef
    if (!nextRef && state.video.resolution === 'ref') {
      state.video.resolution = 'custom'
    }
  }
  if (video.last_image !== undefined || video.lastImage !== undefined) {
    const rawLast = video.last_image !== undefined ? video.last_image : video.lastImage
    state.video.lastImage = typeof rawLast === 'string' ? rawLast : ''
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
  const vw = asNumber(video.width)
  const vh = asNumber(video.height)
  if (vw !== undefined) {
    state.video.width = Math.round(vw)
  }
  if (vh !== undefined) {
    state.video.height = Math.round(vh)
  }
  if (videoRes === undefined && resolution === undefined && (vw !== undefined || vh !== undefined)) {
    state.video.resolution = matchResolutionPreset(gen.currentConfig, state.video.width, state.video.height, true)
  }
  if (Array.isArray(video.refs)) {
    const refs: RefItem[] = []
    for (const raw of video.refs) {
      const r = asRecord(raw)
      if (!r || typeof r.name !== 'string') continue
      const type = r.type === 'video' || r.type === 'audio' ? r.type : 'image'
      refs.push({ type, name: r.name })
    }
    state.video.refs = refs
  }
  updated.push('video')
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
        return await runGenerateSubmit(args, ensureGenerateReady)
      case 'ui_generate_interrupt':
        return await runGenerateInterrupt(args, generateExecutor)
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
