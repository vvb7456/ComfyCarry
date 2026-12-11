<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Badge from '@/components/ui/Badge.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import LoadingCenter from '@/components/ui/LoadingCenter.vue'
import FilterInput from '@/components/ui/FilterInput.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import {
  hasProviderCredential,
  type AgentCatalogProvider,
  type AgentProviderCredential,
} from '@/types/agent'

defineOptions({ name: 'ProviderSelectStep' })

const props = withDefaults(defineProps<{
  query: string
  builtInProviders: AgentCatalogProvider[]
  catalogLoading?: boolean
  existingProviders?: Record<string, AgentProviderCredential>
}>(), {
  catalogLoading: false,
  existingProviders: () => ({}),
})

const emit = defineEmits<{
  'update:query': [value: string]
  chooseCustom: []
  chooseBuiltIn: [provider: AgentCatalogProvider]
}>()

const { t } = useI18n({ useScope: 'global' })

const searchQuery = computed({
  get: () => props.query,
  set: (v: string) => emit('update:query', v),
})

function isBuiltInAdded(pid: string): boolean {
  return hasProviderCredential(props.existingProviders?.[pid], pid)
}

const showCustomOption = computed(() => {
  const q = props.query.trim().toLowerCase()
  if (!q) return true
  const label = t('agent.config.custom_provider').toLowerCase()
  return label.includes(q)
    || 'custom'.includes(q)
    || 'ollama'.includes(q)
    || 'proxy'.includes(q)
    || 'openai'.includes(q)
})

const filteredBuiltInProviders = computed(() => {
  const q = props.query.trim().toLowerCase()
  if (!q) return props.builtInProviders
  return props.builtInProviders.filter(p =>
    p.id.toLowerCase().includes(q)
    || p.name.toLowerCase().includes(q)
    || p.models.some(m => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)),
  )
})
</script>

<template>
  <!-- Step 1: 选择提供商（置顶「自定义提供商」+ 无框内置提供商列表） -->
  <div class="pm-select">
    <FilterInput
      v-model="searchQuery"
      full
      :placeholder="t('agent.config.search_provider')"
    />

    <div class="pm-select-scroll">
      <button
        v-if="showCustomOption"
        type="button"
        class="pm-custom-entry"
        @click="emit('chooseCustom')"
      >
        <MsIcon name="dns" size="sm" class="pm-custom-entry__icon" />
        <div class="pm-provider-row__info">
          <span class="pm-provider-row__name">{{ t('agent.config.custom_provider') }}</span>
          <span class="pm-provider-row__sub">OpenAI / Anthropic / Google</span>
        </div>
        <MsIcon name="chevron_right" size="xs" class="pm-provider-row__arrow" />
      </button>

      <LoadingCenter v-if="catalogLoading && !builtInProviders.length" class="pm-loading" />

      <template v-else-if="filteredBuiltInProviders.length">
        <div class="pm-list-label">{{ t('agent.config.builtin_providers') }}</div>
        <div class="pm-provider-list">
          <button
            v-for="p in filteredBuiltInProviders"
            :key="p.id"
            type="button"
            class="pm-provider-row"
            @click="emit('chooseBuiltIn', p)"
          >
            <div class="pm-provider-row__main">
              <span class="pm-provider-row__name">{{ p.name }}</span>
              <span class="pm-provider-row__id">{{ p.id }}</span>
            </div>
            <div class="pm-provider-row__right">
              <Badge v-if="isBuiltInAdded(p.id)" tone="positive">
                {{ t('agent.config.added_badge') }}
              </Badge>
              <span class="pm-provider-row__count">{{ p.models.length }}</span>
              <MsIcon name="chevron_right" size="xs" class="pm-provider-row__arrow" />
            </div>
          </button>
        </div>
      </template>

      <EmptyState
        v-else-if="!showCustomOption"
        density="compact"
        icon="search_off"
        :message="t('agent.config.no_matching_providers')"
      />
    </div>
  </div>
</template>

<style scoped>
.pm-select {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}

.pm-select-scroll {
  display: flex;
  flex-direction: column;
  max-height: 420px;
  overflow-y: auto;
  padding-right: 2px;
}

.pm-custom-entry {
  flex-shrink: 0;
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: 10px var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--ac) 35%, var(--bd));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--ac) 6%, var(--bg2));
  color: var(--t1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color .14s ease, background .14s ease;
}

.pm-custom-entry:hover {
  border-color: var(--ac);
  background: color-mix(in srgb, var(--ac) 11%, var(--bg2));
}

.pm-custom-entry:focus-visible,
.pm-provider-row:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: -2px;
}

.pm-custom-entry__icon {
  color: var(--ac2);
  flex-shrink: 0;
}

.pm-loading {
  padding: var(--sp-6) 0;
}

.pm-list-label {
  margin-top: var(--sp-3);
  margin-bottom: var(--sp-1);
  padding: 0 var(--sp-2);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t3);
  letter-spacing: 0.04em;
}

.pm-provider-list {
  display: flex;
  flex-direction: column;
}

.pm-provider-row {
  flex-shrink: 0;
  width: 100%;
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: 8px var(--sp-2);
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background .12s ease;
}

.pm-provider-row + .pm-provider-row {
  border-top: 1px solid color-mix(in srgb, var(--bd) 50%, transparent);
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}

.pm-provider-row:hover {
  background: var(--bg4);
  border-radius: var(--r-sm);
}

.pm-provider-row__main {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
  flex: 1;
}

.pm-provider-row__info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.pm-provider-row__name {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--t1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pm-provider-row__id,
.pm-provider-row__sub {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--t3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pm-provider-row__right {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  flex-shrink: 0;
}

.pm-provider-row__count {
  font-family: var(--font-tabular);
  font-size: var(--text-xs);
  color: var(--t3);
}

.pm-provider-row__arrow {
  color: var(--t3);
  flex-shrink: 0;
}
</style>
