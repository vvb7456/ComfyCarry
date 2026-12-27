import { ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useApiFetch } from '@/composables/useApiFetch'
import { useConfirm } from '@/composables/useConfirm'
import { useToast } from '@/composables/useToast'
import { useGenerateStore } from '@/stores/generate'
import { usePromptSettings } from '@/composables/generate/usePromptSettings'
import { normalizePrompt } from '@/utils/prompt'
import { requiredLoras } from '@/config/component-registry'
import { packagingOf } from '@/composables/generate/useGenerateOptions'
import { validateBaseReadiness } from '@/composables/generate/validateRun'
import type { GenerateOptionsReturn } from '@/composables/generate/useGenerateOptions'
import type { ExecState } from '@/composables/useExecTracker'

interface SubmitResponse {
  prompt_id: string
  status: string
}

export interface ValidateDetailedResult {
  ok: boolean
  errors: string[]
  warnings: string[]
}

export interface SubmitDetailedResult {
  ok: boolean
  prompt_id?: string
  errors: string[]
  warnings: string[]
  error?: string
}

export function useGenerateSubmit(
  execState: Ref<ExecState | null>,
  options: GenerateOptionsReturn,
  onInvalid?: () => void,
) {
  const { post: apiPost, postResult: apiPostResult } = useApiFetch()
  const { t } = useI18n({ useScope: 'global' })
  const { confirm } = useConfirm()
  const { toast } = useToast()
  const store = useGenerateStore()

  const submitting = ref(false)

  /**
   * 视频架构 variant 推导 — 与后端 generate_service.py `_VIDEO_ARCHS` 分支的
   * `{"wan22_i2v": "i2v", "wan22_t2v": "t2v", "wan22_5b": "5b"}` 映射逐字一致。
   * 非 _VIDEO_ARCHS 条目返回 null。
   */
  function videoVariant(modelType: string): 'i2v' | 't2v' | '5b' | 'h3' | 'h3ref' | 'ltx25' | null {
    if (modelType === 'wan22_i2v') return 'i2v'
    if (modelType === 'wan22_t2v') return 't2v'
    if (modelType === 'wan22_5b') return '5b'
    if (modelType === 'minimax_h3') return 'h3'
    if (modelType === 'minimax_h3_ref') return 'h3ref'
    if (modelType === 'ltx25' || modelType === 'ltx25_distilled') return 'ltx25'
    return null
  }

  /**
   * 当前选中模型的包装形态: 调 packagingOf helper, 与 ModelTab.vue
   * 的 selectedPackaging 共用同一判据 (旧实现此处 checkpoint 优先, selectedPackaging
   * unet 优先, 脏数据下会分叉)。validate() 与 buildPayload() 各自独立调用, 二者
   * 必须得出同一结论, 故抽此处单点推导。
   */
  function resolvePackaging() {
    const state = store.currentState
    const modelType = store.activeModelType
    const activeConfig = store.currentConfig
    const selectedPackaging = packagingOf(
      state.checkpoint || state.unet,
      activeConfig,
      options.checkpoints.value.map(m => m.name),
    )
    return { modelType, activeConfig, selectedPackaging }
  }

  function fail(message: string): false {
    toast(message, 'error')
    onInvalid?.()
    return false
  }

  async function validateDetailed(opts?: {
    skipConfirm?: boolean
    silent?: boolean
    translate?: (key: string, params?: Record<string, unknown>) => string
    rawModuleKeys?: boolean
  }): Promise<ValidateDetailedResult> {
    const skipConfirm = opts?.skipConfirm ?? false
    const silent = opts?.silent ?? false
    const tr = opts?.translate ?? ((key: string, params?: Record<string, unknown>) => (params ? t(key, params) : t(key)))
    const state = store.currentState
    const errors: string[] = []
    const warnings: string[] = []

    if (execState.value) {
      const msg = tr('generate.msg.wait_workflow')
      if (!silent) toast(msg, 'warning')
      errors.push(msg)
      return { ok: false, errors, warnings }
    }

    const { activeConfig, selectedPackaging } = resolvePackaging()

    if (activeConfig) {
      const readinessErr = validateBaseReadiness(state, activeConfig, selectedPackaging, tr)
      if (readinessErr) {
        if (!silent) fail(readinessErr)
        errors.push(readinessErr)
        return { ok: false, errors, warnings }
      }
    }
    if (!state.positive.trim()) {
      const msg = tr('generate.error.no_prompt')
      if (!silent) fail(msg)
      errors.push(msg)
      return { ok: false, errors, warnings }
    }

    const isCnSupported = (type: string) => Boolean(
      activeConfig?.controlNetEnabled
      && (!activeConfig.controlTypes || activeConfig.controlTypes.includes(type)),
    )
    const isI2iSupported = Boolean(activeConfig?.modules.includes('i2i'))

    const inactiveModules: string[] = []
    for (const [type, cn] of Object.entries(state.controlNets)) {
      if (isCnSupported(type) && !cn.enabled && cn.image) {
        inactiveModules.push(opts?.rawModuleKeys ? type : tr(`generate.modules.${type}`))
      }
    }
    if (isI2iSupported && !state.i2i.enabled && state.i2i.image) {
      inactiveModules.push(opts?.rawModuleKeys ? 'i2i' : tr('generate.modules.i2i'))
    }

    if (inactiveModules.length > 0) {
      const warnMsg = tr('generate.confirm.modules_not_enabled.message', { modules: inactiveModules.join(', ') })
      warnings.push(warnMsg)
      if (!skipConfirm) {
        const proceed = await confirm({
          title: t('generate.confirm.modules_not_enabled.title'),
          message: warnMsg,
          confirmText: t('generate.confirm.modules_not_enabled.button'),
          dontAskKey: 'gen_skip_inactive_warn',
        })
        if (!proceed) return { ok: false, errors: [warnMsg], warnings }
      }
    }

    for (const [type, cn] of Object.entries(state.controlNets)) {
      if (isCnSupported(type) && cn.enabled) {
        if (!cn.model) {
          const msg = tr('generate.error.cn_no_model', { type })
          if (!silent) fail(msg)
          errors.push(msg)
          return { ok: false, errors, warnings }
        }
        if (!cn.image) {
          const msg = tr('generate.error.cn_no_ref', { type })
          if (!silent) fail(msg)
          errors.push(msg)
          return { ok: false, errors, warnings }
        }
      }
    }

    if (isI2iSupported && state.i2i.enabled && !state.i2i.image) {
      const msg = tr('generate.error.i2i_no_ref')
      if (!silent) fail(msg)
      errors.push(msg)
      return { ok: false, errors, warnings }
    }

    if (isI2iSupported && state.i2i.enabled && state.i2i.image && state.i2i.mode === 'inpaint' && !state.i2i.mask) {
      const warnMsg = tr('generate.confirm.inpaint_no_mask.message')
      warnings.push(warnMsg)
      if (!skipConfirm) {
        const proceed = await confirm({
          title: t('generate.confirm.inpaint_no_mask.title'),
          message: warnMsg,
          confirmText: t('generate.confirm.inpaint_no_mask.button'),
          dontAskKey: 'gen_inpaint_no_mask_warn',
        })
        if (!proceed) return { ok: false, errors: [warnMsg], warnings }
      }
    }

    return { ok: true, errors, warnings }
  }

  async function validate(): Promise<boolean> {
    const res = await validateDetailed({ skipConfirm: false, silent: false })
    return res.ok
  }

  function buildPayload(opts?: { randomSeedWriteback?: boolean }): Record<string, unknown> {
    const randomSeedWriteback = opts?.randomSeedWriteback ?? true
    const state = store.currentState

    let seed: number
    if (state.seedMode === 'random') {
      seed = Math.floor(Math.random() * 4294967295) // 0 ~ 2^32-1
      if (randomSeedWriteback) {
        state.seedValue = seed
      }
    } else {
      seed = state.seedValue
    }

    // resolvePackaging 提前到 loras/controlnets 组装之前 — video 分支需读 mediaType
    // 决定是否给 loras 附加 apply 字段。
    const { modelType, activeConfig, selectedPackaging } = resolvePackaging()

    // 视频双段 LoRA 的 apply (high/low/both) 透传给后端 build_wan22_workflow;
    // 图像架构无此字段, l.apply 为 undefined 不会进 payload (builder 不读)。
    // 图像侧 payload 一字不变 (回归保护): 仅当当前架构为 video 时才附加 apply。
    const isVideoArch = activeConfig?.mediaType === 'video'
    const loras = state.loras
      .filter(l => l.enabled && l.name)
      .map(l => {
        const entry: { name: string; strength: number; apply?: 'high' | 'low' | 'both' } = {
          name: l.name,
          strength: l.strength,
        }
        if (isVideoArch && l.apply) entry.apply = l.apply
        return entry
      })

    const controlnets = Object.entries(state.controlNets)
      .filter(([type, cn]) => activeConfig.controlNetEnabled
        && (!activeConfig.controlTypes || activeConfig.controlTypes.includes(type))
        && cn.enabled && cn.model && cn.image)
      .map(([type, cn]) => ({
        type,
        model: cn.model,
        image: cn.image,
        strength: cn.strength,
        start_percent: cn.start,
        end_percent: cn.end,
      }))

    if (!activeConfig.dualUnet) {
      for (const file of requiredLoras(activeConfig.runtimeKey!, {
        fast: state.fast, mode: state.video?.mode ?? state.mode,
      })) {
        if (!loras.some(lora => lora.name === file.filename || lora.name.endsWith('/' + file.filename))) {
          loras.unshift({ name: file.filename, strength: 1 })
        }
      }
    }

    const { settings: ps } = usePromptSettings()
    const nOpts = {
      comma: ps.normalize_comma,
      period: ps.normalize_period,
      bracket: ps.normalize_bracket,
      underscore: ps.normalize_underscore,
    }

    // 视频架构: 独立 payload 组装, 字段名与后端 generate_service.py 逐字对齐
    if (activeConfig?.mediaType === 'video') {
      const variant = videoVariant(activeConfig.runtimeKey!)
      const v = state.video

      if (variant === 'h3') {
        const isI2v = v?.mode === 'i2v'
        const h3payload: Record<string, unknown> = {
          model_type: activeConfig.runtimeKey,
          mode: isI2v ? 'i2v' : 't2v',
          positive_prompt: normalizePrompt(state.positive, nOpts),
          unet: state.unet,
          clip: state.clip,
          vae: state.vae,
          audio_vae: state.audioVae,
          start_image: isI2v ? (v?.refImage ?? '') : '',
          last_image: isI2v ? (v?.lastImage ?? '') : '',
          width: v?.width ?? state.width,
          height: v?.height ?? state.height,
          duration_s: Math.round(v?.durationS ?? 5),  // 整数秒 4-15
          batch_size: 1,  // 视频不支持批量 (后端恒纠正为 1)
          seed,
          steps: state.steps,
          sampler: state.sampler,
          scheduler: state.scheduler,
          save_prefix: state.prefix,
          output_format: 'png',  // 通过后端 output_format 枚举校验; 视频走 SaveVideo, 该字段被忽略
          loras,
        }
        return { ...h3payload, controlnets, fast: state.fast }
      }

      // Ref2VA: refs = {type, name}[], 同 type 内顺序 = 引用编号
      if (variant === 'h3ref') {
        const h3refPayload: Record<string, unknown> = {
          model_type: activeConfig.runtimeKey,
          positive_prompt: normalizePrompt(state.positive, nOpts),
          unet: state.unet,
          clip: state.clip,
          vae: state.vae,
          audio_vae: state.audioVae,
          refs: (v?.refs ?? []).map(r => ({ type: r.type, name: r.name })),
          width: v?.width ?? state.width,
          height: v?.height ?? state.height,
          duration_s: Math.round(v?.durationS ?? 5),  // 整数秒 4-15
          batch_size: 1,  // 视频不支持批量
          seed,
          steps: state.steps,
          sampler: state.sampler,
          scheduler: state.scheduler,
          save_prefix: state.prefix,
          output_format: 'png',
          loras,
          controlnets,
          fast: state.fast,
        }
        return h3refPayload
      }

      if (variant === 'ltx25') {
        const isI2v = v?.mode === 'i2v'
        const isFast = !!state.fast || activeConfig.key === 'ltx25_distilled'
        return {
          model_type: activeConfig.runtimeKey,
          mode: isI2v ? 'i2v' : 't2v',
          positive_prompt: normalizePrompt(state.positive, nOpts),
          negative_prompt: isFast ? '' : normalizePrompt(state.negative, nOpts),
          unet: state.unet,
          clip: state.clip,
          vae: state.vae,
          audio_vae: state.audioVae,
          start_image: isI2v ? (v?.refImage ?? '') : '',
          last_image: isI2v ? (v?.lastImage ?? '') : '',
          width: v?.width ?? state.width,
          height: v?.height ?? state.height,
          duration_s: Math.round(v?.durationS ?? 5),
          batch_size: 1,
          seed,
          steps: state.steps,
          cfg: isFast ? 1.0 : state.cfg,
          sampler: state.sampler,
          scheduler: state.scheduler,
          save_prefix: state.prefix,
          output_format: 'png',
          loras,
          fast: isFast,
        }
      }

      const is14b = variant === 'i2v' || variant === 't2v'
      const needStart = v?.mode === 'i2v'
      const startImage = needStart ? (v?.refImage ?? '') : ''

      const vpayload: Record<string, unknown> = {
        model_type: activeConfig.runtimeKey,
        positive_prompt: normalizePrompt(state.positive, nOpts),
        negative_prompt: normalizePrompt(state.negative, nOpts),
        width: v?.width ?? state.width,
        height: v?.height ?? state.height,
        batch_size: 1, // 视频不支持批量 (后端恒纠正为 1)
        seed,
        steps: state.steps,
        cfg: state.cfg,
        sampler: state.sampler,
        scheduler: state.scheduler,
        save_prefix: state.prefix,
        // output_format 仅对图像 WASImageSave 有效; 视频走 SaveVideo(mp4/h264), 该字段被忽略。
        // 传 'png' (图像默认) 以通过后端 output_format 枚举校验; mp4 锁定在 builder 端实现。
        output_format: 'png',
        loras,
      }
      // 14B 双权重 (unet_high/unet_low); 5B 单权重 (unet)
      if (is14b) {
        vpayload.unet_high = state.unetHigh
        vpayload.unet_low = state.unetLow
      } else {
        vpayload.unet = state.unet
      }
      vpayload.clip = state.clip
      vpayload.vae = state.vae
      vpayload.start_image = startImage
      vpayload.last_image = needStart ? v?.lastImage ?? '' : ''
      if (variant === '5b' && v?.mode) {
        vpayload.mode = v.mode
      }
      // 时长 (秒) — 后端按 frames = fps×duration+1 换算帧数
      vpayload.duration_s = v?.durationS ?? 5
      if (is14b) {
        vpayload.speed = state.fast ? 'fast' : 'standard'
      }
      return vpayload
    }

    // 软架构条目 (pony/illustrious/noobai) 提交时用 workflowType 'sdxl',
    // 其余 entry 用自身 key。
    const submitModelType = activeConfig?.workflowType ?? modelType

    const payload: Record<string, unknown> = {
      model_type: submitModelType,
      positive_prompt: normalizePrompt(state.positive, nOpts),
      negative_prompt: normalizePrompt(state.negative, nOpts),
      width: state.width,
      height: state.height,
      batch_size: activeConfig?.batchLocked ? 1 : state.batch,
      seed,
      steps: state.steps,
      cfg: state.cfg,
      sampler: state.sampler,
      scheduler: state.scheduler,
      save_prefix: state.prefix,
      output_format: state.format,
      loras,
      controlnets,
      refs: state.mode === 'ref' ? state.refs : [],
      fast: state.fast,
    }

    // 架构专属参数: flux2klein/flux2dev 的 guider_mode 在此注入, 后端按字段分支
    if (activeConfig?.extraParams) {
      Object.assign(payload, activeConfig.extraParams)
    }

    payload.packaging = selectedPackaging
    if (selectedPackaging === 'split') {
      payload.unet = state.unet
      payload.clip = state.clip
      payload.vae = state.vae
      if (activeConfig?.dualClip) {
        payload.clip2 = state.clip2
      }
    } else {
      payload.checkpoint = state.checkpoint
      if (state.clipSkip > 1) payload.clip_skip = state.clipSkip
      if (state.vaeOverride) payload.vae = state.vaeOverride
    }

    if (activeConfig?.modules.includes('i2i') && state.i2i.enabled && state.i2i.image) {
      if (state.i2i.mode === 'inpaint' && state.i2i.mask) {
        payload.inpaint_image = state.i2i.image
        payload.inpaint_mask = state.i2i.mask
        payload.inpaint_denoise = state.i2i.denoise
        payload.inpaint_grow_mask_by = state.i2i.growMaskBy
      } else {
        payload.i2i_image = state.i2i.image
        payload.i2i_denoise = state.i2i.denoise
      }
    }

    if (state.upscale.enabled) {
      payload.upscale_enabled = true
      payload.upscale_factor = state.upscale.factor
      payload.upscale_engine = state.upscale.engine
      payload.upscale_mode = state.upscale.mode
      payload.upscale_tile_batch_size = state.upscale.tile
      payload.upscale_downscale_method = state.upscale.downscale
      if (state.upscale.engine === 'seedvr2') {
        payload.upscale_svr_model = state.upscale.svrModel
        payload.upscale_svr_color_correction = state.upscale.svrColorCorrection
        payload.upscale_svr_input_noise = state.upscale.svrInputNoise
        payload.upscale_svr_latent_noise = state.upscale.svrLatentNoise
        payload.upscale_svr_tiled_vae = state.upscale.svrTiledVae
      }
    }

    if (state.hires.enabled) {
      payload.hires_enabled = true
      payload.hires_scale = state.hires.scale
      payload.hires_upscale_method = state.hires.upscaleMethod
      payload.hires_denoise = state.hires.denoise
      payload.hires_steps = state.hires.steps
      payload.hires_cfg = state.hires.cfg
      payload.hires_sampler = state.hires.sampler
      payload.hires_scheduler = state.hires.scheduler
      let hiresSeed: number
      if (state.hires.seedMode === 'random') {
        hiresSeed = Math.floor(Math.random() * 4294967295)
        if (randomSeedWriteback) {
          state.hires.seedValue = hiresSeed
        }
      } else {
        hiresSeed = state.hires.seedValue
      }
      payload.hires_seed = hiresSeed
    }

    if (state.faceDetailer.enabled) {
      payload.face_detailer_enabled = true
      payload.face_detailer_model = state.faceDetailer.detectionModel
      payload.face_detailer_denoise = state.faceDetailer.denoise
      payload.face_detailer_steps = state.faceDetailer.steps
      payload.face_detailer_cfg = state.faceDetailer.cfg
      payload.face_detailer_sampler = state.faceDetailer.sampler
      payload.face_detailer_scheduler = state.faceDetailer.scheduler
      payload.face_detailer_guide_size = state.faceDetailer.guideSize
      payload.face_detailer_crop_factor = state.faceDetailer.cropFactor
      payload.face_detailer_bbox_threshold = state.faceDetailer.bboxThreshold
      payload.face_detailer_feather = state.faceDetailer.feather
      payload.face_detailer_use_sam = state.faceDetailer.useSam
      const facePrompt = state.faceDetailer.prompt.trim()
      if (facePrompt) payload.face_detailer_prompt = facePrompt
    }

    return payload
  }

  async function post(payload: Record<string, unknown>): Promise<string | null> {
    submitting.value = true
    try {
      const result = await apiPost<SubmitResponse>('/api/generate/submit', payload)
      // 非 2xx 已由 useApiFetch 统一提示 (error_key 翻译); 这里只判响应体
      if (!result) return null
      if (!result.prompt_id) {
        toast(t('generate.error.prompt_id_missing'), 'error')
        return null
      }
      toast(t('generate.msg.queued'), 'success')
      return result.prompt_id
    } finally {
      submitting.value = false
    }
  }

  async function submitDetailed(opts?: {
    skipConfirm?: boolean
    silent?: boolean
    translate?: (key: string, params?: Record<string, unknown>) => string
    rawModuleKeys?: boolean
  }): Promise<SubmitDetailedResult> {
    if (submitting.value) {
      return { ok: false, errors: ['A submission is already in progress.'], warnings: [] }
    }
    const tr = opts?.translate ?? ((key: string, params?: Record<string, unknown>) => (params ? t(key, params) : t(key)))
    const check = await validateDetailed({
      skipConfirm: opts?.skipConfirm ?? true,
      silent: opts?.silent ?? true,
      translate: opts?.translate,
      rawModuleKeys: opts?.rawModuleKeys,
    })
    if (!check.ok) {
      return {
        ok: false,
        errors: check.errors,
        warnings: check.warnings,
        error: check.errors.join('; '),
      }
    }
    submitting.value = true
    try {
      const res = await apiPostResult<SubmitResponse>('/api/generate/submit', buildPayload(), {
        silent: opts?.silent ?? true,
      })
      if (!res.ok || !res.data) {
        let err = res.error || `HTTP ${res.status}`
        if (opts?.translate && res.errorData && typeof res.errorData === 'object') {
          const ed = res.errorData as Record<string, unknown>
          const rawDetail = typeof ed.detail === 'string' && ed.detail.trim() ? ed.detail.trim() : ''
          const rawKey = typeof ed.error_key === 'string' && ed.error_key.trim() ? ed.error_key.trim() : ''
          const rawParams = ed.error_params && typeof ed.error_params === 'object'
            ? (ed.error_params as Record<string, unknown>)
            : undefined
          if (rawDetail) err = rawKey ? `${opts.translate(rawKey, rawParams)}: ${rawDetail}` : rawDetail
          else if (rawKey) err = opts.translate(rawKey, rawParams)
          else if (typeof ed.error === 'string' && ed.error.trim()) err = ed.error.trim()
        }
        return { ok: false, errors: [err], warnings: check.warnings, error: err }
      }
      if (!res.data.prompt_id) {
        const err = tr('generate.error.prompt_id_missing')
        return { ok: false, errors: [err], warnings: check.warnings, error: err }
      }
      if (!opts?.silent) toast(t('generate.msg.queued'), 'success')
      return {
        ok: true,
        prompt_id: res.data.prompt_id,
        errors: [],
        warnings: check.warnings,
      }
    } finally {
      submitting.value = false
    }
  }

  async function submit(): Promise<string | null> {
    if (submitting.value) return null
    if (!(await validate())) return null
    return post(buildPayload())
  }

  return { submitting, submit, submitDetailed, validate, validateDetailed, buildPayload, post }
}
