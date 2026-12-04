import { computed, onUnmounted, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useGenerateStore } from '@/stores/generate'
import { useEmbeddingPicker } from '@/composables/generate/useEmbeddingPicker'
import { useWildcardManager } from '@/composables/generate/useWildcardManager'
import { registerRefreshHook } from '@/services/agentBridge'
import type { PreviewImage } from '@/composables/generate/useGeneratePreview'
import type { GenerateOptionsReturn } from '@/composables/generate/useGenerateOptions'
import { useToast } from '@/composables/useToast'
import type { ToolButton } from '@/components/generate/PromptEditor.vue'

interface PromptEditorHandle {
  insertAtCursor: (target: 'positive' | 'negative', text: string) => void
}

interface UseModelModalManagerOptions {
  modelType: string
  options: GenerateOptionsReturn
  previewImages: Ref<PreviewImage[]>
  prepareTagger: () => void
  modelField: 'checkpoint' | 'unet'
}

function basename(name: string) {
  return name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name
}

export function useModelModalManager({
  modelType,
  options,
  previewImages,
  prepareTagger,
  modelField,
}: UseModelModalManagerOptions) {
  const { t } = useI18n({ useScope: 'global' })
  const { toast } = useToast()
  const store = useGenerateStore()
  const state = computed(() => store.stateFor(modelType))

  const embPicker = useEmbeddingPicker()
  const wcManager = useWildcardManager()
  const unregisterWildcardRefresh = registerRefreshHook('wildcards', () => wcManager.reload())

  const promptEditorRef = ref<PromptEditorHandle | null>(null)

  const showTaggerModal = ref(false)

  const previewOpen = ref(false)
  const previewIndex = ref(0)
  const previewUrls = computed(() => previewImages.value.map((image) => image.url))

  function onPreviewClick(url: string) {
    const idx = previewUrls.value.indexOf(url)
    previewIndex.value = idx >= 0 ? idx : 0
    previewOpen.value = true
  }

  // promptStyle==='natural' 时隐藏 tag 类工具 (提示词编辑器 / WD14 反推均面向 A1111 tag 体系)
  const isNaturalPrompt = computed(() => store.configFor(modelType).promptStyle === 'natural')

  const promptTools = computed<ToolButton[]>(() => {
    if (isNaturalPrompt.value) return []
    return [
      { key: 'prompt-editor', icon: 'edit_note', label: t('generate.prompt.tools.prompt_editor'), title: t('generate.prompt.tools.prompt_editor_title') },
      { key: 'interrogate', icon: 'image_search', label: t('generate.prompt.tools.interrogate'), title: t('generate.prompt.tools.interrogate_title') },
    ]
  })

  function openTagger() {
    prepareTagger()
    showTaggerModal.value = true
  }

  function onTaggerApply(tags: string) {
    if (tags) {
      state.value.positive = tags
      state.value.positiveDisabled = []
    }
  }

  function onEmbInsert(token: string, target: 'positive' | 'negative') {
    promptEditorRef.value?.insertAtCursor(target, token)
  }

  function onWcInsert(token: string) {
    promptEditorRef.value?.insertAtCursor('positive', token)
  }

  const showPromptEditorModal = ref(false)

  function onPromptTool(key: string) {
    switch (key) {
      case 'prompt-editor':
        showPromptEditorModal.value = true
        break
      case 'interrogate':
        openTagger()
        break
    }
  }

  const showModelPicker = ref(false)
  const modelSelected = computed(() => {
    const name = modelField === 'unet' ? state.value.unet : state.value.checkpoint
    return new Set(name ? [name] : [])
  })

  function openModelPicker() {
    void options.refresh()
    showModelPicker.value = true
  }

  function onModelSelect(name: string) {
    if (modelField === 'unet') {
      state.value.unet = name
    } else {
      state.value.checkpoint = name
    }
    showModelPicker.value = false
    toast(t('generate.msg.selected', { name: basename(name).replace(/\.[^.]+$/, '') }), 'success')
  }

  const showLoraPicker = ref(false)
  const loraModalPending = ref(new Set<string>())
  const loraCountLabel = computed(() => t('generate.lora.count_selected', { count: loraModalPending.value.size }))

  function openLoraPicker() {
    loraModalPending.value = new Set(state.value.loras.map((lora) => lora.name))
    void options.refresh()
    showLoraPicker.value = true
  }

  function onLoraToggle(name: string) {
    const pending = new Set(loraModalPending.value)
    if (pending.has(name)) pending.delete(name)
    else pending.add(name)
    loraModalPending.value = pending
  }

  function onLoraConfirm() {
    const existing = new Map(state.value.loras.map((lora) => [lora.name, lora]))
    state.value.loras = [...loraModalPending.value].map((name) => {
      const previous = existing.get(name)
      return previous ? { ...previous } : { name, strength: 1.0, enabled: true }
    })
    showLoraPicker.value = false
  }

  const showLoraDetail = ref(false)
  const loraDetailModelId = ref<number | null>(null)

  function openLoraDetail(name: string) {
    const item = options.loras.value.find((lora) => lora.name === name)
    const id = item?.info?.local_model_id
    if (typeof id !== 'number' || !Number.isFinite(id)) return
    loraDetailModelId.value = id
    showLoraDetail.value = true
  }

  onUnmounted(() => {
    unregisterWildcardRefresh()
  })

  return {
    embPicker,
    wcManager,
    promptEditorRef,
    showTaggerModal,
    showPromptEditorModal,
    previewOpen,
    previewIndex,
    previewUrls,
    promptTools,
    isNaturalPrompt,
    // Model Picker
    showModelPicker,
    modelSelected,
    openModelPicker,
    onModelSelect,
    // LoRA
    showLoraPicker,
    loraModalPending,
    loraCountLabel,
    showLoraDetail,
    loraDetailModelId,
    // callbacks
    onPreviewClick,
    onPromptTool,
    onTaggerApply,
    onEmbInsert,
    onWcInsert,
    openLoraPicker,
    onLoraToggle,
    onLoraConfirm,
    openLoraDetail,
  }
}
