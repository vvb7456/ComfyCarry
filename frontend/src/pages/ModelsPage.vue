<script setup lang="ts">
import { ref, computed, onActivated, onDeactivated, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import TabSwitcher from '@/components/ui/TabSwitcher.vue'
import type { TabItem } from '@/components/ui/TabSwitcher.vue'
import PageHeaderRow from '@/components/ui/PageHeaderRow.vue'
import Drawer from '@/components/ui/Drawer.vue'
import DrawerTrigger from '@/components/ui/DrawerTrigger.vue'
import PageTopStack from '@/components/ui/PageTopStack.vue'
import ImagePreview from '@/components/ui/ImagePreview.vue'
import CivitaiModelModal from '@/components/models/CivitaiModelModal.vue'
import LocalModelModal from '@/components/models/LocalModelModal.vue'
import LocalModelsTab from '@/components/models/LocalModelsTab.vue'
import HuggingFaceTab from '@/components/models/HuggingFaceTab.vue'
import CivitaiTab from '@/components/models/CivitaiTab.vue'
import FavoritesPanel from '@/components/models/FavoritesPanel.vue'
import DownloadsPanel from '@/components/models/DownloadsPanel.vue'
import DownloadDirModal from '@/components/models/DownloadDirModal.vue'
import { useDownloads } from '@/composables/useDownloads'
import { useDownloadsStore } from '@/stores/downloads'
import { useCivitaiSettings } from '@/composables/useCivitaiSettings'
import type { ModelMeta } from '@/types/models'
import type { LocalModel } from '@/composables/useLocalModels'

defineOptions({ name: 'ModelsPage' })

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const { load: loadCivitaiSettings } = useCivitaiSettings()
loadCivitaiSettings()

// 支持 query (?tab=civitai) 用于外部跳转直接定位 tab。
const validTabs = new Set(['local', 'huggingface', 'civitai'])
const initialTab = validTabs.has(route.query.tab as string) ? (route.query.tab as string) : 'local'
const activeTab = ref(initialTab)
// 外部跳转 (?tab=&type=) 强制重挂 CivitaiTab 的 key —— 缓存后仅靠 props 变化
// 不会重跑「首次激活应用预选类型」的那次逻辑 (见 CivitaiTab.initialTypeApplied)。
const civitaiKey = ref(0)
const topStack = ref<InstanceType<typeof PageTopStack> | null>(null)
/* tab/panel id 配对 (TabSwitcher tabIdFor/panelIdFor), 建立 tab ↔ tabpanel 关联 */
const tabSwitcher = ref<InstanceType<typeof TabSwitcher> | null>(null)
const panelId = (key: string) => tabSwitcher.value?.panelIdFor(key)
const tabId = (key: string) => tabSwitcher.value?.tabIdFor(key)
const tabs = computed<TabItem[]>(() => [
  { key: 'local', label: t('models.tabs.local'), icon: 'inventory_2' },
  { key: 'huggingface', label: t('models.tabs.huggingface'), brand: 'hf' },
  { key: 'civitai', label: t('models.tabs.civitai'), brand: 'civitai' },
])

const civitaiInitialType = computed(() => {
  const v = route.query.type
  return typeof v === 'string' && v ? v : ''
})

// 本页被 KeepAlive 常驻后, 从生成页模型选择器再次跳转 (?tab=civitai&type=) 时
// 组件不会重新挂载, 必须在 query 变化时手动同步 tab 与预选类型。仅在本页为当前
// 路由时响应 —— 缓存后本 watch 在离开本页后仍然存活, 否则会误吃别的页面的 query。
watch(
  [() => route.query.tab, () => route.query.type, () => route.query.panel],
  ([tab, type, panel]) => {
    if (route.name !== 'models') return
    if (typeof tab === 'string' && validTabs.has(tab)) activeTab.value = tab
    if (type) civitaiKey.value++
    if (panel === 'downloads' && pageActive.value && !drawerOpen.value) openDrawer()
  },
)

const {
  tasks: dlTasks,
  failedTasks: dlFailedTasks,
  loadFavorites: dlLoadFavorites,
  refreshStatus: dlRefreshStatus,
} = useDownloads()

const drawerOpen = ref(false)
// 本页是否处于激活态 (KeepAlive 失活时为 false), 用于门控由 store 驱动的弹窗显隐
const pageActive = ref(true)
// 抽屉内容首开才挂载: Drawer 本身常驻 (Teleport), slot 内容首次打开后保留
const drawerEverOpened = ref(false)

/** 进行中 = active + queued + paused, 与抽屉里「进行中」分组同口径 */
const inProgressCount = computed(() =>
  dlTasks.value.filter(t =>
    t.status === 'active' || t.status === 'queued' || t.status === 'paused',
  ).length,
)

/** 有任务在真正跑 → 图标 pulse (paused 不算) */
const isRunning = computed(() =>
  dlTasks.value.some(t => t.status === 'active' || t.status === 'queued'),
)

// 失败提示: 抽屉关着时失败任务完全无感, 所以在触发器上留一个红点。
// 打开一次就算"已看过", 之后只有新的失败才会再亮。已看过的集合只存内存 ——
// 刷新页面重新提示一次不算 bug, 换 localStorage 反而会漏掉真正需要处理的失败。
const seenFailedIds = ref<Set<string>>(new Set())
const hasUnseenFailure = computed(() =>
  dlFailedTasks.value.some(t => !seenFailedIds.value.has(t.download_id)),
)

function openDrawer() {
  drawerOpen.value = true
  if (!drawerEverOpened.value) drawerEverOpened.value = true
  dlLoadFavorites()
  dlRefreshStatus()
  seenFailedIds.value = new Set(dlFailedTasks.value.map(x => x.download_id))
}

watch(drawerOpen, (open) => {
  if (!open && pageActive.value && route.name === 'models' && route.query.panel) {
    const q = { ...route.query }
    delete q.panel
    void router.replace({ query: q })
  }
})

// KeepAlive 首次挂载与重新激活都会触发 onActivated，不额外在 onMounted 中调用，避免重复请求。
onActivated(() => {
  pageActive.value = true
  if (route.name === 'models' && route.query.panel === 'downloads') {
    if (!drawerOpen.value) openDrawer()
    else void dlRefreshStatus()
  } else {
    void dlRefreshStatus()
  }
})

// 后端判不出文件用途时返回 409, store 把载荷放进 pendingClassification。
// 挂在页面层而非抽屉内 —— 搜索页、收藏面板的下载都走同一条 store 动作。
// 该弹窗由 store 状态驱动而非本页 ref: 本页不在激活态时即使 store 仍有待裁决载荷,
// 也不能把弹窗盖在别的页面上 —— 用 pageActive 门控显隐, 切回时原状态继续, 不丢弃。
const downloads = useDownloadsStore()
const dirModalOpen = computed({
  get: () => pageActive.value && downloads.pendingClassification !== null,
  set: (v: boolean) => { if (!v) downloads.cancelClassification() },
})

const civitaiOpen = ref(false)
const civitaiMeta = ref<ModelMeta | null>(null)
const localOpen = ref(false)
const localModel = ref<LocalModel | null>(null)
const previewOpen = ref(false)
const previewImages = ref<string[]>([])
const previewIndex = ref(0)

function openMeta(meta: ModelMeta) {
  civitaiMeta.value = meta
  civitaiOpen.value = true
}

function openLocal(model: LocalModel) {
  localModel.value = model
  localOpen.value = true
}

function openPreview(images: string[], index = 0) {
  previewImages.value = images
  previewIndex.value = index
  previewOpen.value = true
}

function openPreviewSingle(url: string) {
  openPreview([url], 0)
}

// KeepAlive 下切走是 onDeactivated 而非 onUnmounted: 关闭本页自己的瞬态浮层
// (抽屉 / 详情 / 预览弹窗)。BaseModal/Drawer 的 body 滚动锁挂在 deactivate 时不
// 会释放, 且弹窗状态被缓存后切回还会重新出现 —— 在失活时关掉, 与生成页一致。
// DownloadDirModal 不在此列: 它由 store.pendingClassification 驱动, 关掉等于丢弃
// 用户待裁决的下载提交, 切回时仍应从原状态继续。
onDeactivated(() => {
  pageActive.value = false
  drawerOpen.value = false
  civitaiOpen.value = false
  localOpen.value = false
  previewOpen.value = false
})
</script>

<template>
  <div class="page-body">
    <!-- 吸顶由 PageTopStack 承担, 页头传 :sticky=false -->
    <PageTopStack ref="topStack">
      <PageHeaderRow :title="t('models.title')" :sticky="false">
        <TabSwitcher ref="tabSwitcher" v-model="activeTab" :tabs="tabs" />
        <template #actions>
          <DrawerTrigger
            icon="download"
            :label="t('models.drawer.title')"
            :badge="inProgressCount"
            :pulse="isRunning"
            :alert="hasUnseenFailure"
            :alert-text="t('models.drawer.has_failed')"
            @click="openDrawer"
          />
        </template>
      </PageHeaderRow>
    </PageTopStack>

    <div v-show="activeTab === 'local'" :id="panelId('local')" role="tabpanel" :aria-labelledby="tabId('local')" class="tab-panel">
      <LocalModelsTab :active="activeTab === 'local'" :toolbar-target="topStack?.toolbarTarget" @open-local="openLocal" @open-preview="openPreviewSingle" />
    </div>

    <div v-show="activeTab === 'huggingface'" :id="panelId('huggingface')" role="tabpanel" :aria-labelledby="tabId('huggingface')" class="tab-panel">
      <HuggingFaceTab :active="activeTab === 'huggingface'" :toolbar-target="topStack?.toolbarTarget" @open-meta="openMeta" @open-preview="openPreviewSingle" />
    </div>

    <div v-show="activeTab === 'civitai'" :id="panelId('civitai')" role="tabpanel" :aria-labelledby="tabId('civitai')" class="tab-panel">
      <CivitaiTab :key="civitaiKey" :active="activeTab === 'civitai'" :initial-type="civitaiInitialType" :toolbar-target="topStack?.toolbarTarget" @open-meta="openMeta" @open-preview="openPreviewSingle" />
    </div>

    <Drawer
      v-model="drawerOpen"
      :title="t('models.drawer.title')"
      icon="download"
      width="clamp(480px, 46vw, 720px)"
    >
      <template v-if="drawerEverOpened">
        <FavoritesPanel />
        <DownloadsPanel />
      </template>
    </Drawer>

    <DownloadDirModal
      v-model="dirModalOpen"
      :civitai-url="downloads.pendingClassification?.civitaiUrl || ''"
      :pending-files="downloads.pendingClassification?.files || []"
      :dir-options="downloads.pendingClassification?.dirOptions || []"
      @confirm="downloads.resolveClassification"
    />

    <LocalModelModal v-model="localOpen" :model="localModel" @preview="openPreview" />
    <CivitaiModelModal v-model="civitaiOpen" :meta="civitaiMeta" :show-download="activeTab === 'civitai' || activeTab === 'huggingface'" @preview="openPreview" />
    <ImagePreview v-model="previewOpen" :images="previewImages" :initial-index="previewIndex" />
  </div>
</template>
