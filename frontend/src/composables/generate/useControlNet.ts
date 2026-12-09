import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useGenerateStore, type ControlNetState } from '@/stores/generate'
import { useRefImagePicker } from './useRefImagePicker'
import { useToast } from '@/composables/useToast'
import { checkArchCompat } from '@/config/model-types'
import { getCnDepGroup, type CnBranch } from '@/composables/generate/modelDepConfigs'
import { apiErrorText } from '@/utils/apiError'
import type { IconName } from '@/config/icon-codepoints'

const CN_SUBFOLDERS: Record<string, string> = {
  pose: 'openpose',
  canny: 'canny',
  depth: 'depth',
  lineart: 'lineart',
  tile: 'tile',
}

const CN_REF_KEYS: Record<string, string> = {
  pose: 'generate.controlnet.ref_pose',
  canny: 'generate.controlnet.ref_canny',
  depth: 'generate.controlnet.ref_depth',
  lineart: 'generate.controlnet.ref_lineart',
  tile: 'generate.controlnet.ref_tile',
}

const CN_STRENGTH_HELP_KEYS: Record<string, string> = {
  pose: 'generate.controlnet.strength_help_pose',
  canny: 'generate.controlnet.strength_help_canny',
  depth: 'generate.controlnet.strength_help_depth',
  lineart: 'generate.controlnet.strength_help_lineart',
  tile: 'generate.controlnet.strength_help_tile',
}

export const CN_LABEL_KEYS: Record<string, string> = {
  pose: 'generate.controlnet.bone_map',
  canny: 'generate.controlnet.edge_map',
  depth: 'generate.controlnet.depth_map',
  lineart: 'generate.controlnet.lineart_map',
  tile: 'generate.controlnet.tile_map',
}

export interface PPParamDef {
  key: string
  labelKey: string
  type: 'toggle' | 'slider' | 'select'
  default: number | boolean
  helpKey?: string
  min?: number
  max?: number
  step?: number
  options?: { value: number; label: string }[]
}

export interface PPTypeDef {
  titleKey: string
  icon: IconName
  params: PPParamDef[]
}

export const PP_PARAMS_DEF: Record<CnType, PPTypeDef> = {
  lineart: {
    titleKey: 'generate.controlnet.lineart_map', icon: 'line_curve',
    params: [{ key: 'resolution', labelKey: 'generate.controlnet.detect_resolution', type: 'select', default: 1024,
      options: [{ value: 512, label: '512' }, { value: 768, label: '768' }, { value: 1024, label: '1024' }, { value: 1536, label: '1536' }] }],
  },
  tile: { titleKey: 'generate.controlnet.tile_map', icon: 'image', params: [] },
  pose: {
    titleKey: 'generate.controlnet.bone_map',
    icon: 'accessibility_new',
    params: [
      { key: 'detect_body', labelKey: 'generate.controlnet.detect_body', type: 'toggle', default: true },
      { key: 'detect_hand', labelKey: 'generate.controlnet.detect_fingers', type: 'toggle', default: true },
      { key: 'detect_face', labelKey: 'generate.controlnet.detect_face', type: 'toggle', default: true },
      {
        key: 'resolution', labelKey: 'generate.controlnet.detect_resolution', type: 'select', default: 1024,
        options: [{ value: 512, label: '512' }, { value: 768, label: '768' }, { value: 1024, label: '1024' }, { value: 1536, label: '1536' }],
      },
    ],
  },
  canny: {
    titleKey: 'generate.controlnet.edge_map',
    icon: 'line_curve',
    params: [
      { key: 'low_threshold', labelKey: 'generate.controlnet.low_threshold', helpKey: 'generate.controlnet.low_threshold_help', type: 'slider', min: 0, max: 255, step: 1, default: 100 },
      { key: 'high_threshold', labelKey: 'generate.controlnet.high_threshold', helpKey: 'generate.controlnet.high_threshold_help', type: 'slider', min: 0, max: 255, step: 1, default: 200 },
      {
        key: 'resolution', labelKey: 'generate.controlnet.detect_resolution', helpKey: 'generate.controlnet.detect_resolution_help', type: 'select', default: 1024,
        options: [{ value: 512, label: '512' }, { value: 768, label: '768' }, { value: 1024, label: '1024' }, { value: 1536, label: '1536' }],
      },
    ],
  },
  depth: {
    titleKey: 'generate.controlnet.depth_map',
    icon: 'terrain',
    params: [
      {
        key: 'resolution', labelKey: 'generate.controlnet.detect_resolution', type: 'select', default: 1024,
        options: [{ value: 512, label: '512' }, { value: 768, label: '768' }, { value: 1024, label: '1024' }, { value: 1536, label: '1536' }],
      },
    ],
  },
}

export const CN_TYPES = ['pose', 'canny', 'depth', 'lineart', 'tile'] as const
export type CnType = typeof CN_TYPES[number]

export interface UseControlNetReturn {
  video: boolean
  type: CnType
  subfolder: string
  config: ComputedRef<ControlNetState>
  refLabelKey: string
  strengthHelpKey: string

  models: ComputedRef<string[]>
  /** 已确认与当前架构兼容的 CN 模型（允许自动预填；unknown 模型绝不自动预填） */
  compatibleModels: ComputedRef<string[]>
  hasModels: ComputedRef<boolean>
  /** 选中模型在本机缺失 (保留选择但标记, 提交时拦下) */
  modelMissing: ComputedRef<boolean>

  picker: ReturnType<typeof useRefImagePicker>

  preprocessStatus: Ref<'idle' | 'running' | 'done' | 'error'>
  preprocessPromptId: Ref<string>
  preprocessElapsed: Ref<number>

  setImage: (filename: string) => void
  clearImage: () => void
  handleUpload: (file: File) => Promise<void>
  handleSelect: (name: string) => void
  submitPreprocess: (file: File | string, params?: Record<string, unknown>) => Promise<string | null>
  onPreprocessDone: (success: boolean, outputFile?: string) => void
  validateEnable: (modelList: string[]) => boolean
}

/**
 * ControlNet composable — encapsulates all logic for a single CN type.
 *
 * @param type — 'pose' | 'canny' | 'depth'
 * @param controlnetModels — reactive ref to the full controlnet models map from options
 * @param branchRef — current tab 的 CN branch ('sdxl' | 'ilnoob' | undefined);
 *                    用于面板下拉过滤 (三规则: 兼容排前/不兼容隐藏/未知列后)
 * @param modelType — 本实例所属架构 key。ModelTab 是全量 v-show 挂载的, 每个架构
 *                    都有一个活着的实例; 必须写自己架构的 state —— 写 currentState
 *                    会让非激活实例的自动选中串写到当前架构上。
 */
export function useControlNet(
  type: CnType,
  controlnetModels: Ref<Record<string, string[]>>,
  controlnetArchs: Ref<Record<string, string>>,
  branchRef: ComputedRef<CnBranch | undefined> | undefined,
  modelType: string,
): UseControlNetReturn {
  const store = useGenerateStore()
  const state = computed(() => store.stateFor(modelType))
  const video = store.configFor(modelType).mediaType === 'video'
  const { t } = useI18n({ useScope: 'global' })
  const { toast } = useToast()

  const subfolder = CN_SUBFOLDERS[type] || type
  const refLabelKey = CN_REF_KEYS[type] || 'generate.controlnet.ref_image'
  const strengthHelpKey = CN_STRENGTH_HELP_KEYS[type] || ''

  const config = computed<ControlNetState>(() => state.value.controlNets[type] as ControlNetState)

  const rawModels = computed<string[]>(() => controlnetModels.value[type] || [])

  // 安全三态过滤（以服务端 controlnet_archs 为唯一真相源）：
  //   1. compatible：硬架构一致（推荐依赖条同款文件置顶，同硬架构其他模型次之）→ 允许在启用时自动预填；
  //   2. unknown：未识别文件 → 绝不隐藏，排在兼容项之后供用户手动选用，但严禁自动预填；
  //   3. incompatible：明确属于其他硬架构（如 SD1.5/SD3.5 之于 SDXL）→ 默认隐藏。
  const partitionedModels = computed<{ compatible: string[]; unknown: string[] }>(() => {
    const modelConfig = store.configFor(modelType)
    if (!modelConfig.controlNetEnabled || !modelConfig.modules.includes('controlnet')
      || !(modelConfig.controlTypes ?? CN_TYPES).includes(type)) {
      return { compatible: [], unknown: [] }
    }
    const branch = branchRef?.value
    const preferredFiles = new Set<string>()
    if (branch) {
      const group = getCnDepGroup(type, branch)
      for (const row of group.rows) {
        for (const f of row.files) preferredFiles.add(f.filename)
      }
    }
    const preferred: string[] = []
    const compat: string[] = []
    const unknown: string[] = []
    for (const name of rawModels.value) {
      const arch = controlnetArchs.value[name] ?? 'unknown'
      const state = checkArchCompat(arch, modelType, 'controlnet')
      if (state === 'incompatible') continue
      if (state === 'unknown') {
        unknown.push(name)
      } else {
        const base = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name
        if (preferredFiles.has(base)) preferred.push(name)
        else compat.push(name)
      }
    }
    return { compatible: [...preferred, ...compat], unknown }
  })

  const compatibleModels = computed<string[]>(() => partitionedModels.value.compatible)
  const models = computed<string[]>(() => [
    ...partitionedModels.value.compatible,
    ...partitionedModels.value.unknown,
  ])
  const hasModels = computed(() => models.value.length > 0)

  // 安全自动预填：仅当该 ControlNet 槽位已开启且为空时，才允许填入已确认兼容的首项。
  // 绝对禁止在关闭状态自动写入，也绝对禁止自动预填 unknown 模型（防止误填未安装或跨架构脏值）。
  watch([() => config.value.enabled, compatibleModels], ([enabled, list]) => {
    if (!enabled || !list.length) return
    if (!config.value.model) {
      config.value.model = list[0]!
    }
  }, { immediate: true })

  /** 当前选中的 CN 模型在本机缺失 (供面板标警示 + 提交拦截) */
  const modelMissing = computed(() =>
    !!config.value.model && !models.value.includes(config.value.model!),
  )

  const picker = useRefImagePicker(type, subfolder, video ? 'video' : 'image')

  function setImage(filename: string) {
    config.value.image = filename
  }

  function clearImage() {
    config.value.image = null
    // Note: CN does NOT auto-disable when image is cleared (asymmetry with I2I, which does)
  }

  async function handleUpload(file: File) {
    const result = await picker.uploadFile(file)
    if (result) {
      setImage(result.filename)
      toast(t(video ? 'generate.controlnet.video_uploaded' : 'generate.i2i.uploaded'), 'success')
    }
  }

  function handleSelect(name: string) {
    setImage(name)
    picker.close()
  }

  const preprocessStatus = ref<'idle' | 'running' | 'done' | 'error'>('idle')
  const preprocessPromptId = ref('')
  const preprocessOutputFile = ref('')
  const preprocessElapsed = ref(0)
  let ppTimer: ReturnType<typeof setInterval> | null = null

  function startPPTimer() {
    stopPPTimer()
    preprocessElapsed.value = 0
    const started = Date.now()
    ppTimer = setInterval(() => {
      preprocessElapsed.value = Math.floor((Date.now() - started) / 1000)
    }, 1000)
  }

  function stopPPTimer() {
    if (ppTimer) {
      clearInterval(ppTimer)
      ppTimer = null
    }
  }

  async function submitPreprocess(
    file: File | string,
    params: Record<string, unknown> = {},
  ): Promise<string | null> {
    preprocessStatus.value = 'running'
    startPPTimer()

    try {
      const form = new FormData()
      if (file instanceof File) {
        form.append('file', file)
      } else {
        form.append('input_name', file)
      }
      form.append('type', type)
      if (Object.keys(params).length) {
        form.append('params', JSON.stringify(params))
      }

      const res = await fetch('/api/generate/preprocess', {
        method: 'POST',
        body: form,
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        toast(apiErrorText(body, `Preprocess failed (${res.status})`), 'error')
        preprocessStatus.value = 'error'
        stopPPTimer()
        return null
      }

      const data = await res.json()
      preprocessPromptId.value = data.prompt_id || ''
      preprocessOutputFile.value = data.output_filename || ''
      toast(t('generate.controlnet.generating', { label: t(video ? `generate.controlnet.video_${type}` : CN_LABEL_KEYS[type]!) }), 'info')
      return data.prompt_id || null
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Preprocess failed'
      toast(msg, 'error')
      preprocessStatus.value = 'error'
      stopPPTimer()
      return null
    }
  }

  function onPreprocessDone(success: boolean, outputFile?: string) {
    stopPPTimer()
    const output = outputFile || preprocessOutputFile.value
    if (success && output) {
      preprocessStatus.value = 'done'
      // Auto-fill the reference image from preprocess output
      setImage(output)
      void store.checkMissingFiles().catch(() => {})
      toast(t('generate.controlnet.generating', { label: t(video ? `generate.controlnet.video_${type}` : CN_LABEL_KEYS[type]!) }), 'success')
    } else {
      preprocessStatus.value = success ? 'done' : 'error'
    }
    preprocessPromptId.value = ''
    preprocessOutputFile.value = ''
  }

  function validateEnable(modelList: string[]): boolean {
    if (modelList.length === 0) {
      toast(t('generate.controlnet.need_model'), 'warning')
      return false
    }
    if (!config.value.image) {
      toast(t(video ? 'generate.controlnet.need_video' : 'generate.controlnet.need_ref'), 'warning')
      return false
    }
    return true
  }

  return {
    video,
    type,
    subfolder,
    config,
    refLabelKey,
    strengthHelpKey,
    models,
    compatibleModels,
    hasModels,
    modelMissing,
    picker,
    preprocessStatus,
    preprocessPromptId,
    preprocessElapsed,
    setImage,
    clearImage,
    handleUpload,
    handleSelect,
    submitPreprocess,
    onPreprocessDone,
    validateEnable,
  }
}
