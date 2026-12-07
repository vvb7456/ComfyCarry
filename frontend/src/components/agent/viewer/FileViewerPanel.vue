<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DiffReviewPanel from '@/components/agent/diff/DiffReviewPanel.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import type { IconName } from '@/config/icon-codepoints'
import { useFileViewerStore, type ViewerTab } from '@/stores/fileViewer'
import { detectArtifactKind } from './artifactUtils'
import FileContentStage from './FileContentStage.vue'

defineOptions({ name: 'FileViewerPanel' })

const props = withDefaults(defineProps<{
  /** 窄屏模式（透传给 DiffReviewPanel）；不传时由容器宽度自动判定。 */
  narrow?: boolean
  /** 是否显示右上角收起扩展栏按钮。 */
  showCollapse?: boolean
}>(), {
  narrow: undefined,
  showCollapse: true,
})

const emit = defineEmits<{
  close: []
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))
const store = useFileViewerStore()

const activeTab = computed(() => store.activeTab)

function tabIcon(tab: ViewerTab): IconName {
  if (tab.kind === 'review') return 'edit_note'
  const kind = detectArtifactKind(tab.path ?? tab.name)
  switch (kind) {
    case 'image':
    case 'svg':
      return 'image'
    case 'video':
      return 'movie'
    case 'audio':
      return 'music_note'
    case 'markdown':
      return 'subject'
    case 'binary':
      return 'inventory_2'
    default:
      return 'description'
  }
}

function tabLabel(tab: ViewerTab): string {
  if (tab.kind === 'review') {
    const count = store.reviewDiffs.length
    const base = isZh.value ? '变更审查' : 'Review'
    return count > 0 ? `${base} (${count})` : base
  }
  return tab.name
}

function isTabNotFound(tab: ViewerTab): boolean {
  if (tab.kind !== 'file') return false
  return store.viewStates[tab.id]?.notFound === true
}

function handleTabClick(tab: ViewerTab): void {
  store.activateTab(tab.id)
}

function handleTabDblClick(tab: ViewerTab): void {
  store.promoteTab(tab.id)
}

function handleTabKeydown(tab: ViewerTab, event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    store.activateTab(tab.id)
  }
}

function handleCloseOther(): void {
  if (activeTab.value) {
    store.closeOtherTabs(activeTab.value.id)
  }
}

function handleCollapse(): void {
  store.setPanelOpen(false)
  emit('close')
}

function handleOpenFromReview(path: string): void {
  void store.openFileLink(path, { preview: false })
}
</script>

<template>
  <section class="file-viewer-panel" :aria-label="isZh ? '文件与变更查看器' : 'File and diff viewer'">
    <header v-if="store.tabs.length > 0 || props.showCollapse" class="fv-header">
      <div class="fv-tabs" role="tablist">
        <div
          v-for="tab in store.tabs"
          :key="tab.id"
          role="tab"
          tabindex="0"
          class="fv-tab"
          :class="{
            'is-active': tab.id === store.activeTabId,
            'is-preview': tab.preview,
            'is-missing': isTabNotFound(tab),
          }"
          :aria-selected="tab.id === store.activeTabId"
          :title="tab.path || tabLabel(tab)"
          @click="handleTabClick(tab)"
          @dblclick="handleTabDblClick(tab)"
          @auxclick.middle.prevent="store.closeTab(tab.id)"
          @keydown="handleTabKeydown(tab, $event)"
        >
          <MsIcon :name="tabIcon(tab)" size="xxs" class="fv-tab-icon" />
          <span class="fv-tab-title">{{ tabLabel(tab) }}</span>
          <span
            v-if="tab.unseen"
            class="fv-tab-unseen"
            :title="isZh ? '文件已更新' : 'Updated'"
          />
          <button
            type="button"
            class="fv-tab-close"
            :title="isZh ? '关闭标签' : 'Close tab'"
            :aria-label="isZh ? `关闭 ${tabLabel(tab)}` : `Close ${tabLabel(tab)}`"
            @click.stop="store.closeTab(tab.id)"
          >
            <MsIcon name="close" size="xxs" />
          </button>
        </div>
      </div>

      <div class="fv-header-actions">
        <slot name="header-actions" />

        <button
          v-if="store.tabCount > 1 && activeTab"
          type="button"
          class="fv-header-btn"
          :title="isZh ? '关闭其他标签' : 'Close other tabs'"
          :aria-label="isZh ? '关闭其他标签' : 'Close other tabs'"
          @click="handleCloseOther"
        >
          <MsIcon name="delete_sweep" size="xs" />
        </button>

        <button
          v-if="props.showCollapse"
          type="button"
          class="fv-header-btn"
          :title="isZh ? '收起扩展栏' : 'Collapse panel'"
          :aria-label="isZh ? '收起扩展栏' : 'Collapse panel'"
          @click="handleCollapse"
        >
          <MsIcon name="dock_to_right" size="xs" />
        </button>
      </div>
    </header>

    <div class="fv-body">
      <slot name="extra-panel">
        <DiffReviewPanel
          v-if="activeTab?.kind === 'review'"
          :diffs="store.reviewDiffs"
          :active-file="store.reviewActiveFile"
          :focus-seq="store.reviewFocusSeq"
          :narrow="props.narrow"
          @select-file="store.setReviewActiveFile"
          @open-file="handleOpenFromReview"
        />

        <FileContentStage
          v-else-if="activeTab?.kind === 'file' && activeTab.path"
          :key="activeTab.id"
          :tab-id="activeTab.id"
          :path="activeTab.path"
        />

        <div v-else class="fv-empty">
          <MsIcon name="description" size="lg" color="var(--t3)" />
          <div class="fv-empty-title">
            {{ isZh ? '未打开任何文件或变更' : 'No open files or reviews' }}
          </div>
          <div class="fv-empty-sub">
            {{
              isZh
                ? '点击对话中的文件路径、工具卡片文件名或「审查变更」即可在此查看。'
                : 'Click any file link, tool card path, or Review button in chat to open it here.'
            }}
          </div>
        </div>
      </slot>
    </div>
  </section>
</template>

<style scoped>
.file-viewer-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--read-code-bg);
  color: var(--read-fg);
  overflow: hidden;
}

.fv-header {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 4px;
  min-height: 36px;
  padding: 0 6px 0 4px;
  border-bottom: 1px solid color-mix(in srgb, var(--read-bd) 85%, transparent);
  background: var(--read-bg);
  flex-shrink: 0;
}

.fv-tabs {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-end;
  gap: 2px;
  overflow-x: auto;
  overflow-y: hidden;
  padding-top: 4px;
  scrollbar-width: none;
}

.fv-tabs::-webkit-scrollbar {
  display: none;
}

.fv-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 190px;
  height: 32px;
  padding: 0 6px 0 10px;
  border-radius: var(--r-sm) var(--r-sm) 0 0;
  border: 1px solid transparent;
  border-bottom: 0;
  background: transparent;
  color: var(--t2);
  font-size: var(--text-xs);
  cursor: pointer;
  user-select: none;
  flex-shrink: 0;
  transition: background 0.12s ease, color 0.12s ease;
}

.fv-tab:hover {
  background: color-mix(in srgb, var(--bg4) 45%, transparent);
  color: var(--t1);
}

.fv-tab.is-active {
  background: var(--read-code-bg);
  color: var(--t1);
  border-color: color-mix(in srgb, var(--read-bd) 85%, transparent);
}

.fv-tab.is-preview .fv-tab-title {
  font-style: italic;
}

.fv-tab.is-missing .fv-tab-title {
  text-decoration: line-through;
  color: var(--t3);
}

.fv-tab-icon {
  flex-shrink: 0;
  color: var(--t3);
}

.fv-tab.is-active .fv-tab-icon {
  color: var(--ac2);
}

.fv-tab-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.fv-tab-unseen {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--blue);
  flex-shrink: 0;
}

.fv-tab-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0.55;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.fv-tab:hover .fv-tab-close,
.fv-tab.is-active .fv-tab-close,
.fv-tab-close:focus-visible {
  opacity: 1;
}

.fv-tab-close:hover {
  background: var(--bg4);
  color: var(--t1);
}

.fv-header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.fv-header-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.fv-header-btn:hover {
  background: var(--bg4);
  color: var(--t1);
}

.fv-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.fv-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  padding: var(--sp-6);
  text-align: center;
}

.fv-empty-title {
  font-size: var(--text-base);
  font-weight: 500;
  color: var(--t1);
}

.fv-empty-sub {
  font-size: var(--text-xs);
  color: var(--t3);
  max-width: 280px;
  line-height: 1.5;
}
</style>
