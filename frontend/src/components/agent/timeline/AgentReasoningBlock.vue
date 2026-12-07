<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import AgentMarkdown from '@/components/agent/AgentMarkdown.vue'
import { extractReasoningHeading } from '@/composables/agent/timelineProjection'
import { useDisclosure } from '@/composables/agent/useDisclosure'

defineOptions({ name: 'AgentReasoningBlock' })

const props = withDefaults(defineProps<{
  text: string
  heading?: string
  streaming: boolean
  open?: boolean
  defaultOpen?: boolean
  durationMs?: number
}>(), {
  open: undefined,
  defaultOpen: false,
})

const emit = defineEmits<{
  'update:open': [open: boolean]
}>()

const { t, locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))

const hasText = computed(() => props.text.trim().length > 0)

const disclosure = useDisclosure({
  open: () => props.open,
  defaultOpen: () => Boolean(props.defaultOpen),
  pending: () => !hasText.value,
  allowOpenWhilePending: false,
  defer: true,
  queue: 'deferred',
  onOpenChange: (next) => emit('update:open', next),
})

const liveHeading = computed(() => {
  if (props.heading) return props.heading
  if (!hasText.value) return ''
  return extractReasoningHeading(props.text) ?? ''
})

const subtitleText = computed(() => {
  if (disclosure.open.value) return ''
  return props.streaming ? liveHeading.value : ''
})

const durationText = computed(() => {
  if (props.streaming) return ''
  const ms = props.durationMs
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}m ${s}s`
})
</script>

<template>
  <div class="reasoning-block" :class="{ 'is-streaming': streaming, 'is-open': disclosure.open.value }">
    <component
      :is="disclosure.canToggle.value ? 'button' : 'div'"
      :type="disclosure.canToggle.value ? 'button' : undefined"
      class="reasoning-trigger"
      :class="{ 'is-clickable': disclosure.canToggle.value }"
      :aria-expanded="disclosure.canToggle.value ? disclosure.open.value : undefined"
      @click="disclosure.canToggle.value && disclosure.toggle()"
    >
      <span class="reasoning-label" :class="{ 'is-shimmer': streaming }">
        {{ streaming ? t('agent.thinking.running') : t('agent.thinking.label') }}
      </span>

      <span v-if="subtitleText" class="reasoning-subtitle" :title="subtitleText">
        {{ subtitleText }}
      </span>

      <span v-if="durationText" class="reasoning-duration">
        {{ durationText }}
      </span>

      <MsIcon
        v-if="disclosure.canToggle.value"
        name="chevron_right"
        size="xxs"
        class="reasoning-chevron"
        :class="{ 'is-open': disclosure.open.value }"
      />
    </component>

    <div
      v-if="disclosure.open.value && disclosure.mounted.value && hasText"
      class="reasoning-body-wrap"
    >
      <button
        type="button"
        class="reasoning-rail-hit"
        :aria-label="isZh ? '收起思考过程' : 'Collapse thought'"
        @click="disclosure.setOpen(false)"
      />
      <div class="reasoning-body">
        <AgentMarkdown :content="text" :streaming="streaming" class="reasoning-markdown" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.reasoning-block {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.reasoning-trigger {
  align-self: flex-start;
  max-width: 100%;
  min-height: 28px;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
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
  min-width: 0;
  cursor: default;
  transition: color 0.14s ease;
}

.reasoning-trigger.is-clickable {
  cursor: pointer;
}

.reasoning-trigger.is-clickable:hover {
  color: var(--t2);
}

.reasoning-trigger.is-clickable:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: -1px;
}

.reasoning-label {
  flex-shrink: 0;
  font-weight: 450;
  color: var(--msg-muted, var(--t3));
}

.reasoning-label.is-shimmer {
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
  animation: reasoning-shimmer 1.6s linear infinite;
}

@keyframes reasoning-shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: -100% 0; }
}

.reasoning-subtitle {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--t2);
  font-weight: 400;
}

.reasoning-duration {
  flex-shrink: 0;
  font-family: var(--font-tabular);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--msg-muted, var(--t3));
  opacity: 0.8;
}

.reasoning-chevron {
  flex-shrink: 0;
  align-self: center;
  color: var(--msg-muted, var(--t3));
  opacity: 0.75;
  transform: rotate(0deg);
  transition: transform 0.15s ease, opacity 0.14s ease, color 0.14s ease;
}

.reasoning-trigger:hover .reasoning-chevron,
.reasoning-trigger:focus-visible .reasoning-chevron,
.reasoning-chevron.is-open {
  opacity: 1;
}

.reasoning-trigger:hover .reasoning-chevron {
  color: var(--t2);
}

.reasoning-chevron.is-open {
  transform: rotate(90deg);
}

.reasoning-body-wrap {
  position: relative;
  margin-top: 6px;
  padding-left: 14px;
  min-width: 0;
}

.reasoning-rail-hit {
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

.reasoning-rail-hit::before {
  content: '';
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  width: 1px;
  background: color-mix(in srgb, var(--bd) 55%, transparent);
  transition: background 0.14s ease;
}

.reasoning-rail-hit:hover::before,
.reasoning-rail-hit:focus-visible::before {
  background: var(--t3);
}

.reasoning-body {
  color: var(--t2);
  font-size: 12.5px;
  line-height: 1.55;
  min-width: 0;
  word-break: break-word;
}

.reasoning-markdown {
  --agent-font-size: 12.5px;
}

.reasoning-markdown :deep(.stream-markdown) {
  color: var(--t2);
  font-size: 12.5px;
  line-height: 1.55;
}

.reasoning-markdown :deep(.stream-markdown p) {
  margin-block: 0 6px;
}

.reasoning-markdown :deep(.stream-markdown p:last-child) {
  margin-bottom: 0;
}

@media (prefers-reduced-motion: reduce) {
  .reasoning-label.is-shimmer {
    animation: none;
    background: none;
    color: var(--t2);
  }
  .reasoning-chevron,
  .reasoning-trigger {
    transition: none;
  }
}
</style>
