<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import SegmentedControl, { type SegmentOption } from '@/components/ui/SegmentedControl.vue'
import SectionHeader from '@/components/ui/SectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseTextarea from '@/components/form/BaseTextarea.vue'
import FilterInput from '@/components/ui/FilterInput.vue'
import ListRow from '@/components/ui/ListRow.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import AlertBanner from '@/components/ui/AlertBanner.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import LoadingCenter from '@/components/ui/LoadingCenter.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useAgentStore } from '@/stores/agent'
import { useToast } from '@/composables/useToast'
import type { AgentToolMeta } from '@/types/agent'

defineOptions({ name: 'AgentPromptsToolsTab' })

type PromptToolProfile = 'native' | 'bash'

const props = defineProps<{
  active: boolean
  running: boolean
}>()

const { t } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()
const { toast } = useToast()

const activeMode = ref<PromptToolProfile>('native')
const toolQuery = ref('')

// ── AGENTS.md 编辑器（用户/工作区持久指令，留空即删除文件且不注入） ──
const agentsMdDraft = ref('')
const agentsMdDirty = ref(false)
const savingAgentsMd = ref(false)
const showBuiltinPreview = ref(false)

const textEncoder = new TextEncoder()

const agentsMdMaxBytes = computed(() => agentStore.agentsMd?.max_bytes ?? 16384)
const agentsMdMaxKb = computed(() => Math.round(agentsMdMaxBytes.value / 1024))
const agentsMdBytes = computed(() => textEncoder.encode(agentsMdDraft.value).byteLength)
const agentsMdOverLimit = computed(() => agentsMdBytes.value > agentsMdMaxBytes.value)
const agentsMdExists = computed(() => Boolean(agentStore.agentsMd?.exists))
const agentsMdPath = computed(
  () => agentStore.agentsMd?.path || agentStore.prompts?.agents_md_path || '.Pi_Agent/AGENTS.md',
)
const hasWorkspaceAgentsMd = computed(() => Boolean(agentStore.agentsMd?.workspace_agents_md?.exists))

const canClearAgentsMd = computed(() =>
  agentsMdExists.value || agentsMdDraft.value.trim().length > 0,
)

function syncAgentsMdDraft(force = false) {
  if (force || !agentsMdDirty.value) {
    agentsMdDraft.value = agentStore.agentsMd?.content ?? ''
    agentsMdDirty.value = false
  }
}

const currentAgentsMdText = computed({
  get: () => agentsMdDraft.value,
  set: (val: string) => {
    agentsMdDraft.value = val
    agentsMdDirty.value = val !== (agentStore.agentsMd?.content ?? '')
  },
})

function formatSizeLabel(bytes: number, maxBytes: number): string {
  const curKb = (bytes / 1024).toFixed(bytes >= 1024 ? 1 : 2)
  const maxKb = Math.round(maxBytes / 1024)
  return `${curKb} / ${maxKb} KB`
}

async function saveAgentsMd() {
  if (savingAgentsMd.value || !props.running) return
  if (agentsMdOverLimit.value) {
    toast(t('agent.service.agents_md.too_large', { max: agentsMdMaxKb.value }), 'error')
    return
  }
  savingAgentsMd.value = true
  try {
    const isEmpty = !agentsMdDraft.value.trim()
    const res = await agentStore.saveAgentsMd(isEmpty ? '' : agentsMdDraft.value)
    if (!res.ok) {
      toast(t('agent.config.save_failed', { error: res.error || '' }), 'error')
      return
    }
    syncAgentsMdDraft(true)
    toast(
      isEmpty ? t('agent.service.agents_md.cleared') : t('agent.service.agents_md.saved'),
      'success',
    )
  } finally {
    savingAgentsMd.value = false
  }
}

async function clearAgentsMd() {
  if (savingAgentsMd.value || !props.running) return
  if (!agentsMdExists.value) {
    agentsMdDraft.value = ''
    agentsMdDirty.value = false
    return
  }
  savingAgentsMd.value = true
  try {
    const res = await agentStore.saveAgentsMd('')
    if (!res.ok) {
      toast(t('agent.config.save_failed', { error: res.error || '' }), 'error')
      return
    }
    syncAgentsMdDraft(true)
    toast(t('agent.service.agents_md.cleared'), 'success')
  } finally {
    savingAgentsMd.value = false
  }
}

const builtinPromptPreview = computed(() =>
  agentStore.prompts?.defaults?.[activeMode.value] ?? '',
)

// ── 工具开关（无任何人为限制，拨动即刻落盘热重载） ─────────
const savingTools = ref(false)

const modeOptions = computed<SegmentOption[]>(() => [
  { value: 'native', label: t('agent.mode.default'), icon: 'auto_awesome' },
  { value: 'bash', label: t('agent.mode.bash'), icon: 'terminal' },
])

type ToolGroupKey = 'generate' | 'models_downloads' | 'system' | 'ui' | 'bash'

const GROUP_ORDER: ToolGroupKey[] = [
  'generate',
  'models_downloads',
  'system',
  'ui',
  'bash',
]

function mapToolGroup(tool: AgentToolMeta): ToolGroupKey {
  if (tool.category === 'generate') return 'generate'
  if (tool.category === 'models' || tool.category === 'downloads') return 'models_downloads'
  if (tool.category === 'system') return 'system'
  if (tool.category === 'ui') return 'ui'
  return 'bash'
}

function isToolDefaultEnabled(tool: AgentToolMeta, mode: PromptToolProfile): boolean {
  return mode === 'bash' ? tool.default_bash : tool.default_native
}

const isToolsEditable = computed(() => activeMode.value === 'bash')

function isToolEnabled(tool: AgentToolMeta): boolean {
  const mode = activeMode.value
  if (mode === 'native') {
    return tool.default_native
  }
  const overrides = agentStore.config.tools?.bash
  if (overrides && typeof overrides[tool.name] === 'boolean') {
    return overrides[tool.name]!
  }
  return tool.enabled_bash
}

const hasToolOverrides = computed(() => {
  if (!isToolsEditable.value) return false
  const overrides = agentStore.config.tools?.bash
  if (overrides && Object.keys(overrides).length > 0) return true
  return agentStore.toolsMeta.some(tool => isToolEnabled(tool) !== isToolDefaultEnabled(tool, 'bash'))
})

const visibleTools = computed<AgentToolMeta[]>(() =>
  isToolsEditable.value
    ? agentStore.toolsMeta
    : agentStore.toolsMeta.filter(tool => tool.default_native),
)

const groupedTools = computed<Array<{ key: ToolGroupKey; title: string; tools: AgentToolMeta[] }>>(() => {
  const q = toolQuery.value.trim().toLowerCase()
  const buckets: Record<ToolGroupKey, AgentToolMeta[]> = {
    generate: [],
    models_downloads: [],
    system: [],
    ui: [],
    bash: [],
  }

  for (const tool of visibleTools.value) {
    if (
      q
      && !tool.name.toLowerCase().includes(q)
      && !(tool.label || '').toLowerCase().includes(q)
      && !(tool.description || '').toLowerCase().includes(q)
    ) {
      continue
    }
    buckets[mapToolGroup(tool)].push(tool)
  }

  return GROUP_ORDER
    .filter(k => buckets[k].length > 0)
    .map(k => ({
      key: k,
      title: t(`agent.service.tools.groups.${k}`),
      tools: buckets[k],
    }))
})

async function toggleTool(tool: AgentToolMeta, nextVal: boolean) {
  if (!isToolsEditable.value || savingTools.value) return
  const prevTools = {
    native: {},
    bash: { ...(agentStore.config.tools?.bash ?? {}) },
  }
  const nextBashMap = { ...prevTools.bash }
  if (nextVal === isToolDefaultEnabled(tool, 'bash')) {
    delete nextBashMap[tool.name]
  } else {
    nextBashMap[tool.name] = nextVal
  }
  const nextTools = {
    native: {},
    bash: nextBashMap,
  }

  agentStore.config.tools = nextTools
  savingTools.value = true
  try {
    const res = await agentStore.saveConfig({ tools: nextTools })
    if (!res.ok) {
      agentStore.config.tools = prevTools
      toast(t('agent.config.save_failed', { error: res.error || '' }), 'error')
      return
    }
    await agentStore.loadTools()
  } finally {
    savingTools.value = false
  }
}

async function resetTools() {
  if (!isToolsEditable.value || savingTools.value || !hasToolOverrides.value) return
  const prevTools = {
    native: {},
    bash: { ...(agentStore.config.tools?.bash ?? {}) },
  }
  const nextTools = {
    native: {},
    bash: {},
  }
  agentStore.config.tools = nextTools
  savingTools.value = true
  try {
    const res = await agentStore.saveConfig({ tools: nextTools })
    if (!res.ok) {
      agentStore.config.tools = prevTools
      toast(t('agent.config.save_failed', { error: res.error || '' }), 'error')
      return
    }
    await agentStore.loadTools()
    toast(t('agent.service.tools.reset_done'), 'success')
  } finally {
    savingTools.value = false
  }
}

async function loadTabData() {
  await Promise.all([
    agentStore.configLoaded ? Promise.resolve() : agentStore.loadConfig(),
    agentStore.loadAgentsMd(),
    agentStore.loadPrompts(),
    agentStore.loadTools(),
  ])
  syncAgentsMdDraft(false)
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive) void loadTabData()
  },
)

watch(
  () => props.running,
  (isRunning, wasRunning) => {
    if (isRunning && !wasRunning && props.active) {
      void loadTabData()
    }
  },
)

onMounted(() => {
  if (props.active) {
    void loadTabData()
  }
})
</script>

<template>
  <div class="agent-pt">
    <AlertBanner v-if="!running" tone="warning" dense class="agent-pt__alert">
      {{ t('agent.service.prompts.offline_hint') }}
    </AlertBanner>

    <!-- 区块一：AGENTS.md（用户与工作区指令） -->
    <section class="agent-pt__section">
      <SectionHeader icon="description" flush>
        <span>{{ t('agent.service.agents_md.title') }}</span>
        <span
          class="agent-pt__status-pill"
          :class="agentsMdExists ? 'agent-pt__status-pill--active' : ''"
        >
          {{ agentsMdExists ? t('agent.service.agents_md.status_active') : t('agent.service.agents_md.status_empty') }}
        </span>
        <template #actions>
          <BaseButton
            size="sm"
            variant="ghost"
            :disabled="!running && !agentStore.prompts"
            @click="showBuiltinPreview = !showBuiltinPreview"
          >
            <MsIcon :name="showBuiltinPreview ? 'visibility_off' : 'visibility'" />
            {{ showBuiltinPreview ? t('agent.service.prompts.hide_builtin') : t('agent.service.prompts.show_builtin') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="ghost"
            :disabled="!running || !canClearAgentsMd || savingAgentsMd"
            @click="clearAgentsMd"
          >
            <MsIcon name="delete" /> {{ t('agent.service.agents_md.clear') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="primary"
            :loading="savingAgentsMd"
            :disabled="!running || !agentsMdDirty || agentsMdOverLimit || savingAgentsMd"
            @click="saveAgentsMd"
          >
            <MsIcon name="save" /> {{ t('common.btn.save') }}
          </BaseButton>
        </template>
      </SectionHeader>

      <div class="agent-pt__meta-row">
        <span class="agent-pt__hint">
          {{ t('agent.service.agents_md.hint') }}
          <code class="agent-pt__path">{{ agentsMdPath }}</code>
          <span v-if="hasWorkspaceAgentsMd" class="agent-pt__ws-note">
            {{ t('agent.service.agents_md.workspace_extra') }}
          </span>
        </span>
        <span
          class="agent-pt__size"
          :class="{ 'agent-pt__size--over': agentsMdOverLimit }"
        >
          {{ formatSizeLabel(agentsMdBytes, agentsMdMaxBytes) }}
        </span>
      </div>

      <LoadingCenter v-if="agentStore.agentsMdLoading && !agentStore.agentsMd" style="padding:28px 0" />
      <BaseTextarea
        v-else
        v-model="currentAgentsMdText"
        :mono="true"
        :rows="10"
        :spellcheck="false"
        :disabled="!running || savingAgentsMd"
        :placeholder="t('agent.service.agents_md.placeholder')"
        class="agent-pt__textarea"
      />

      <div v-if="showBuiltinPreview" class="agent-pt__builtin">
        <div class="agent-pt__builtin-head">
          <span class="agent-pt__builtin-title">{{ t('agent.service.prompts.title') }}</span>
          <SegmentedControl
            :model-value="activeMode"
            :options="modeOptions"
            size="sm"
            @update:model-value="activeMode = $event as PromptToolProfile"
          />
        </div>
        <pre class="agent-pt__builtin-pre">{{ builtinPromptPreview }}</pre>
      </div>
    </section>

    <!-- 区块二：工具（按模式） -->
    <section class="agent-pt__section">
      <div class="agent-pt__mode-bar">
        <SegmentedControl
          :model-value="activeMode"
          :options="modeOptions"
          size="md"
          @update:model-value="activeMode = $event as PromptToolProfile"
        />
      </div>

      <SectionHeader icon="build">
        {{ t('agent.service.tools.title') }}
        <span v-if="visibleTools.length" class="agent-pt__count">
          {{ visibleTools.length }}
        </span>
        <template #actions>
          <FilterInput
            v-model="toolQuery"
            :placeholder="t('agent.config.search')"
            class="agent-pt__tool-search"
          />
          <BaseButton
            v-if="isToolsEditable"
            size="sm"
            variant="ghost"
            :disabled="!hasToolOverrides || savingTools"
            @click="resetTools"
          >
            <MsIcon name="replay" /> {{ t('agent.service.reset_default') }}
          </BaseButton>
        </template>
      </SectionHeader>

      <LoadingCenter v-if="agentStore.toolsLoading && !agentStore.toolsMeta.length" style="padding:28px 0" />
      <EmptyState
        v-else-if="!agentStore.toolsMeta.length"
        density="compact"
        icon="build"
        :message="t('agent.service.tools.empty')"
      />
      <EmptyState
        v-else-if="!groupedTools.length"
        density="compact"
        icon="search_off"
        :message="t('agent.service.tools.no_match')"
      />
      <div v-else class="agent-pt__groups">
        <div
          v-for="group in groupedTools"
          :key="group.key"
          class="agent-pt__group"
        >
          <div class="agent-pt__group-title">{{ group.title }}</div>
          <ul class="list-plain">
            <ListRow
              v-for="tool in group.tools"
              :key="tool.name"
              :title="tool.label || tool.name"
              :description="tool.description"
              :facts="[tool.name]"
              :disabled="!isToolEnabled(tool)"
            >
              <template v-if="isToolsEditable" #actions>
                <ToggleSwitch
                  size="sm"
                  :model-value="isToolEnabled(tool)"
                  :disabled="savingTools"
                  :label="tool.label || tool.name"
                  @update:model-value="toggleTool(tool, $event)"
                />
              </template>
            </ListRow>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.agent-pt {
  display: flex;
  flex-direction: column;
}

.agent-pt__mode-bar {
  display: flex;
  align-items: center;
  margin-bottom: var(--sp-3);
}

.agent-pt__alert {
  margin-bottom: var(--sp-4);
}

.agent-pt__section + .agent-pt__section {
  margin-top: var(--section-gap);
}

.agent-pt__status-pill {
  margin-left: var(--sp-2);
  padding: 1px 8px;
  border-radius: 999px;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--t3);
  background: var(--bg-soft);
  border: 1px solid var(--border);
}

.agent-pt__status-pill--active {
  color: var(--ok);
  background: color-mix(in srgb, var(--ok) 12%, transparent);
  border-color: color-mix(in srgb, var(--ok) 35%, transparent);
}

.agent-pt__meta-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-3);
  margin: var(--sp-2) 0 var(--sp-2);
  font-size: var(--text-xs);
  color: var(--t3);
  line-height: 1.5;
}

.agent-pt__hint {
  flex: 1;
  min-width: 0;
}

.agent-pt__path {
  margin-left: var(--sp-1);
  padding: 1px 5px;
  border-radius: var(--r-sm);
  background: var(--bg-soft);
  color: var(--t2);
  font-family: var(--font-mono);
  font-size: 11px;
}

.agent-pt__ws-note {
  margin-left: var(--sp-2);
  color: var(--t2);
}

.agent-pt__size {
  flex-shrink: 0;
  font-family: var(--font-tabular);
  color: var(--t3);
}

.agent-pt__size--over {
  color: var(--err);
  font-weight: 600;
}

.agent-pt__textarea {
  min-height: 220px;
  line-height: 1.55;
  resize: vertical;
}

.agent-pt__builtin {
  margin-top: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-soft);
}

.agent-pt__builtin-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  margin-bottom: var(--sp-2);
}

.agent-pt__builtin-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t2);
}

.agent-pt__builtin-pre {
  margin: 0;
  max-height: 320px;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
  color: var(--t2);
  white-space: pre-wrap;
  word-break: break-word;
}

.agent-pt__count {
  margin-left: 2px;
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--t3);
  font-family: var(--font-tabular);
}

.agent-pt__tool-search {
  width: 200px;
}

.agent-pt__groups {
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

.agent-pt__group-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t3);
  letter-spacing: 0.04em;
  margin-bottom: var(--sp-1);
}

@media (max-width: 640px) {
  .agent-pt__tool-search {
    width: 140px;
  }

  .agent-pt__meta-row {
    flex-direction: column;
    gap: var(--sp-1);
  }
}
</style>
