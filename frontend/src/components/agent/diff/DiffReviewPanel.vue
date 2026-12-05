<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import DiffChangesBadge from './DiffChangesBadge.vue'
import DiffViewer from './DiffViewer.vue'
import { resolveFileDiff, splitFilePath } from './diffUtils'
import type { DiffExpandMode, DiffItem, DiffStyle } from './types'

defineOptions({ name: 'DiffReviewPanel' })

const props = withDefaults(defineProps<{
  diffs: DiffItem[]
  activeFile?: string | null
  diffStyle?: DiffStyle
  expandMode?: DiffExpandMode
  /** 显式覆盖宽/窄布局判定；未传时按容器宽度 (< 640px) 自动切换。 */
  narrow?: boolean
  keyboardEnabled?: boolean
}>(), {
  activeFile: null,
  diffStyle: 'unified',
  expandMode: 'collapse',
  narrow: undefined,
  keyboardEnabled: true,
})

const emit = defineEmits<{
  selectFile: [path: string]
  openFile: [path: string]
  'update:diffStyle': [style: DiffStyle]
  'update:expandMode': [mode: DiffExpandMode]
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const rootRef = ref<HTMLElement | null>(null)
const containerWidth = ref(800)
const sidebarOpen = ref(true)
const filterQuery = ref('')
const localActiveFile = ref<string | null>(props.activeFile ?? null)
const localDiffStyle = ref<DiffStyle>(props.diffStyle)
const localExpandMode = ref<DiffExpandMode>(props.expandMode)

watch(() => props.activeFile, (val) => {
  if (val !== undefined) localActiveFile.value = val
})
watch(() => props.diffStyle, (val) => {
  localDiffStyle.value = val
})
watch(() => props.expandMode, (val) => {
  localExpandMode.value = val
})

const isNarrow = computed(() =>
  props.narrow !== undefined ? props.narrow : containerWidth.value < 640,
)

const totalAdditions = computed(() => props.diffs.reduce((s, d) => s + Math.max(0, d.additions), 0))
const totalDeletions = computed(() => props.diffs.reduce((s, d) => s + Math.max(0, d.deletions), 0))

const filteredDiffs = computed(() => {
  const q = filterQuery.value.trim().toLowerCase()
  if (!q) return props.diffs
  return props.diffs.filter((d) => d.path.toLowerCase().includes(q))
})

const resolvedActivePath = computed<string | null>(() => {
  if (props.diffs.length === 0) return null
  if (localActiveFile.value && props.diffs.some((d) => d.path === localActiveFile.value)) {
    return localActiveFile.value
  }
  return props.diffs[0]?.path ?? null
})

const activeIndex = computed(() =>
  resolvedActivePath.value ? props.diffs.findIndex((d) => d.path === resolvedActivePath.value) : -1,
)

const activeDiff = computed<DiffItem | null>(() =>
  activeIndex.value >= 0 ? (props.diffs[activeIndex.value] ?? null) : null,
)

const activeIsPartial = computed(() => {
  if (!activeDiff.value) return true
  return resolveFileDiff(activeDiff.value).isPartial
})

const effectiveDiffStyle = computed<DiffStyle>(() =>
  isNarrow.value ? 'unified' : localDiffStyle.value,
)

function selectPath(path: string): void {
  localActiveFile.value = path
  emit('selectFile', path)
}

function stepFile(delta: -1 | 1): void {
  const list = props.diffs
  if (list.length <= 1) return
  const idx = activeIndex.value >= 0 ? activeIndex.value : 0
  const nextIdx = (idx + delta + list.length) % list.length
  const next = list[nextIdx]
  if (next) selectPath(next.path)
}

function setDiffStyle(style: DiffStyle): void {
  localDiffStyle.value = style
  emit('update:diffStyle', style)
}

function setExpandMode(mode: DiffExpandMode): void {
  localExpandMode.value = mode
  emit('update:expandMode', mode)
}

function statusLetter(status: DiffItem['status']): string {
  if (status === 'added') return 'A'
  if (status === 'deleted') return 'D'
  return 'M'
}

function handleKeydown(event: KeyboardEvent): void {
  if (!props.keyboardEnabled || props.diffs.length <= 1) return
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return

  const target = event.target
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select'))
  ) {
    return
  }

  // 仅当组件实际可见时响应方向键切换文件。
  const el = rootRef.value
  if (!el || el.offsetParent === null) return

  event.preventDefault()
  stepFile(event.key === 'ArrowLeft' ? -1 : 1)
}

let resizeObserver: ResizeObserver | undefined

onMounted(() => {
  if (rootRef.value && typeof ResizeObserver !== 'undefined') {
    containerWidth.value = rootRef.value.clientWidth || 800
    resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) containerWidth.value = entry.contentRect.width
    })
    resizeObserver.observe(rootRef.value)
  }
  document.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = undefined
  document.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div ref="rootRef" class="diff-review" :class="{ 'is-narrow': isNarrow }">
    <div v-if="props.diffs.length === 0" class="diff-review-empty">
      <MsIcon name="edit_note" size="lg" color="var(--t3)" />
      <div class="diff-review-empty-title">
        {{ isZh ? '当前暂无文件变更' : 'No file changes to review' }}
      </div>
      <div class="diff-review-empty-sub">
        {{ isZh ? '当 Agent 编辑或写入文件后，变更会汇总显示在这里。' : 'Changes made by the agent will appear here.' }}
      </div>
    </div>

    <template v-else>
      <!-- 宽屏左侧可搜索变更文件列表（OpenCode v2 风格） -->
      <aside v-if="!isNarrow && sidebarOpen" class="review-sidebar">
        <div class="review-sidebar-header">
          <span class="review-sidebar-title">
            {{ isZh ? `变更文件 (${props.diffs.length})` : `Changes (${props.diffs.length})` }}
          </span>
          <DiffChangesBadge
            :additions="totalAdditions"
            :deletions="totalDeletions"
            status-mode="never"
            compact
          />
        </div>

        <div class="review-sidebar-search">
          <MsIcon name="search" size="xs" color="var(--t3)" />
          <input
            v-model="filterQuery"
            type="search"
            class="review-search-input"
            :placeholder="isZh ? '筛选文件…' : 'Filter files…'"
            :aria-label="isZh ? '筛选变更文件' : 'Filter changed files'"
          />
          <button
            v-if="filterQuery"
            type="button"
            class="review-search-clear"
            :aria-label="isZh ? '清除筛选' : 'Clear filter'"
            @click="filterQuery = ''"
          >
            <MsIcon name="close" size="xxs" />
          </button>
        </div>

        <div class="review-sidebar-list" data-scrollable>
          <div v-if="filteredDiffs.length === 0" class="review-sidebar-empty">
            {{ isZh ? '没有匹配的变更文件' : 'No matching files' }}
          </div>
          <button
            v-for="item in filteredDiffs"
            :key="item.path"
            type="button"
            class="review-file-item"
            :class="{ 'is-active': item.path === resolvedActivePath }"
            :title="item.path"
            @click="selectPath(item.path)"
          >
            <span class="review-file-status" :class="`is-${item.status}`">{{ statusLetter(item.status) }}</span>
            <span class="review-file-meta">
              <span class="review-file-name">{{ splitFilePath(item.path).name }}</span>
              <span v-if="splitFilePath(item.path).dir" class="review-file-dir">
                {{ splitFilePath(item.path).dir }}
              </span>
            </span>
            <DiffChangesBadge
              :additions="item.additions"
              :deletions="item.deletions"
              status-mode="never"
              compact
            />
          </button>
        </div>
      </aside>

      <!-- 主区：工具栏 + 文件头 + Diff 主视图 -->
      <div class="review-main">
        <div class="review-toolbar">
          <div class="review-toolbar-left">
            <button
              v-if="!isNarrow"
              type="button"
              class="review-icon-btn"
              :class="{ 'is-active': sidebarOpen }"
              :title="isZh ? '展开/收起变更文件列表' : 'Toggle file list'"
              :aria-expanded="sidebarOpen"
              @click="sidebarOpen = !sidebarOpen"
            >
              <MsIcon name="folder_open" size="xs" />
            </button>

            <div class="review-nav-group">
              <button
                type="button"
                class="review-icon-btn"
                :disabled="props.diffs.length <= 1"
                :title="isZh ? '上一个文件 (←)' : 'Previous file (←)'"
                @click="stepFile(-1)"
              >
                <MsIcon name="chevron_left" size="xs" />
              </button>
              <span class="review-counter">
                {{ activeIndex + 1 }} / {{ props.diffs.length }}
              </span>
              <button
                type="button"
                class="review-icon-btn"
                :disabled="props.diffs.length <= 1"
                :title="isZh ? '下一个文件 (→)' : 'Next file (→)'"
                @click="stepFile(1)"
              >
                <MsIcon name="chevron_right" size="xs" />
              </button>
            </div>

            <!-- 窄屏顶部文件切换下拉（OpenCode v1 风格） -->
            <select
              v-if="isNarrow && activeDiff"
              class="review-narrow-select"
              :value="activeDiff.path"
              :aria-label="isZh ? '选择变更文件' : 'Select changed file'"
              @change="selectPath(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="item in props.diffs" :key="item.path" :value="item.path">
                [{{ statusLetter(item.status) }}] {{ splitFilePath(item.path).name }} (+{{ item.additions }} -{{ item.deletions }})
              </option>
            </select>
          </div>

          <div class="review-toolbar-right">
            <div v-if="!activeIsPartial" class="review-seg" role="group" :aria-label="isZh ? '上下文展开模式' : 'Context mode'">
              <button
                type="button"
                class="review-seg-btn"
                :class="{ 'is-active': localExpandMode === 'collapse' }"
                :title="isZh ? '折叠未变更行' : 'Collapse unchanged lines'"
                @click="setExpandMode('collapse')"
              >
                {{ isZh ? '精简' : 'Hunks' }}
              </button>
              <button
                type="button"
                class="review-seg-btn"
                :class="{ 'is-active': localExpandMode === 'expand' }"
                :title="isZh ? '展开全部未变更上下文' : 'Expand all lines'"
                @click="setExpandMode('expand')"
              >
                {{ isZh ? '全文' : 'All' }}
              </button>
            </div>

            <div v-if="!isNarrow" class="review-seg" role="group" :aria-label="isZh ? 'Diff 布局' : 'Diff layout'">
              <button
                type="button"
                class="review-seg-btn"
                :class="{ 'is-active': effectiveDiffStyle === 'unified' }"
                @click="setDiffStyle('unified')"
              >
                {{ isZh ? '单栏' : 'Unified' }}
              </button>
              <button
                type="button"
                class="review-seg-btn"
                :class="{ 'is-active': effectiveDiffStyle === 'split' }"
                @click="setDiffStyle('split')"
              >
                {{ isZh ? '双栏' : 'Split' }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="activeDiff" class="review-file-header">
          <div class="review-file-header-left" :title="activeDiff.path">
            <span class="review-file-status" :class="`is-${activeDiff.status}`">
              {{ statusLetter(activeDiff.status) }}
            </span>
            <span class="review-file-header-name">{{ splitFilePath(activeDiff.path).name }}</span>
            <span v-if="splitFilePath(activeDiff.path).dir" class="review-file-header-dir">
              {{ splitFilePath(activeDiff.path).dir }}
            </span>
          </div>

          <div class="review-file-header-right">
            <DiffChangesBadge
              :additions="activeDiff.additions"
              :deletions="activeDiff.deletions"
              :status="activeDiff.status"
              status-mode="auto"
            />
            <button
              v-if="activeDiff.status !== 'deleted'"
              type="button"
              class="review-open-file-btn"
              :title="isZh ? '在查看器中打开源文件' : 'Open file in viewer'"
              @click="emit('openFile', activeDiff.path)"
            >
              <MsIcon name="open_in_new" size="xxs" />
              <span>{{ isZh ? '查看文件' : 'Open' }}</span>
            </button>
          </div>
        </div>

        <div v-if="activeDiff" class="review-diff-scroll" data-scrollable>
          <DiffViewer
            :key="activeDiff.path"
            mode="review"
            :diff="activeDiff"
            :diff-style="effectiveDiffStyle"
            :expand-unchanged="localExpandMode === 'expand'"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.diff-review {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  height: 100%;
  background: var(--bg-in);
  color: var(--t1);
  overflow: hidden;
}

.diff-review-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  padding: var(--sp-6);
  text-align: center;
}

.diff-review-empty-title {
  font-size: var(--text-base);
  font-weight: 500;
  color: var(--t1);
}

.diff-review-empty-sub {
  font-size: var(--text-xs);
  color: var(--t3);
  max-width: 300px;
}

.review-sidebar {
  width: 230px;
  min-width: 190px;
  max-width: 300px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  background: var(--bg2);
  min-height: 0;
}

.review-sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: 9px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.review-sidebar-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t2);
  white-space: nowrap;
}

.review-sidebar-search {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 8px;
  padding: 4px 8px;
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  background: var(--bg-in);
}

.review-sidebar-search:focus-within {
  border-color: var(--ac);
}

.review-search-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--t1);
  font-size: var(--text-xs);
  outline: none;
}

.review-search-input::placeholder {
  color: var(--t3);
}

.review-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  cursor: pointer;
}

.review-search-clear:hover {
  color: var(--t1);
  background: var(--bg4);
}

.review-sidebar-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 2px 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.review-sidebar-empty {
  padding: var(--sp-4) var(--sp-2);
  text-align: center;
  font-size: var(--text-xs);
  color: var(--t3);
}

.review-file-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t1);
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease;
}

.review-file-item:hover {
  background: color-mix(in srgb, var(--bg4) 55%, transparent);
}

.review-file-item.is-active {
  background: color-mix(in srgb, var(--ac) 16%, transparent);
}

.review-file-status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: var(--r-xs);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.review-file-status.is-added {
  color: var(--green);
  background: color-mix(in srgb, var(--green) 14%, transparent);
}

.review-file-status.is-deleted {
  color: var(--red);
  background: color-mix(in srgb, var(--red) 14%, transparent);
}

.review-file-status.is-modified {
  color: var(--amber);
  background: color-mix(in srgb, var(--amber) 14%, transparent);
}

.review-file-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.review-file-name {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-file-dir {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--t3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.review-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: 6px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 70%, transparent);
  background: var(--bg2);
  flex-shrink: 0;
}

.review-toolbar-left,
.review-toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.review-nav-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.review-counter {
  font-family: var(--font-tabular);
  font-size: var(--text-xs);
  color: var(--t2);
  padding: 0 4px;
  white-space: nowrap;
}

.review-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.12s ease, color 0.12s ease;
}

.review-icon-btn:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

.review-icon-btn.is-active {
  background: color-mix(in srgb, var(--ac) 16%, transparent);
  color: var(--ac2);
}

.review-icon-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.review-narrow-select {
  flex: 1;
  min-width: 0;
  max-width: 260px;
  height: 26px;
  padding: 0 8px;
  border-radius: var(--r-xs);
  border: 1px solid var(--bd);
  background: var(--bg3);
  color: var(--t1);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  outline: none;
}

.review-narrow-select:focus {
  border-color: var(--ac);
}

.review-seg {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--r-sm);
  background: var(--bg-in);
  border: 1px solid color-mix(in srgb, var(--bd) 70%, transparent);
}

.review-seg-btn {
  padding: 2px 8px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  font-size: var(--text-xxs);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.review-seg-btn:hover {
  color: var(--t1);
}

.review-seg-btn.is-active {
  background: var(--bg3);
  color: var(--t1);
}

.review-file-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: 7px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 60%, transparent);
  background: color-mix(in srgb, var(--bg2) 55%, var(--bg-in));
  flex-shrink: 0;
}

.review-file-header-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.review-file-header-name {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t1);
  white-space: nowrap;
  flex-shrink: 0;
}

.review-file-header-dir {
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
  color: var(--t3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.review-file-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.review-open-file-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: var(--r-xs);
  border: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
  background: var(--bg3);
  color: var(--t2);
  font-size: var(--text-xxs);
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.review-open-file-btn:hover {
  background: var(--bg4);
  color: var(--t1);
  border-color: var(--ac);
}

.review-diff-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
</style>
