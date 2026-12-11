import type { AgentToolCall, AgentToolCategory } from '@/types/agent'

export type ToolSemanticMode = 'explore' | 'edit' | 'run' | 'ui' | 'tool'

export interface ToolRegistryDescriptor {
  readonly canonicalName: string
  readonly mode: ToolSemanticMode
  readonly category: AgentToolCategory
  readonly readonly: boolean
  readonly isFileEdit: boolean
  readonly isFileRead: boolean
  readonly isUiTakeover: boolean
  readonly labelKeys: readonly string[]
}

const TOOL_NAME_ALIASES: Readonly<Record<string, string>> = {
  shell: 'bash',
  execute: 'bash',
  exec: 'bash',
  glob: 'find',
  ls: 'list',
  apply_patch: 'patch',
  task: 'subagent',
  download_query: 'download_tasks',
}

const BASH_CATEGORY_TOOLS = new Set([
  'bash',
  'read',
  'edit',
  'write',
  'patch',
  'grep',
  'find',
  'list',
])

const FILE_EDIT_TOOLS = new Set(['edit', 'write', 'patch'])

const UI_TAKEOVER_TOOLS = new Set([
  'ui_navigate',
  'ui_generate_set_params',
  'ui_generate_submit',
  'ui_generate_interrupt',
])

const ALWAYS_READONLY_TOOLS = new Set([
  'read',
  'find',
  'list',
  'grep',
  'webfetch',
  'websearch',
  'read_skill',
  'gen_get_options',
  'gen_get_runs',
  'view_media',
  'prompt_library',
  'model_search',
  'model_get_remote',
  'sys_inspect',
  'sys_logs',
  'ui_get_context',
])

const SEARCH_TOOLS = new Set(['find', 'list', 'grep', 'model_search', 'prompt_library', 'websearch'])

const ACTION_READONLY_RULES: Readonly<Record<string, ReadonlySet<string>>> = {
  model_local: new Set(['', 'list', 'get', 'detail', 'inspect', 'search']),
  model_favorites: new Set(['', 'list', 'get']),
  wildcard: new Set(['', 'list', 'read', 'get']),
  download_tasks: new Set(['', 'snapshot', 'check', 'list', 'get', 'status']),
  sys_plugins: new Set(['', 'list', 'search', 'get', 'status']),
  bg_task: new Set(['', 'list', 'get', 'status']),
  gen_media: new Set(['', 'list', 'read_metadata', 'get']),
}

const TOOL_LABEL_KEYS: Readonly<Record<string, readonly string[]>> = {
  read: ['path', 'file_path', 'filepath', 'file'],
  edit: ['path', 'file_path', 'filepath', 'file'],
  write: ['path', 'file_path', 'filepath', 'file'],
  patch: ['path', 'file_path', 'filepath', 'file'],
  grep: ['pattern', 'query', 'path', 'include'],
  find: ['pattern', 'path', 'dir', 'directory'],
  list: ['path', 'dir', 'directory'],
  bash: ['command', 'cmd'],
  read_skill: ['name'],
  ui_navigate: ['route', 'tab'],
  ui_generate_set_params: ['model_type', 'task'],
  ui_generate_submit: ['mode'],
  ui_generate_interrupt: ['target'],
  model_search: ['q', 'query', 'source', 'base_model'],
  model_get_remote: ['model_id', 'sha256'],
  model_local: ['search', 'local_model_id', 'category'],
  model_favorites: ['name', 'fav_key', 'model_id'],
  download_tasks: ['filename', 'path', 'download_id'],
  download_submit: ['filename', 'target_path', 'model_id', 'url'],
  sys_inspect: ['ops_sections', 'sections'],
  sys_logs: ['service', 'query'],
  sys_comfy_control: [],
  sys_plugins: ['plugin_id', 'git_url', 'q', 'status_filter'],
  bg_task: ['task_id'],
  gen_get_options: ['model_type'],
  gen_get_runs: ['prompt_id', 'scope'],
  view_media: ['filename', 'source', 'timestamp', 'frames'],
  gen_media: ['source', 'filename', 'paths', 'subfolder', 'q'],
  gen_interrogate_image: ['filename', 'input_name'],
  gen_preprocess_image: ['type', 'preprocessor', 'filename', 'input_name'],
  prompt_library: ['q', 'query', 'texts', 'parent'],
  wildcard: ['name', 'new_name'],
  ask_user: ['question'],
}

type LocalizedPair = readonly [zh: string, en: string]

const SHORT_TOOL_LABELS: Readonly<Record<string, LocalizedPair>> = {
  read: ['读取', 'Read'],
  edit: ['编辑', 'Edit'],
  write: ['写入', 'Write'],
  patch: ['补丁', 'Patch'],
  grep: ['搜索内容', 'Grep'],
  find: ['查找文件', 'Find'],
  list: ['列出目录', 'List'],
  bash: ['终端', 'Shell'],
  read_skill: ['读取技能', 'Skill'],
  sys_inspect: ['系统状态', 'System'],
  sys_logs: ['服务日志', 'Logs'],
  sys_comfy_control: ['ComfyUI 控制', 'ComfyUI'],
  sys_plugins: ['插件管理', 'Plugins'],
  bg_task: ['后台任务', 'Tasks'],
  model_search: ['搜索模型', 'Search models'],
  model_get_remote: ['远程模型', 'Model info'],
  model_local: ['本地模型', 'Local models'],
  model_favorites: ['模型收藏', 'Favorites'],
  download_submit: ['提交下载', 'Download'],
  download_tasks: ['下载任务', 'Downloads'],
  ui_get_context: ['页面状态', 'Page context'],
  ui_navigate: ['切换页面', 'Navigate'],
  ui_generate_set_params: ['设置画布', 'Set params'],
  ui_generate_submit: ['提交生图', 'Generate'],
  ui_generate_interrupt: ['停止生图', 'Interrupt'],
  ask_user: ['提问确认', 'Ask user'],
  gen_get_options: ['生图选项', 'Options'],
  gen_get_runs: ['生图记录', 'Runs'],
  view_media: ['查看媒体', 'View media'],
  gen_media: ['媒体管理', 'Media'],
  gen_interrogate_image: ['标签反推', 'Interrogate'],
  gen_preprocess_image: ['图像预处理', 'Preprocess'],
  prompt_library: ['提示词库', 'Prompt lib'],
  wildcard: ['通配符', 'Wildcard'],
}

const ACTION_TOOL_LABELS: Readonly<Record<string, Readonly<Record<string, LocalizedPair>>>> = {
  sys_comfy_control: {
    free_vram: ['释放显存', 'Free VRAM'],
    restart: ['重启 ComfyUI', 'Restart ComfyUI'],
    set_params: ['修改启动参数', 'Set params'],
    switch_version: ['切换版本', 'Switch version'],
  },
  sys_plugins: {
    status: ['插件状态', 'Plugin status'],
    list: ['插件列表', 'List plugins'],
    search: ['搜索插件', 'Search plugins'],
    install: ['安装插件', 'Install plugin'],
    install_git: ['安装插件', 'Install plugin'],
    update: ['更新插件', 'Update plugin'],
    enable: ['启用插件', 'Enable plugin'],
    disable: ['禁用插件', 'Disable plugin'],
    uninstall: ['卸载插件', 'Uninstall plugin'],
  },
  bg_task: {
    list: ['后台任务', 'Tasks'],
    status: ['任务进度', 'Task status'],
    cancel: ['取消任务', 'Cancel task'],
  },
  model_local: {
    list: ['本地模型', 'Local models'],
    detail: ['模型详情', 'Model detail'],
    enrich: ['补全元数据', 'Enrich model'],
    delete: ['删除模型', 'Delete model'],
  },
  model_favorites: {
    list: ['模型收藏', 'Favorites'],
    add: ['收藏模型', 'Add favorite'],
    remove: ['取消收藏', 'Remove favorite'],
  },
  download_tasks: {
    snapshot: ['下载队列', 'Downloads'],
    check: ['检查已装', 'Check installed'],
    pause: ['暂停下载', 'Pause download'],
    resume: ['恢复下载', 'Resume download'],
    cancel: ['取消下载', 'Cancel download'],
    retry: ['重试下载', 'Retry download'],
    clear: ['清理下载', 'Clear downloads'],
  },
  gen_media: {
    list: ['浏览媒体', 'List media'],
    read_metadata: ['读取元数据', 'Read metadata'],
    copy_to_input: ['复制素材', 'Copy to input'],
    delete: ['删除媒体', 'Delete media'],
  },
  prompt_library: {
    tree: ['词库分类', 'Tag categories'],
    autocomplete: ['词库补全', 'Tag search'],
    tags: ['词库标签', 'Tag list'],
    resolve: ['解析词条', 'Resolve tags'],
  },
  wildcard: {
    list: ['通配符', 'Wildcards'],
    read: ['读取通配符', 'Read wildcard'],
    save: ['保存通配符', 'Save wildcard'],
    rename: ['重命名通配符', 'Rename wildcard'],
    delete: ['删除通配符', 'Delete wildcard'],
    create_folder: ['新建目录', 'New folder'],
    delete_folder: ['删除目录', 'Delete folder'],
  },
  ui_generate_submit: {
    background: ['后台连跑', 'Background run'],
    live: ['实时生图', 'Live generate'],
  },
}

export function formatToolShortLabel(
  rawName: string,
  args?: Record<string, unknown>,
  isZh = true,
  fallbackLabel?: string,
): string {
  const canonical = normalizeToolName(rawName)
  const actionKey =
    canonical === 'ui_generate_submit'
      ? (typeof args?.mode === 'string' ? args.mode.trim().toLowerCase() : '')
      : (typeof args?.action === 'string' ? args.action.trim().toLowerCase() : '')

  if (actionKey) {
    const pair = ACTION_TOOL_LABELS[canonical]?.[actionKey]
    if (pair) return isZh ? pair[0] : pair[1]
  }
  const basePair = SHORT_TOOL_LABELS[canonical]
  if (basePair) return isZh ? basePair[0] : basePair[1]
  return fallbackLabel || rawName
}

export const DEFAULT_TOOL_LABEL_KEYS: readonly string[] = [
  'command',
  'cmd',
  'path',
  'file_path',
  'filepath',
  'file',
  'filename',
  'pattern',
  'route',
  'query',
  'url',
  'model',
  'service',
  'action',
  'name',
  'prompt',
]

export function normalizeToolName(rawName: string): string {
  const cleaned = rawName.trim().toLowerCase()
  if (!cleaned) return 'tool'
  return TOOL_NAME_ALIASES[cleaned] ?? cleaned
}

export function classifyToolCategory(rawName: string): AgentToolCategory {
  const canonical = normalizeToolName(rawName)
  if (canonical.startsWith('ui_') || canonical === 'ask_user') return 'ui'
  if (BASH_CATEGORY_TOOLS.has(canonical)) return 'bash'
  return 'native'
}

export function isReadonlyTool(rawName: string, args?: Record<string, unknown>): boolean {
  const canonical = normalizeToolName(rawName)
  if (ALWAYS_READONLY_TOOLS.has(canonical)) return true
  const allowedActions = ACTION_READONLY_RULES[canonical]
  if (!allowedActions) return false
  const action = typeof args?.action === 'string' ? args.action.trim().toLowerCase() : ''
  return allowedActions.has(action)
}

export function isSearchTool(rawName: string): boolean {
  return SEARCH_TOOLS.has(normalizeToolName(rawName))
}

export function getToolMeta(rawName: string, args?: Record<string, unknown>): ToolRegistryDescriptor {
  const canonicalName = normalizeToolName(rawName)
  const category = classifyToolCategory(canonicalName)
  const isFileEdit = FILE_EDIT_TOOLS.has(canonicalName)
  const isFileRead = canonicalName === 'read'
  const readonly = isReadonlyTool(canonicalName, args)
  const isUiTakeover = UI_TAKEOVER_TOOLS.has(canonicalName)

  let mode: ToolSemanticMode = 'tool'
  if (isFileEdit) mode = 'edit'
  else if (canonicalName === 'bash') mode = 'run'
  else if (readonly) mode = 'explore'
  else if (category === 'ui') mode = 'ui'

  return {
    canonicalName,
    mode,
    category,
    readonly,
    isFileEdit,
    isFileRead,
    isUiTakeover,
    labelKeys: TOOL_LABEL_KEYS[canonicalName] ?? DEFAULT_TOOL_LABEL_KEYS,
  }
}

export function extractToolFilePath(
  tool: Pick<AgentToolCall, 'name' | 'args' | 'file_diff'>,
): string | undefined {
  if (tool.file_diff?.path) return tool.file_diff.path
  const args = tool.args
  if (!args || typeof args !== 'object') return undefined
  for (const key of ['path', 'file_path', 'filepath', 'file']) {
    const val = args[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return undefined
}

export function extractToolSubtitle(
  tool: Pick<AgentToolCall, 'name' | 'args' | 'file_diff'> | string,
  explicitArgs?: Record<string, unknown>,
  maxLen = 88,
): string {
  const name = typeof tool === 'string' ? tool : tool.name
  const args = typeof tool === 'string' ? explicitArgs : (explicitArgs ?? tool.args)
  const diffPath = typeof tool === 'string' ? undefined : tool.file_diff?.path

  if (diffPath) {
    return truncateSubtitle(diffPath, maxLen)
  }

  if (!args || typeof args !== 'object') return ''

  const meta = getToolMeta(name, args)
  const canonical = meta.canonicalName

  // Custom concise subtitles for tools whose primary args are arrays or compound fields.
  if (canonical === 'sys_inspect') {
    const ops = formatStringList(args.ops_sections)
    if (ops) return truncateSubtitle(ops, maxLen)
    const secs = formatStringList(args.sections)
    if (secs) return truncateSubtitle(secs, maxLen)
    return ''
  }
  if (canonical === 'sys_logs') {
    const svc = formatScalarArg(args.service)
    const q = formatScalarArg(args.query)
    const parts = [svc, q].filter(Boolean)
    return parts.length ? truncateSubtitle(parts.join(' · '), maxLen) : ''
  }
  if (canonical === 'read_skill') {
    const skillName = formatScalarArg(args.name)
    const relPath = formatScalarArg(args.path)
    if (skillName && relPath) return truncateSubtitle(`${skillName}/${relPath}`, maxLen)
    return skillName ? truncateSubtitle(skillName, maxLen) : ''
  }
  if (canonical === 'ui_navigate') {
    const route = formatScalarArg(args.route)
    const tab = formatScalarArg(args.tab)
    if (route && tab) return truncateSubtitle(`${route}/${tab}`, maxLen)
    return route ? truncateSubtitle(route, maxLen) : ''
  }
  if (canonical === 'gen_get_options') {
    return formatScalarArg(args.model_type)
  }
  if (canonical === 'gen_get_runs') {
    const pid = formatScalarArg(args.prompt_id)
    if (pid) return truncateSubtitle(pid.slice(0, 12), maxLen)
    const scope = formatScalarArg(args.scope)
    return scope && scope !== 'all' ? scope : ''
  }
  if (canonical === 'prompt_library') {
    const q = formatScalarArg(args.q) || formatScalarArg(args.query)
    if (q) return truncateSubtitle(q, maxLen)
    const texts = formatStringList(args.texts)
    if (texts) return truncateSubtitle(texts, maxLen)
    return ''
  }
  if (canonical === 'gen_preprocess_image') {
    const kind = formatScalarArg(args.type) || formatScalarArg(args.preprocessor)
    const file = formatScalarArg(args.filename) || formatScalarArg(args.input_name)
    const parts = [kind, file].filter(Boolean)
    return parts.length ? truncateSubtitle(parts.join(' · '), maxLen) : ''
  }
  if (canonical === 'model_get_remote') {
    const id = formatScalarArg(args.model_id)
    if (id) return `#${id}`
    const sha = formatScalarArg(args.sha256)
    return sha ? sha.slice(0, 12) : ''
  }
  if (canonical === 'sys_comfy_control') {
    if (args.action === 'switch_version') {
      const ver = formatScalarArg(args.version)
      return ver ? truncateSubtitle(ver, maxLen) : ''
    }
    if (args.action === 'set_params') {
      const keys = args.params && typeof args.params === 'object'
        ? Object.keys(args.params as Record<string, unknown>)
        : []
      if (typeof args.extra_args === 'string') keys.push('extra_args')
      return keys.length ? truncateSubtitle(keys.join(', '), maxLen) : ''
    }
    return ''
  }
  if (canonical === 'ui_get_context' || canonical === 'ui_generate_interrupt') {
    return ''
  }
  if (canonical === 'ui_generate_submit') {
    return ''
  }
  if (canonical === 'ui_generate_set_params') {
    const mt = formatScalarArg(args.model_type)
    const task = formatScalarArg(args.task)
    const parts = [mt, task].filter(Boolean)
    return parts.length ? truncateSubtitle(parts.join(' · '), maxLen) : ''
  }

  // If the tool has an explicit labelKeys list, never fall back to raw `action` or `k=v` dumps.
  const hasExplicitKeys = Object.prototype.hasOwnProperty.call(TOOL_LABEL_KEYS, canonical)
  const preferredKeys = hasExplicitKeys ? TOOL_LABEL_KEYS[canonical]! : DEFAULT_TOOL_LABEL_KEYS

  const seen = new Set<string>()
  for (const key of preferredKeys) {
    if (seen.has(key)) continue
    seen.add(key)
    const raw = args[key]
    const formatted = formatScalarArg(raw) || formatStringList(raw)
    if (formatted) {
      if (key === 'local_model_id' || key === 'model_id') {
        return truncateSubtitle(`#${formatted}`, maxLen)
      }
      return truncateSubtitle(formatted, maxLen)
    }
  }

  if (hasExplicitKeys) return ''

  const entries = Object.entries(args).filter(
    ([, v]) => v !== undefined && v !== null && v !== '',
  )
  if (!entries.length) return ''

  const parts = entries.slice(0, 2).map(([k, v]) => {
    const str = formatScalarArg(v) || safeJsonCompact(v)
    const short = str.length > 32 ? `${str.slice(0, 32)}…` : str
    return `${k}=${short}`
  })
  return truncateSubtitle(parts.join(' · '), maxLen)
}

function formatStringList(value: unknown): string {
  if (!Array.isArray(value)) return ''
  const items = value
    .map(v => formatScalarArg(v))
    .filter(Boolean)
  if (!items.length) return ''
  return items.length <= 3 ? items.join(', ') : `${items.slice(0, 3).join(', ')}…`
}

function formatScalarArg(value: unknown): string {
  if (typeof value === 'string') {
    return value.replace(/\s+/g, ' ').trim()
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return ''
}

function safeJsonCompact(value: unknown): string {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return ''
  }
}

function truncateSubtitle(text: string, maxLen: number): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (compact.length <= maxLen) return compact
  return `${compact.slice(0, Math.max(1, maxLen - 1))}…`
}
