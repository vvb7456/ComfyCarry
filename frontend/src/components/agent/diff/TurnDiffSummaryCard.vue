<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import DiffChangesBadge from './DiffChangesBadge.vue'
import { splitFilePath } from './diffUtils'
import type { DiffItem } from './types'

defineOptions({ name: 'TurnDiffSummaryCard' })

const props = withDefaults(defineProps<{
  diffs: DiffItem[]
  maxVisible?: number
}>(), {
  maxVisible: 5,
})

const emit = defineEmits<{
  review: []
  selectFile: [path: string]
  openFile: [path: string]
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const showAll = ref(false)

const totalAdditions = computed(() => props.diffs.reduce((sum, item) => sum + Math.max(0, item.additions), 0))
const totalDeletions = computed(() => props.diffs.reduce((sum, item) => sum + Math.max(0, item.deletions), 0))

const hasOverflow = computed(() => props.diffs.length > props.maxVisible)
const hiddenCount = computed(() => Math.max(0, props.diffs.length - props.maxVisible))

const visibleDiffs = computed(() =>
  showAll.value || !hasOverflow.value ? props.diffs : props.diffs.slice(0, props.maxVisible),
)

const titleText = computed(() => {
  const n = props.diffs.length
  if (isZh.value) return `${n} 个文件已变更`
  return n === 1 ? '1 file changed' : `${n} files changed`
})

function statusBadge(status: DiffItem['status']): string {
  if (status === 'added') return 'A'
  if (status === 'deleted') return 'D'
  return 'M'
}
</script>

<template>
  <section v-if="props.diffs.length > 0" class="turn-diff-card">
    <div class="turn-diff-header">
      <div class="turn-diff-summary">
        <MsIcon name="edit_note" size="xs" color="var(--t2)" />
        <span class="turn-diff-title">{{ titleText }}</span>
        <DiffChangesBadge
          :additions="totalAdditions"
          :deletions="totalDeletions"
          status-mode="never"
        />
      </div>

      <button
        type="button"
        class="turn-diff-review-btn"
        @click="emit('review')"
      >
        <span>{{ isZh ? '审查变更' : 'Review' }}</span>
        <MsIcon name="chevron_right" size="xs" />
      </button>
    </div>

    <ul class="turn-diff-list">
      <li
        v-for="item in visibleDiffs"
        :key="item.path"
        class="turn-diff-row"
      >
        <button
          type="button"
          class="turn-diff-file-trigger"
          :title="item.path"
          @click="emit('selectFile', item.path)"
        >
          <span class="turn-diff-status" :class="`is-${item.status}`">{{ statusBadge(item.status) }}</span>
          <span class="turn-diff-name">{{ splitFilePath(item.path).name }}</span>
          <span v-if="splitFilePath(item.path).dir" class="turn-diff-dir">
            {{ splitFilePath(item.path).dir }}
          </span>
          <DiffChangesBadge
            class="turn-diff-row-stats"
            :additions="item.additions"
            :deletions="item.deletions"
            :status="item.status"
            status-mode="auto"
            compact
          />
        </button>

        <button
          v-if="item.status !== 'deleted'"
          type="button"
          class="turn-diff-open-btn"
          :title="isZh ? '打开源文件' : 'Open file'"
          :aria-label="isZh ? `打开 ${item.path}` : `Open ${item.path}`"
          @click="emit('openFile', item.path)"
        >
          <MsIcon name="open_in_new" size="xxs" />
        </button>
      </li>
    </ul>

    <button
      v-if="hasOverflow"
      type="button"
      class="turn-diff-toggle"
      @click="showAll = !showAll"
    >
      <MsIcon :name="showAll ? 'expand_less' : 'expand_more'" size="xs" />
      <span>
        {{
          showAll
            ? (isZh ? '收起文件列表' : 'Show fewer files')
            : (isZh ? `展开剩余 ${hiddenCount} 个文件` : `Show ${hiddenCount} more files`)
        }}
      </span>
    </button>
  </section>
</template>

<style scoped>
.turn-diff-card {
  margin-top: var(--sp-2);
  border: 1px solid color-mix(in srgb, var(--bd) 82%, transparent);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg2) 72%, var(--bg3));
  overflow: hidden;
}

.turn-diff-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: 8px 10px 8px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 60%, transparent);
  background: color-mix(in srgb, var(--bg3) 55%, transparent);
}

.turn-diff-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.turn-diff-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t1);
  white-space: nowrap;
}

.turn-diff-review-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px 8px 3px 10px;
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--bd) 90%, transparent);
  background: var(--bg3);
  color: var(--t1);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.turn-diff-review-btn:hover {
  background: var(--bg4);
  border-color: var(--ac);
}

.turn-diff-list {
  list-style: none;
  margin: 0;
  padding: 4px 0;
}

.turn-diff-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 6px;
}

.turn-diff-row:hover {
  background: color-mix(in srgb, var(--bg4) 55%, transparent);
}

.turn-diff-file-trigger {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px 5px 12px;
  border: 0;
  background: transparent;
  color: var(--t1);
  text-align: left;
  cursor: pointer;
}

.turn-diff-status {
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

.turn-diff-status.is-added {
  color: var(--green);
  background: color-mix(in srgb, var(--green) 14%, transparent);
}

.turn-diff-status.is-deleted {
  color: var(--red);
  background: color-mix(in srgb, var(--red) 14%, transparent);
}

.turn-diff-status.is-modified {
  color: var(--amber);
  background: color-mix(in srgb, var(--amber) 14%, transparent);
}

.turn-diff-name {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t1);
  white-space: nowrap;
  flex-shrink: 0;
}

.turn-diff-dir {
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
  color: var(--t3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
}

.turn-diff-row-stats {
  margin-left: auto;
  padding-left: 8px;
}

.turn-diff-open-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.turn-diff-row:hover .turn-diff-open-btn,
.turn-diff-open-btn:focus-visible {
  opacity: 1;
}

.turn-diff-open-btn:hover {
  background: var(--bg4);
  color: var(--t1);
}

.turn-diff-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px 12px;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--bd) 50%, transparent);
  background: transparent;
  color: var(--t2);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.turn-diff-toggle:hover {
  background: color-mix(in srgb, var(--bg4) 45%, transparent);
  color: var(--t1);
}
</style>
