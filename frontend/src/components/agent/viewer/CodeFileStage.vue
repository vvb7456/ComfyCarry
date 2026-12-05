<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { LineRange } from '@/components/agent/diff/types'
import { useTheme } from '@/composables/useTheme'
import { createLeanCodeExtension } from '@/utils/shikiCodeExtension'
import { detectCodeLanguage } from './artifactUtils'

defineOptions({ name: 'CodeFileStage' })

const MAX_HIGHLIGHT_BYTES = 400_000
const MAX_HIGHLIGHT_LINE_LEN = 1000
const sharedHighlighter = createLeanCodeExtension()

interface HighlightToken {
  content: string
  htmlStyle?: Record<string, string>
}

const props = withDefaults(defineProps<{
  path: string
  content: string
  selectedRange?: LineRange | null
  initialScrollTop?: number
}>(), {
  selectedRange: null,
  initialScrollTop: 0,
})

const emit = defineEmits<{
  scroll: [scrollTop: number]
  selectRange: [range: LineRange | null]
}>()

const { isDark } = useTheme()
const scrollRef = ref<HTMLDivElement | null>(null)
const highlightedLines = ref<HighlightToken[][] | null>(null)
let highlightSeq = 0
let scrollRaf: number | undefined
let anchorLine: number | null = null

const rawLines = computed(() => {
  if (!props.content) return ['']
  const parts = props.content.split('\n')
  if (parts.length > 1 && parts[parts.length - 1] === '') {
    parts.pop()
  }
  return parts
})

const language = computed(() => detectCodeLanguage(props.path))

const shouldSkipHighlight = computed(() => {
  if (props.content.length > MAX_HIGHLIGHT_BYTES) return true
  if (language.value === 'plaintext') return true
  return rawLines.value.some((l) => l.length > MAX_HIGHLIGHT_LINE_LEN)
})

async function runHighlight(): Promise<void> {
  highlightSeq += 1
  const seq = highlightSeq

  if (shouldSkipHighlight.value) {
    highlightedLines.value = null
    return
  }

  try {
    const res = await sharedHighlighter.highlight({
      code: props.content,
      language: language.value,
      isDark: isDark.value,
    })
    if (seq !== highlightSeq) return
    const tokens = res.tokens.map((line) =>
      line.map((t) => ({
        content: t.content,
        htmlStyle: typeof t.htmlStyle === 'object' && t.htmlStyle !== null
          ? (t.htmlStyle as Record<string, string>)
          : undefined,
      })),
    )
    // 移除末尾空行以与 rawLines 对齐
    if (tokens.length > rawLines.value.length && tokens.length > 1) {
      tokens.pop()
    }
    highlightedLines.value = tokens
  } catch {
    if (seq === highlightSeq) highlightedLines.value = null
  }
}

function isLineSelected(lineNo: number): boolean {
  const range = props.selectedRange
  if (!range) return false
  const start = Math.min(range.start, range.end)
  const end = Math.max(range.start, range.end)
  return lineNo >= start && lineNo <= end
}

function handleLineNumberClick(lineNo: number, event: MouseEvent): void {
  if (event.shiftKey && anchorLine !== null) {
    emit('selectRange', {
      start: Math.min(anchorLine, lineNo),
      end: Math.max(anchorLine, lineNo),
    })
    return
  }
  anchorLine = lineNo
  emit('selectRange', { start: lineNo, end: lineNo })
}

function scrollToSelectedRange(): void {
  const range = props.selectedRange
  const scroller = scrollRef.value
  if (!range || !scroller) return
  const targetLine = Math.min(range.start, range.end)
  const row = scroller.querySelector<HTMLElement>(`[data-code-line="${targetLine}"]`)
  if (!row) return
  const scrollerRect = scroller.getBoundingClientRect()
  const rowRect = row.getBoundingClientRect()
  const nextTop =
    scroller.scrollTop +
    (rowRect.top - scrollerRect.top) -
    scroller.clientHeight / 2 +
    rowRect.height / 2
  scroller.scrollTop = Math.max(0, nextTop)
}

function handleScroll(): void {
  if (scrollRaf !== undefined) return
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = undefined
    if (scrollRef.value) emit('scroll', scrollRef.value.scrollTop)
  })
}

watch(
  [() => props.content, language],
  () => {
    void runHighlight()
  },
  { immediate: true },
)

watch(
  () => props.selectedRange,
  async (range) => {
    if (!range) return
    await nextTick()
    scrollToSelectedRange()
  },
)

onMounted(async () => {
  await nextTick()
  if (props.selectedRange) {
    scrollToSelectedRange()
  } else if (scrollRef.value && props.initialScrollTop > 0) {
    scrollRef.value.scrollTop = props.initialScrollTop
  }
})

onBeforeUnmount(() => {
  highlightSeq += 1
  if (scrollRaf !== undefined) {
    cancelAnimationFrame(scrollRaf)
    scrollRaf = undefined
  }
})
</script>

<template>
  <div
    ref="scrollRef"
    class="code-stage"
    data-scrollable
    @scroll="handleScroll"
  >
    <div class="code-table" role="region" :aria-label="props.path">
      <div
        v-for="(lineText, idx) in rawLines"
        :key="idx"
        class="code-row"
        :class="{ 'is-selected': isLineSelected(idx + 1) }"
        :data-code-line="idx + 1"
      >
        <button
          type="button"
          class="code-gutter"
          @click="handleLineNumberClick(idx + 1, $event)"
        >{{ idx + 1 }}</button>
        <span class="code-line">
          <template v-if="highlightedLines && highlightedLines[idx]">
            <span
              v-for="(tok, tIdx) in highlightedLines[idx]"
              :key="tIdx"
              class="code-token"
              :style="tok.htmlStyle"
            >{{ tok.content }}</span>
          </template>
          <template v-else>{{ lineText }}</template>
          <span v-if="!lineText" class="code-empty-pad">&nbsp;</span>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.code-stage {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--bg-in);
  color: var(--t1);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.65;
}

.code-table {
  display: table;
  min-width: 100%;
  padding: 8px 0 24px;
}

.code-row {
  display: table-row;
}

.code-row:hover {
  background: color-mix(in srgb, var(--bg4) 30%, transparent);
}

.code-row.is-selected {
  background: color-mix(in srgb, var(--ac) 16%, transparent);
}

.code-gutter {
  display: table-cell;
  width: 1%;
  min-width: 46px;
  padding: 0 12px 0 10px;
  border: 0;
  border-left: 2px solid transparent;
  background: transparent;
  color: var(--t3);
  font-family: var(--font-tabular);
  font-size: 11px;
  text-align: right;
  vertical-align: top;
  user-select: none;
  cursor: pointer;
}

.code-gutter:hover {
  color: var(--t1);
}

.code-row.is-selected .code-gutter {
  border-left-color: var(--ac);
  color: var(--ac2);
  font-weight: 600;
}

.code-line {
  display: table-cell;
  padding: 0 14px 0 8px;
  white-space: pre;
  tab-size: 2;
  user-select: text;
}

.code-empty-pad {
  display: inline-block;
  width: 0;
}

/* Shiki dual-theme 输出内联 color(亮色) 与 --shiki-dark(暗色)，深色主题下切到 --shiki-dark 零重算。 */
:global(:root:not([data-theme='light'])) .code-token {
  color: var(--shiki-dark, inherit) !important;
}
</style>
