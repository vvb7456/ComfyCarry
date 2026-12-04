<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Markdown,
  type CodeOptions,
  type ControlsConfig,
  type HardenOptions,
  type LinkOptions,
  type UIComponents,
} from 'vue-stream-markdown'
import 'vue-stream-markdown/index.css'
import AgentMarkdownModal from './AgentMarkdownModal.vue'

defineOptions({ name: 'AgentMarkdown' })

const props = withDefaults(defineProps<{
  content: string
  streaming?: boolean
}>(), {
  streaming: false,
})

const { locale } = useI18n({ useScope: 'global' })

const markdownLocale = computed<'zh-CN' | 'en-US'>(() =>
  String(locale.value || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US',
)

const hardenOptions: HardenOptions = {
  allowedLinkPrefixes: ['*'],
  allowedImagePrefixes: ['*'],
  allowedProtocols: ['http:', 'https:', 'mailto:'],
  allowDataImages: true,
  defaultOrigin: typeof window !== 'undefined' ? window.location.origin : '',
}

const linkOptions: LinkOptions = {
  favicon: false,
  safetyCheck: false,
}

const codeOptions: CodeOptions = {
  variant: 'classic',
  stickyHeader: false,
  languageIcon: true,
  languageName: true,
  lineNumbers: false,
}

const controls: ControlsConfig = {
  code: {
    copy: true,
    collapse: true,
    fullscreen: true,
    download: false,
  },
  table: {
    copy: true,
    fullscreen: true,
    download: false,
  },
  image: {
    preview: true,
    download: true,
    carousel: true,
    flip: false,
    rotate: false,
  },
}

const uiComponents: Partial<UIComponents> = {
  Modal: AgentMarkdownModal,
}
</script>

<template>
  <div class="agent-markdown">
    <Markdown
      :content="props.content"
      :mode="props.streaming ? 'streaming' : 'static'"
      :locale="markdownLocale"
      :harden-options="hardenOptions"
      :link-options="linkOptions"
      :code-options="codeOptions"
      :controls="controls"
      :ui-components="uiComponents"
      :previewers="false"
      :enable-animate="false"
    />
  </div>
</template>

<style>
/* 将 vue-stream-markdown 的主题变量映射到 ComfyCarry 暗/亮色体系；
   不使用 scoped，确保 teleport 到 body 的浮层（Tooltip、下拉菜单、图片缩放）保持同一套配色。 */
.stream-markdown.dark {
  --background: var(--bg-in, #0e0e18);
  --foreground: var(--t1, #e8e8f0);
  --card: var(--bg2, #12121c);
  --card-foreground: var(--t1, #e8e8f0);
  --popover: var(--bg3, #1a1a28);
  --popover-foreground: var(--t1, #e8e8f0);
  --primary: var(--ac2, #7189f5);
  --primary-foreground: var(--t-inv, #ffffff);
  --secondary: var(--bg3, #1a1a28);
  --secondary-foreground: var(--t1, #e8e8f0);
  --muted: color-mix(in srgb, var(--bd, #2a2a3e) 42%, var(--bg3, #1a1a28));
  --muted-foreground: var(--t2, #9898b0);
  --accent: var(--bg4, #222236);
  --accent-foreground: var(--t1, #e8e8f0);
  --destructive: var(--red, #f87171);
  --border: color-mix(in srgb, var(--bd, #2a2a3e) 72%, transparent);
  --input: var(--bd, #2a2a3e);
  --ring: var(--ac, #5470ea);
  --font-mono: 'IBM Plex Mono', ui-monospace, 'Cascadia Code', 'Segoe UI Mono', Menlo, Consolas, monospace;
  --md-table-hdr-bg: color-mix(in srgb, var(--bg3, #1a1a28) 65%, var(--bg-in, #0e0e18));
  --md-table-row-hover: color-mix(in srgb, var(--bg4, #222236) 45%, transparent);
}

.stream-markdown.light {
  --background: var(--bg-in, #f4f7fb);
  --foreground: var(--t1, #0f172a);
  --card: var(--bg3, #ffffff);
  --card-foreground: var(--t1, #0f172a);
  --popover: var(--bg3, #ffffff);
  --popover-foreground: var(--t1, #0f172a);
  --primary: var(--ac, #4f46e5);
  --primary-foreground: var(--t-inv, #ffffff);
  --secondary: var(--bg2, #e1e7ef);
  --secondary-foreground: var(--t1, #0f172a);
  --muted: var(--bg2, #e1e7ef);
  --muted-foreground: var(--t2, #475569);
  --accent: var(--bg, #ebf0f5);
  --accent-foreground: var(--t1, #0f172a);
  --destructive: var(--red, #dc2626);
  --border: color-mix(in srgb, var(--bd, #cbd5e1) 82%, transparent);
  --input: var(--bd, #cbd5e1);
  --ring: var(--ac, #4f46e5);
  --font-mono: 'IBM Plex Mono', ui-monospace, 'Cascadia Code', 'Segoe UI Mono', Menlo, Consolas, monospace;
  --md-table-hdr-bg: color-mix(in srgb, var(--bg2, #e1e7ef) 55%, var(--bg-in, #f4f7fb));
  --md-table-row-hover: color-mix(in srgb, var(--bg, #ebf0f5) 65%, transparent);
}

/* 聊天气泡与窗口内最大化视图共用：所有字号层级均随 --agent-font-size 等比缩放 */
.agent-markdown .stream-markdown {
  --text-xs-fontSize: calc(var(--agent-font-size, var(--text-base)) * 0.82);
  --text-xs-lineHeight: 1.4;
  --text-sm-fontSize: calc(var(--agent-font-size, var(--text-base)) * 0.9);
  --text-sm-lineHeight: 1.5;
  --text-base-fontSize: var(--agent-font-size, var(--text-base));
  --text-base-lineHeight: 1.65;
  --text-lg-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.06);
  --text-lg-lineHeight: 1.45;
  --text-xl-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.14);
  --text-xl-lineHeight: 1.4;
  --text-2xl-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.24);
  --text-2xl-lineHeight: 1.35;
  --text-3xl-fontSize: calc(var(--agent-font-size, var(--text-base)) * 1.34);
  --text-3xl-lineHeight: 1.3;

  font-size: var(--agent-font-size, var(--text-base));
  line-height: 1.65;
  white-space: normal;
}

.agent-markdown .stream-markdown p {
  margin-block: 0.55em;
}

.agent-markdown .stream-markdown h1,
.agent-markdown .stream-markdown h2,
.agent-markdown .stream-markdown h3,
.agent-markdown .stream-markdown h4,
.agent-markdown .stream-markdown h5,
.agent-markdown .stream-markdown h6 {
  margin-top: 1em;
  margin-bottom: 0.45em;
}

.agent-markdown .stream-markdown blockquote {
  margin-block: 0.65em;
  font-style: normal;
  border-left-width: 2px;
}

.agent-markdown .stream-markdown hr {
  margin-block: 0.9em;
}

.agent-markdown .stream-markdown ul,
.agent-markdown .stream-markdown ol {
  margin-block: 0.45em;
  line-height: 1.65;
}

.agent-markdown .stream-markdown li {
  padding-block: 0.12em;
}

.agent-markdown .stream-markdown ul li::marker,
.agent-markdown .stream-markdown [data-stream-markdown="list-marker"] {
  color: var(--muted-foreground);
}

/* GFM 任务列表去掉多余的圆点前缀，并对齐主题勾选色 */
.agent-markdown .stream-markdown ul:has(> li > input[type="checkbox"]),
.agent-markdown .stream-markdown ul:has(> li > p > input[type="checkbox"]) {
  list-style: none;
  padding-left: 2px;
}

.agent-markdown .stream-markdown li input[type="checkbox"] {
  accent-color: var(--ac);
}

/* 行内代码按当前所在元素（正文/标题/表格）比例缩放，避免标题里的行内代码显得过小 */
.agent-markdown .stream-markdown :not(pre) > code {
  font-size: 0.88em;
  padding: 1px 5px;
  border-radius: var(--r-xs);
}

/* 工具按钮更紧凑，适配聊天窄栏 */
.agent-markdown .stream-markdown [data-stream-markdown="button"] {
  padding: 4px 5px;
  border-radius: var(--r-xs);
}

/* ── 代码块 ───────────────────────────────────────────────── */
.agent-markdown .stream-markdown [data-stream-markdown="code-block"] {
  margin-block: 0.7em;
  border-radius: var(--r-md);
}

.agent-markdown .stream-markdown [data-stream-markdown="code-block-header"] {
  padding: 4px 8px 4px 12px;
  background-color: var(--md-table-hdr-bg);
}

.agent-markdown .stream-markdown pre[data-stream-markdown="code"] {
  padding: 10px 12px;
  white-space: pre;
  color: var(--foreground) !important;
  line-height: 1.55;
}

.agent-markdown .stream-markdown [data-stream-markdown="code-line"] {
  min-height: 1.45em;
}

/* 代码高亮由 Shiki 着色，背景统一使用面板代码底色而非 Shiki 主题自带白/黑底 */
.stream-markdown .shiki,
.stream-markdown.dark .shiki {
  background-color: transparent !important;
}

.stream-markdown .shiki span,
.stream-markdown.dark .shiki span {
  background-color: transparent !important;
}

/* ── 表格 ─────────────────────────────────────────────────── */
.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"] {
  margin-block: 0.7em;
  gap: 4px;
}

/* 表格操作栏（复制 / 最大化）放在表格下方右对齐，平时柔和、悬停高亮 */
.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"] > [data-stream-markdown="table-controls"] {
  order: 2;
  opacity: 0.72;
  transition: opacity 0.14s ease;
}

.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"]:hover > [data-stream-markdown="table-controls"],
.agent-markdown .stream-markdown [data-stream-markdown="table-wrapper"]:focus-within > [data-stream-markdown="table-controls"] {
  opacity: 1;
}

/* 圆角和外边框落在横向滚动容器上，避免 border-collapse 导致圆角失效 */
.agent-markdown .stream-markdown [data-stream-markdown="table-inner-wrapper"] {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--card);
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] {
  border: 0;
  border-radius: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] thead {
  background-color: var(--md-table-hdr-bg);
}

/* 修复库默认给 tbody 加上 font-semibold + bg-muted/40 导致正文全部加粗发灰的问题 */
.agent-markdown .stream-markdown [data-stream-markdown="table"] tbody {
  font-weight: 400;
  background-color: transparent;
  border-top: 0;
  border-bottom: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th,
.agent-markdown .stream-markdown [data-stream-markdown="table"] td {
  padding: 6px 10px;
  vertical-align: top;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th {
  font-weight: 600;
  color: var(--t2);
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] tbody tr:last-child {
  border-bottom: 0;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] tbody tr:hover {
  background-color: var(--md-table-row-hover);
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th[align="center"],
.agent-markdown .stream-markdown [data-stream-markdown="table"] td[align="center"] {
  text-align: center;
}

.agent-markdown .stream-markdown [data-stream-markdown="table"] th[align="right"],
.agent-markdown .stream-markdown [data-stream-markdown="table"] td[align="right"] {
  text-align: right;
}

/* 最大化视图里的表格同样保留外框与圆角 */
.agent-markdown .stream-markdown [data-stream-markdown="table-fullscreen"] {
  padding: 12px;
}

.agent-markdown .stream-markdown [data-stream-markdown="table-fullscreen"] [data-stream-markdown="table"] {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--card);
}

/* ── 图片 ─────────────────────────────────────────────────── */
.agent-markdown .stream-markdown [data-stream-markdown="image-figure"] img {
  max-height: 300px;
  object-fit: contain;
  border-radius: var(--r-md);
  border: 1px solid var(--border);
}

/* ── 浮层 Tooltip 与下拉菜单（teleport 到 body，直接按 data 属性修饰） ── */
.stream-markdown[data-stream-markdown="tooltip"] {
  box-shadow: var(--sh);
  border-radius: var(--r-sm);
}

.stream-markdown [data-stream-markdown="tooltip-overlay"] {
  font-family: var(--font-sans);
  font-size: var(--text-xs);
  line-height: 1.35;
  padding: 4px 8px;
}

.stream-markdown [data-stream-markdown="dropdown-overlay"] [data-stream-markdown="button"] {
  font-family: var(--font-sans);
  font-size: var(--text-xs) !important;
  line-height: 1.4 !important;
  padding: 5px 8px;
  min-width: 108px !important;
  color: var(--popover-foreground);
}
</style>
