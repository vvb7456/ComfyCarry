<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { FileDiffStatus } from './types'

defineOptions({ name: 'DiffChangesBadge' })

const props = withDefaults(defineProps<{
  additions: number
  deletions: number
  status?: FileDiffStatus
  /** auto: 仅 added/deleted 时显示状态标签；always: 含 modified；never: 仅数字 */
  statusMode?: 'auto' | 'always' | 'never'
  compact?: boolean
}>(), {
  statusMode: 'auto',
  compact: false,
})

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const statusLabel = computed(() => {
  if (props.statusMode === 'never' || !props.status) return ''
  if (props.status === 'added') return isZh.value ? '新建' : 'Created'
  if (props.status === 'deleted') return isZh.value ? '已删除' : 'Deleted'
  if (props.statusMode === 'always') return isZh.value ? '已修改' : 'Modified'
  return ''
})

const showAdditions = computed(() => props.additions > 0 || (props.deletions === 0 && props.status !== 'deleted'))
const showDeletions = computed(() => props.deletions > 0)
</script>

<template>
  <span class="diff-changes-badge" :class="{ 'is-compact': props.compact }">
    <span
      v-if="statusLabel"
      class="diff-status-pill"
      :class="`is-${props.status}`"
    >{{ statusLabel }}</span>
    <span v-if="showAdditions" class="diff-stat is-add">+{{ props.additions }}</span>
    <span v-if="showDeletions" class="diff-stat is-del">-{{ props.deletions }}</span>
  </span>
</template>

<style scoped>
.diff-changes-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: var(--font-tabular);
  font-size: var(--text-xs);
  line-height: 1;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.diff-changes-badge.is-compact {
  gap: 4px;
  font-size: var(--text-xxs);
}

.diff-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: var(--r-pill);
  font-family: var(--font-sans);
  font-size: var(--text-xxs);
  font-weight: 500;
  line-height: 1.1;
}

.diff-status-pill.is-added {
  color: var(--green);
  background: color-mix(in srgb, var(--green) 14%, transparent);
}

.diff-status-pill.is-deleted {
  color: var(--red);
  background: color-mix(in srgb, var(--red) 14%, transparent);
}

.diff-status-pill.is-modified {
  color: var(--amber);
  background: color-mix(in srgb, var(--amber) 14%, transparent);
}

.diff-stat.is-add {
  color: var(--green);
}

.diff-stat.is-del {
  color: var(--red);
}
</style>
