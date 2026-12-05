import {
  createCSSVariablesTheme,
  registerCustomTheme,
  type FileDiffOptions,
} from '@pierre/diffs'
import type { DiffStyle } from './types'

export type ThemeScheme = 'dark' | 'light'

export const PIERRE_THEME_DARK = 'comfycarry-dark'
export const PIERRE_THEME_LIGHT = 'comfycarry-light'

// 使用自定义 CSS 变量主题同时兼容 @pierre/highlights (Zed) 与 Shiki，
// 并按 dark/light 双主题注册，切换 data-theme 时零重新分词。
const DARK_TOKEN_DEFAULTS: Record<string, string> = {
  foreground: '#e8e8f0',
  background: '#0e0e18',
  'token-comment': '#6e7681',
  'token-string': '#a5d6ff',
  'token-string-expression': '#a5d6ff',
  'token-keyword': '#ff7b72',
  'token-constant': '#79c0ff',
  'token-parameter': '#ffa657',
  'token-function': '#d2a8ff',
  'token-punctuation': '#9898b0',
  'token-link': '#7189f5',
  'token-inserted': '#4ade80',
  'token-deleted': '#f87171',
}

const LIGHT_TOKEN_DEFAULTS: Record<string, string> = {
  foreground: '#0f172a',
  background: '#f4f7fb',
  'token-comment': '#64748b',
  'token-string': '#0a3069',
  'token-string-expression': '#0a3069',
  'token-keyword': '#cf222e',
  'token-constant': '#0550ae',
  'token-parameter': '#953800',
  'token-function': '#8250df',
  'token-punctuation': '#475569',
  'token-link': '#4f46e5',
  'token-inserted': '#10b981',
  'token-deleted': '#dc2626',
}

let themesRegistered = false

export function ensurePierreThemesRegistered(): void {
  if (themesRegistered) return
  themesRegistered = true

  const darkTheme = createCSSVariablesTheme({
    name: PIERRE_THEME_DARK,
    variablePrefix: '--cc-pierre-dark-',
    variableDefaults: DARK_TOKEN_DEFAULTS,
    fontStyle: true,
  })
  const lightBase = createCSSVariablesTheme({
    name: PIERRE_THEME_LIGHT,
    variablePrefix: '--cc-pierre-light-',
    variableDefaults: LIGHT_TOKEN_DEFAULTS,
    fontStyle: true,
  })
  const lightTheme = {
    ...lightBase,
    type: 'light' as const,
    zed: lightBase.zed
      ? {
          ...lightBase.zed,
          appearance: 'light' as const,
        }
      : undefined,
  }

  registerCustomTheme(PIERRE_THEME_DARK, () => Promise.resolve(darkTheme), 'diffs')
  registerCustomTheme(PIERRE_THEME_LIGHT, () => Promise.resolve(lightTheme), 'diffs')
}

// 在任何 Worker 初始化或组件渲染前完成注册，确保主线程解析后下发给 Worker。
ensurePierreThemesRegistered()

export const PIERRE_HIGHLIGHT_OPTIONS = {
  theme: {
    dark: PIERRE_THEME_DARK,
    light: PIERRE_THEME_LIGHT,
  },
  preferredHighlighter: 'highlights',
} as const

export const PIERRE_STYLE_VARIABLES: Record<string, string | number> = {
  '--diffs-font-family': 'var(--font-mono)',
  '--diffs-font-size': '12px',
  '--diffs-line-height': '22px',
  '--diffs-tab-size': 2,
  '--diffs-header-font-family': 'var(--font-sans)',
  '--diffs-gap-block': 0,
  '--diffs-gap-style': 0,
  '--diffs-min-number-column-width': '3ch',
}

export const PIERRE_UNSAFE_CSS = `
:host {
  --diffs-bg: var(--bg-in, #0e0e18);
  --diffs-fg: var(--t1, #e8e8f0);
  --diffs-bg-separator-override: color-mix(in srgb, var(--bg2, #12121c) 82%, var(--bg-in, #0e0e18));
  --diffs-fg-number-override: var(--t3, #5a5a72);
  --diffs-fg-number-addition-override: var(--green, #4ade80);
  --diffs-fg-number-deletion-override: var(--red, #f87171);
  --diffs-bg-addition-emphasis-override: color-mix(in srgb, var(--green, #4ade80) 28%, transparent);
  --diffs-bg-deletion-emphasis-override: color-mix(in srgb, var(--red, #f87171) 28%, transparent);
  text-wrap-style: auto;
}

:host([data-theme-scheme="light"]) {
  --diffs-bg-addition-emphasis-override: color-mix(in srgb, var(--green, #10b981) 22%, transparent);
  --diffs-bg-deletion-emphasis-override: color-mix(in srgb, var(--red, #dc2626) 20%, transparent);
}

[data-diff],
[data-file] {
  --diffs-bg-addition-override: color-mix(in srgb, var(--green, #4ade80) 11%, transparent);
  --diffs-bg-addition-number-override: var(--diffs-bg-addition-override);
  --diffs-bg-deletion-override: color-mix(in srgb, var(--red, #f87171) 12%, transparent);
  --diffs-bg-deletion-number-override: var(--diffs-bg-deletion-override);
  --diffs-selection-base: var(--ac, #5470ea);
  --diffs-selection-number-fg: var(--ac2, #7189f5);
  --diffs-bg-selection: color-mix(in srgb, var(--ac, #5470ea) 18%, transparent);
  --diffs-bg-selection-number: var(--diffs-bg-selection);
}

:host([data-theme-scheme="light"]) [data-diff],
:host([data-theme-scheme="light"]) [data-file] {
  --diffs-bg-addition-override: color-mix(in srgb, var(--green, #10b981) 10%, transparent);
  --diffs-bg-deletion-override: color-mix(in srgb, var(--red, #dc2626) 9%, transparent);
}

[data-background]
  :is([data-line], [data-no-newline], [data-column-number], [data-gutter-buffer]):is(
    [data-line-type="change-addition"],
    [data-line-type="change-deletion"]
  ) {
  --mix-light: 0%;
  --mix-dark: 0%;
}

[data-indicators="bars"] [data-column-number][data-line-type="change-addition"]::before {
  width: 2px;
  background-color: var(--green, #4ade80);
}

[data-indicators="bars"] [data-column-number][data-line-type="change-deletion"]::before {
  width: 2px;
  background-image: none;
  background-color: var(--red, #f87171);
}

:is([data-separator-content], [data-expand-button]) {
  color: var(--t3, #5a5a72);
}

[data-expand-button]:hover {
  color: var(--t1, #e8e8f0);
}

[data-diff-type="split"] [data-additions],
[data-diff-type="split"] [data-additions] [data-gutter],
[data-diff-type="split"] [data-deletions],
[data-diff-type="split"] [data-deletions] [data-content] {
  border-left: 0;
  border-right: 0;
}

[data-content-buffer] {
  background-image: none;
  background-color: var(--diffs-bg-context-gutter);
}

[data-diff] [data-separator],
[data-file] [data-separator] {
  height: 24px;
}

[data-diff] [data-code],
[data-file] [data-code] {
  overflow-x: auto !important;
  overflow-y: clip !important;
}
`

export function getCurrentThemeScheme(): ThemeScheme {
  if (typeof document === 'undefined') return 'dark'
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

export function applyHostThemeScheme(host: HTMLElement | undefined, scheme: ThemeScheme = getCurrentThemeScheme()): void {
  if (!host) return
  host.dataset.themeScheme = scheme
  host.dataset.colorScheme = scheme
  host.style.colorScheme = scheme
}

export function observeThemeScheme(onChange: (scheme: ThemeScheme) => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {}
  }

  let current = getCurrentThemeScheme()
  const observer = new MutationObserver(() => {
    const next = getCurrentThemeScheme()
    if (next === current) return
    current = next
    onChange(next)
  })
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  })

  return () => observer.disconnect()
}

export function createDefaultDiffOptions(opts: {
  diffStyle: DiffStyle
  themeType: ThemeScheme
  expandUnchanged?: boolean
  hunkSeparators?: 'simple' | 'line-info-basic'
  disableLineNumbers?: boolean
  overflow?: 'wrap' | 'scroll'
  large?: boolean
}): FileDiffOptions<undefined, undefined> {
  return {
    ...PIERRE_HIGHLIGHT_OPTIONS,
    themeType: opts.themeType,
    diffStyle: opts.diffStyle,
    diffIndicators: 'bars',
    disableBackground: false,
    disableFileHeader: true,
    disableLineNumbers: opts.disableLineNumbers ?? false,
    overflow: opts.overflow ?? 'wrap',
    expandUnchanged: opts.expandUnchanged ?? false,
    expansionLineCount: 20,
    hunkSeparators: opts.hunkSeparators ?? 'line-info-basic',
    lineDiffType: opts.large ? 'none' : 'word-line',
    maxLineDiffLength: opts.large ? 0 : 1000,
    tokenizeMaxLineLength: opts.large ? 1 : 1000,
    unsafeCSS: PIERRE_UNSAFE_CSS,
  }
}
