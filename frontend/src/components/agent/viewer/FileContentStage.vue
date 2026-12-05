<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AgentMarkdown from '@/components/agent/AgentMarkdown.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useToast } from '@/composables/useToast'
import { useFileViewerStore, type TabViewMode } from '@/stores/fileViewer'
import { copyTextToClipboard } from '@/utils/clipboard'
import { fmtBytes } from '@/utils/format'
import {
  buildRawFileUrl,
  getDirAndName,
  getDirectoryPath,
  getExtension,
  isPreviewToggleableKind,
  splitFrontmatter,
} from './artifactUtils'
import CodeFileStage from './CodeFileStage.vue'
import CsvTableStage from './CsvTableStage.vue'
import ImagePanZoomStage from './ImagePanZoomStage.vue'

defineOptions({ name: 'FileContentStage' })

const props = defineProps<{
  tabId: string
  path: string
}>()

const { locale } = useI18n({ useScope: 'global' })
const isZh = computed(() => String(locale.value || '').toLowerCase().startsWith('zh'))
const store = useFileViewerStore()
const { toast } = useToast()

const mdScrollRef = ref<HTMLDivElement | null>(null)
const frontmatterExpanded = ref(false)
const frontmatterShowAll = ref(false)
const decodeFailed = ref(false)
const copied = ref(false)
let copyResetTimer: ReturnType<typeof setTimeout> | undefined
let mdScrollRaf: number | undefined

const mediaInfo = ref<{
  width?: number
  height?: number
  duration?: number
  rows?: number
  columns?: number
}>({})

const entry = computed(() => store.getFileEntry(props.path))
const viewState = computed(() => store.getViewState(props.tabId, props.path))

const loadedContent = computed(() => {
  const e = entry.value
  if (!e) return null
  if (e.status === 'ready' || e.status === 'refreshing') return e.content
  return null
})

const isRefreshing = computed(() => entry.value?.status === 'refreshing')
const isInitialLoading = computed(() => !loadedContent.value && (!entry.value || entry.value.status === 'loading'))

const pathParts = computed(() => getDirAndName(props.path))
const fileDir = computed(() => getDirectoryPath(props.path))
const isTsv = computed(() => getExtension(props.path) === 'tsv')

const canToggleMode = computed(() => {
  const c = loadedContent.value
  if (!c || c.isBinary) return false
  return isPreviewToggleableKind(c.kind)
})

const effectiveMode = computed<TabViewMode>(() => {
  const c = loadedContent.value
  if (!c) return 'preview'
  if (c.isBinary) return 'preview'
  if (c.kind === 'code') return 'source'
  if (!isPreviewToggleableKind(c.kind)) return 'preview'
  return viewState.value.viewMode
})

const frontmatterSplit = computed(() => {
  const c = loadedContent.value
  if (!c || c.kind !== 'markdown' || typeof c.text !== 'string') {
    return { properties: undefined, body: '' }
  }
  return splitFrontmatter(c.text)
})

const visibleFrontmatterProps = computed(() => {
  const list = frontmatterSplit.value.properties
  if (!list) return []
  if (frontmatterShowAll.value || list.length <= 8) return list
  return list.slice(0, 6)
})

const downloadUrl = computed(() => buildRawFileUrl(props.path, { download: true }))

const metaBadges = computed<string[]>(() => {
  const items: string[] = []
  const c = loadedContent.value
  if (!c) return items
  const info = mediaInfo.value
  if (info.width && info.height) items.push(`${info.width} × ${info.height}`)
  if (info.duration && Number.isFinite(info.duration)) {
    const total = Math.round(info.duration)
    items.push(`${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`)
  }
  if (info.columns !== undefined && info.rows !== undefined) {
    items.push(isZh.value ? `${info.rows} 行 × ${info.columns} 列` : `${info.rows} rows × ${info.columns} cols`)
  }
  if (c.size >= 0) items.push(fmtBytes(c.size))
  return items
})

// 当同一 Tab 重新读取出新内容时，重置解码错误与媒体尺寸信息
watch(
  () => [props.path, loadedContent.value?.mtime],
  () => {
    decodeFailed.value = false
    mediaInfo.value = {}
  },
)

watch(
  () => props.path,
  (path) => {
    frontmatterExpanded.value = false
    frontmatterShowAll.value = false
    void store.loadFile(path, { force: false, silent: false })
  },
  { immediate: true },
)

function setMode(mode: TabViewMode): void {
  store.setViewMode(props.tabId, mode)
}

function handleRefresh(): void {
  decodeFailed.value = false
  void store.loadFile(props.path, { force: true, silent: false })
}

async function handleCopyAll(): Promise<void> {
  const text = loadedContent.value?.text
  if (typeof text !== 'string') return
  const ok = await copyTextToClipboard(text)
  if (!ok) {
    toast(isZh.value ? '复制失败' : 'Copy failed', 'error')
    return
  }
  copied.value = true
  if (copyResetTimer !== undefined) clearTimeout(copyResetTimer)
  copyResetTimer = setTimeout(() => {
    copied.value = false
    copyResetTimer = undefined
  }, 1500)
}

function handleMarkdownScroll(): void {
  if (mdScrollRaf !== undefined) return
  mdScrollRaf = requestAnimationFrame(() => {
    mdScrollRaf = undefined
    if (mdScrollRef.value) {
      store.setScrollPosition(props.tabId, mdScrollRef.value.scrollTop, mdScrollRef.value.scrollLeft)
    }
  })
}

function handleVideoMeta(event: Event): void {
  const el = event.currentTarget as HTMLVideoElement | null
  if (!el) return
  mediaInfo.value = {
    width: el.videoWidth || undefined,
    height: el.videoHeight || undefined,
    duration: Number.isFinite(el.duration) ? el.duration : undefined,
  }
}

function handleAudioMeta(event: Event): void {
  const el = event.currentTarget as HTMLAudioElement | null
  if (!el) return
  mediaInfo.value = {
    duration: Number.isFinite(el.duration) ? el.duration : undefined,
  }
}

onMounted(async () => {
  await nextTick()
  if (mdScrollRef.value && viewState.value.scrollTop > 0) {
    mdScrollRef.value.scrollTop = viewState.value.scrollTop
  }
})

onBeforeUnmount(() => {
  if (copyResetTimer !== undefined) {
    clearTimeout(copyResetTimer)
    copyResetTimer = undefined
  }
  if (mdScrollRaf !== undefined) {
    cancelAnimationFrame(mdScrollRaf)
    mdScrollRaf = undefined
  }
})
</script>

<template>
  <div class="file-content-stage">
    <!-- 顶部文件信息与操作栏 -->
    <div class="file-stage-toolbar">
      <div class="file-stage-path" :title="props.path">
        <span v-if="pathParts.dir" class="file-stage-dir">{{ pathParts.dir }}</span>
        <span class="file-stage-name">{{ pathParts.name }}</span>
        <span v-for="badge in metaBadges" :key="badge" class="file-stage-meta">{{ badge }}</span>
      </div>

      <div class="file-stage-actions">
        <div
          v-if="canToggleMode"
          class="file-mode-seg"
          role="group"
          :aria-label="isZh ? '视图模式' : 'View mode'"
        >
          <button
            type="button"
            class="file-mode-btn"
            :class="{ 'is-active': effectiveMode === 'preview' }"
            @click="setMode('preview')"
          >
            {{ isZh ? '预览' : 'Preview' }}
          </button>
          <button
            type="button"
            class="file-mode-btn"
            :class="{ 'is-active': effectiveMode === 'source' }"
            @click="setMode('source')"
          >
            {{ isZh ? '源码' : 'Source' }}
          </button>
        </div>

        <button
          type="button"
          class="file-action-btn"
          :class="{ 'is-spinning': isRefreshing }"
          :title="isZh ? '刷新文件内容' : 'Refresh'"
          :aria-label="isZh ? '刷新文件内容' : 'Refresh'"
          @click="handleRefresh"
        >
          <MsIcon name="refresh" size="xs" />
        </button>

        <button
          v-if="loadedContent && !loadedContent.isBinary && typeof loadedContent.text === 'string'"
          type="button"
          class="file-action-btn"
          :title="copied ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制全文' : 'Copy content')"
          :aria-label="isZh ? '复制全文' : 'Copy content'"
          @click="handleCopyAll"
        >
          <MsIcon :name="copied ? 'check' : 'content_copy'" size="xs" :color="copied ? 'var(--green)' : undefined" />
        </button>

        <a
          v-if="loadedContent"
          class="file-action-btn"
          :href="downloadUrl"
          :download="pathParts.name"
          :title="isZh ? '下载文件' : 'Download'"
          :aria-label="isZh ? '下载文件' : 'Download'"
        >
          <MsIcon name="download" size="xs" />
        </a>
      </div>
    </div>

    <!-- 主内容区：refreshing 期间保留旧内容，绝不闪回骨架屏 -->
    <div v-if="isInitialLoading" class="file-stage-center" role="status">
      <MsIcon name="progress_activity" size="md" class="is-spin" color="var(--t3)" />
      <span class="file-stage-hint">{{ isZh ? '正在加载文件…' : 'Loading file…' }}</span>
    </div>

    <div v-else-if="entry?.status === 'missing'" class="file-stage-center">
      <MsIcon name="folder_off" size="lg" color="var(--t3)" />
      <div class="file-stage-card-title">{{ isZh ? '文件不存在或已被删除' : 'File not found' }}</div>
      <div class="file-stage-card-path">{{ props.path }}</div>
      <button type="button" class="file-retry-btn" @click="handleRefresh">
        <MsIcon name="refresh" size="xs" />
        <span>{{ isZh ? '重新检查' : 'Retry' }}</span>
      </button>
    </div>

    <div v-else-if="entry?.status === 'error'" class="file-stage-center">
      <MsIcon name="error_outline" size="lg" color="var(--red)" />
      <div class="file-stage-card-title">{{ isZh ? '读取文件失败' : 'Failed to load file' }}</div>
      <div class="file-stage-card-sub">{{ entry.error }}</div>
      <button type="button" class="file-retry-btn" @click="handleRefresh">
        <MsIcon name="refresh" size="xs" />
        <span>{{ isZh ? '重试' : 'Retry' }}</span>
      </button>
    </div>

    <template v-else-if="loadedContent">
      <!-- 源码视图 -->
      <CodeFileStage
        v-if="effectiveMode === 'source' && !loadedContent.isBinary"
        :path="loadedContent.path"
        :content="loadedContent.text ?? ''"
        :selected-range="viewState.selectedRange"
        :initial-scroll-top="viewState.scrollTop"
        @scroll="(top) => store.setScrollPosition(props.tabId, top)"
        @select-range="(range) => store.setSelectedRange(props.tabId, range)"
      />

      <!-- 二进制或解码失败占位卡片 -->
      <div
        v-else-if="loadedContent.kind === 'binary' || decodeFailed"
        class="file-stage-center"
      >
        <MsIcon name="inventory_2" size="lg" color="var(--t3)" />
        <div class="file-stage-card-title">{{ pathParts.name }}</div>
        <div class="file-stage-card-sub">
          {{
            decodeFailed
              ? (isZh ? '浏览器无法解码此文件内容' : 'Unable to preview this file')
              : (isZh ? `二进制文件（${fmtBytes(loadedContent.size)}），不支持文本预览` : `Binary file (${fmtBytes(loadedContent.size)})`)
          }}
        </div>
        <a class="file-retry-btn" :href="downloadUrl" :download="pathParts.name">
          <MsIcon name="download" size="xs" />
          <span>{{ isZh ? '下载文件' : 'Download' }}</span>
        </a>
      </div>

      <!-- Markdown 预览（复用 AgentMarkdown + Frontmatter 折叠 + baseDir 相对链接跳转） -->
      <div
        v-else-if="loadedContent.kind === 'markdown'"
        ref="mdScrollRef"
        class="file-md-scroll"
        data-scrollable
        @scroll="handleMarkdownScroll"
      >
        <div class="file-md-page">
          <div v-if="frontmatterSplit.properties?.length" class="file-frontmatter">
            <button
              type="button"
              class="file-frontmatter-header"
              :aria-expanded="frontmatterExpanded"
              @click="frontmatterExpanded = !frontmatterExpanded"
            >
              <MsIcon :name="frontmatterExpanded ? 'expand_less' : 'expand_more'" size="xs" />
              <span>
                {{
                  isZh
                    ? `文档属性 (${frontmatterSplit.properties.length})`
                    : `Properties (${frontmatterSplit.properties.length})`
                }}
              </span>
            </button>

            <div v-if="frontmatterExpanded" class="file-frontmatter-body">
              <dl class="file-frontmatter-dl">
                <template v-for="prop in visibleFrontmatterProps" :key="prop.key">
                  <dt>{{ prop.key }}</dt>
                  <dd :class="{ 'is-code': prop.code }">{{ prop.value }}</dd>
                </template>
              </dl>
              <button
                v-if="visibleFrontmatterProps.length < frontmatterSplit.properties.length"
                type="button"
                class="file-frontmatter-more"
                @click="frontmatterShowAll = true"
              >
                {{
                  isZh
                    ? `展开全部 ${frontmatterSplit.properties.length} 项`
                    : `Show all ${frontmatterSplit.properties.length}`
                }}
              </button>
            </div>
          </div>

          <AgentMarkdown :content="frontmatterSplit.body" :streaming="false" :base-dir="fileDir" />
        </div>
      </div>

      <!-- 图片 / SVG 预览（滚轮光标锚点缩放 + 3px 死区拖拽平移 + Fit/1:1） -->
      <ImagePanZoomStage
        v-else-if="loadedContent.kind === 'image' || loadedContent.kind === 'svg'"
        :src="loadedContent.rawUrl"
        :alt="pathParts.name"
        :is-svg="loadedContent.kind === 'svg'"
        @info="(info) => { mediaInfo = info }"
        @error="decodeFailed = true"
      />

      <!-- 视频流式播放 -->
      <div v-else-if="loadedContent.kind === 'video'" class="file-media-stage">
        <video
          class="file-media-video"
          controls
          preload="metadata"
          playsinline
          :src="loadedContent.rawUrl"
          @loadedmetadata="handleVideoMeta"
          @error="decodeFailed = true"
        />
      </div>

      <!-- 音频流式播放 -->
      <div v-else-if="loadedContent.kind === 'audio'" class="file-media-stage">
        <div class="file-audio-card">
          <div class="file-audio-icon">
            <MsIcon name="music_note" size="lg" color="var(--ac2)" />
          </div>
          <div class="file-audio-name">{{ pathParts.name }}</div>
          <audio
            class="file-audio-player"
            controls
            preload="metadata"
            :src="loadedContent.rawUrl"
            @loadedmetadata="handleAudioMeta"
            @error="decodeFailed = true"
          />
        </div>
      </div>

      <!-- PDF 直连流式预览 -->
      <iframe
        v-else-if="loadedContent.kind === 'pdf'"
        class="file-media-frame"
        :title="pathParts.name"
        :src="`${loadedContent.rawUrl}#navpanes=0&view=FitH`"
        referrerpolicy="no-referrer"
      />

      <!-- HTML 隔离沙箱预览 -->
      <iframe
        v-else-if="loadedContent.kind === 'html'"
        class="file-media-frame"
        :title="pathParts.name"
        :src="loadedContent.rawUrl"
        sandbox="allow-scripts allow-forms allow-modals"
        referrerpolicy="no-referrer"
      />

      <!-- CSV / TSV 表格预览 -->
      <CsvTableStage
        v-else-if="loadedContent.kind === 'table'"
        :text="loadedContent.text ?? ''"
        :delimiter="isTsv ? '\t' : ','"
        @info="(info) => { mediaInfo = info }"
      />

      <!-- 兜底回退源码视图 -->
      <CodeFileStage
        v-else
        :path="loadedContent.path"
        :content="loadedContent.text ?? ''"
        :selected-range="viewState.selectedRange"
        :initial-scroll-top="viewState.scrollTop"
        @scroll="(top) => store.setScrollPosition(props.tabId, top)"
        @select-range="(range) => store.setSelectedRange(props.tabId, range)"
      />
    </template>
  </div>
</template>

<style scoped>
.file-content-stage {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  height: 100%;
  background: var(--bg-in);
  color: var(--t1);
  overflow: hidden;
}

.file-stage-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: 6px 10px 6px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 70%, transparent);
  background: var(--bg2);
  flex-shrink: 0;
}

.file-stage-path {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.file-stage-dir {
  font-family: var(--font-mono);
  font-size: var(--text-xxs);
  color: var(--t3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.file-stage-name {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--t1);
  white-space: nowrap;
  flex-shrink: 0;
}

.file-stage-meta {
  font-family: var(--font-tabular);
  font-size: var(--text-xxs);
  color: var(--t3);
  white-space: nowrap;
  flex-shrink: 0;
  padding-left: 4px;
}

.file-stage-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.file-mode-seg {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--bd) 70%, transparent);
  background: var(--bg-in);
  margin-right: 4px;
}

.file-mode-btn {
  padding: 2px 8px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  font-size: var(--text-xxs);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.file-mode-btn:hover {
  color: var(--t1);
}

.file-mode-btn.is-active {
  background: var(--bg3);
  color: var(--t1);
}

.file-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t2);
  text-decoration: none;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.file-action-btn:hover {
  background: var(--bg4);
  color: var(--t1);
}

.file-action-btn.is-spinning .ms {
  animation: spin 0.9s linear infinite;
}

.file-stage-center {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: var(--sp-6);
  text-align: center;
}

.file-stage-center .is-spin {
  animation: spin 1s linear infinite;
}

.file-stage-hint {
  font-size: var(--text-xs);
  color: var(--t3);
}

.file-stage-card-title {
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--t1);
  max-width: 100%;
  word-break: break-word;
}

.file-stage-card-path {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--t3);
  max-width: 100%;
  word-break: break-all;
}

.file-stage-card-sub {
  font-size: var(--text-xs);
  color: var(--t2);
  max-width: 340px;
}

.file-retry-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: var(--r-sm);
  border: 1px solid var(--bd);
  background: var(--bg3);
  color: var(--t1);
  font-size: var(--text-xs);
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.file-retry-btn:hover {
  background: var(--bg4);
  border-color: var(--ac);
}

.file-md-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.file-md-page {
  max-width: 820px;
  margin: 0 auto;
  padding: 18px 22px 40px;
}

.file-frontmatter {
  margin-bottom: var(--sp-4);
  border: 1px solid color-mix(in srgb, var(--bd) 75%, transparent);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg2) 70%, transparent);
  overflow: hidden;
}

.file-frontmatter-header {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 0;
  background: transparent;
  color: var(--t2);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  text-align: left;
}

.file-frontmatter-header:hover {
  background: color-mix(in srgb, var(--bg4) 40%, transparent);
  color: var(--t1);
}

.file-frontmatter-body {
  padding: 8px 12px 10px;
  border-top: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.file-frontmatter-dl {
  display: grid;
  grid-template-columns: minmax(80px, auto) 1fr;
  gap: 4px 12px;
  margin: 0;
  font-size: var(--text-xs);
}

.file-frontmatter-dl dt {
  color: var(--t3);
  font-family: var(--font-mono);
  word-break: break-word;
}

.file-frontmatter-dl dd {
  margin: 0;
  color: var(--t1);
  word-break: break-word;
  white-space: pre-wrap;
}

.file-frontmatter-dl dd.is-code {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--t2);
}

.file-frontmatter-more {
  margin-top: 8px;
  padding: 2px 8px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--ac2);
  font-size: var(--text-xs);
  cursor: pointer;
}

.file-frontmatter-more:hover {
  text-decoration: underline;
}

.file-media-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-5);
  overflow: auto;
  background: var(--bg-in);
}

.file-media-video {
  max-width: 100%;
  max-height: 100%;
  border-radius: var(--r-md);
  background: #000;
}

.file-audio-card {
  width: 100%;
  max-width: 440px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-4);
  padding: var(--sp-6);
  border-radius: var(--r-lg);
  border: 1px solid color-mix(in srgb, var(--bd) 75%, transparent);
  background: var(--bg2);
}

.file-audio-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--ac) 14%, transparent);
}

.file-audio-name {
  font-size: var(--text-base);
  font-weight: 500;
  color: var(--t1);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-audio-player {
  width: 100%;
}

.file-media-frame {
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
  border: 0;
  background: #ffffff;
}
</style>
