<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useWizardState } from '@/composables/useWizardState'
import { useWizardLlm } from '@/composables/useWizardLlm'
import WizardStepLayout from './WizardStepLayout.vue'
import AgentModelsSection from '@/components/agent-service/AgentModelsSection.vue'

defineOptions({ name: 'StepLlm' })

const { t } = useI18n({ useScope: 'global' })
const { config, nextStep, prevStep } = useWizardState()
const { hasAgentConfig } = useWizardLlm()

const nextLabel = computed(() =>
  hasAgentConfig.value ? t('wizard.btn.next') : t('wizard.btn.skip'),
)

function onNext() { nextStep() }
function onPrev() { prevStep() }
</script>

<template>
  <WizardStepLayout
    :title="t('wizard.step6.title')"
    icon="smart_toy"
    :description="t('wizard.step6.desc')"
    :next-label="nextLabel"
    @prev="onPrev"
    @next="onNext"
  >
    <AgentModelsSection
      v-model="config.agent_config"
      mode="wizard"
    />
  </WizardStepLayout>
</template>
