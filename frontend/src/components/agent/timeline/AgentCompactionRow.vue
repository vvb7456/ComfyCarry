<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import AgentMarkdown from '@/components/agent/AgentMarkdown.vue'
import { useDisclosure } from '@/composables/agent/useDisclosure'

defineOptions({ name: 'AgentCompactionRow' })

const props = withDefaults(defineProps<{
  summary: string
  tokensBefore?: number
  open?: boolean
}>(), {
  open: undefined,
})

const emit = defineEmits<{
  'update:open': [open: boolean]
}>()

const { t } = useI18n({ useScope: 'global' })

const hasSummary = computed(() => props.summary.trim().length > 0)

const disclosure = useDisclosure({
  open: () => props.open,
  defaultOpen: () => false,
  pending: () => !hasSummary.value,
  allowOpenWhilePending: false,
  defer: true,
  queue: 'deferred',
  onOpenChange: (next) => emit('update:open', next),
})

const tooltipText = computed(() => {
  if (typeof props.tokensBefore === 'number' && props.tokensBefore > 0) {
    return t('agent.compaction.tokens_before', { tokens: props.tokensBefore.toLocaleString() })
  }
  return undefined
})
</script>

<template>
  <div class="compaction-row" :class="{ 'is-open': disclosure.open.value }">
    <div class="compaction-divider">
      <span class="compaction-line" aria-hidden="true" />
      <component
        :is="disclosure.canToggle.value ? 'button' : 'span'"
        :type="disclosure.canToggle.value ? 'button' : undefined"
        class="compaction-trigger"
        :class="{ 'is-clickable': disclosure.canToggle.value }"
        :aria-expanded="disclosure.canToggle.value ? disclosure.open.value : undefined"
        :title="tooltipText"
        @click="disclosure.canToggle.value && disclosure.toggle()"
      >
        <span class="compaction-label">{{ t('agent.compaction.label') }}</span>
        <MsIcon
          v-if="disclosure.canToggle.value"
          name="chevron_right"
          size="xxs"
          class="compaction-chevron"
          :class="{ 'is-open': disclosure.open.value }"
        />
      </component>
      <span class="compaction-line" aria-hidden="true" />
    </div>

    <div
      v-if="disclosure.open.value && disclosure.mounted.value && hasSummary"
      class="compaction-body-wrap"
    >
      <button
        type="button"
        class="compaction-rail-hit"
        :aria-label="t('agent.compaction.collapse')"
        @click="disclosure.setOpen(false)"
      />
      <div class="compaction-body">
        <AgentMarkdown :content="summary" :streaming="false" class="compaction-markdown" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.compaction-row {
  display: flex;
  flex-direction: column;
  margin-block: 6px;
  min-width: 0;
}

.compaction-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.compaction-line {
  flex: 1 1 0;
  height: 1px;
  background: color-mix(in srgb, var(--bd) 55%, transparent);
}

.compaction-trigger {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--msg-muted, var(--t3));
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  letter-spacing: -0.01em;
  cursor: default;
  transition: color 0.14s ease;
}

.compaction-trigger.is-clickable {
  cursor: pointer;
}

.compaction-trigger.is-clickable:hover {
  color: var(--t2);
}

.compaction-trigger.is-clickable:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: -1px;
}

.compaction-label {
  font-weight: 450;
}

.compaction-chevron {
  flex-shrink: 0;
  color: var(--msg-muted, var(--t3));
  opacity: 0.75;
  transform: rotate(0deg);
  transition: transform 0.15s ease, opacity 0.14s ease, color 0.14s ease;
}

.compaction-trigger:hover .compaction-chevron,
.compaction-trigger:focus-visible .compaction-chevron,
.compaction-chevron.is-open {
  opacity: 1;
}

.compaction-trigger:hover .compaction-chevron {
  color: var(--t2);
}

.compaction-chevron.is-open {
  transform: rotate(90deg);
}

.compaction-body-wrap {
  position: relative;
  margin-top: 8px;
  padding-left: 14px;
  min-width: 0;
}

.compaction-rail-hit {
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

.compaction-rail-hit::before {
  content: '';
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  width: 1px;
  background: color-mix(in srgb, var(--bd) 55%, transparent);
  transition: background 0.14s ease;
}

.compaction-rail-hit:hover::before,
.compaction-rail-hit:focus-visible::before {
  background: var(--t3);
}

.compaction-body {
  color: var(--t2);
  font-size: var(--text-sm);
  line-height: 1.55;
  min-width: 0;
  word-break: break-word;
}

.compaction-markdown {
  --agent-font-size: var(--text-sm);
}

.compaction-markdown :deep(.stream-markdown) {
  color: var(--t2);
  font-size: var(--text-sm);
  line-height: 1.55;
}

@media (prefers-reduced-motion: reduce) {
  .compaction-chevron,
  .compaction-trigger {
    transition: none;
  }
}
</style>
