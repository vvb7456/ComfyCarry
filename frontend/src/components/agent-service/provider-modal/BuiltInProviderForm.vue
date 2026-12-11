<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseButton from '@/components/ui/BaseButton.vue'
import AlertBanner from '@/components/ui/AlertBanner.vue'
import SecretInput from '@/components/ui/SecretInput.vue'
import SegmentedControl, { type SegmentOption } from '@/components/ui/SegmentedControl.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import BaseInput from '@/components/form/BaseInput.vue'
import BaseTextarea from '@/components/form/BaseTextarea.vue'
import FormField from '@/components/form/FormField.vue'
import {
  getSpecialProviderKind,
  tryExtractSaProjectId,
  type BuiltInProviderFormState,
  type SpecialProviderKind,
} from './providerModalHelpers'

defineOptions({ name: 'BuiltInProviderForm' })

const props = defineProps<{
  state: BuiltInProviderFormState
  validationError: string
  testResult: { ok: boolean; message: string } | null
}>()

const emit = defineEmits<{
  'update:validationError': [value: string]
}>()

const { t } = useI18n({ useScope: 'global' })
const saFileInputRef = ref<HTMLInputElement | null>(null)

const specialProviderKind = computed<SpecialProviderKind>(() =>
  getSpecialProviderKind(props.state.providerId),
)

const vertexAuthOptions = computed<SegmentOption[]>(() => [
  { value: 'service_account', label: t('agent.config.auth.sa_json_tab') },
  { value: 'api_key', label: t('agent.config.auth.api_key_tab') },
])

const bedrockAuthOptions = computed<SegmentOption[]>(() => [
  { value: 'api_key', label: t('agent.config.auth.api_key_tab') },
  { value: 'iam', label: t('agent.config.auth.iam_tab') },
])

function clearValidationError() {
  emit('update:validationError', '')
}

function onApiKeyInput(val: string) {
  props.state.apiKey = val
  clearValidationError()
}

function onVertexSaJsonInput(val: string) {
  props.state.vertexSaJson = val
  clearValidationError()
  const pid = tryExtractSaProjectId(val)
  if (pid) {
    props.state.vertexProjectId = pid
  }
}

async function onVertexSaFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const content = (await file.text()).trim()
    const parsed = JSON.parse(content)
    if (
      !parsed
      || typeof parsed !== 'object'
      || Array.isArray(parsed)
      || (parsed as Record<string, unknown>).type !== 'service_account'
    ) {
      emit('update:validationError', t('agent.config.auth.sa_invalid'))
      return
    }
    props.state.vertexSaJson = content
    clearValidationError()
    const pid = (parsed as Record<string, unknown>).project_id
    if (typeof pid === 'string' && pid.trim()) {
      props.state.vertexProjectId = pid.trim()
    }
  } catch {
    emit('update:validationError', t('agent.config.auth.sa_invalid'))
  }
}

function onBedrockSecretKeyInput(val: string) {
  props.state.bedrockSecretKey = val
  clearValidationError()
}

function onBedrockSessionTokenInput(val: string) {
  props.state.bedrockSessionToken = val
  clearValidationError()
}
</script>

<template>
  <!-- Step 2A: 内置提供商（常规商保持 API Key + 可选 Base URL，特殊商仅渲染对应必要字段） -->
  <div class="pm-form">
    <!-- Google Vertex AI: 服务账号 JSON | API Key -->
    <template v-if="specialProviderKind === 'google-vertex'">
      <SegmentedControl
        :model-value="state.vertexAuthMode"
        :options="vertexAuthOptions"
        block
        @update:model-value="state.vertexAuthMode = $event as 'service_account' | 'api_key'; clearValidationError()"
      />

      <template v-if="state.vertexAuthMode === 'service_account'">
        <input
          ref="saFileInputRef"
          type="file"
          accept=".json,application/json"
          hidden
          @change="onVertexSaFileChange"
        />

        <FormField :label="t('agent.config.auth.sa_json')" required density="compact">
          <template #label-right>
            <div class="pm-sa-label-right">
              <span v-if="state.vertexSaSet && !state.vertexSaJson" class="pm-key-status">
                <MsIcon name="check_circle" size="xxs" />
                {{ state.vertexSaProject ? `${t('agent.config.auth.sa_configured')} (${state.vertexSaProject})` : t('agent.config.auth.sa_configured') }}
              </span>
              <BaseButton size="xs" variant="ghost" @click="saFileInputRef?.click()">
                <MsIcon name="upload_file" size="xs" />
                {{ t('agent.config.auth.sa_upload') }}
              </BaseButton>
            </div>
          </template>
          <BaseTextarea
            :model-value="state.vertexSaJson"
            :rows="4"
            mono
            :spellcheck="false"
            :placeholder="t('agent.config.auth.sa_json_placeholder')"
            @update:model-value="onVertexSaJsonInput"
          />
        </FormField>

        <div class="pm-custom-grid">
          <FormField :label="t('agent.config.auth.project_id')" required density="compact">
            <BaseInput
              v-model="state.vertexProjectId"
              mono
              :placeholder="t('agent.config.auth.project_id_placeholder')"
            />
          </FormField>

          <FormField :label="t('agent.config.auth.location')" density="compact">
            <BaseInput
              v-model="state.vertexLocation"
              mono
              placeholder="global"
            />
          </FormField>
        </div>
      </template>

      <template v-else>
        <FormField :label="t('agent.config.api_key')" required density="compact">
          <template v-if="state.apiKeySet && !state.apiKey" #label-right>
            <span class="pm-key-status">
              <MsIcon name="check_circle" size="xxs" />
              {{ state.apiKeyMasked || t('agent.config.key_configured') }}
            </span>
          </template>
          <SecretInput
            :model-value="state.apiKey"
            :placeholder="t('agent.config.api_key_placeholder')"
            input-class="form-input"
            @update:model-value="onApiKeyInput"
          />
        </FormField>
      </template>
    </template>

    <!-- Amazon Bedrock: API Key | IAM 密钥 + AWS Region -->
    <template v-else-if="specialProviderKind === 'amazon-bedrock'">
      <SegmentedControl
        :model-value="state.bedrockAuthMode"
        :options="bedrockAuthOptions"
        block
        @update:model-value="state.bedrockAuthMode = $event as 'api_key' | 'iam'; clearValidationError()"
      />

      <template v-if="state.bedrockAuthMode === 'api_key'">
        <FormField :label="t('agent.config.api_key')" required density="compact">
          <template v-if="state.apiKeySet && !state.apiKey" #label-right>
            <span class="pm-key-status">
              <MsIcon name="check_circle" size="xxs" />
              {{ state.apiKeyMasked || t('agent.config.key_configured') }}
            </span>
          </template>
          <SecretInput
            :model-value="state.apiKey"
            :placeholder="t('agent.config.api_key_placeholder')"
            input-class="form-input"
            @update:model-value="onApiKeyInput"
          />
        </FormField>
      </template>

      <template v-else>
        <FormField :label="t('agent.config.auth.aws_access_key_id')" required density="compact">
          <BaseInput
            v-model="state.bedrockAccessKeyId"
            mono
            :placeholder="t('agent.config.auth.aws_access_key_id_placeholder')"
          />
        </FormField>

        <FormField :label="t('agent.config.auth.aws_secret_access_key')" required density="compact">
          <template v-if="state.bedrockSecretKeySet && !state.bedrockSecretKey" #label-right>
            <span class="pm-key-status">
              <MsIcon name="check_circle" size="xxs" />
              {{ t('agent.config.auth.secret_configured') }}
            </span>
          </template>
          <SecretInput
            :model-value="state.bedrockSecretKey"
            :placeholder="t('agent.config.auth.aws_secret_access_key_placeholder')"
            input-class="form-input"
            @update:model-value="onBedrockSecretKeyInput"
          />
        </FormField>

        <FormField :label="t('agent.config.auth.aws_session_token')" density="compact">
          <template v-if="state.bedrockSessionTokenSet && !state.bedrockSessionToken" #label-right>
            <span class="pm-key-status">
              <MsIcon name="check_circle" size="xxs" />
              {{ t('agent.config.auth.secret_configured') }}
            </span>
          </template>
          <SecretInput
            :model-value="state.bedrockSessionToken"
            :placeholder="t('agent.config.auth.aws_session_token_placeholder')"
            input-class="form-input"
            @update:model-value="onBedrockSessionTokenInput"
          />
        </FormField>
      </template>

      <FormField :label="t('agent.config.auth.aws_region')" density="compact">
        <BaseInput
          v-model="state.bedrockRegion"
          mono
          placeholder="us-east-1"
        />
      </FormField>
    </template>

    <!-- Azure OpenAI: API Key + 必填 Base URL -->
    <template v-else-if="specialProviderKind === 'azure'">
      <FormField :label="t('agent.config.api_key')" required density="compact">
        <template v-if="state.apiKeySet && !state.apiKey" #label-right>
          <span class="pm-key-status">
            <MsIcon name="check_circle" size="xxs" />
            {{ state.apiKeyMasked || t('agent.config.key_configured') }}
          </span>
        </template>
        <SecretInput
          :model-value="state.apiKey"
          :placeholder="t('agent.config.api_key_placeholder')"
          input-class="form-input"
          @update:model-value="onApiKeyInput"
        />
      </FormField>

      <FormField :label="t('agent.config.base_url')" required density="compact">
        <BaseInput
          v-model="state.baseUrl"
          placeholder="https://your-resource.openai.azure.com"
        />
      </FormField>
    </template>

    <!-- Cloudflare Workers AI / AI Gateway: API Key + Account ID (+ Gateway ID) -->
    <template v-else-if="specialProviderKind === 'cloudflare-workers-ai' || specialProviderKind === 'cloudflare-ai-gateway'">
      <FormField :label="t('agent.config.api_key')" required density="compact">
        <template v-if="state.apiKeySet && !state.apiKey" #label-right>
          <span class="pm-key-status">
            <MsIcon name="check_circle" size="xxs" />
            {{ state.apiKeyMasked || t('agent.config.key_configured') }}
          </span>
        </template>
        <SecretInput
          :model-value="state.apiKey"
          :placeholder="t('agent.config.api_key_placeholder')"
          input-class="form-input"
          @update:model-value="onApiKeyInput"
        />
      </FormField>

      <FormField :label="t('agent.config.auth.cf_account_id')" required density="compact">
        <BaseInput
          v-model="state.cfAccountId"
          mono
          :placeholder="t('agent.config.auth.cf_account_id_placeholder')"
        />
      </FormField>

      <FormField
        v-if="specialProviderKind === 'cloudflare-ai-gateway'"
        :label="t('agent.config.auth.cf_gateway_id')"
        required
        density="compact"
      >
        <BaseInput
          v-model="state.cfGatewayId"
          mono
          :placeholder="t('agent.config.auth.cf_gateway_id_placeholder')"
        />
      </FormField>
    </template>

    <!-- 常规内置提供商：保持 API Key + 可选 Base URL 两项极简表单 -->
    <template v-else>
      <FormField :label="t('agent.config.api_key')" density="compact">
        <template v-if="state.apiKeySet && !state.apiKey" #label-right>
          <span class="pm-key-status">
            <MsIcon name="check_circle" size="xxs" />
            {{ state.apiKeyMasked || t('agent.config.key_configured') }}
          </span>
        </template>
        <SecretInput
          :model-value="state.apiKey"
          :placeholder="t('agent.config.api_key_placeholder')"
          input-class="form-input"
          @update:model-value="onApiKeyInput"
        />
      </FormField>

      <FormField :label="t('agent.config.base_url')" density="compact">
        <BaseInput
          v-model="state.baseUrl"
          :placeholder="t('agent.config.base_url_placeholder')"
        />
      </FormField>
    </template>

    <AlertBanner v-if="validationError" tone="danger" dense>
      {{ validationError }}
    </AlertBanner>
    <AlertBanner v-if="testResult" :tone="testResult.ok ? 'success' : 'danger'" dense>
      {{ testResult.message }}
    </AlertBanner>
  </div>
</template>

<style scoped>
.pm-form {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}

.pm-form :deep(.form-field) {
  margin-bottom: 0;
}

.pm-key-status {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--green);
}

.pm-sa-label-right {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}

.pm-custom-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}

@media (max-width: 640px) {
  .pm-custom-grid {
    grid-template-columns: 1fr;
  }
}
</style>
