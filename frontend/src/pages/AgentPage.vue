<script setup lang="ts">
/**
 * AgentPage — AI 助手独立标准服务页。
 *
 * 两个 Tab:
 *   - overview (控制台): Hero + OpenCode 风格模型列表 + 会话管理 + 实时运行日志
 *   - config   (提示词与工具): 模式切换 + 系统提示词 + 无限制单工具开关
 *
 * 状态防闪回机制与 ComfyUIPage / JupyterPage 一致:
 * 启动/重启下发后置位 pendingStartAt, 在拿到不早于该时刻的新鲜快照前一律按 starting 展示。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import PageHeaderRow from '@/components/ui/PageHeaderRow.vue'
import TabSwitcher, { type TabItem } from '@/components/ui/TabSwitcher.vue'
import ServiceHero, { type ServiceHeroTone } from '@/components/ui/ServiceHero.vue'
import SectionHeader from '@/components/ui/SectionHeader.vue'
import LogPanel from '@/components/ui/LogPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import LoadingCenter from '@/components/ui/LoadingCenter.vue'
import AgentModelsSection from '@/components/agent-service/AgentModelsSection.vue'
import AgentSessionsSection from '@/components/agent-service/AgentSessionsSection.vue'
import AgentPromptsToolsTab from '@/components/agent-service/AgentPromptsToolsTab.vue'
import AgentSettingsModal from '@/components/agent-service/AgentSettingsModal.vue'
import { useAgentStore } from '@/stores/agent'
import { useAutoRefresh } from '@/composables/useAutoRefresh'
import { useLogStream } from '@/composables/useLogStream'
import { provideToastScope, useToast } from '@/composables/useToast'
import { useConfirm } from '@/composables/useConfirm'
import type { AgentHealthResponse } from '@/types/agent'

defineOptions({ name: 'AgentPage' })

provideToastScope('agent')
const { t } = useI18n({ useScope: 'global' })
const route = useRoute()
const agentStore = useAgentStore()
const { toast } = useToast()
const { confirm } = useConfirm()

const activeTab = ref<string>(route.query.tab === 'config' ? 'config' : 'overview')
watch(
  () => route.query.tab,
  (tab) => {
    activeTab.value = tab === 'config' ? 'config' : 'overview'
  },
)
const tabSwitcher = ref<InstanceType<typeof TabSwitcher> | null>(null)
const modelsSectionRef = ref<InstanceType<typeof AgentModelsSection> | null>(null)
const panelId = (key: string) => tabSwitcher.value?.panelIdFor(key)
const tabId = (key: string) => tabSwitcher.value?.tabIdFor(key)

const tabs = computed<TabItem[]>(() => [
  { key: 'overview', label: t('agent.service.tabs.overview'), icon: 'terminal' },
  { key: 'config', label: t('agent.service.tabs.config'), icon: 'tune' },
])

const health = ref<AgentHealthResponse | null>(null)
const actionLoading = ref<'start' | 'stop' | 'restart' | null>(null)
const acting = computed(() => actionLoading.value !== null)
const settingsOpen = ref(false)

// 新进程下发时刻 (0 = 无待确认启动)，防止旧快照造成 Hero 状态闪回
const pendingStartAt = ref(0)
let pendingStartTimer: ReturnType<typeof setTimeout> | null = null
const pendingTimers = new Set<ReturnType<typeof setTimeout>>()

function later(fn: () => void, ms: number) {
  const id = setTimeout(() => {
    pendingTimers.delete(id)
    fn()
  }, ms)
  pendingTimers.add(id)
}

function markPendingStart() {
  pendingStartAt.value = Date.now()
  if (pendingStartTimer) clearTimeout(pendingStartTimer)
  pendingStartTimer = setTimeout(() => { pendingStartAt.value = 0 }, 60_000)
}

const isRunning = computed(() => Boolean(health.value?.running) && !pendingStartAt.value)

let statusAppliedAt = 0
async function loadStatus() {
  const requestedAt = Date.now()
  const data = await agentStore.loadHealth()
  if (!data) return
  if (requestedAt < statusAppliedAt) return
  statusAppliedAt = requestedAt
  health.value = data
  if (pendingStartAt.value && requestedAt >= pendingStartAt.value) {
    pendingStartAt.value = 0
  }
}

const logOpen = ref(false)
const {
  lines: logLines,
  status: logStatus,
  hasMore: logHasMore,
  loadingMore: logLoadingMore,
  prepending: logPrepending,
  onScroll: logOnScroll,
  start: logStart,
  stop: logStop,
} = useLogStream({
  historyUrl: '/api/agent/logs',
  streamUrl: '/api/agent/logs/stream',
  classify(line) {
    if (/error|exception|fatal|traceback|uncaught/i.test(line)) return 'log-error'
    if (/warn/i.test(line)) return 'log-warn'
    if (/listening|bootstrapped|reloaded|started/i.test(line)) return 'log-info'
    return ''
  },
})

watch(
  () => logOpen.value && activeTab.value === 'overview',
  (active) => {
    if (active) logStart()
    else logStop()
  },
)

// ── Hero 状态机 ────────────────────────────────────────────────
type HeroState = 'running' | 'unconfigured' | 'starting' | 'stopped' | 'failed'

const heroState = computed<HeroState>(() => {
  if (actionLoading.value === 'start' || actionLoading.value === 'restart') return 'starting'
  if (pendingStartAt.value) return 'starting'
  const h = health.value
  if (!h) return 'starting'
  if (h.running) {
    return agentStore.isConfigured ? 'running' : 'unconfigured'
  }
  if (h.manual_stopped) return 'stopped'
  if ((h.restarts ?? 0) > 0 || (h.reason && h.reason !== 'stopped' && h.reason !== 'manual_stopped')) {
    return 'failed'
  }
  return 'stopped'
})

const heroTone = computed<ServiceHeroTone>(() => ({
  running: 'ok',
  unconfigured: 'warn',
  starting: 'warn',
  stopped: 'off',
  failed: 'bad',
}[heroState.value] as ServiceHeroTone))

const heroBusy = computed(() => heroState.value === 'starting')
const heroTitle = computed(() => t(`agent.service.hero.${heroState.value}.title`))
const heroSubtitle = computed(() => t(`agent.service.hero.${heroState.value}.subtitle`))

// ── 外部运行事实条 ─────────────────────────────────────────────
const defaultModelFact = computed(() => {
  const modelInfo = agentStore.defaultModelInfo
  if (modelInfo?.name) return modelInfo.name
  if (agentStore.config.default_model) return agentStore.config.default_model
  const first = agentStore.configuredModels[0]
  if (first) return first.name || first.id
  return t('agent.service.facts.unconfigured')
})

const sessionsCountFact = computed(() => {
  const fromHealth = health.value?.agent?.sessions_count
  if (typeof fromHealth === 'number') return fromHealth
  return agentStore.sessions.length
})

const factsList = computed<{ label: string; value: string }[]>(() => {
  const h = health.value
  if (!h) return []
  const out: { label: string; value: string }[] = []
  if (h.port) out.push({ label: t('agent.service.facts.port'), value: String(h.port) })
  out.push({ label: t('agent.service.facts.default_model'), value: defaultModelFact.value })
  out.push({ label: t('agent.service.facts.sessions'), value: String(sessionsCountFact.value) })
  out.push({ label: t('agent.service.facts.restarts'), value: String(h.restarts ?? 0) })
  return out
})

// ── 服务操作 ───────────────────────────────────────────────────
async function agentStart() {
  actionLoading.value = 'start'
  const res = await agentStore.startService()
  actionLoading.value = null
  if (!res.ok) {
    toast(res.error || t('agent.service.msg.action_failed'), 'error')
    return
  }
  markPendingStart()
  toast(t('agent.service.msg.starting'), 'info')
  later(async () => {
    await loadStatus()
    if (health.value?.running) {
      await Promise.all([
        agentStore.loadConfig(),
        agentStore.loadCatalog({ refresh: false }),
        agentStore.loadSessions(),
      ])
    }
  }, 1500)
}

async function agentStop() {
  if (!await confirm({
    title: t('agent.service.confirm.stop.title'),
    message: t('agent.service.confirm.stop.message'),
    confirmText: t('common.btn.stop'),
  })) return
  actionLoading.value = 'stop'
  const res = await agentStore.stopService()
  actionLoading.value = null
  if (!res.ok) {
    toast(res.error || t('agent.service.msg.action_failed'), 'error')
    return
  }
  pendingStartAt.value = 0
  toast(t('agent.service.msg.stopped'), 'success')
  later(() => { void loadStatus() }, 800)
}

async function agentRestart() {
  if (!await confirm({
    title: t('agent.service.confirm.restart.title'),
    message: t('agent.service.confirm.restart.message'),
    confirmText: t('common.btn.restart'),
  })) return
  actionLoading.value = 'restart'
  const res = await agentStore.restartService()
  actionLoading.value = null
  if (!res.ok) {
    toast(res.error || t('agent.service.msg.action_failed'), 'error')
    return
  }
  markPendingStart()
  toast(t('agent.service.msg.restarting'), 'info')
  later(async () => {
    await loadStatus()
    if (health.value?.running) {
      await Promise.all([
        agentStore.loadCatalog({ refresh: false }),
        agentStore.loadSessions(),
      ])
    }
  }, 2000)
}

function openChat() {
  agentStore.setOpen(true)
}

function openAddProvider() {
  modelsSectionRef.value?.openAddModal()
}

async function refreshTick() {
  await loadStatus()
  if (isRunning.value) {
    void agentStore.loadSessions()
  }
}

const refresher = useAutoRefresh(refreshTick, 10_000)

onMounted(async () => {
  await Promise.all([
    loadStatus(),
    agentStore.loadConfig(),
    agentStore.loadCatalog({ refresh: false }),
    agentStore.loadSessions(),
  ])
  refresher.start({ immediate: false })
})

onUnmounted(() => {
  logStop()
  refresher.stop()
  if (pendingStartTimer) clearTimeout(pendingStartTimer)
  for (const id of pendingTimers) clearTimeout(id)
  pendingTimers.clear()
})
</script>

<template>
  <div class="page-body">
    <PageHeaderRow :title="t('agent.title')">
      <TabSwitcher
        ref="tabSwitcher"
        :model-value="activeTab"
        :tabs="tabs"
        @update:model-value="activeTab = $event"
      />
      <template #actions>
        <template v-if="isRunning">
          <BaseButton size="sm" :loading="actionLoading === 'stop'" :disabled="acting" @click="agentStop">
            <MsIcon name="stop" /> {{ t('common.btn.stop') }}
          </BaseButton>
          <BaseButton size="sm" :loading="actionLoading === 'restart'" :disabled="acting" @click="agentRestart">
            <MsIcon name="restart_alt" /> {{ t('common.btn.restart') }}
          </BaseButton>
        </template>
        <BaseButton
          variant="ghost"
          size="sm"
          :aria-label="t('agent.settings.title')"
          @click="settingsOpen = true"
        >
          <MsIcon name="settings" /> {{ t('common.btn.settings') }}
        </BaseButton>
      </template>
    </PageHeaderRow>

    <!-- Tab 1: 控制台 -->
    <div
      v-show="activeTab === 'overview'"
      :id="panelId('overview')"
      role="tabpanel"
      :aria-labelledby="tabId('overview')"
      class="page-col tab-panel"
    >
      <LoadingCenter v-if="!health" style="padding:60px 0" />

      <template v-else>
        <ServiceHero
          brand="pi"
          :title="heroTitle"
          :subtitle="heroSubtitle"
          :tone="heroTone"
          :busy="heroBusy"
        >
          <template v-if="heroState !== 'starting'" #actions>
            <BaseButton
              v-if="heroState === 'running'"
              variant="primary"
              @click="openChat"
            >
              {{ t('agent.service.hero.action.open_chat') }}
            </BaseButton>
            <BaseButton
              v-else-if="heroState === 'unconfigured'"
              variant="primary"
              @click="openAddProvider"
            >
              {{ t('agent.config.add_provider') }}
            </BaseButton>
            <BaseButton
              v-else-if="heroState === 'stopped'"
              variant="primary"
              :loading="actionLoading === 'start'"
              :disabled="acting"
              @click="agentStart"
            >
              {{ t('agent.service.hero.action.start') }}
            </BaseButton>
            <BaseButton
              v-else-if="heroState === 'failed'"
              variant="primary"
              :loading="actionLoading === 'start'"
              :disabled="acting"
              @click="agentStart"
            >
              {{ t('common.btn.retry') }}
            </BaseButton>
          </template>
          <template v-if="factsList.length" #facts>
            <span v-for="fact in factsList" :key="fact.label">{{ fact.label }}<b>{{ fact.value }}</b></span>
          </template>
        </ServiceHero>

        <section class="agent-block">
          <AgentModelsSection
            ref="modelsSectionRef"
            mode="service"
          />
        </section>

        <section class="agent-block">
          <AgentSessionsSection />
        </section>

        <section class="agent-block">
          <SectionHeader icon="terminal" collapsible v-model:expanded="logOpen">
            {{ t('agent.service.log.title') }}
          </SectionHeader>
          <LogPanel
            v-show="logOpen"
            :lines="logLines"
            :status="logStatus"
            :has-more="logHasMore"
            :loading-more="logLoadingMore"
            :prepending="logPrepending"
            :on-scroll="logOnScroll"
          />
        </section>
      </template>
    </div>

    <!-- Tab 2: 提示词与工具 -->
    <div
      v-show="activeTab === 'config'"
      :id="panelId('config')"
      role="tabpanel"
      :aria-labelledby="tabId('config')"
      class="page-col tab-panel"
    >
      <AgentPromptsToolsTab :active="activeTab === 'config'" :running="isRunning" />
    </div>

    <AgentSettingsModal v-model="settingsOpen" />
  </div>
</template>

<style scoped>
.agent-block {
  margin-top: var(--section-gap);
}
</style>
