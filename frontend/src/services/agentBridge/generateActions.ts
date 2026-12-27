import { useGenerateStore } from '@/stores/generate'
import { useGenerateQueueStore } from '@/stores/generateQueue'
import { useBackgroundRunStore } from '@/stores/backgroundRun'
import { useApiFetch } from '@/composables/useApiFetch'
import { MODEL_TYPES } from '@/config/model-types'
import type {
  AgentDependencySnapshot,
  GenerateExecutor,
  GenerateReadyState,
  UiToolExecutionResult,
} from '@/services/agentBridge'
import { asBoolean, asString, findWhitelistDownloadHint } from './helpers'

export async function buildGenerateStateSummary(
  generateExecutor: GenerateExecutor | null,
  opts?: { includeFeatureReadiness?: boolean },
) {
  const gen = useGenerateStore()
  const queue = useGenerateQueueStore()
  const bg = useBackgroundRunStore()
  const state = gen.currentState
  if (!state) {
    return null
  }
  if (gen.missingRefs.some(m => m.arch === gen.activeModelType)) {
    await gen.checkMissingFiles().catch(() => {})
  }
  const depSnap = generateExecutor?.getDependencySnapshot
    ? await generateExecutor.getDependencySnapshot({ includeFeatureReadiness: opts?.includeFeatureReadiness }).catch(() => ({} as AgentDependencySnapshot))
    : {}
  const activeCns: Record<string, unknown> = {}
  for (const [k, cn] of Object.entries(state.controlNets || {})) {
    if (cn.enabled || cn.image) {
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

  const modelCfg = MODEL_TYPES[gen.activeModelType]
  const hasSubModes = Boolean(
    (modelCfg?.modes && modelCfg.modes.length > 1) ||
    (modelCfg?.videoModes && modelCfg.videoModes.length > 1) ||
    state.video,
  )

  return {
    active_task: gen.activeTask,
    active_model_type: gen.activeModelType,
    ...(hasSubModes ? { mode: state.video?.mode ?? state.mode } : {}),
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
    batch: modelCfg?.batchLocked || modelCfg?.mediaType === 'video' ? 1 : state.batch,
    prefix: state.prefix,
    format: state.format,
    run_mode: state.runMode,
    max_iterations: state.maxIterations,
    loras: state.loras.map(l => ({ ...l })),
    i2i: state.i2i.enabled || state.i2i.image ? { ...state.i2i } : { enabled: false },
    control_nets: activeCns,
    hires: state.hires.enabled
      ? {
          enabled: true,
          scale: state.hires.scale,
          upscale_method: state.hires.upscaleMethod,
          denoise: state.hires.denoise,
          steps: state.hires.steps,
          cfg: state.hires.cfg,
          sampler: state.hires.sampler,
          scheduler: state.hires.scheduler,
          seed_mode: state.hires.seedMode,
          seed_value: state.hires.seedValue,
        }
      : { enabled: false },
    upscale: state.upscale.enabled ? { ...state.upscale } : { enabled: false },
    face_detailer: state.faceDetailer.enabled ? { ...state.faceDetailer } : { enabled: false },
    refs: state.refs,
    video: state.video ? { ...state.video } : undefined,
    missing_refs: gen.missingRefs
      .filter(m => m.arch === gen.activeModelType)
      .map(m => ({ arch: m.arch, field: m.field, name: m.name, path: m.path, ...findWhitelistDownloadHint(m.path) })),
    ...(depSnap.missing ? { missing_dependencies: depSnap.missing } : {}),
    ...(depSnap.feature_ready ? { feature_ready: depSnap.feature_ready } : {}),
    queue_count: queue.queueCount,
    background_run: {
      state: bg.state,
      iteration: bg.iteration,
      max_iterations: bg.maxIterations,
    },
  }
}

export async function runGenerateSubmit(
  args: Record<string, unknown>,
  ensureGenerateReady: (timeoutMs?: number) => Promise<{
    ok: boolean
    executor?: GenerateExecutor
    state?: GenerateReadyState
    error?: string
  }>,
): Promise<UiToolExecutionResult> {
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

  const bg = useBackgroundRunStore()
  return {
    ok: true,
    result: {
      submitted: true,
      mode: res.mode,
      prompt_id: res.prompt_id ?? null,
      warnings: res.warnings,
      ...(res.mode === 'background'
        ? {
            background_run: {
              state: bg.state,
              iteration: bg.iteration,
              max_iterations: bg.maxIterations,
            },
          }
        : {}),
    },
  }
}

export async function runGenerateInterrupt(
  args: Record<string, unknown>,
  generateExecutor: GenerateExecutor | null,
): Promise<UiToolExecutionResult> {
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
  const { getResult, postResult, delResult } = useApiFetch()
  const notFoundPromptIds: string[] = []
  const deleteErrors: Record<string, string> = {}

  // 1. 若需要停止后台连跑，先置停 worker，避免它在清队列/中断期间继续提交新任务。
  if (target === 'background' || (target === 'auto' && bg.state === 'running')) {
    const stopRes = await bg.stopDetailed()
    stoppedBackground = stopRes.ok
    if (stopRes.stoppedComfyui) {
      stoppedComfyui = true
    }
  }

  // 2. 清队列或删待执行项必须在 interrupt 之前，防止当前任务中断瞬间下一条 pending 抢跑进入运行态。
  if (clearQueue) {
    const res = await delResult('/api/comfyui/queue', undefined, { silent: true })
    clearedQueue = res.ok
    if (!res.ok) {
      deleteErrors._clear = res.error || `HTTP ${res.status}`
    }
  } else if (deleteIds.length > 0) {
    // ComfyUI /queue delete 仅对 queue_pending 生效且对运行中/不存在的 ID 仍返回 200，需先核对当前队列。
    let runningSet: Set<string> | null = null
    let pendingSet: Set<string> | null = null
    const qRes = await getResult<{
      queue_running?: unknown[][]
      queue_pending?: unknown[][]
      error_key?: string
    }>('/api/comfyui/queue', { silent: true })
    if (qRes.ok && qRes.data && !qRes.data.error_key) {
      runningSet = new Set(
        (Array.isArray(qRes.data.queue_running) ? qRes.data.queue_running : [])
          .map(item => (Array.isArray(item) && item[1] !== undefined ? String(item[1]) : ''))
          .filter(Boolean),
      )
      pendingSet = new Set(
        (Array.isArray(qRes.data.queue_pending) ? qRes.data.queue_pending : [])
          .map(item => (Array.isArray(item) && item[1] !== undefined ? String(item[1]) : ''))
          .filter(Boolean),
      )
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
      const res = await delResult(`/api/comfyui/queue/${encodeURIComponent(pid)}`, undefined, { silent: true })
      if (res.ok) {
        deletedPromptIds.push(pid)
      } else {
        deleteErrors[pid] = res.error || `HTTP ${res.status}`
      }
    }
  }

  // 3. 最后中断当前正在运行的 ComfyUI 任务（空闲时不虚报 stopped_comfyui=true）。
  let alreadyIdle = false
  if (target === 'comfyui' || (target === 'auto' && !stoppedBackground)) {
    let hasRunning: boolean | null = null
    const qRes = await getResult<{ queue_running?: unknown[]; error_key?: string }>(
      '/api/comfyui/queue',
      { silent: true },
    )
    if (qRes.ok && qRes.data && !qRes.data.error_key && Array.isArray(qRes.data.queue_running)) {
      hasRunning = qRes.data.queue_running.length > 0
    }

    if (hasRunning === false) {
      stoppedComfyui = false
      alreadyIdle = !stoppedBackground && !clearedQueue && deletedPromptIds.length === 0
    } else if (generateExecutor) {
      stoppedComfyui = await generateExecutor.interrupt()
    } else {
      const res = await postResult('/api/comfyui/interrupt', undefined, { silent: true })
      stoppedComfyui = res.ok
    }
  }

  if (clearQueue || deleteIds.length > 0 || stoppedComfyui || stoppedBackground) {
    void queue.loadQueue().catch(() => {})
  }

  const anyActionRequested = target !== 'none' || clearQueue || deleteIds.length > 0
  const anySucceeded = stoppedBackground || stoppedComfyui || clearedQueue || deletedPromptIds.length > 0 || alreadyIdle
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
      ...(alreadyIdle ? { already_idle: true } : {}),
      ...(deletedPromptIds.length > 0 ? { deleted_prompt_ids: deletedPromptIds } : {}),
      ...(runningPromptIds.length > 0 ? { running_prompt_ids: runningPromptIds } : {}),
      ...(notFoundPromptIds.length > 0 ? { not_found_prompt_ids: notFoundPromptIds } : {}),
      ...(Object.keys(deleteErrors).length > 0 ? { errors: deleteErrors } : {}),
    },
    ...(ok ? {} : { error: errorMessage }),
  }
}
