import type { CodeExtension, CodeHighlightInput, CodeHighlightResult } from '@stream-markdown/core'
import {
  createHighlighterCore,
  getTokenStyleObject,
  type HighlighterCore,
  type LanguageInput,
} from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

type LanguageLoader = () => Promise<{ default: LanguageInput }>

// 仅打包面板与运维/AI 场景常见语言并按需懒加载，避免把全量 200+ 语法与 WASM 打进发布包
const LANG_LOADERS: Record<string, LanguageLoader> = {
  bash: () => import('shiki/langs/bash.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  log: () => import('shiki/langs/log.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  nginx: () => import('shiki/langs/nginx.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
}

const LANG_ALIASES: Record<string, string> = {
  sh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  zsh: 'bash',
  console: 'bash',
  py: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  yml: 'yaml',
  dockerfile: 'docker',
  md: 'markdown',
  ps1: 'powershell',
  pwsh: 'powershell',
  conf: 'ini',
  cfg: 'ini',
  env: 'ini',
  properties: 'ini',
  'c++': 'cpp',
  cxx: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  h: 'c',
  rs: 'rust',
  golang: 'go',
  patch: 'diff',
  svg: 'xml',
  htm: 'html',
  json5: 'jsonc',
}

const DUAL_THEMES = {
  light: 'github-light',
  dark: 'github-dark',
} as const

let sharedHighlighter: HighlighterCore | null = null
let initPromise: Promise<HighlighterCore> | null = null
const loadingLangs = new Map<string, Promise<void>>()

function resolveLang(raw: string | undefined): string {
  const normalized = (raw ?? '').trim().toLowerCase()
  if (!normalized || normalized === 'plaintext' || normalized === 'text' || normalized === 'txt') {
    return 'plaintext'
  }
  const mapped = LANG_ALIASES[normalized] ?? normalized
  return mapped in LANG_LOADERS ? mapped : 'plaintext'
}

async function getHighlighter(): Promise<HighlighterCore> {
  if (sharedHighlighter) return sharedHighlighter
  if (!initPromise) {
    initPromise = (async () => {
      const [lightTheme, darkTheme] = await Promise.all([
        import('shiki/themes/github-light.mjs'),
        import('shiki/themes/github-dark.mjs'),
      ])
      const instance = await createHighlighterCore({
        themes: [lightTheme.default, darkTheme.default],
        langs: [],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      })
      sharedHighlighter = instance
      return instance
    })().finally(() => {
      initPromise = null
    })
  }
  return initPromise
}

async function ensureLanguageLoaded(highlighter: HighlighterCore, lang: string): Promise<string> {
  if (lang === 'plaintext') return 'plaintext'
  if (highlighter.getLoadedLanguages().includes(lang)) return lang
  const loader = LANG_LOADERS[lang]
  if (!loader) return 'plaintext'

  let pending = loadingLangs.get(lang)
  if (!pending) {
    pending = (async () => {
      const mod = await loader()
      if (!highlighter.getLoadedLanguages().includes(lang)) {
        await highlighter.loadLanguage(mod.default)
      }
    })().finally(() => {
      loadingLangs.delete(lang)
    })
    loadingLangs.set(lang, pending)
  }
  try {
    await pending
    return lang
  } catch {
    return 'plaintext'
  }
}

export function createLeanCodeExtension(): CodeExtension {
  return {
    async preload() {
      await getHighlighter()
    },
    dispose() {
      // 单例 highlighter 供所有聊天消息复用，不随单次弹窗关闭销毁
    },
    async highlight(input: CodeHighlightInput): Promise<CodeHighlightResult> {
      const highlighter = await getHighlighter()
      const lang = await ensureLanguageLoaded(highlighter, resolveLang(input.language))
      const result = highlighter.codeToTokens(input.code, {
        lang,
        themes: DUAL_THEMES,
      })
      return {
        bg: result.bg,
        fg: result.fg,
        themeName: result.themeName,
        tokens: result.tokens.map((line) =>
          line.map((token) => ({
            content: token.content,
            htmlStyle: token.htmlStyle ?? getTokenStyleObject(token),
          })),
        ),
      }
    },
    async getTheme(isDark: boolean) {
      const highlighter = await getHighlighter()
      const theme = highlighter.getTheme(isDark ? DUAL_THEMES.dark : DUAL_THEMES.light)
      return Object.fromEntries(Object.entries(theme))
    },
  }
}
