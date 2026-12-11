import { MODEL_TYPES, getResolutionLimits } from '@/config/model-types'
import type { useGenerateStore } from '@/stores/generate'
import type { GenerateExecutor } from '@/services/agentBridge'
import { VALID_IMAGE_FORMATS, asNumber, asRecord, asString } from './helpers'

export function validateGenerateSetParams(
  args: Record<string, unknown>,
  gen: ReturnType<typeof useGenerateStore>,
  generateExecutor: GenerateExecutor | null,
): string | null {
  const modelType = asString(args.model_type) ?? asString(args.arch)
  if (modelType && !MODEL_TYPES[modelType]) {
    return `Unknown model_type "${modelType}". Available: ${Object.keys(MODEL_TYPES).join(', ')}`
  }
  const targetConfig = modelType ? MODEL_TYPES[modelType] : gen.currentConfig
  const genOpts = generateExecutor?.getGenerateOptions?.()
  const optionsLoaded = Boolean(genOpts?.loaded)
  const allowedSamplers = genOpts?.samplers ?? []
  const allowedSchedulers = Array.from(new Set([
    ...(targetConfig?.extraSchedulers ?? []),
    ...(genOpts?.schedulers ?? []),
  ]))

  const validateEnum = (
    field: string,
    value: string | undefined,
    allowed: readonly string[],
    opts?: { allowEmpty?: boolean; strictEmpty?: boolean },
  ): string | null => {
    if (value === undefined) return null
    if (opts?.allowEmpty && value === '') return null
    if (allowed.length === 0) {
      if (opts?.strictEmpty) {
        return `Invalid ${field} "${value}": no local models installed for this slot. Call gen_get_options or download a model first.`
      }
      return null
    }
    if (!allowed.includes(value)) {
      const preview = allowed.length > 10
        ? `${allowed.slice(0, 10).join(', ')} ... (${allowed.length} total; call gen_get_options to list all)`
        : allowed.join(', ')
      return `Invalid ${field} "${value}". Available: ${preview}`
    }
    return null
  }

  const rawSampler = asString(args.sampler)
  const rawScheduler = asString(args.scheduler)
  const rawFormat = asString(args.format) ?? asString(args.output_format)
  const rawHires = asRecord(args.hires)
  const rawFaceDetailer = asRecord(args.face_detailer) ?? asRecord(args.faceDetailer)
  const rawVideo = asRecord(args.video)

  const modelCheckOpts = { allowEmpty: true, strictEmpty: optionsLoaded }
  const loraNamesToValidate: string[] = []
  if (Array.isArray(args.loras)) {
    for (const raw of args.loras) {
      const item = asRecord(raw)
      if (item && typeof item.name === 'string' && item.name.trim()) {
        loraNamesToValidate.push(item.name.trim())
      }
    }
  }
  const rawAddLora = asRecord(args.add_lora)
  if (rawAddLora && typeof rawAddLora.name === 'string' && rawAddLora.name.trim()) {
    loraNamesToValidate.push(rawAddLora.name.trim())
  }
  const loraError = optionsLoaded
    ? loraNamesToValidate
        .map(name => validateEnum('lora', name, genOpts?.loras ?? [], modelCheckOpts))
        .find(Boolean) ?? null
    : null

  const resLimits = getResolutionLimits(targetConfig)
  const parseDimsFromRes = (raw?: string): { w: number; h: number } | null => {
    if (!raw) return null
    const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(raw.trim())
    return m ? { w: Number(m[1]), h: Number(m[2]) } : null
  }
  const topResDims = parseDimsFromRes(asString(args.resolution))
  const videoResDims = parseDimsFromRes(asString(rawVideo?.resolution))
  const reqW = asNumber(rawVideo?.width) ?? asNumber(args.width) ?? videoResDims?.w ?? topResDims?.w
  const reqH = asNumber(rawVideo?.height) ?? asNumber(args.height) ?? videoResDims?.h ?? topResDims?.h
  const checkDim = (field: string, val: number | undefined): string | null => {
    if (val === undefined) return null
    const rounded = Math.round(val)
    if (rounded < resLimits.min || rounded > resLimits.max) {
      return `Invalid ${field} ${rounded}. Allowed range for ${targetConfig?.key ?? 'current model'}: ${resLimits.min}-${resLimits.max} (step ${resLimits.step}).`
    }
    return null
  }
  let pixelBudgetError: string | null = null
  if (resLimits.maxPixels && (reqW !== undefined || reqH !== undefined)) {
    const curState = modelType ? gen.modelStates[modelType] : gen.currentState
    const effW = reqW !== undefined ? Math.round(reqW) : (curState?.video?.width ?? 0)
    const effH = reqH !== undefined ? Math.round(reqH) : (curState?.video?.height ?? 0)
    if (effW > 0 && effH > 0 && effW * effH > resLimits.maxPixels) {
      pixelBudgetError = `Requested video dimensions ${effW}x${effH} (${effW * effH} px) exceed max pixel budget ${resLimits.maxPixels} for ${targetConfig?.key ?? 'video model'}.`
    }
  }

  return (
    validateEnum('sampler', rawSampler, allowedSamplers) ||
    validateEnum('scheduler', rawScheduler, allowedSchedulers) ||
    validateEnum('hires.sampler', asString(rawHires?.sampler), allowedSamplers, { allowEmpty: true }) ||
    validateEnum('hires.scheduler', asString(rawHires?.scheduler), allowedSchedulers, { allowEmpty: true }) ||
    validateEnum('face_detailer.sampler', asString(rawFaceDetailer?.sampler), allowedSamplers, { allowEmpty: true }) ||
    validateEnum('face_detailer.scheduler', asString(rawFaceDetailer?.scheduler), allowedSchedulers, { allowEmpty: true }) ||
    (optionsLoaded ? (
      validateEnum('checkpoint', asString(args.checkpoint), genOpts?.checkpoints ?? [], modelCheckOpts) ||
      validateEnum('unet', asString(args.unet), genOpts?.unets ?? [], modelCheckOpts) ||
      validateEnum('unet_high', asString(args.unet_high) ?? asString(args.unetHigh), genOpts?.unets ?? [], modelCheckOpts) ||
      validateEnum('unet_low', asString(args.unet_low) ?? asString(args.unetLow), genOpts?.unets ?? [], modelCheckOpts) ||
      validateEnum('clip', asString(args.clip), genOpts?.clips ?? [], modelCheckOpts) ||
      validateEnum('clip2', asString(args.clip2), genOpts?.clips ?? [], modelCheckOpts) ||
      validateEnum('vae', asString(args.vae), genOpts?.vaes ?? [], modelCheckOpts) ||
      validateEnum('vae_override', asString(args.vae_override) ?? asString(args.vaeOverride), genOpts?.vaes ?? [], modelCheckOpts) ||
      validateEnum('audio_vae', asString(args.audio_vae) ?? asString(args.audioVae), genOpts?.vaes ?? [], modelCheckOpts) ||
      loraError
    ) : null) ||
    checkDim('width', reqW) ||
    checkDim('height', reqH) ||
    pixelBudgetError ||
    (rawFormat !== undefined && !VALID_IMAGE_FORMATS.has(rawFormat.toLowerCase())
      ? `Invalid format "${rawFormat}". Available: png, jpeg, webp, tiff, bmp`
      : null)
  )
}
