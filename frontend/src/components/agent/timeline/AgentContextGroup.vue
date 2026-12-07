<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import AgentToolCard from '@/components/agent/AgentToolCard.vue'
import AgentReasoningBlock from '@/components/agent/timeline/AgentReasoningBlock.vue'
import { splitFilePath } from '@/components/agent/diff/diffUtils'
import { useDisclosure } from '@/composables/agent/useDisclosure'
import type { TimelineRow } from '@/composables/agent/timelineProjection'
import { useFileViewerStore } from '@/stores/fileViewer'
import type { AgentPendingConfirm } from '@/types/agent'

defineOptions({ name: 'AgentContextGroup' })

type ContextGroupRow = Extract<TimelineRow, { kind: 'context_group' }>

const props = defineProps<{
  row: ContextGroupRow
  open: boolean
  confirmMap: Map<string, AgentPendingConfirm>
  thoughtOpenByKey: Record<string, boolean | undefined>
  toolOpenByKey: Record<string, boolean | undefined>
  readBatchOpenByKey: Record<string, boolean | undefined>
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:thoughtOpen': [key: string, open: boolean]
  'update:toolOpen': [key: string, open: boolean]
  'update:readBatchOpen': [key: string, open: boolean]
  previewImage: [images: string[], index: number]
  imageLoad: []
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))
const fileViewerStore = useFileViewerStore()

const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLElement | null>(null)

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let cur = el?.parentElement ?? null
  while (cur) {
    const style = getComputedStyle(cur)
    const overflowY = style.overflowY
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay')
      && cur.scrollHeight > cur.clientHeight
    ) {
      return cur
    }
    cur = cur.parentElement
  }
  return null
}

function handleOpenChange(nextOpen: boolean) {
  // Collapsing from a sticky header would strand the viewport below the group; compensate scroll before collapsing.
  if (!nextOpen && rootRef.value && triggerRef.value) {
    const marginTop = parseFloat(getComputedStyle(triggerRef.value).marginTop) || 0
    const stuck =
      triggerRef.value.getBoundingClientRect().top
      - rootRef.value.getBoundingClientRect().top
      - marginTop
    if (stuck > 0) {
      findScrollParent(rootRef.value)?.scrollBy({ top: -stuck, behavior: 'instant' })
    }
  }
  emit('update:open', nextOpen)
}

const disclosure = useDisclosure({
  open: () => props.open,
  defer: true,
  queue: 'deferred',
  onOpenChange: handleOpenChange,
})

interface ActivityHeaderParts {
  verb: string
  subject: string
  secondary: string
  fullText: string
}

/**
 * Concise single-clause summary modeled after OpenCode:
 * 1 primary action + at most 1 compact step-count suffix when mixed; never a multi-facet chain
 * and never a failure badge on the group header (individual tool rows already show failures).
 */
const headerParts = computed<ActivityHeaderParts>(() => {
  const s = props.row.summary
  const zh = isZh.value
  const live = props.row.streaming

  let verb = ''
  let subject = ''
  let secondary = ''

  if (s.primaryMode === 'edit') {
    verb = live ? (zh ? '正在编辑' : 'Editing') : (zh ? '已编辑' : 'Edited')
    subject = s.editedFiles.length <= 2
      ? s.editedFiles.join(', ')
      : (zh ? `${s.editedFiles.length} 个文件` : `${s.editedFiles.length} files`)
    if (s.totalSteps > s.editedFiles.length) {
      secondary = zh ? `共 ${s.totalSteps} 步` : `${s.totalSteps} steps`
    }
  } else if (s.primaryMode === 'run') {
    verb = live ? (zh ? '正在运行' : 'Running') : (zh ? '已运行' : 'Ran')
    subject = zh
      ? `${s.commandCount} 次命令`
      : (s.commandCount === 1 ? '1 command' : `${s.commandCount} commands`)
    if (s.totalSteps > s.commandCount) {
      secondary = zh ? `共 ${s.totalSteps} 步` : `${s.totalSteps} steps`
    }
  } else if (s.primaryMode === 'tool') {
    if (s.toolNames.length > 0 && s.toolNames.length <= 2 && s.totalSteps <= 3) {
      verb = live ? (zh ? '正在执行' : 'Using') : (zh ? '已执行' : 'Used')
      subject = s.toolNames.join(zh ? '、' : ', ')
    } else {
      verb = live ? (zh ? '正在执行' : 'Running') : (zh ? '已执行' : 'Ran')
      subject = zh ? `${s.totalSteps} 步操作` : `${s.totalSteps} steps`
    }
  } else if (s.primaryMode === 'explore') {
    const fCount = s.readFiles.length || s.readCount
    const hasOnlyReads = fCount > 0 && s.searchCount === 0 && s.inspectCount === 0
    if (hasOnlyReads) {
      verb = live ? (zh ? '正在读取' : 'Reading') : (zh ? '已读取' : 'Read')
      subject = zh ? `${fCount} 个文件` : (fCount === 1 ? '1 file' : `${fCount} files`)
    } else {
      verb = live ? (zh ? '正在查看' : 'Exploring') : (zh ? '已查看' : 'Explored')
      subject = zh ? `${s.totalSteps} 项信息` : `${s.totalSteps} steps`
    }
  } else {
    verb = zh ? '已完成' : 'Finished'
    subject = zh
      ? `${s.finishCount} 个后台任务`
      : (s.finishCount === 1 ? '1 background task' : `${s.finishCount} background tasks`)
  }

  const fullText = [verb, subject, secondary ? `· ${secondary}` : ''].filter(Boolean).join(' ')
  return { verb, subject, secondary, fullText }
})

function shortFileName(path: string): string {
  const { name } = splitFilePath(path)
  return name || path
}

function openFile(path: string) {
  void fileViewerStore.openFileLink(path)
}

function toggleReadBatch(key: string) {
  emit('update:readBatchOpen', key, !props.readBatchOpenByKey[key])
}
</script>

<template>
  <div
    ref="rootRef"
    class="context-group"
    :class="{ 'is-open': disclosure.open.value }"
  >
    <button
      ref="triggerRef"
      type="button"
      class="context-group-trigger"
      :aria-expanded="disclosure.open.value"
      :title="headerParts.fullText"
      @click="disclosure.toggle()"
    >
      <span class="context-group-verb" :class="{ 'is-shimmer': row.streaming }">{{ headerParts.verb }}</span>
      <span v-if="headerParts.subject" class="context-group-subject">{{ headerParts.subject }}</span>
      <span v-if="headerParts.secondary" class="context-group-secondary">· {{ headerParts.secondary }}</span>

      <MsIcon
        name="chevron_right"
        size="xxs"
        class="context-group-chevron"
        :class="{ 'is-open': disclosure.open.value }"
      />
    </button>

    <div
      v-if="disclosure.open.value && disclosure.mounted.value"
      class="context-group-body"
    >
      <button
        type="button"
        class="guide-rail-hit"
        :aria-label="isZh ? '收起步骤组' : 'Collapse steps'"
        @click="disclosure.setOpen(false)"
      />

      <div class="context-group-items">
        <template v-for="entry in row.entries" :key="entry.key">
          <AgentReasoningBlock
            v-if="entry.kind === 'thought_run'"
            :text="entry.text"
            :streaming="false"
            :open="thoughtOpenByKey[entry.disclosureKey]"
            :duration-ms="entry.durationMs"
            @update:open="val => emit('update:thoughtOpen', entry.disclosureKey, val)"
          />

          <div v-else-if="entry.kind === 'read_batch'" class="read-batch">
            <div class="read-batch-header">
              <button
                type="button"
                class="read-batch-trigger"
                :aria-expanded="Boolean(readBatchOpenByKey[entry.key])"
                @click="toggleReadBatch(entry.key)"
              >
                <span class="read-batch-verb">{{ isZh ? '读取' : 'Read' }}</span>
                <span class="read-batch-count">
                  {{
                    entry.paths.length <= 2
                      ? entry.paths.map(shortFileName).join(', ')
                      : (isZh ? `${entry.items.length} 个文件` : `${entry.items.length} files`)
                  }}
                </span>
                <MsIcon
                  name="chevron_right"
                  size="xxs"
                  class="read-batch-chevron"
                  :class="{ 'is-open': Boolean(readBatchOpenByKey[entry.key]) }"
                />
              </button>

              <div v-if="entry.paths.length > 2" class="read-batch-chips">
                <button
                  v-for="path in entry.paths"
                  :key="path"
                  type="button"
                  class="read-file-chip"
                  :title="path"
                  @click="openFile(path)"
                >
                  {{ shortFileName(path) }}
                </button>
              </div>
            </div>

            <div v-if="readBatchOpenByKey[entry.key]" class="read-batch-details">
              <AgentToolCard
                v-for="item in entry.items"
                :key="item.refKey"
                :tool-call="item.toolCall"
                :pending-confirm="confirmMap.get(item.toolCall.call_id)"
                :open="toolOpenByKey[item.toolCall.call_id]"
                @update:open="val => emit('update:toolOpen', item.toolCall.call_id, val)"
                @preview-image="(imgs, idx) => emit('previewImage', imgs, idx)"
                @image-load="emit('imageLoad')"
              />
            </div>
          </div>

          <AgentToolCard
            v-else-if="entry.kind === 'tool'"
            :tool-call="entry.item.toolCall"
            :pending-confirm="confirmMap.get(entry.item.toolCall.call_id)"
            :open="toolOpenByKey[entry.item.toolCall.call_id]"
            @update:open="val => emit('update:toolOpen', entry.item.toolCall.call_id, val)"
            @preview-image="(imgs, idx) => emit('previewImage', imgs, idx)"
            @image-load="emit('imageLoad')"
          />

          <AgentToolCard
            v-else
            :tool-call="entry.item.toolCall"
            :open="toolOpenByKey[entry.item.toolCall.call_id]"
            @update:open="val => emit('update:toolOpen', entry.item.toolCall.call_id, val)"
            @preview-image="(imgs, idx) => emit('previewImage', imgs, idx)"
            @image-load="emit('imageLoad')"
          />
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.context-group {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.context-group-trigger {
  align-self: flex-start;
  max-width: 100%;
  min-height: 28px;
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 5px 6px;
  margin-block: -5px;
  margin-left: -6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--msg-muted, var(--t3));
  font: inherit;
  font-size: 13px;
  line-height: 18px;
  letter-spacing: -0.01em;
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: color 0.14s ease;
}

.context-group.is-open > .context-group-trigger {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky, 20);
  width: calc(100% + 6px);
  background: var(--msg-canvas, var(--bg2));
}

.context-group-trigger:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: -1px;
}

.context-group-verb {
  flex-shrink: 0;
  font-weight: 450;
  color: var(--msg-muted, var(--t3));
  transition: color 0.14s ease;
}

.context-group-verb.is-shimmer {
  background: linear-gradient(
    90deg,
    var(--msg-muted, var(--t3)) 0%,
    var(--t1) 50%,
    var(--msg-muted, var(--t3)) 100%
  );
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: context-group-shimmer 1.6s linear infinite;
}

@keyframes context-group-shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: -100% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .context-group-verb.is-shimmer {
    animation: none;
    background: none;
    color: var(--t2);
  }
}

.context-group-subject {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 450;
  color: var(--msg-muted, var(--t3));
  transition: color 0.14s ease;
}

.context-group-secondary {
  flex: 0 2 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 400;
  color: var(--msg-muted, var(--t3));
  font-variant-numeric: tabular-nums;
  transition: color 0.14s ease;
}

.context-group-trigger:hover .context-group-verb,
.context-group-trigger:hover .context-group-subject,
.context-group-trigger:hover .context-group-secondary {
  color: var(--t2);
}

.context-group-chevron {
  flex-shrink: 0;
  align-self: center;
  color: var(--msg-muted, var(--t3));
  opacity: 0.75;
  transform: rotate(0deg);
  transition: transform 0.15s ease, opacity 0.14s ease, color 0.14s ease;
}

.context-group-trigger:hover .context-group-chevron,
.context-group-trigger:focus-visible .context-group-chevron,
.context-group-chevron.is-open {
  opacity: 1;
}

.context-group-trigger:hover .context-group-chevron {
  color: var(--t2);
}

.context-group-chevron.is-open {
  transform: rotate(90deg);
}

.context-group-body {
  position: relative;
  margin-top: 8px;
  padding-left: 14px;
  min-width: 0;
}

/* OpenCode 1px left guide rail: subtle default, bright on hover, click rail to collapse. */
.guide-rail-hit {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 14px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.guide-rail-hit::before {
  content: '';
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  width: 1px;
  background: color-mix(in srgb, var(--bd) 55%, transparent);
  transition: background 0.14s ease;
}

.guide-rail-hit:hover::before,
.guide-rail-hit:focus-visible::before {
  background: var(--t3);
}

.context-group-items {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.read-batch {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.read-batch-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 8px;
  min-width: 0;
}

.read-batch-trigger {
  min-height: 28px;
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 5px 6px;
  margin-block: -5px;
  margin-left: -6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--msg-muted, var(--t3));
  font: inherit;
  font-size: 13px;
  line-height: 18px;
  cursor: pointer;
  min-width: 0;
  max-width: 100%;
}

.read-batch-verb {
  flex-shrink: 0;
  color: var(--msg-muted, var(--t3));
  transition: color 0.14s ease;
}

.read-batch-count {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--msg-muted, var(--t3));
  transition: color 0.14s ease;
}

.read-batch-trigger:hover .read-batch-verb,
.read-batch-trigger:hover .read-batch-count {
  color: var(--t2);
}

.read-batch-chevron {
  flex-shrink: 0;
  align-self: center;
  color: var(--msg-muted, var(--t3));
  opacity: 0.75;
  transition: transform 0.15s ease, opacity 0.14s ease, color 0.14s ease;
}

.read-batch-trigger:hover .read-batch-chevron,
.read-batch-trigger:focus-visible .read-batch-chevron,
.read-batch-chevron.is-open {
  opacity: 1;
}

.read-batch-trigger:hover .read-batch-chevron {
  color: var(--t2);
}

.read-batch-chevron.is-open {
  transform: rotate(90deg);
}

.read-batch-chips {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.read-file-chip {
  max-width: 180px;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.12s ease, color 0.12s ease;
}

.read-file-chip:hover {
  border-color: var(--msg-link, var(--ac2));
  color: var(--msg-link, var(--ac2));
}

.read-batch-details {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-left: 14px;
  margin-top: 4px;
  border-left: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
  min-width: 0;
}

@media (prefers-reduced-motion: reduce) {
  .context-group-chevron,
  .context-group-trigger,
  .read-batch-chevron {
    transition: none;
  }
}
</style>
