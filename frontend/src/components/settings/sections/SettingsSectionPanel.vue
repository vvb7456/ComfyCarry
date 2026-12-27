<script setup lang="ts">
/**
 * 设置页面板模块 — 两个即时动作模块:
 *   1. 登录与认证: 修改登录密码 (modal) / API Key (只读+重生成)
 *   2. 配置管理: 导出配置 / 导入配置
 * SSH 密码跟随已迁入 SSH 页页内设置 (C05), 生成域已迁回各功能页。
 * onMounted 加载 /api/settings; API Key 行失败就地重试。
 */
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import SettingsModule from '@/components/settings/SettingsModule.vue'
import BaseModal from '@/components/ui/BaseModal.vue'
import SecretInput from '@/components/ui/SecretInput.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import FormField from '@/components/form/FormField.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import HelpTip from '@/components/ui/HelpTip.vue'
import CloudSaveConfigModal from '@/components/settings/CloudSaveConfigModal.vue'
import CloudReadConfigModal from '@/components/settings/CloudReadConfigModal.vue'
import { useApiFetch } from '@/composables/useApiFetch'
import { useToast } from '@/composables/useToast'
import { useConfirm } from '@/composables/useConfirm'
import { useAppStore } from '@/stores/app'
import { apiErrorText, apiMessageText, type ApiErrorBody } from '@/utils/apiError'
import { errorMessage } from '@/utils/errorMessage'
import type { ExportedConfig } from '@/types/config-export'
import type { SettingsResponse } from '@/types/settings'

defineOptions({ name: 'SettingsSectionPanel' })

const { t } = useI18n({ useScope: 'global' })
const { get, post, put, del } = useApiFetch()
const { toast } = useToast()
const { confirm } = useConfirm()
const app = useAppStore()

const pwModalOpen = ref(false)
const pwCurrent = ref('')
const pwNew = ref('')
const pwConfirm = ref('')
const pwSubmitting = ref(false)

const apiKey = ref('')
const apiKeyRevealed = ref(false)
const regenLoading = ref(false)
const apiKeyLoading = ref(true)
const apiKeyError = ref(false)

const saveModalOpen = ref(false)
const readModalOpen = ref(false)

async function loadSettings() {
  const data = await get<SettingsResponse>('/api/settings')
  if (!data) {
    apiKeyError.value = true
    return
  }
  apiKeyError.value = false
  if (data.api_key) apiKey.value = data.api_key
  app.setRuntimeEnv({
    managed: data.managed === true,
    gpu_name: data.gpu_name,
  })
}

async function changePassword() {
  if (!pwCurrent.value) { toast(t('settings.password.err_current'), 'error'); return }
  if (!pwNew.value) { toast(t('settings.password.err_new'), 'error'); return }
  if (pwNew.value.length < 4) { toast(t('settings.password.err_min_length'), 'error'); return }
  if (pwNew.value !== pwConfirm.value) { toast(t('settings.password.err_mismatch'), 'error'); return }
  pwSubmitting.value = true
  const data = await put<ApiErrorBody & { message?: string; error?: string }>('/api/settings/password', {
    current: pwCurrent.value,
    new: pwNew.value,
  })
  pwSubmitting.value = false
  if (!data) return
  if (data.error_key || data.error) {
    toast(apiErrorText(data, t('settings.password.err_current')), 'error')
  } else {
    toast(apiMessageText(data), 'success')
    pwModalOpen.value = false
  }
}

async function regenerateApiKey() {
  if (!await confirm({
    title: t('settings.confirm.regenerate_key.title'),
    message: t('settings.confirm.regenerate_key.message'),
    confirmText: t('settings.confirm.regenerate_key.button'),
  })) return
  regenLoading.value = true
  const data = await post<{ ok?: boolean; api_key?: string; error?: string }>('/api/settings/api-key', {})
  regenLoading.value = false
  if (!data) return
  if (data.ok && data.api_key) {
    apiKey.value = data.api_key
    apiKeyRevealed.value = true
    toast(t('settings.api_key.regenerated'), 'success')
  } else {
    toast(apiErrorText(data, t('settings.api_key.regenerate_failed')), 'error')
  }
}

async function exportConfig() {
  try {
    const res = await fetch('/api/settings/export-config')
    if (!res.ok) { toast(t('settings.config.export_failed'), 'error'); return }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `comfycarry-config-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast(t('settings.config.exported'), 'success')
  } catch (e: unknown) {
    toast(`${t('settings.config.export_failed')}: ${errorMessage(e)}`, 'error')
  }
}

function reloadToHome() {
  // Hash 路由下直接赋值 location.href = '/' 仅清除 fragment，不会触发浏览器整页重载。
  window.history.replaceState(null, '', '/')
  window.location.reload()
}

async function applyConfigImport(config: ExportedConfig, isRecovery = false) {
  if (!config || !config._version) {
    toast(t('settings.config.invalid_format'), 'error')
    return
  }

  // 含工作区状态的导入会替换生成页配置, 而当前可能正有任务在跑 (其工作流图
  // 由旧配置编译)。故确认文案必须说清后果, 确认后先停止再导入。
  const hasState = !!config.generate_state
  const confirmed = hasState
    ? await confirm({
        // title 与普通导入共用一份 (同一个动作, 不该有两套说法)
        title: t('settings.confirm.import_config.title'),
        message: t('settings.confirm.import_state.message'),
        confirmText: t('settings.confirm.import_state.button'),
        variant: 'danger',
      })
    : await confirm({
        title: t('settings.confirm.import_config.title'),
        message: t('settings.confirm.import_config.message', { date: config._exported_at || t('settings.config.unknown_date') }),
        confirmText: t('settings.confirm.import_config.button'),
        variant: 'danger',
      })
  if (!confirmed) return

  if (hasState) {
    // 先清空待执行队列再中断当前任务，防止中断瞬间下一条 pending 抢跑；
    // 若后台连跑会话在运行，interrupt 端点内部会走 stop_session (置 idle + 清队列 + interrupt)。
    await del('/api/comfyui/queue', undefined, { silent: true })
    await post('/api/comfyui/interrupt', {}, { silent: true })
  }

  const body: Record<string, unknown> = {
    ...(config as unknown as Record<string, unknown>),
    ...(isRecovery ? { _from_recovery: true } : {}),
  }
  const data = await post<{
    message?: string
    message_key?: string
    params?: Record<string, unknown>
    errors?: string[]
    plugins_installing?: number
    comfyui_restart_needed?: boolean
  }>('/api/settings/import-config', body)
  if (!data) return

  if (data.errors?.length) {
    toast(`${apiMessageText(data)}：${data.errors.join('；')}`, 'warning')
    setTimeout(reloadToHome, 3500)
    return
  }

  let msg = apiMessageText(data)
  if (data.plugins_installing && data.plugins_installing > 0) {
    msg += ` · ${t('settings.config.import_plugins_bg', { count: data.plugins_installing })}`
  } else if (data.comfyui_restart_needed) {
    msg += ` · ${t('settings.config.import_restart_comfyui')}`
  }
  toast(msg, 'success')

  // 密码、密钥等全局设置也随导入变化，留出提示展示时间后重新加载应用。
  const delay = (data.plugins_installing && data.plugins_installing > 0) || data.comfyui_restart_needed ? 2200 : 1500
  setTimeout(reloadToHome, delay)
}

async function importConfig(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  ;(event.target as HTMLInputElement).value = ''
  try {
    const text = await file.text()
    const config = JSON.parse(text) as ExportedConfig
    await applyConfigImport(config)
  } catch (e: unknown) {
    toast(`${t('settings.config.import_failed')}: ${errorMessage(e)}`, 'error')
  }
}

async function onSelectRestoreConfig(payload: { config: ExportedConfig; isRecovery?: boolean }) {
  try {
    await applyConfigImport(payload.config, Boolean(payload.isRecovery))
  } catch (e: unknown) {
    toast(`${t('settings.config.import_failed')}: ${errorMessage(e)}`, 'error')
  }
}

onMounted(() => {
  void loadSettings().finally(() => { apiKeyLoading.value = false })
})
</script>

<template>
    <SettingsModule :title="t('settings.domains.auth')">
      <div v-if="apiKeyError" class="settings-lines">
        <EmptyState icon="error_outline" :message="t('common.load_failed')">
          <BaseButton size="sm" @click="loadSettings">{{ t('common.btn.retry') }}</BaseButton>
        </EmptyState>
      </div>

      <div v-else class="settings-lines">
        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-row__label">{{ t('settings.password.row_label') }}</div>
            <div class="settings-row__desc">{{ t('settings.password.row_desc') }}</div>
          </div>
          <div class="settings-row__control settings-row__control--auto">
            <BaseButton size="sm" @click="pwModalOpen = true">
              {{ t('settings.password.change_btn') }}
            </BaseButton>
          </div>
        </div>

        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-row__label">
              {{ t('settings.api_key.title') }}
              <HelpTip :text="t('settings.api_key.help')" />
            </div>
            <div class="settings-row__desc">{{ t('settings.api_key.row_desc') }}</div>
          </div>
          <div class="settings-row__control settings-row__control--stack">
            <div class="settings-row__control-row">
              <SecretInput
                v-if="!apiKeyLoading"
                v-model="apiKey"
                v-model:revealed="apiKeyRevealed"
                readonly
                copyable
                input-class="form-input mono-input"
              />
              <div v-else class="settings-skeleton__line settings-skeleton__line--control" />
              <BaseButton
                size="sm"
                :loading="regenLoading"
                :title="t('settings.api_key.regenerate')"
                @click="regenerateApiKey"
              >
                <MsIcon name="autorenew" />
              </BaseButton>
            </div>
          </div>
        </div>
      </div>
    </SettingsModule>

    <SettingsModule :title="t('settings.domains.configmgmt')">
      <div v-if="app.managed === null" class="settings-lines">
        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-skeleton__line" style="width: 120px" />
          </div>
          <div class="settings-row__control settings-row__control--auto">
            <div class="settings-skeleton__line" style="width: 96px" />
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-skeleton__line" style="width: 120px" />
          </div>
          <div class="settings-row__control settings-row__control--auto">
            <div class="settings-skeleton__line" style="width: 96px" />
          </div>
        </div>
      </div>

      <div v-else-if="app.managed" class="settings-lines">
        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-row__label">{{ t('settings.config.save_title') }}</div>
            <div class="settings-row__desc">{{ t('settings.config.save_desc') }}</div>
          </div>
          <div class="settings-row__control settings-row__control--auto">
            <BaseButton size="sm" @click="saveModalOpen = true">
              <MsIcon name="cloud_upload" /> {{ t('settings.config.save_btn') }}
            </BaseButton>
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-row__label">{{ t('settings.config.restore_title') }}</div>
            <div class="settings-row__desc">{{ t('settings.config.restore_desc') }}</div>
          </div>
          <div class="settings-row__control settings-row__control--auto">
            <BaseButton size="sm" @click="readModalOpen = true">
              <MsIcon name="cloud_download" /> {{ t('settings.config.restore_btn') }}
            </BaseButton>
          </div>
        </div>
      </div>

      <div v-else class="settings-lines">
        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-row__label">{{ t('settings.config.export_title') }}</div>
            <div class="settings-row__desc">{{ t('settings.config.export_desc') }}</div>
          </div>
          <div class="settings-row__control settings-row__control--auto">
            <BaseButton size="sm" @click="exportConfig">
              <MsIcon name="download" /> {{ t('settings.config.export_btn') }}
            </BaseButton>
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-row__text">
            <div class="settings-row__label">{{ t('settings.config.import_title') }}</div>
            <div class="settings-row__desc">{{ t('settings.config.import_desc') }}</div>
          </div>
          <div class="settings-row__control settings-row__control--auto">
            <BaseButton size="sm" @click="($refs.importFileInput as HTMLInputElement)?.click()">
              <MsIcon name="upload" /> {{ t('settings.config.import_btn') }}
            </BaseButton>
          </div>
          <input ref="importFileInput" type="file" accept=".json" @change="importConfig" style="display:none" />
        </div>
      </div>
  </SettingsModule>

  <CloudSaveConfigModal
    v-if="app.managed"
    v-model="saveModalOpen"
    :gpu-name="app.gpuName"
    @download-local="exportConfig"
  />
  <CloudReadConfigModal
    v-if="app.managed"
    v-model="readModalOpen"
    @select-config="onSelectRestoreConfig"
  />

  <BaseModal v-model="pwModalOpen" :title="t('settings.password.title')" icon="lock">
    <form @submit.prevent="changePassword" autocomplete="off">
      <input
        type="text"
        name="username"
        autocomplete="username"
        tabindex="-1"
        aria-hidden="true"
        style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0"
      />
      <FormField :label="t('settings.password.current')">
        <template #default="{ id, describedby, invalid }">
          <SecretInput
            :id="id"
            v-model="pwCurrent"
            is-password
            :placeholder="t('settings.password.current_placeholder')"
            autocomplete="current-password"
            input-class="form-input"
            :aria-describedby="describedby"
            :aria-invalid="invalid"
          />
        </template>
      </FormField>
      <FormField :label="t('settings.password.new')">
        <template #default="{ id, describedby, invalid }">
          <SecretInput
            :id="id"
            v-model="pwNew"
            is-password
            :placeholder="t('settings.password.new_placeholder')"
            autocomplete="new-password"
            input-class="form-input"
            :aria-describedby="describedby"
            :aria-invalid="invalid"
          />
        </template>
      </FormField>
      <FormField :label="t('settings.password.confirm')">
        <template #default="{ id, describedby, invalid }">
          <SecretInput
            :id="id"
            v-model="pwConfirm"
            is-password
            :placeholder="t('settings.password.confirm_placeholder')"
            autocomplete="new-password"
            input-class="form-input"
            :aria-describedby="describedby"
            :aria-invalid="invalid"
          />
        </template>
      </FormField>
    </form>
    <template #footer>
      <BaseButton variant="primary" :loading="pwSubmitting" @click="changePassword">
        {{ t('settings.password.update_btn') }}
      </BaseButton>
    </template>
  </BaseModal>
</template>

<style scoped>
.mono-input {
  font-family: var(--font-mono);
  font-size: .82rem;
  letter-spacing: .5px;
  padding-right: 72px;
}
</style>
