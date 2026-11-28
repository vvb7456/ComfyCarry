<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { MODEL_TYPES, MODEL_VARIANTS } from '@/config/model-types'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseModal from '@/components/ui/BaseModal.vue'
import type { IconName } from '@/config/icon-codepoints'

defineOptions({ name: 'PromptEditor' })

export interface ToolButton {
  key: string
  icon: IconName
  label: string
  title?: string
  disabled?: boolean
}

const props = withDefaults(defineProps<{
  positive: string
  negative: string
  showNegative?: boolean
  promptStyle?: 'tags' | 'natural'
  /** 模型条目 key: 存在 generate.placeholders.positive_<key> 时优先于 promptStyle 通用占位;
   *  同时用于派生 mediaType (视频占位判据) */
  modelType?: string
  /** 当前任务模式 (t2i / ref / t2v / i2v): 存在 positive_<key>_<mode> 时优先匹配 */
  mode?: string
  tools?: ToolButton[]
}>(), {
  showNegative: true,
  promptStyle: 'tags',
  modelType: '',
  mode: '',
  tools: () => [],
})

const emit = defineEmits<{
  'update:positive': [value: string]
  'update:negative': [value: string]
  'tool': [key: string]
}>()

const { t, te } = useI18n({ useScope: 'global' })

const modelGuidePath = computed(() => {
  const ownPath = `generate.prompt.help.models.${props.modelType}`
  if (props.modelType && te(`${ownPath}.title`)) return ownPath
  const path = `generate.prompt.help.models.${MODEL_VARIANTS[props.modelType]?.base ?? props.modelType}`
  // vue-i18n 的 te() 只可靠检查叶子 key；对 models.<id> 对象本身检查会返回 false。
  return props.modelType && te(`${path}.title`) ? path : 'generate.prompt.help.models.sdxl'
})

const showNegativeGuide = computed(() =>
  props.showNegative,
)

const modelGuideRows = computed(() => [
  { key: 'format', label: t('generate.prompt.help.format_label') },
  { key: 'order', label: t('generate.prompt.help.order_label') },
  { key: 'special', label: t('generate.prompt.help.special_label') },
  ...(showNegativeGuide.value
    ? [{ key: 'negative', label: t('generate.prompt.help.negative_label') }]
    : []),
].map(row => ({
  ...row,
  text: t(`${modelGuidePath.value}.${row.key}`),
})))

/** 媒体类型派生: 从 modelType 反查 MODEL_TYPES。判据基于 mediaType (非 promptStyle):
 *  - krea2/zimage: modelType → mediaType='image' → 不命中视频占位 (走 promptStyle 通用占位)
 *  - wan22_*: modelType → mediaType='video' → 命中视频占位
 *  两个判据不混用: promptStyle 管工具栏收敛, mediaType 管视频专属文案。 */
const mediaType = computed<'image' | 'video'>(() =>
  props.modelType && MODEL_TYPES[props.modelType]?.mediaType === 'video' ? 'video' : 'image',
)

function resolvePlaceholderKey(prefix: 'positive' | 'negative'): string | null {
  if (!props.modelType) return null
  const base = MODEL_VARIANTS[props.modelType]?.base
  const candidates = [
    ...(props.mode ? [`generate.placeholders.${prefix}_${props.modelType}_${props.mode}`] : []),
    `generate.placeholders.${prefix}_${props.modelType}`,
    ...(base && props.mode ? [`generate.placeholders.${prefix}_${base}_${props.mode}`] : []),
    ...(base ? [`generate.placeholders.${prefix}_${base}`] : []),
  ]
  return candidates.find(key => te(key)) ?? null
}

/** 占位符解析优先级:
 *  1. 按模型 key (+ mode) 的专用占位 (placeholders.positive_<key>[_<mode>], 变体回退 base)
 *  2. 视频架构专属运动引导 (prompt.video_ph) — 仅 mediaType==='video', 基于 mediaType 而非 promptStyle
 *  3. promptStyle 通用占位 (tags→positive_placeholder / natural→positive_placeholder_natural)
 *
 *  边界: krea2/zimage 是 natural+image → 走 3 (positive_placeholder_natural), 不命中 2;
 *        wan22 是 natural+video → 走 2 (video_ph)。两个判据不混用。
 */
const positivePlaceholder = computed(() => {
  const key = resolvePlaceholderKey('positive')
  if (key) return t(key)
  if (mediaType.value === 'video' && te('generate.prompt.video_ph')) return t('generate.prompt.video_ph')
  return props.promptStyle === 'natural'
    ? t('generate.prompt.positive_placeholder_natural')
    : t('generate.prompt.positive_placeholder')
})

/** 负面占位符同样按模型 key (变体回退 base) > 视频专属 > 通用 negative_placeholder */
const negativePlaceholder = computed(() => {
  const key = resolvePlaceholderKey('negative')
  if (key) return t(key)
  if (mediaType.value === 'video' && te('generate.prompt.negative_video_ph')) return t('generate.prompt.negative_video_ph')
  return t('generate.prompt.negative_placeholder')
})

const helpOpen = ref(false)
const posRef = ref<HTMLTextAreaElement | null>(null)
const negRef = ref<HTMLTextAreaElement | null>(null)

function insertAtCursor(target: 'positive' | 'negative', text: string) {
  const ta = target === 'positive' ? posRef.value : negRef.value
  if (!ta) return

  const pos = ta.selectionStart ?? ta.value.length
  const before = ta.value.slice(0, pos)
  const after = ta.value.slice(pos)
  const sep = before && !before.endsWith(' ') && !before.endsWith(',') ? ', ' : ''
  const newValue = before + sep + text + after
  const newPos = pos + sep.length + text.length

  if (target === 'positive') {
    emit('update:positive', newValue)
  } else {
    emit('update:negative', newValue)
  }

  requestAnimationFrame(() => {
    ta.focus()
    ta.setSelectionRange(newPos, newPos)
  })
}

defineExpose({ insertAtCursor })
</script>

<template>
  <div class="prompt-editor">
    <div class="gen-s-hdr">
      <MsIcon name="notes" class="hdr-icon" />
      {{ t('generate.prompt.title') }}
      <button type="button" class="prompt-help-btn" :title="t('generate.prompt.syntax_help_title')" :aria-label="t('generate.prompt.syntax_help_title')" @click="helpOpen = true">
        <MsIcon name="help_outline" size="sm" color="none" />
      </button>
    </div>

    <div class="prompt-container" data-guide="positive-prompt">
      <div v-if="tools.length" class="prompt-toolbar">
        <button
          type="button"
          v-for="tool in tools"
          :key="tool.key"
          class="prompt-tool-btn"
          data-tour="gen-prompt-tools"
          :title="tool.title"
          :aria-label="tool.title"
          :disabled="tool.disabled"
          @click="emit('tool', tool.key)"
        >
          <MsIcon :name="tool.icon" color="var(--ac)" class="tool-icon" />
          <span class="tool-label">{{ tool.label }}</span>
        </button>
      </div>

      <!-- 分栏 — 左=媒体槽 (视频起始画面), 中=正/负输入框, 右=media-right 槽
           (H3 尾帧; 首帧 | 提示词 | 尾帧 三栏)。
           未传 media 槽时 .prompt-media 不渲染, .prompt-fields 独占整宽,
           渲染结果与分栏改造前逐像素一致 (图像架构回归保护)。 -->
      <div class="prompt-body" data-tour="gen-prompt-body" :class="{ 'prompt-body--3col': $slots['media-right'] }">
        <div v-if="$slots.media" class="prompt-media">
          <slot name="media" />
        </div>

        <div class="prompt-fields">
          <div class="prompt-label">
            {{ t('generate.prompt.positive_label') }}
          </div>
          <!-- 单框模式 (无负面提示词的架构): 正面框加倍占满原双框空间 -->
          <textarea
            ref="posRef"
            class="prompt-textarea"
            data-guide="positive-textarea"
            :rows="showNegative ? 4 : 9"
            :value="positive"
            :placeholder="positivePlaceholder"
            @input="emit('update:positive', ($event.target as HTMLTextAreaElement).value)"
          />

          <div v-if="showNegative" class="prompt-label prompt-label--neg">
            {{ t('generate.prompt.negative_label') }}
          </div>
          <textarea
            v-if="showNegative"
            ref="negRef"
            class="prompt-textarea"
            rows="4"
            :value="negative"
            :placeholder="negativePlaceholder"
            @input="emit('update:negative', ($event.target as HTMLTextAreaElement).value)"
          />
        </div>

        <div v-if="$slots['media-right']" class="prompt-media prompt-media--right">
          <slot name="media-right" />
        </div>
      </div>
    </div>

    <BaseModal v-model="helpOpen" :title="t('generate.prompt.help_modal_title')" icon="help_outline" size="lg">
      <div class="help-content">
        <div class="help-model-title">{{ t(`${modelGuidePath}.title`) }}</div>
        <table class="help-table">
          <tr v-for="row in modelGuideRows" :key="row.key">
            <td class="help-label">{{ row.label }}</td>
            <td><span class="help-desc">{{ row.text }}</span></td>
          </tr>
        </table>

        <div class="help-section-title">{{ t('generate.prompt.help.random_title') }}</div>
        <table class="help-table">
          <tr v-for="row in [
            { key: 'random_pick', example: '{red|green|blue} hair' },
            { key: 'random_weight', example: '{0.8::masterpiece|0.2::best quality}' },
            { key: 'random_multi', example: '{2$$cat|dog|bird}' },
            { key: 'wildcard', example: '__hair_color__ hair' },
            { key: 'wildcard_sub', example: '__sdxl/quality__' },
            { key: 'wildcard_multi', example: '{2$$__hair_color__}' },
            { key: 'variable_lock', example: '${c=!{red|blue}} ${c} dress, ${c} shoes' },
            { key: 'nesting', example: '{a {big|small} cat|a {red|blue} ball}' },
          ]" :key="row.key">
            <td class="help-label">{{ t(`generate.prompt.help.${row.key}`) }}</td>
            <td>
              <code>{{ row.example }}</code><br />
              <span class="help-desc">{{ t(`generate.prompt.help.${row.key}_desc`) }}</span>
            </td>
          </tr>
        </table>
      </div>
    </BaseModal>
  </div>
</template>

<style scoped>
.prompt-editor {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  container: gen-prompt / inline-size;
}

.gen-s-hdr {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: .78rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: .04em;
  color: var(--t2);
}
.hdr-icon { font-size: .9rem; color: var(--t3); }

.prompt-container {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--bd);
  border-radius: var(--r);
  overflow: hidden;
  transition: border-color .15s;
  min-width: 0;
}
.prompt-container:focus-within {
  border-color: var(--bd-f);
}


.prompt-toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px 6px;
  background: var(--bg2);
  border-bottom: 1px solid var(--bd);
  flex-shrink: 0;
  overflow-x: auto;
}
.prompt-toolbar::-webkit-scrollbar { display: none; }
/* 右对齐但保持溢出可滚动 (justify-content:flex-end 会让左侧溢出内容不可达) */
.prompt-toolbar > :first-child { margin-left: auto; }

.prompt-body {
  display: flex;
  align-items: stretch;
  min-width: 0;
}

/* 媒体栏 (视频起始画面; H3 时左右各一栏, 提示词夹中间)。仅在传入对应槽时渲染。
   栏内纵向排布 (小标题 + 上传区); 单个子项 (wan22) 时渲染结果与旧版一致。 */
.prompt-media {
  flex: 0 0 150px;
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-2);
  border-right: 1px solid var(--bd);
  background: var(--bg2);
  min-width: 0;
}
.prompt-media--right { border-right: none; border-left: 1px solid var(--bd); }
.prompt-media > :deep(.upload-zone) { flex: 1; min-width: 0; min-height: 0; }

/* 三栏形态 (H3 首尾帧): 首帧 | 提示词 | 尾帧 ≈ 1:4:1。
   媒体列上限 150px (与单栏形态同宽), min-width 保底 pick 形态可用性;
   宽容器时余量全部归提示词列。 */
.prompt-body--3col .prompt-media { flex: 1 1 0; min-width: 104px; max-width: 150px; }
.prompt-body--3col .prompt-fields { flex: 4 1 0; }

/* 右栏: 正/负输入框。无媒体槽时独占整宽 = 分栏前的原布局。 */
.prompt-fields {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

@container gen-prompt (max-width: 600px) {
  .prompt-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .prompt-body--3col { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .prompt-fields { grid-column: 1 / -1; }
  .prompt-media,
  .prompt-body--3col .prompt-media {
    height: 180px;
    min-width: 0;
    max-width: none;
    border-right: none;
    border-left: none;
    border-bottom: 1px solid var(--bd);
  }
  .prompt-body--3col .prompt-media { grid-row: 1; }
  .prompt-body--3col .prompt-media--right {
    grid-column: 2;
    border-left: 1px solid var(--bd);
  }
}

.prompt-textarea {
  border: none;
  outline: none;
  box-shadow: none;
  background: var(--bg-in);
  color: var(--t1);
  font-size: .85rem;
  line-height: 1.5;
  padding: var(--sp-2) var(--sp-3);
  min-height: 60px;
  resize: vertical;
  font-family: inherit;
}
.prompt-textarea::placeholder {
  color: var(--t3);
  opacity: .7;
}

.prompt-label {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px;
  font-size: .66rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: .04em;
  color: var(--t3);
  background: var(--bg2);
}
.prompt-label--neg {
  border-top: 1px solid var(--bd);
}

.prompt-tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--t2);
  font-size: .72rem;
  cursor: pointer;
  white-space: nowrap;
  transition: color .15s, background .15s;
}
.prompt-tool-btn .tool-icon { color: var(--ac); font-size: .85rem; }
.prompt-tool-btn:hover:not(:disabled) {
  color: var(--t1);
  background: var(--bg3);
}
.prompt-tool-btn:disabled {
  opacity: .3;
  cursor: not-allowed;
}
.tool-label {
  font-size: .74rem;
  font-weight: 500;
}

@container gen-prompt (max-width: 600px) {
  .prompt-toolbar > :first-child { margin-left: 0; }
  .tool-label { display: none; }
}

.prompt-help-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--t3);
  cursor: pointer;
  padding: 0;
  margin-left: 2px;
  transition: color .15s, background .15s;
}
.prompt-help-btn:hover {
  color: var(--ac);
  background: var(--bg3);
}

.help-content {
  font-size: .88rem;
  line-height: 1.7;
}
.help-model-title {
  margin-bottom: 8px;
  font-weight: 700;
  color: var(--t1);
}
.help-section-title {
  font-weight: 600;
  color: var(--t1);
  margin-bottom: 8px;
}
.help-section-title:not(:first-child) {
  margin-top: 16px;
}
.help-table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 16px;
}
.help-table td {
  padding: 7px 6px;
  border-bottom: 1px solid var(--bd);
  vertical-align: top;
}
.help-table tr:last-child td {
  border-bottom: none;
}
.help-label {
  font-weight: 600;
  white-space: nowrap;
  color: var(--ac);
}
.help-desc {
  color: var(--t3);
  white-space: pre-line;
}
.help-content code {
  font-family: var(--font-mono);
  font-size: .84rem;
  background: var(--bg3);
  padding: 1px 5px;
  border-radius: 3px;
}
</style>
