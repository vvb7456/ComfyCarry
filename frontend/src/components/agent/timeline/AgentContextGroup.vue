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
import { findScrollParent } from '@/utils/dom'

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

const { t } = useI18n({ useScope: 'global' })
const fileViewerStore = useFileViewerStore()

const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLElement | null>(null)

function handleOpenChange(nextOpen: boolean) {
  // Collapsing from a sticky header would strand the viewport below the group; compensate scroll before collapsing.
  if (!nextOpen && rootRef.value && triggerRef.value) {
    const marginTop = parseFloat(getComputedStyle(triggerRef.value).marginTop) || 0
    const stuck =
      triggerRef.value.getBoundingClientRect().top
      - rootRef.value.getBoundingClientRect().top
      - marginTop
    if (stuck > 0) {
      findScrollParent(rootRef.value, { includeOverlay: true, requireOverflow: true })?.scrollBy({
        top: -stuck,
        behavior: 'instant',
      })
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
  const live = props.row.streaming

  let verb = ''
  let subject = ''
  let secondary = ''

  if (s.primaryMode === 'edit') {
    verb = t(live ? 'agent.timeline.editing' : 'agent.timeline.edited')
    subject = s.editedFiles.length <= 2
      ? s.editedFiles.join(', ')
      : t('agent.timeline.files_other', { count: s.editedFiles.length })
    if (s.totalSteps > s.editedFiles.length) {
      secondary = t('agent.timeline.steps_total', { count: s.totalSteps })
    }
  } else if (s.primaryMode === 'run') {
    verb = t(live ? 'agent.timeline.running' : 'agent.timeline.ran')
    subject = s.commandCount === 1
      ? t('agent.timeline.commands_one')
      : t('agent.timeline.commands_other', { count: s.commandCount })
    if (s.totalSteps > s.commandCount) {
      secondary = t('agent.timeline.steps_total', { count: s.totalSteps })
    }
  } else if (s.primaryMode === 'tool') {
    if (s.toolNames.length > 0 && s.toolNames.length <= 2 && s.totalSteps <= 3) {
      verb = t(live ? 'agent.timeline.using' : 'agent.timeline.used')
      subject = s.toolNames.join(t('agent.timeline.list_sep'))
    } else {
      verb = t(live ? 'agent.timeline.running' : 'agent.timeline.ran')
      subject = t('agent.timeline.steps', { count: s.totalSteps })
    }
  } else if (s.primaryMode === 'explore') {
    const fCount = s.readFiles.length || s.readCount
    const hasOnlyReads = fCount > 0 && s.searchCount === 0 && s.inspectCount === 0
    if (hasOnlyReads) {
      verb = t(live ? 'agent.timeline.reading' : 'agent.timeline.read')
      subject = fCount === 1
        ? t('agent.timeline.files_one')
        : t('agent.timeline.files_other', { count: fCount })
    } else {
      verb = t(live ? 'agent.timeline.exploring' : 'agent.timeline.explored')
      subject = t('agent.timeline.explore_items', { count: s.totalSteps })
    }
  } else {
    verb = t('agent.timeline.finished')
    subject = s.finishCount === 1
      ? t('agent.timeline.bg_tasks_one')
      : t('agent.timeline.bg_tasks_other', { count: s.finishCount })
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
        :aria-label="t('agent.timeline.collapse_steps')"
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
                <span class="read-batch-verb">{{ t('agent.timeline.read_batch') }}</span>
                <span class="read-batch-count">
                  {{
                    entry.paths.length <= 2
                      ? entry.paths.map(shortFileName).join(', ')
                      : t('agent.timeline.files_other', { count: entry.items.length })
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
