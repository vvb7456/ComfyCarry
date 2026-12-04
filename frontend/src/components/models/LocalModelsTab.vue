<script setup lang="ts">
import { computed, onActivated, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLocalModels } from '@/composables/useLocalModels'
import { useModelActions } from '@/composables/useModelActions'
import { registerRefreshHook } from '@/services/agentBridge'
import AppToolbar from '@/components/ui/AppToolbar.vue'
import FilterInput from '@/components/ui/FilterInput.vue'
import BaseSelect from '@/components/form/BaseSelect.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import LoadingCenter from '@/components/ui/LoadingCenter.vue'
import LocalModelCard from '@/components/models/LocalModelCard.vue'
import type { LocalModel } from '@/composables/useLocalModels'

defineOptions({ name: 'LocalModelsTab' })

const props = defineProps<{
  active?: boolean
  toolbarTarget?: HTMLElement | null
}>()

const emit = defineEmits<{
  openLocal: [model: LocalModel]
  openPreview: [url: string]
}>()

const { t } = useI18n({ useScope: 'global' })

const {
  loading: localLoading,
  categoryFilter,
  folderFilter,
  textFilter,
  filteredModels,
  availableFolders,
  loadModels,
} = useLocalModels()

const { isFetching, fetchInfo, deleteModel } = useModelActions(loadModels)

const unregisterLocalModelsRefresh = registerRefreshHook('local_models', loadModels)
onUnmounted(unregisterLocalModelsRefresh)

const displayCount = computed(() => filteredModels.value.length)
const displayInfoCount = computed(() => filteredModels.value.filter(m => m.has_info).length)

// '默认' = 仅视觉资产 (组件过滤在 useLocalModels 按 category 白名单实现);
// '全部' 含功能组件, 置末位。
const categoryOptions = computed(() => [
  { value: 'default', label: t('models.local.default_types') },
  { value: 'checkpoints', label: t('models.local.checkpoints') },
  { value: 'loras', label: t('models.local.lora') },
  { value: 'controlnet', label: t('models.local.controlnet') },
  { value: 'vae', label: t('models.local.vae') },
  { value: 'upscale_models', label: t('models.local.upscale') },
  { value: 'embeddings', label: t('models.local.embeddings') },
  { value: 'all', label: t('models.local.all_types') },
])

const folderOptions = computed(() => [
  { value: '', label: t('models.local.all_folders') },
  ...availableFolders.value.map(f => ({ value: f, label: f })),
])

// onActivated: 首次挂载与 KeepAlive 切回本页都会触发。缓存后本组件不再重挂,
// 只靠 onMounted 会漏; 且本 tab 若在离开时就是激活态, watch(active) 不会变化,
// 也补不上别处 (生成页依赖条 / 其他 tab 下载) 完成的模型 —— 故此处按 active 重拉。
onActivated(() => {
  if (props.active) loadModels()
})

// 切回本 tab 时重新加载本地模型 —— 其他 tab (HF/Civitai) 下载完成后,
// 本列表不会自己知道; 上次挂载后下载的模型要靠这次刷新才能出现
// (v-show 常驻不重新挂载, 只靠 onMounted 会漏)。
watch(() => props.active, (val) => {
  if (val) loadModels()
})

function openMeta(m: LocalModel) {
  emit('openLocal', m)
}
</script>

<template>
  <Teleport :to="toolbarTarget || 'body'" :disabled="!toolbarTarget || !active">
    <AppToolbar>
      <template #search>
        <FilterInput
          v-model="textFilter"
          :placeholder="t('models.local.filter_placeholder')"
        />
      </template>
      <template #status>
        {{ t('models.local.total_models', { count: displayCount, infoCount: displayInfoCount }) }}
      </template>
      <template #filters>
        <BaseSelect
          v-model="categoryFilter"
          :options="categoryOptions"
          size="sm"
          fit
        />
        <BaseSelect
          v-model="folderFilter"
          :options="folderOptions"
          size="sm"
          fit
          :disabled="categoryFilter === 'all' || categoryFilter === 'default'"
        />
      </template>
      <template #actions>
        <BaseButton
          variant="ghost"
          size="sm"
          icon-only
          :aria-label="t('models.local.refresh')"
          @click="loadModels"
        >
          <MsIcon name="refresh" />
        </BaseButton>
      </template>
    </AppToolbar>
  </Teleport>

  <LoadingCenter v-if="localLoading" />

  <EmptyState
    v-else-if="filteredModels.length === 0"
    icon="inventory_2"
    :message="t('models.local.not_found_category')"
  />

  <div v-else class="model-grid">
    <LocalModelCard
      v-for="m in filteredModels"
      :key="m.id"
      :model="m"
      :fetching="isFetching(m.id)"
      @details="openMeta"
      @fetch-info="fetchInfo"
      @delete="deleteModel"
      @preview="(url: string) => emit('openPreview', url)"
    />
  </div>
</template>

<style scoped>
.model-grid {
  display: grid;
  /* 桌面端大卡 (240–320px), 外层 min(…,100%) 保证窄容器 (手机+侧栏) 不撑破。 */
  grid-template-columns: repeat(auto-fill, minmax(min(clamp(240px, 18vw, 320px), 100%), 1fr));
  gap: clamp(14px, 1.2vw, 22px);
}
</style>
