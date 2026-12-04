import { computed } from 'vue'
import { useWizardState } from './useWizardState'
import {
  countConfiguredAgentProviders,
  hasConfiguredAgentConfig,
} from '@/utils/agentConfig'

export function useWizardLlm() {
  const { config } = useWizardState()

  const configuredProvidersCount = computed(() =>
    countConfiguredAgentProviders(config.agent_config),
  )

  const hasAgentConfig = computed(() =>
    hasConfiguredAgentConfig(config.agent_config),
  )

  return {
    configuredProvidersCount,
    hasAgentConfig,
  }
}
