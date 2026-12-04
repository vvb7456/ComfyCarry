<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import type { IconName } from '@/config/icon-codepoints'

defineOptions({ name: 'CollapsibleGroup' })

const props = withDefaults(defineProps<{
  title?: string
  count?: number
  icon?: IconName
  suffix?: string
  defaultOpen?: boolean
  /** 受控展开态；未传时由组件内部管理 */
  expanded?: boolean
}>(), {
  defaultOpen: true,
  expanded: undefined,
})

const emit = defineEmits<{
  'update:expanded': [value: boolean]
}>()

const internalExpanded = ref(props.defaultOpen)
const isExpanded = computed(() => props.expanded ?? internalExpanded.value)
const bodyId = useId()

function toggle() {
  const next = !isExpanded.value
  if (props.expanded === undefined) {
    internalExpanded.value = next
  }
  emit('update:expanded', next)
}
</script>

<template>
  <div class="collapsible-group">
    <div class="collapsible-group__header">
      <button
        type="button"
        class="collapsible-group__toggle"
        :aria-expanded="isExpanded"
        :aria-controls="bodyId"
        @click="toggle"
      >
        <MsIcon name="expand_more" size="sm" color="none" class="collapsible-group__arrow" :class="{ 'collapsible-group__arrow--collapsed': !isExpanded }" />
        <slot name="header" :expanded="isExpanded">
          <MsIcon v-if="icon" :name="icon" size="xs" color="none" class="collapsible-group__icon" />
          <span class="collapsible-group__title">{{ title }}</span>
          <span v-if="count != null" class="collapsible-group__count">{{ count }}</span>
          <span v-if="suffix" class="collapsible-group__suffix">{{ suffix }}</span>
        </slot>
      </button>
      <span class="collapsible-group__right">
        <slot name="title-right" />
      </span>
    </div>
    <div v-show="isExpanded" :id="bodyId" class="collapsible-group__body">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.collapsible-group__header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  font-size: var(--text-base);
  font-weight: 500;
}

.collapsible-group__toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  min-width: 0;
  background: none;
  border: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
  user-select: none;
}

.collapsible-group__toggle:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: 2px;
  border-radius: 4px;
}

.collapsible-group__arrow {
  font-size: 16px;
  transition: transform .2s;
}

.collapsible-group__arrow--collapsed {
  transform: rotate(-90deg);
}

.collapsible-group__icon {
  color: var(--t2);
}

.collapsible-group__title {
  color: var(--t1);
}

.collapsible-group__count {
  font-size: var(--text-sm);
  color: var(--t3);
  font-weight: 400;
}

.collapsible-group__suffix {
  font-size: .72rem;
  color: var(--t3);
  font-weight: 400;
}

.collapsible-group__right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.collapsible-group__body {
  padding-top: 2px;
}
</style>
