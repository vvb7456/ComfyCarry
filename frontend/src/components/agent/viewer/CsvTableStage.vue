<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useToast } from '@/composables/useToast'
import { copyTextToClipboard } from '@/utils/clipboard'
import { parseDelimited } from './artifactUtils'

defineOptions({ name: 'CsvTableStage' })

const MAX_ROWS = 1000

const props = withDefaults(defineProps<{
  text: string
  delimiter?: ',' | '\t'
}>(), {
  delimiter: ',',
})

const emit = defineEmits<{
  info: [payload: { rows: number; columns: number }]
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))
const { toast } = useToast()

const parsed = computed(() => parseDelimited(props.text, props.delimiter, MAX_ROWS))

watch(
  parsed,
  (val) => {
    emit('info', { rows: Math.max(0, val.total - 1), columns: val.columns })
  },
  { immediate: true },
)

const headers = computed(() =>
  Array.from({ length: parsed.value.columns }, (_, i) => parsed.value.rows[0]?.[i] ?? ''),
)

const bodyRows = computed(() => parsed.value.rows.slice(1))

async function copyCell(value: string): Promise<void> {
  const ok = await copyTextToClipboard(value)
  if (ok) {
    toast(isZh.value ? '已复制单元格内容' : 'Copied cell', 'success')
  }
}
</script>

<template>
  <div class="csv-stage" data-scrollable>
    <div v-if="parsed.columns === 0" class="csv-empty">
      {{ isZh ? '空表格文件' : 'Empty table' }}
    </div>

    <template v-else>
      <table class="csv-table">
        <thead>
          <tr>
            <th class="csv-row-num" scope="col">#</th>
            <th v-for="(col, colIdx) in headers" :key="colIdx" scope="col">
              <div class="csv-cell">
                <span class="csv-cell-text" :title="col">{{ col }}</span>
                <button
                  type="button"
                  class="csv-cell-copy"
                  :title="isZh ? '复制单元格' : 'Copy cell'"
                  :aria-label="isZh ? '复制单元格' : 'Copy cell'"
                  @click="copyCell(col)"
                >
                  <MsIcon name="content_copy" size="xxs" />
                </button>
              </div>
            </th>
          </tr>
        </thead>

        <tbody>
          <tr v-for="(row, rowIdx) in bodyRows" :key="rowIdx">
            <td class="csv-row-num">{{ rowIdx + 1 }}</td>
            <td v-for="(_, colIdx) in headers" :key="colIdx">
              <div class="csv-cell">
                <span class="csv-cell-text" :title="row[colIdx] ?? ''">{{ row[colIdx] ?? '' }}</span>
                <button
                  type="button"
                  class="csv-cell-copy"
                  :title="isZh ? '复制单元格' : 'Copy cell'"
                  :aria-label="isZh ? '复制单元格' : 'Copy cell'"
                  @click="copyCell(row[colIdx] ?? '')"
                >
                  <MsIcon name="content_copy" size="xxs" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <div v-if="parsed.truncated" class="csv-truncated-banner">
        <MsIcon name="info" size="xs" color="var(--blue)" />
        <span>
          {{
            isZh
              ? `表格数据较多，仅展示前 ${Math.max(0, parsed.rows.length - 1).toLocaleString()} 行（共 ${Math.max(0, parsed.total - 1).toLocaleString()} 行），可切换源码或下载查看完整文件。`
              : `Showing first ${Math.max(0, parsed.rows.length - 1).toLocaleString()} of ${Math.max(0, parsed.total - 1).toLocaleString()} rows. Switch to Source or Download to view all.`
          }}
        </span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.csv-stage {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--bg-in);
}

.csv-empty {
  padding: var(--sp-6);
  text-align: center;
  font-size: var(--text-xs);
  color: var(--t3);
}

.csv-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--text-xs);
  color: var(--t1);
}

.csv-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bg2);
  color: var(--t2);
  font-weight: 600;
  text-align: left;
  border-bottom: 1px solid var(--bd);
  border-right: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  padding: 6px 8px;
  white-space: nowrap;
}

.csv-table tbody td {
  padding: 5px 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 45%, transparent);
  border-right: 1px solid color-mix(in srgb, var(--bd) 40%, transparent);
  vertical-align: top;
}

.csv-table tbody tr:hover td {
  background: color-mix(in srgb, var(--bg4) 40%, transparent);
}

.csv-row-num {
  width: 44px;
  min-width: 44px;
  text-align: right !important;
  font-family: var(--font-tabular);
  color: var(--t3) !important;
  background: color-mix(in srgb, var(--bg2) 55%, var(--bg-in));
  user-select: none;
}

.csv-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 340px;
}

.csv-cell-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.csv-cell-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.csv-table th:hover .csv-cell-copy,
.csv-table td:hover .csv-cell-copy,
.csv-cell-copy:focus-visible {
  opacity: 1;
}

.csv-cell-copy:hover {
  background: var(--bg4);
  color: var(--t1);
}

.csv-truncated-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  font-size: var(--text-xs);
  color: var(--t2);
  background: color-mix(in srgb, var(--bg2) 75%, transparent);
  border-top: 1px solid color-mix(in srgb, var(--bd) 60%, transparent);
}
</style>
