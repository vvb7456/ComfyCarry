<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '@/components/ui/BaseModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import SegmentedControl, { type SegmentOption } from '@/components/ui/SegmentedControl.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import FormField from '@/components/form/FormField.vue'
import { useAgentStore } from '@/stores/agent'
import { useToast } from '@/composables/useToast'
import {
  isMacPlatform,
  normalizeAgentConfig,
  normalizeAgentUiSettings,
  resolveAgentFontSizePx,
  resolveAgentWindowSize,
} from '@/utils/agentConfig'
import {
  isBrowserNotificationSupported,
  playAgentSound,
  requestBrowserNotificationPermission,
} from '@/utils/agentNotify'
import {
  createDefaultAgentUiSettings,
  type AgentFontSizePreset,
  type AgentMode,
  type AgentQueueMode,
  type AgentSendKey,
  type AgentUiSettings,
  type AgentWindowSizePreset,
} from '@/types/agent'

defineOptions({ name: 'AgentSettingsModal' })

interface SettingsDraft {
  default_mode: AgentMode
  bash_confirm: boolean
  queue_mode: AgentQueueMode
  auto_compaction: boolean
  ui: AgentUiSettings
}

const props = defineProps<{ modelValue: boolean }>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n({ useScope: 'global' })
const agentStore = useAgentStore()
const { toast } = useToast()

const isMac = isMacPlatform()
const loading = ref(false)
const saving = ref(false)
const notifyRequesting = ref(false)
const notifySwitchKey = ref(0)

function createEmptyDraft(): SettingsDraft {
  return {
    default_mode: 'default',
    bash_confirm: true,
    queue_mode: 'steer',
    auto_compaction: true,
    ui: createDefaultAgentUiSettings(),
  }
}

const draft = reactive<SettingsDraft>(createEmptyDraft())
const saved = ref<SettingsDraft>(createEmptyDraft())

function extractFromStore(): SettingsDraft {
  const cfg = normalizeAgentConfig(agentStore.config)
  return {
    default_mode: cfg.default_mode ?? 'default',
    bash_confirm: cfg.bash_confirm,
    queue_mode: cfg.queue_mode,
    auto_compaction: cfg.auto_compaction,
    ui: { ...cfg.ui },
  }
}

function applyDraft(src: SettingsDraft) {
  draft.default_mode = src.default_mode
  draft.bash_confirm = src.bash_confirm
  draft.queue_mode = src.queue_mode
  draft.auto_compaction = src.auto_compaction
  draft.ui = { ...src.ui }
}

async function syncOnOpen() {
  if (!agentStore.configLoaded) {
    loading.value = true
    try {
      await agentStore.loadConfig()
    } finally {
      loading.value = false
    }
  }
  if (!props.modelValue) return
  const snapshot = extractFromStore()
  saved.value = {
    ...snapshot,
    ui: { ...snapshot.ui },
  }
  applyDraft(snapshot)
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) void syncOnOpen()
  },
)

const modeOptions = computed<SegmentOption[]>(() => [
  { value: 'default', label: t('agent.mode.default'), icon: 'auto_awesome' },
  { value: 'bash', label: t('agent.mode.bash'), icon: 'terminal' },
])

const approvalOptions = computed<SegmentOption[]>(() => [
  { value: 'request', label: t('agent.settings.approval_request'), icon: 'shield' },
  { value: 'yolo', label: t('agent.settings.approval_yolo'), icon: 'local_fire_department' },
])

const queueModeOptions = computed<SegmentOption[]>(() => [
  { value: 'steer', label: t('agent.settings.queue_steer'), icon: 'bolt' },
  { value: 'followUp', label: t('agent.settings.queue_followup'), icon: 'schedule' },
])

const sendKeyOptions = computed<SegmentOption[]>(() => [
  { value: 'enter', label: 'Enter' },
  { value: 'ctrl_enter', label: isMac ? '⌘+Enter' : 'Ctrl+Enter' },
])

const windowSizeOptions = computed<SegmentOption[]>(() => [
  { value: 'compact', label: t('agent.settings.size_compact') },
  { value: 'standard', label: t('agent.settings.size_standard') },
  { value: 'wide', label: t('agent.settings.size_wide') },
])

const windowSizeHint = computed(() => {
  const dims = resolveAgentWindowSize(draft.ui)
  return `${dims.width} × ${dims.height} px`
})

const fontSizeOptions = computed<SegmentOption[]>(() => [
  { value: 'sm', label: t('agent.settings.font_sm') },
  { value: 'md', label: t('agent.settings.font_md') },
  { value: 'lg', label: t('agent.settings.font_lg') },
])

const fontSizeHint = computed(() => `${resolveAgentFontSizePx(draft.ui)} px`)

const isDirty = computed(() => {
  const s = saved.value
  if (draft.default_mode !== s.default_mode) return true
  if (draft.bash_confirm !== s.bash_confirm) return true
  if (draft.queue_mode !== s.queue_mode) return true
  if (draft.auto_compaction !== s.auto_compaction) return true
  if (draft.ui.send_key !== s.ui.send_key) return true
  if (draft.ui.sound_enabled !== s.ui.sound_enabled) return true
  if (draft.ui.notify_enabled !== s.ui.notify_enabled) return true
  if (draft.ui.window_size !== s.ui.window_size) return true
  if (draft.ui.font_size !== s.ui.font_size) return true
  return false
})

function onWindowSizePresetChange(val: string) {
  draft.ui.window_size = val as AgentWindowSizePreset
}

function onFontSizePresetChange(val: string) {
  draft.ui.font_size = val as AgentFontSizePreset
}

function onSoundToggle(next: boolean) {
  draft.ui.sound_enabled = next
  if (next) {
    playAgentSound('done')
  }
}

async function onNotifyToggle(next: boolean) {
  if (!next) {
    draft.ui.notify_enabled = false
    return
  }
  if (!isBrowserNotificationSupported()) {
    draft.ui.notify_enabled = false
    notifySwitchKey.value += 1
    toast(t('agent.settings.notify_unsupported'), 'warning')
    return
  }
  notifyRequesting.value = true
  try {
    const perm = await requestBrowserNotificationPermission()
    if (perm === 'granted') {
      draft.ui.notify_enabled = true
    } else {
      draft.ui.notify_enabled = false
      // 权限被拒时强制重置原生 checkbox 状态，避免受控值未变导致开关停留在开启态
      notifySwitchKey.value += 1
      toast(
        perm === 'denied'
          ? t('agent.settings.notify_denied')
          : t('agent.settings.notify_dismissed'),
        perm === 'denied' ? 'warning' : 'info',
      )
    }
  } finally {
    notifyRequesting.value = false
  }
}

function requestClose() {
  if (saving.value) return
  emit('update:modelValue', false)
}

async function save() {
  if (saving.value || loading.value) return
  saving.value = true
  try {
    const ui = normalizeAgentUiSettings(draft.ui)
    draft.ui = { ...ui }
    const res = await agentStore.saveConfig({
      default_mode: draft.default_mode,
      bash_confirm: draft.bash_confirm,
      queue_mode: draft.queue_mode,
      auto_compaction: draft.auto_compaction,
      ui,
    })
    if (!res.ok) {
      toast(t('agent.config.save_failed', { error: res.error || '' }), 'error')
      return
    }
    const nextSnapshot = extractFromStore()
    saved.value = {
      ...nextSnapshot,
      ui: { ...nextSnapshot.ui },
    }
    toast(t('agent.settings.saved'), 'success')
    emit('update:modelValue', false)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal
    :model-value="modelValue"
    :title="t('agent.settings.title')"
    icon="settings"
    width="580px"
    :close-on-overlay="!saving"
    :close-on-esc="!saving"
    @update:model-value="requestClose()"
  >
    <div v-if="loading" class="settings-loading">
      <Spinner size="md" />
      <span>{{ t('common.loading') }}</span>
    </div>

    <div v-else class="settings-sections">
      <section class="settings-section">
        <h4 class="settings-section__title">{{ t('agent.settings.group_behavior') }}</h4>
        <div class="settings-list">
          <FormField
            :label="t('agent.settings.default_mode')"
            :hint="t('agent.settings.default_mode_hint')"
            layout="horizontal"
            density="compact"
          >
            <SegmentedControl
              :model-value="draft.default_mode"
              :options="modeOptions"
              @update:model-value="v => draft.default_mode = v as AgentMode"
            />
          </FormField>

          <FormField
            :label="t('agent.settings.bash_confirm')"
            :hint="t('agent.settings.bash_confirm_hint')"
            layout="horizontal"
            density="compact"
          >
            <SegmentedControl
              :model-value="draft.bash_confirm ? 'request' : 'yolo'"
              :options="approvalOptions"
              @update:model-value="v => draft.bash_confirm = v !== 'yolo'"
            />
          </FormField>

          <FormField
            :label="t('agent.settings.queue_mode')"
            :hint="t('agent.settings.queue_mode_hint')"
            layout="horizontal"
            density="compact"
          >
            <SegmentedControl
              :model-value="draft.queue_mode"
              :options="queueModeOptions"
              @update:model-value="v => draft.queue_mode = v as AgentQueueMode"
            />
          </FormField>

          <FormField
            :label="t('agent.settings.auto_compaction')"
            :hint="t('agent.settings.auto_compaction_hint')"
            layout="horizontal"
            density="compact"
          >
            <ToggleSwitch
              v-model="draft.auto_compaction"
              :label="t('agent.settings.auto_compaction')"
            />
          </FormField>
        </div>
      </section>

      <section class="settings-section">
        <h4 class="settings-section__title">{{ t('agent.settings.group_ui') }}</h4>
        <div class="settings-list">
          <FormField
            :label="t('agent.settings.send_key')"
            :hint="t('agent.settings.send_key_hint')"
            layout="horizontal"
            density="compact"
          >
            <SegmentedControl
              :model-value="draft.ui.send_key"
              :options="sendKeyOptions"
              @update:model-value="v => draft.ui.send_key = v as AgentSendKey"
            />
          </FormField>

          <FormField
            :label="t('agent.settings.sound_enabled')"
            :hint="t('agent.settings.sound_enabled_hint')"
            layout="horizontal"
            density="compact"
          >
            <div class="settings-inline-actions">
              <BaseButton
                size="sm"
                variant="ghost"
                :title="t('agent.settings.sound_test')"
                :aria-label="t('agent.settings.sound_test')"
                @click="playAgentSound('done')"
              >
                <MsIcon name="play_arrow" size="xs" />
                {{ t('agent.settings.sound_test') }}
              </BaseButton>
              <ToggleSwitch
                :model-value="draft.ui.sound_enabled"
                :label="t('agent.settings.sound_enabled')"
                @update:model-value="onSoundToggle"
              />
            </div>
          </FormField>

          <FormField
            :label="t('agent.settings.notify_enabled')"
            :hint="t('agent.settings.notify_enabled_hint')"
            layout="horizontal"
            density="compact"
          >
            <ToggleSwitch
              :key="notifySwitchKey"
              :model-value="draft.ui.notify_enabled"
              :disabled="notifyRequesting"
              :label="t('agent.settings.notify_enabled')"
              @update:model-value="onNotifyToggle"
            />
          </FormField>

          <FormField
            :label="t('agent.settings.window_size')"
            :hint="windowSizeHint"
            layout="horizontal"
            density="compact"
          >
            <SegmentedControl
              :model-value="draft.ui.window_size"
              :options="windowSizeOptions"
              @update:model-value="onWindowSizePresetChange"
            />
          </FormField>

          <FormField
            :label="t('agent.settings.font_size')"
            :hint="fontSizeHint"
            layout="horizontal"
            density="compact"
          >
            <SegmentedControl
              :model-value="draft.ui.font_size"
              :options="fontSizeOptions"
              @update:model-value="onFontSizePresetChange"
            />
          </FormField>
        </div>
      </section>
    </div>

    <template #footer>
      <BaseButton :disabled="saving" @click="requestClose">
        {{ t('common.btn.cancel') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        :disabled="!isDirty || loading"
        :loading="saving"
        @click="save"
      >
        {{ t('common.btn.save') }}
      </BaseButton>
    </template>
  </BaseModal>
</template>

<style scoped>
.settings-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-3);
  min-height: 180px;
  color: var(--t3);
  font-size: var(--text-sm);
}

.settings-sections {
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

.settings-section__title {
  margin: 0 0 var(--sp-1);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t3);
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.settings-list {
  display: flex;
  flex-direction: column;
}

.settings-list :deep(.form-field--h) {
  min-height: 46px;
  margin-bottom: 0;
  padding: 9px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.settings-list > :last-child :deep(.form-field--h),
.settings-list > .form-field--h:last-child {
  border-bottom: 0;
}

.settings-inline-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
}

@media (max-width: 560px) {
  .settings-list :deep(.form-field--h) {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .settings-list :deep(.form-field__h-right) {
    justify-content: flex-start;
  }
}
</style>
