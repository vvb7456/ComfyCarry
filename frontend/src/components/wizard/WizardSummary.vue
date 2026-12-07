<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import CollapsibleGroup from '@/components/ui/CollapsibleGroup.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useWizardState } from '@/composables/useWizardState'
import { countConfiguredAgentProviders } from '@/utils/agentConfig'
import type { WizardConfig } from '@/types/wizard'
import type { ExportedConfig } from '@/types/config-export'
import type { IconName } from '@/config/icon-codepoints'

defineOptions({ name: 'WizardSummary' })

const props = defineProps<{
  config: WizardConfig
  importedConfig?: ExportedConfig | null
}>()

const { t, te } = useI18n({ useScope: 'global' })
const { syncTemplates } = useWizardState()

/** 预设名本地化: name_key 优先, 缺翻译回退后端兜底名 */
function templateName(id: string): string {
  const tpl = syncTemplates.value.find(x => x.id === id)
  if (!tpl) return id
  return tpl.name_key && te(tpl.name_key) ? t(tpl.name_key) : tpl.name
}

const syncRulesCount = computed(() => {
  const c = props.config
  if (c._imported_sync_rules && c._imported_sync_rules_count) return c._imported_sync_rules_count
  // 一个预设展开为多条规则, 这里按实际落库条数统计 (与后端展开一致)
  return c.wizard_sync_rules.reduce((n, r) => {
    if (r.template_id === 'custom') return n + 1
    const tpl = syncTemplates.value.find(x => x.id === r.template_id)
    return n + (tpl?.entries?.length || 1)
  }, 0)
})

interface SummaryRow {
  label: string
  value: string
  icon?: IconName
  active?: boolean
}

interface SummarySection {
  title: string
  rows: SummaryRow[]
  accent?: boolean
  summaryText?: string
}

function configured(v: unknown): SummaryRow['icon'] {
  return v ? 'check_circle' : 'skip_next'
}

function sectionSummary(rows: SummaryRow[]): string {
  const count = rows.filter(row => row.active).length
  return count > 0 ? t('wizard.summary.items_set', { count }) : t('wizard.summary.skipped')
}

const sections = computed<SummarySection[]>(() => {
  const c = props.config

  let tunnelValue = t('wizard.summary.skipped')
  let tunnelIcon: IconName = 'skip_next'
  if (c.tunnel_mode === 'public') {
    tunnelValue = t('wizard.summary.public_node')
    if (c.public_tunnel_subdomain) tunnelValue += ` · ${c.public_tunnel_subdomain}.erocraft.org`
    tunnelIcon = 'public'
  } else if (c.cf_api_token) {
    tunnelValue = `${t('wizard.summary.custom')} · ${c.cf_subdomain || 'auto'}.${c.cf_domain}`
    tunnelIcon = 'build'
  }

  const rcloneLabels: Record<string, string> = {
    skip: t('wizard.summary.skipped'),
    manual: t('wizard.summary.manual_create'),
    base64: t('wizard.summary.imported_conf'),
  }
  const rcloneIcons: Record<string, IconName> = {
    skip: 'skip_next', manual: 'build', base64: 'folder_open',
  }
  const dm = c.rclone_config_method

  const importRows: SummaryRow[] = props.importedConfig ? [
    { label: t('wizard.summary.export_time'), value: props.importedConfig._exported_at || t('wizard.summary.unknown'), icon: 'inventory_2', active: true },
  ] : []
  if (c._imported_favorites) {
    importRows.push({ label: t('wizard.summary.favorites'), value: t('wizard.summary.count_items', { count: c._imported_favorites }), active: true })
  }
  if (c._imported_history) {
    importRows.push({ label: t('wizard.summary.prompt_history'), value: t('wizard.summary.count_items', { count: c._imported_history }), active: true })
  }
  if (c._imported_prompt_settings) {
    importRows.push({ label: t('wizard.summary.prompt_settings'), value: t('wizard.summary.configured'), active: true })
  }
  if (c._imported_nsfw) {
    importRows.push({ label: t('wizard.summary.civitai_nsfw'), value: t('wizard.summary.configured'), active: true })
  }
  if (c.comfyui_args) {
    importRows.push({ label: t('wizard.summary.comfyui_args'), value: t('wizard.summary.configured'), active: true })
  }

  const importSection: SummarySection[] = props.importedConfig ? [{
    title: t('wizard.summary.imported'),
    rows: importRows,
    accent: true,
    summaryText: t('wizard.summary.items_set', { count: importRows.length }),
  }] : []

  const summarySections: SummarySection[] = [
    ...importSection,
    {
      title: t('wizard.summary.deploy_method'),
      rows: [
        { label: t('wizard.summary.image_type'), value: t('wizard.summary.prebuilt'), icon: 'bolt', active: true },
      ],
    },
    {
      title: t('wizard.summary.network_security'),
      rows: [
        { label: t('wizard.summary.password'), value: c.password ? t('wizard.summary.configured') : t('wizard.summary.not_set'), icon: configured(c.password), active: !!c.password },
        { label: t('wizard.summary.tunnel'), value: tunnelValue, icon: tunnelIcon, active: c.tunnel_mode === 'public' || !!c.cf_api_token },
        { label: t('wizard.summary.ssh_pw_follow'), value: c.ssh_pw_follow !== false ? t('wizard.summary.ssh_pw_follow_on') : t('wizard.summary.ssh_pw_follow_off'), icon: configured(c.ssh_pw_follow !== false), active: c.ssh_pw_follow !== false },
        { label: t('wizard.summary.ssh_keys'), value: c.ssh_keys.length ? t('wizard.summary.keys_count', { count: c.ssh_keys.length }) : t('wizard.summary.skipped'), icon: configured(c.ssh_keys.length), active: c.ssh_keys.length > 0 },
      ],
    },
    {
      title: t('wizard.summary.cloud_sync'),
      rows: [
        { label: t('wizard.summary.rclone_config'), value: rcloneLabels[c._rclone_display_method || dm] ?? rcloneLabels[dm] ?? dm, icon: rcloneIcons[c._rclone_display_method || dm] ?? rcloneIcons[dm] ?? 'tune', active: dm !== 'skip' },
        { label: t('wizard.summary.remote_count'), value: c.wizard_remotes.length ? c.wizard_remotes.map(r => r.name).join(', ') : t('wizard.summary.none'), active: c.wizard_remotes.length > 0 },
        { label: t('wizard.summary.sync_rules'), value: syncRulesCount.value ? t('wizard.summary.rules_count', { count: syncRulesCount.value }) : t('wizard.summary.none'), active: syncRulesCount.value > 0 },
        ...(c.wizard_sync_rules.length ? [{ label: t('wizard.summary.rule_details'), value: c.wizard_sync_rules.map(r => templateName(r.template_id)).join(', '), active: true }] : []),
        ...(c._imported_sync_rules && !c.wizard_sync_rules.length ? [{ label: t('wizard.summary.rule_details'), value: t('wizard.summary.imported'), active: true }] : []),
      ],
    },
    {
      title: t('wizard.summary.models_plugins'),
      rows: [
        { label: t('wizard.summary.civitai'), value: c.civitai_token ? t('wizard.summary.configured') : t('wizard.summary.skipped'), icon: configured(c.civitai_token), active: !!c.civitai_token },
        { label: t('wizard.summary.plugin_count'), value: t('wizard.summary.plugins_detail', { count: c.plugins.length }), active: c.plugins.length > 0 },
      ],
    },
    {
      title: t('wizard.summary.agent'),
      rows: (() => {
        const ac = c.agent_config
        const provCount = countConfiguredAgentProviders(ac)
        const hasImportedPrefs = Boolean(
          props.importedConfig?.agent_config ||
          props.importedConfig?.agent_agents_md?.trim() ||
          (props.importedConfig?.agent_skills && Object.keys(props.importedConfig.agent_skills).length > 0),
        )
        const customEp = (ac?.custom_endpoints || []).find(ep => ep.id === ac?.default_provider)
        const defaultProviderLabel = customEp?.name?.trim() || ac?.default_provider || ''
        const defaultModelLabel = ac?.default_model
          ? (defaultProviderLabel ? `${defaultProviderLabel} / ${ac.default_model}` : ac.default_model)
          : ''
        return [
          {
            label: t('wizard.summary.agent_endpoints'),
            value: provCount > 0
              ? t('wizard.summary.agent_endpoints_count', { count: provCount })
              : hasImportedPrefs
                ? t('wizard.summary.imported')
                : t('wizard.summary.skipped'),
            icon: configured(provCount > 0 || hasImportedPrefs),
            active: provCount > 0 || hasImportedPrefs,
          },
          ...(defaultModelLabel
            ? [{ label: t('wizard.summary.agent_model'), value: defaultModelLabel, active: true }]
            : []),
        ]
      })(),
    },
    {
      title: t('wizard.summary.attn'),
      rows: [
        {
          label: t('wizard.summary.attn'),
          value: c.comfyui_args ? t('wizard.summary.attn_imported')
            : c.attention === 'sage' ? 'SageAttention-2' : t('wizard.step8.default_title'),
          active: true,
        },
      ],
    },
  ]

  return summarySections.map(section => ({
    ...section,
    summaryText: section.summaryText ?? sectionSummary(section.rows),
  }))
})
</script>

<template>
  <div class="wizard-summary">
    <div class="wizard-summary__frame">
      <div
        v-for="section in sections"
        :key="section.title"
        class="wizard-summary__section"
        :class="{ 'wizard-summary__section--accent': section.accent }"
      >
        <CollapsibleGroup :title="section.title" :default-open="false">
          <template #title-right>
            <span class="wizard-summary__section-meta">{{ section.summaryText }}</span>
          </template>
          <div
            v-for="row in section.rows"
            :key="row.label"
            class="wizard-summary__row"
          >
            <span class="wizard-summary__label">{{ row.label }}</span>
            <span class="wizard-summary__value">
              <MsIcon
                v-if="row.icon"
                :name="row.icon"
                size="xs"
              />
              {{ row.value }}
            </span>
          </div>
        </CollapsibleGroup>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wizard-summary {
  min-height: 0;
}

.wizard-summary__frame {
  display: flex;
  flex-direction: column;
}

.wizard-summary__section {
  padding: 0 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 80%, transparent);
}

.wizard-summary__section:last-child {
  border-bottom: none;
}

.wizard-summary__section--accent {
  border-left: 2px solid color-mix(in srgb, var(--ac) 55%, var(--bd));
  padding-left: 12px;
}

.wizard-summary__section :deep(.collapsible-group__header) {
  padding: 14px 0 10px;
  font-size: .92rem;
  font-weight: 600;
}

.wizard-summary__section :deep(.collapsible-group__title) {
  color: var(--ac);
}

.wizard-summary__section-meta {
  font-size: .74rem;
  color: var(--t3);
  font-weight: 400;
}

.wizard-summary__section :deep(.collapsible-group__body) {
  padding-top: 0;
  padding-bottom: 10px;
}

.wizard-summary__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(156px, 22vw, 220px);
  align-items: center;
  gap: 16px;
  padding: 6px 0;
}

.wizard-summary__label {
  color: var(--t3);
  font-size: .85rem;
}

.wizard-summary__value {
  color: var(--t1);
  font-size: .85rem;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  text-align: right;
  justify-content: flex-end;
}
</style>
