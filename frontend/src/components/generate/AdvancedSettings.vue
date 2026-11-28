<script setup lang="ts">
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { useGenerateStore } from '@/stores/generate'
import { GenerateModelKey, GenerateOptionsKey } from '@/composables/generate/keys'
import { componentsForSlot, stemOf, type ComponentSlot, type ComponentFile } from '@/config/component-registry'
import type { SelectOption } from '@/components/form/BaseSelect.vue'
import BaseSelect from '@/components/form/BaseSelect.vue'
import BaseInput from '@/components/form/BaseInput.vue'
import NumberInput from '@/components/form/NumberInput.vue'
import SeedInput from '@/components/generate/SeedInput.vue'
import HelpTip from '@/components/ui/HelpTip.vue'
import MsIcon from '@/components/ui/MsIcon.vue'

defineOptions({ name: 'AdvancedSettings' })

const props = defineProps<{
  disabled?: boolean
  /** Anima 专用：额外在顶部展示 CLIP + VAE 两项 split-file 选择 */
  showSplitModels?: boolean
  /** DualCLIPLoader (flux1): showSplitModels 时额外渲染第二个 CLIP select */
  dualClip?: boolean
  /** Checkpoint 系专属: 在主 2×3 网格上方新增 [Clip Skip | VAE] 对称条件行 */
  showClipSkipVae?: boolean
  /**
   * 媒体类型。'video' 时按惯例 (能力无效则控件整个不出现) 收敛:
   *  - 隐藏「文件格式」— 视频产物恒 mp4/h264, 无可选项;
   *  - 隐藏「生成数量」— 后端 _VIDEO_ARCHS 分支恒纠正 batch_size=1;
   *  - CLIP 标签换「文本编码器」— Wan 用 UMT5, 不是 CLIP。
   * 默认 'image': 不传时渲染与改动前一字不变 (回归保护)。
   */
  mediaType?: 'image' | 'video'
}>()

const { t } = useI18n({ useScope: 'global' })
const store = useGenerateStore()
const { modelType, state, config } = inject(GenerateModelKey)!
const options = inject(GenerateOptionsKey)!

const schedulerOptions = computed(() => [
  ...(config.value.extraSchedulers ?? []),
  ...options.schedulers.value,
])

const isVideo = computed(() => props.mediaType === 'video')
const batchLocked = computed(() => !!config.value.batchLocked)
const clipLabel = computed(() =>
  isVideo.value ? t('generate.basic.text_encoder') : t('generate.basic.clip'),
)
const clipPlaceholder = computed(() =>
  isVideo.value ? t('generate.basic.select_text_encoder') : t('generate.basic.select_clip'),
)

const formatOptions = [
  { value: 'png', label: '' },
  { value: 'jpeg', label: '' },
  { value: 'webp', label: '' },
  { value: 'tiff', label: '' },
  { value: 'bmp', label: '' },
]

function formatLabel(key: string): string {
  return t(`generate.advanced.format_${key}`)
}

function basenameNoExt(name: string): string {
  const base = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name
  return base.replace(/\.[^.]+$/, '')
}

function fileBaseName(name: string): string {
  return name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name
}

function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`
  return `${Math.round(bytes / 1e6)} MB`
}

const GROUP_OFFICIAL = 'generate.advanced.clip_group_official'
const GROUP_COMPAT = 'generate.advanced.clip_group_compat'
const GROUP_OTHER = 'generate.advanced.clip_group_other'

interface SlotConfig {
  group: number // 1 = official, 2 = compat, 3 = other
  file: ComponentFile | null // 组1命中时的文件 (用于 hint)
}

/**
 * 给定 slot 与候选列表，构造三分组并排好序的 SelectOption[]。
 * 整合包架构 (registry 无条目) → 不分组，平铺全量。
 */
function buildSlotOptions(slot: ComponentSlot, candidates: { name: string }[]): SelectOption[] {
  const files = componentsForSlot(modelType, slot)
  if (files.length === 0) {
    return candidates.map(c => ({ value: c.name, label: basenameNoExt(c.name) }))
  }

  // 预计算官方文件的判定集合
  const officialFilenames = new Set(files.map(f => f.filename))
  const officialStems = new Set<string>()
  for (const f of files) {
    officialStems.add(stemOf(f.filename))
  }

  const configs: SlotConfig[] = candidates.map(c => {
    const base = fileBaseName(c.name)
    if (officialFilenames.has(base)) {
      const f = files.find(x => x.filename === base) || null
      return { group: 1, file: f }
    }
    if (officialStems.has(stemOf(base))) {
      return { group: 2, file: null }
    }
    return { group: 3, file: null }
  })

  // 稳定排序: 组1→组2→组3, 组内保持原顺序
  const ordered = candidates.map((_, i) => i)
  ordered.sort((a, b) => (configs[a]?.group ?? 3) - (configs[b]?.group ?? 3))

  return ordered
    .map(i => ({ c: candidates[i], cfg: configs[i] }))
    .filter((p): p is { c: { name: string }; cfg: SlotConfig } => !!p.c && !!p.cfg)
    .map(({ c, cfg }) => {
      const base = basenameNoExt(c.name)
      const opt: SelectOption = { value: c.name, label: base }
      if (cfg.group === 1) {
        opt.group = t(GROUP_OFFICIAL)
        if (cfg.file) opt.hint = formatBytes(cfg.file.bytes)
      } else if (cfg.group === 2) {
        opt.group = t(GROUP_COMPAT)
      } else {
        opt.group = t(GROUP_OTHER)
      }
      return opt
    })
}

/** 判断某个值是否落在组 3 (其他文件) */
function isOtherGroup(slot: ComponentSlot, candidates: { name: string }[], value: string): boolean {
  void candidates
  // 未选择任何文件时不算"不兼容" (空值不该触发警告)
  if (!value) return false
  const files = componentsForSlot(modelType, slot)
  if (files.length === 0) return false
  const base = fileBaseName(value)
  if (files.some(f => f.filename === base)) return false
  const stems = new Set<string>()
  for (const f of files) {
    stems.add(stemOf(f.filename))
  }
  return !stems.has(stemOf(base))
}

/** 三分组已排好序的完整列表 (组1 本架构组件 → 组2 兼容版本 → 组3 其他文件)。
 *  不再做折叠/裁剪: 全部平铺, 官方组件天然在首位。 */
const clipOptions = computed(() => buildSlotOptions('clip', options.clips.value))
const clip2Options = computed(() => buildSlotOptions('clip2', options.clips.value))
const vaeOptions = computed(() => buildSlotOptions('vae', options.vaes.value))

const hasAudioVae = computed(() => componentsForSlot(modelType, 'audio_vae').length > 0)
const audioVaeOptions = computed(() => buildSlotOptions('audio_vae', options.vaes.value))

const archLabel = computed(() => config.value.label)
const clipIncompatible = computed(() => isOtherGroup('clip', options.clips.value, state.value.clip))
const clip2Incompatible = computed(() => isOtherGroup('clip2', options.clips.value, state.value.clip2))
const vaeIncompatible = computed(() => isOtherGroup('vae', options.vaes.value, state.value.vae))
const audioVaeIncompatible = computed(() => isOtherGroup('audio_vae', options.vaes.value, state.value.audioVae))
const hasRegistry = computed(() =>
  componentsForSlot(modelType, 'clip').length > 0 ||
  componentsForSlot(modelType, 'clip2').length > 0 ||
  componentsForSlot(modelType, 'vae').length > 0 ||
  componentsForSlot(modelType, 'audio_vae').length > 0)

// Clip Skip: NumberInput 1~4; VAE 首项 "跟随 Checkpoint" (值空) + 全量 VAE 列表 (仅排序不裁剪)
const vaeOverrideOptions = computed(() => [
  { value: '', label: t('generate.advanced.vae_override_follow') },
  ...vaeOptions.value,
])
</script>

<template>
  <details class="adv-settings" :class="{ 'adv-settings--disabled': disabled }">
    <summary class="adv-summary">
      <MsIcon name="expand_more" color="none" class="adv-summary__arrow" />
      {{ t('generate.advanced.title') }}
    </summary>

    <div class="adv-body">
      <div v-if="showSplitModels" class="adv-split-grid" :class="{ 'adv-split-grid--3': dualClip || hasAudioVae }">
        <div class="field-group">
          <div class="field-lbl">
            {{ clipLabel }}
            <HelpTip :text="t('generate.advanced.clip_filter_help')" />
            <span
              v-if="hasRegistry && clipIncompatible"
              class="adv-warn"
              :title="t('generate.advanced.clip_incompatible', { arch: archLabel })"
            >{{ t('generate.advanced.clip_incompatible', { arch: archLabel }) }}</span>
          </div>
          <BaseSelect
            data-guide="split-clip"
            :model-value="state.clip"
            :options="clipOptions"
            :disabled="disabled"
            :placeholder="clipPlaceholder"
            @update:model-value="state.clip = String($event)"
          />
        </div>
        <div v-if="dualClip" class="field-group">
          <div class="field-lbl">
            {{ t('generate.basic.clip2') }}
            <HelpTip :text="t('generate.advanced.clip_filter_help')" />
            <span
              v-if="hasRegistry && clip2Incompatible"
              class="adv-warn"
              :title="t('generate.advanced.clip_incompatible', { arch: archLabel })"
            >{{ t('generate.advanced.clip_incompatible', { arch: archLabel }) }}</span>
          </div>
          <BaseSelect
            data-guide="split-clip2"
            :model-value="state.clip2"
            :options="clip2Options"
            :disabled="disabled"
            :placeholder="t('generate.basic.select_clip')"
            @update:model-value="state.clip2 = String($event)"
          />
        </div>
        <div class="field-group">
          <div class="field-lbl">
            {{ t('generate.basic.vae') }}
            <HelpTip :text="t('generate.advanced.clip_filter_help')" />
            <span
              v-if="hasRegistry && vaeIncompatible"
              class="adv-warn"
              :title="t('generate.advanced.vae_incompatible', { arch: archLabel })"
            >{{ t('generate.advanced.vae_incompatible', { arch: archLabel }) }}</span>
          </div>
          <BaseSelect
            data-guide="split-vae"
            :model-value="state.vae"
            :options="vaeOptions"
            :disabled="disabled"
            :placeholder="t('generate.basic.select_vae')"
            @update:model-value="state.vae = String($event)"
          />
        </div>
        <div v-if="hasAudioVae" class="field-group">
          <div class="field-lbl">
            {{ t('generate.basic.audio_vae') }}
            <HelpTip :text="t('generate.advanced.clip_filter_help')" />
            <span
              v-if="hasRegistry && audioVaeIncompatible"
              class="adv-warn"
              :title="t('generate.advanced.vae_incompatible', { arch: archLabel })"
            >{{ t('generate.advanced.vae_incompatible', { arch: archLabel }) }}</span>
          </div>
          <BaseSelect
            data-guide="split-audio-vae"
            :model-value="state.audioVae"
            :options="audioVaeOptions"
            :disabled="disabled"
            :placeholder="t('generate.basic.select_audio_vae')"
            @update:model-value="state.audioVae = String($event)"
          />
        </div>
      </div>

      <div v-if="showClipSkipVae" class="adv-2col">
        <div class="field-group">
          <div class="field-lbl">
            {{ t('generate.advanced.clip_skip') }}
            <HelpTip :text="t('generate.advanced.clip_skip_help')" />
          </div>
          <NumberInput
            :model-value="state.clipSkip"
            :min="1"
            :max="4"
            :step="1"
            :disabled="disabled"
            @update:model-value="state.clipSkip = $event"
          />
        </div>
        <div class="field-group">
          <div class="field-lbl">
            {{ t('generate.advanced.vae_override') }}
            <HelpTip :text="t('generate.advanced.vae_override_help')" />
          </div>
          <BaseSelect
            :model-value="state.vaeOverride"
            :options="vaeOverrideOptions"
            :disabled="disabled"
            searchable
            :search-placeholder="t('generate.basic.search_vae')"
            @update:model-value="state.vaeOverride = String($event)"
          />
        </div>
      </div>

      <!-- Row 1: Sampler + Scheduler -->
      <div class="adv-2col">
        <div class="field-group">
          <div class="field-lbl">
            {{ t('generate.advanced.sampler') }}
            <HelpTip :text="t('generate.advanced.sampler_help')" />
          </div>
          <BaseSelect
            :model-value="state.sampler"
            :options="options.samplers.value"
            :disabled="disabled"
            searchable
            :search-placeholder="t('generate.advanced.sampler_search')"
            @update:model-value="state.sampler = String($event)"
          />
        </div>
        <div class="field-group">
          <div class="field-lbl">
            {{ t('generate.advanced.scheduler') }}
            <HelpTip :text="t('generate.advanced.scheduler_help')" />
          </div>
          <BaseSelect
            :model-value="state.scheduler"
            :options="schedulerOptions"
            :disabled="disabled"
            searchable
            :search-placeholder="t('generate.advanced.scheduler_search')"
            @update:model-value="store.setScheduler(String($event), modelType)"
          />
        </div>
      </div>

      <div class="adv-2col">
        <div class="field-group">
          <template v-if="state.runMode === 'background'">
            <div class="field-lbl">
              {{ t('generate.advanced.seed') }}
              <HelpTip :text="t('generate.advanced.seed_help')" />
            </div>
            <div class="adv-seed-notice">{{ t('generate.background.seed_notice') }}</div>
          </template>
          <template v-else>
            <div class="field-lbl">
              {{ t('generate.advanced.seed') }}
              <HelpTip :text="t('generate.advanced.seed_help')" />
              <span class="seed-mode-badge">
                {{ state.seedMode === 'random' ? t('generate.advanced.seed_random') : t('generate.advanced.seed_fixed') }}
              </span>
            </div>
            <SeedInput
              :model-value="state.seedValue"
              :mode="state.seedMode"
              :disabled="disabled"
              @update:model-value="state.seedValue = $event"
              @update:mode="state.seedMode = $event"
            />
          </template>
        </div>
        <div v-if="!isVideo" class="field-group">
          <div class="field-lbl">
            {{ t('generate.advanced.batch') }}
            <HelpTip :text="t('generate.advanced.batch_help')" />
          </div>
          <NumberInput
            :model-value="batchLocked ? 1 : state.batch"
            :min="1"
            :max="16"
            :step="1"
            :disabled="disabled || batchLocked"
            @update:model-value="state.batch = $event"
          />
        </div>

        <div v-if="!isVideo" class="field-group">
          <div class="field-lbl">{{ t('generate.advanced.format') }}</div>
          <BaseSelect
            :model-value="state.format"
            :options="formatOptions.map(o => ({ ...o, label: formatLabel(o.value) }))"
            :disabled="disabled"
            @update:model-value="state.format = String($event)"
          />
        </div>

        <div class="field-group">
          <div class="field-lbl">
            {{ t('generate.advanced.prefix') }}
            <HelpTip :text="t('generate.advanced.prefix_help')" />
          </div>
          <BaseInput
            :model-value="state.prefix"
            :disabled="disabled"
            mono
            @update:model-value="state.prefix = $event"
          />
        </div>
      </div>
    </div>
  </details>
</template>

<style scoped>
.adv-settings {
  padding-top: 0;
  container: gen-advanced / inline-size;
}

.adv-settings--disabled {
  opacity: .55;
  pointer-events: none;
}

.adv-summary {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: .78rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: .04em;
  color: var(--t2);
  cursor: pointer;
  list-style: none;
  user-select: none;
}

.adv-summary::-webkit-details-marker {
  display: none;
}

.adv-summary__arrow {
  font-size: .9rem;
  color: var(--t3);
  transition: transform .2s;
}

.adv-settings[open] .adv-summary__arrow {
  transform: rotate(0deg);
}

.adv-settings:not([open]) .adv-summary__arrow {
  transform: rotate(-90deg);
}

.adv-body {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  margin-top: var(--sp-3);
}

.adv-2col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}

/* split-file grid: 2 项 (CLIP/VAE) 或 3 项 (CLIP/CLIP2/VAE) 自适应 */
.adv-split-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}
.adv-split-grid--3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

@container gen-advanced (max-width: 560px) {
  .adv-split-grid--3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .adv-split-grid--3 > :last-child { grid-column: 1 / -1; }
}

@container gen-advanced (max-width: 360px) {
  .adv-2col,
  .adv-split-grid,
  .adv-split-grid--3 {
    grid-template-columns: 1fr;
  }
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field-lbl {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: .78rem;
  font-weight: 500;
  color: var(--t2);
}


/* 不兼容提示: 跟在 label 的 HelpTip 右侧, 留间距; 过长时省略 (完整文案见 title) */
.adv-warn {
  margin-left: 6px;
  min-width: 0;
  flex: 1 1 auto;
  font-size: .7rem;
  font-weight: 400;
  color: var(--amber);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.seed-mode-badge {
  font-size: .65rem;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--bg3);
  color: var(--t3);
  margin-left: 2px;
}

/* 后台模式种子禁用提示: 虚线边框 + --t3 文字色 */
.adv-seed-notice {
  padding: 8px 12px;
  border: 1px dashed var(--bd);
  border-radius: 6px;
  color: var(--t3);
  font-size: .82rem;
  background: var(--bg3);
}
</style>
