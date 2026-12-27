import type { AgentToolCall, AgentToolCategory, AgentToolResultSummary } from '@/types/agent'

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

type TensePair = readonly [
  zhRunning: string,
  zhDone: string,
  enRunning: string,
  enDone: string,
]

const TENSE_TOOL_PHRASES: Readonly<Record<string, TensePair>> = {
  read: ['正在读取', '读取', 'Reading', 'Read'],
  edit: ['正在编辑', '编辑', 'Editing', 'Edited'],
  write: ['正在写入', '写入', 'Writing', 'Wrote'],
  patch: ['正在应用补丁', '应用补丁', 'Patching', 'Patched'],
  grep: ['正在搜索内容', '搜索内容', 'Searching', 'Searched'],
  find: ['正在查找文件', '查找文件', 'Finding files', 'Found files'],
  list: ['正在列出目录', '列出目录', 'Listing', 'Listed'],
  bash: ['正在执行命令', '执行命令', 'Running', 'Ran'],
  read_skill: ['正在加载技能', '加载技能', 'Loading skill', 'Loaded skill'],
  sys_inspect: ['正在检查系统状态', '检查系统状态', 'Inspecting system', 'Inspected system'],
  sys_logs: ['正在查看日志', '查看日志', 'Checking logs', 'Checked logs'],
  sys_comfy_control: ['正在控制 ComfyUI', '控制 ComfyUI', 'Controlling ComfyUI', 'Controlled ComfyUI'],
  sys_plugins: ['正在处理插件', '处理插件', 'Managing plugins', 'Managed plugins'],
  bg_task: ['正在查询后台任务', '查询后台任务', 'Checking tasks', 'Checked tasks'],
  model_search: ['正在搜索模型', '搜索模型', 'Searching models', 'Searched models'],
  model_get_remote: ['正在获取模型详情', '获取模型详情', 'Fetching model info', 'Fetched model info'],
  model_local: ['正在查询本地模型', '查询本地模型', 'Checking local models', 'Checked local models'],
  model_favorites: ['正在查询模型收藏', '查询模型收藏', 'Checking favorites', 'Checked favorites'],
  download_submit: ['正在下载', '提交下载', 'Downloading', 'Downloaded'],
  download_tasks: ['正在查看下载队列', '查看下载队列', 'Checking downloads', 'Checked downloads'],
  ui_get_context: ['正在读取当前画布', '读取当前画布', 'Reading canvas', 'Read canvas'],
  ui_navigate: ['正在切换页面', '切换页面', 'Navigating', 'Navigated'],
  ui_generate_set_params: ['正在调整画布参数', '调整画布参数', 'Updating canvas', 'Updated canvas'],
  ui_generate_submit: ['正在生成', '提交生成', 'Generating', 'Submitted generation'],
  ui_generate_interrupt: ['正在停止生成', '停止生成', 'Stopping generation', 'Stopped generation'],
  ask_user: ['等待确认', '确认方案', 'Asking user', 'Answered'],
  gen_get_options: ['正在获取可用选项', '获取可用选项', 'Loading options', 'Loaded options'],
  gen_get_runs: ['正在查看生图记录', '查看生图记录', 'Checking runs', 'Checked runs'],
  view_media: ['正在查看媒体', '查看媒体', 'Viewing media', 'Viewed media'],
  gen_media: ['正在管理媒体', '处理媒体', 'Managing media', 'Managed media'],
  gen_interrogate_image: ['正在反推图片标签', '反推图片标签', 'Tagging image', 'Tagged image'],
  gen_preprocess_image: ['正在预处理图像', '预处理图像', 'Preprocessing', 'Preprocessed'],
  prompt_library: ['正在检索提示词库', '检索提示词库', 'Searching tags', 'Searched tags'],
  wildcard: ['正在处理通配符', '处理通配符', 'Managing wildcards', 'Managed wildcards'],
}

const ACTION_TENSE_PHRASES: Readonly<Record<string, Readonly<Record<string, TensePair>>>> = {
  sys_comfy_control: {
    free_vram: ['正在释放显存', '释放显存', 'Freeing VRAM', 'Freed VRAM'],
    restart: ['正在重启 ComfyUI', '重启 ComfyUI', 'Restarting ComfyUI', 'Restarted ComfyUI'],
    set_params: ['正在修改启动参数', '修改启动参数', 'Updating launch args', 'Updated launch args'],
    switch_version: ['正在切换 ComfyUI 版本', '切换 ComfyUI 版本', 'Switching version', 'Switched version'],
  },
  sys_plugins: {
    status: ['正在查看插件状态', '查看插件状态', 'Checking plugin status', 'Checked plugin status'],
    list: ['正在查看本地插件', '查看本地插件', 'Listing plugins', 'Listed plugins'],
    search: ['正在搜索插件', '搜索插件', 'Searching plugins', 'Searched plugins'],
    install: ['正在安装插件', '安装插件', 'Installing plugin', 'Installed plugin'],
    install_git: ['正在安装插件', '安装插件', 'Installing plugin', 'Installed plugin'],
    update: ['正在更新插件', '更新插件', 'Updating plugin', 'Updated plugin'],
    enable: ['正在启用插件', '启用插件', 'Enabling plugin', 'Enabled plugin'],
    disable: ['正在禁用插件', '禁用插件', 'Disabling plugin', 'Disabled plugin'],
    uninstall: ['正在卸载插件', '卸载插件', 'Uninstalling plugin', 'Uninstalled plugin'],
  },
  bg_task: {
    list: ['正在查看后台任务', '查看后台任务', 'Listing tasks', 'Listed tasks'],
    status: ['正在查看任务进度', '查看任务进度', 'Checking task status', 'Checked task status'],
    cancel: ['正在取消后台任务', '取消后台任务', 'Cancelling task', 'Cancelled task'],
  },
  model_local: {
    list: ['正在查看本地模型', '查看本地模型', 'Listing local models', 'Listed local models'],
    detail: ['正在查看模型详情', '查看模型详情', 'Inspecting local model', 'Inspected local model'],
    enrich: ['正在补全模型元数据', '补全模型元数据', 'Enriching metadata', 'Enriched metadata'],
    delete: ['正在删除本地模型', '删除本地模型', 'Deleting local model', 'Deleted local model'],
  },
  model_favorites: {
    list: ['正在查看收藏列表', '查看收藏列表', 'Listing favorites', 'Listed favorites'],
    add: ['正在收藏模型', '收藏模型', 'Adding favorite', 'Added favorite'],
    remove: ['正在取消收藏', '取消收藏', 'Removing favorite', 'Removed favorite'],
  },
  download_tasks: {
    snapshot: ['正在查看下载队列', '查看下载队列', 'Checking downloads', 'Checked downloads'],
    check: ['正在检查本地安装状态', '检查本地安装状态', 'Checking installed files', 'Checked installed files'],
    pause: ['正在暂停下载', '暂停下载', 'Pausing download', 'Paused download'],
    resume: ['正在恢复下载', '恢复下载', 'Resuming download', 'Resumed download'],
    cancel: ['正在取消下载', '取消下载', 'Cancelling download', 'Cancelled download'],
    retry: ['正在重试下载', '重试下载', 'Retrying download', 'Retried download'],
    clear: ['正在清理下载记录', '清理下载记录', 'Clearing downloads', 'Cleared downloads'],
  },
  gen_media: {
    list: ['正在浏览媒体', '浏览媒体', 'Listing media', 'Listed media'],
    read_metadata: ['正在读取生成元数据', '读取生成元数据', 'Reading metadata', 'Read metadata'],
    copy_to_input: ['正在复制素材到输入目录', '复制素材到输入目录', 'Copying to input', 'Copied to input'],
    delete: ['正在删除媒体文件', '删除媒体文件', 'Deleting media', 'Deleted media'],
  },
  prompt_library: {
    tree: ['正在查看词库分类', '查看词库分类', 'Loading tag tree', 'Loaded tag tree'],
    autocomplete: ['正在检索提示词', '检索提示词', 'Searching tags', 'Searched tags'],
    tags: ['正在查看分组标签', '查看分组标签', 'Listing tags', 'Listed tags'],
    resolve: ['正在解析提示词', '解析提示词', 'Resolving tags', 'Resolved tags'],
  },
  wildcard: {
    list: ['正在查看通配符', '查看通配符', 'Listing wildcards', 'Listed wildcards'],
    read: ['正在读取通配符', '读取通配符', 'Reading wildcard', 'Read wildcard'],
    save: ['正在保存通配符', '保存通配符', 'Saving wildcard', 'Saved wildcard'],
    rename: ['正在重命名通配符', '重命名通配符', 'Renaming wildcard', 'Renamed wildcard'],
    delete: ['正在删除通配符', '删除通配符', 'Deleting wildcard', 'Deleted wildcard'],
    create_folder: ['正在新建目录', '新建目录', 'Creating folder', 'Created folder'],
    delete_folder: ['正在删除目录', '删除目录', 'Deleting folder', 'Deleted folder'],
  },
  ui_generate_submit: {
    background: ['正在启动后台连跑', '启动后台连跑', 'Starting background run', 'Started background run'],
    live: ['正在启动实时生成', '启动实时生成', 'Starting live generate', 'Started live generate'],
  },
}

export function extractToolIntent(args?: Record<string, unknown>, maxLen = 96): string {
  if (!args || typeof args !== 'object') return ''
  const raw = args.intent
  if (typeof raw !== 'string') return ''
  const compact = raw.replace(/\s+/g, ' ').trim()
  if (!compact) return ''
  return compact.length <= maxLen ? compact : `${compact.slice(0, maxLen - 1)}…`
}

export function formatAsyncFinishLabel(
  rawLabel: string,
  status: AgentToolCall['status'],
  isZh = true,
): string {
  const cleaned = rawLabel.trim()
  const match = cleaned.match(/^(finish|done|error|failed|cancelled|lost)\s*·\s*(.+)$/i)
  const subject = (match?.[2] ?? cleaned).trim() || cleaned
  const stateKey = match?.[1] ? match[1].toLowerCase() : (status === 'error' ? 'error' : status === 'denied' ? 'cancelled' : 'finish')
  if (stateKey === 'error' || stateKey === 'failed' || status === 'error') {
    return isZh ? `${subject} 失败` : `${subject} failed`
  }
  if (stateKey === 'cancelled' || status === 'denied') {
    return isZh ? `${subject} 取消` : `${subject} cancelled`
  }
  if (stateKey === 'lost') {
    return isZh ? `${subject} 中断` : `${subject} interrupted`
  }
  return isZh ? `${subject} 完成` : `${subject} finished`
}

export function formatToolActionPhrase(
  rawName: string,
  args?: Record<string, unknown>,
  opts?: { running?: boolean; isZh?: boolean; fallbackLabel?: string },
): string {
  const intent = extractToolIntent(args)
  if (intent) return intent

  const running = Boolean(opts?.running)
  const isZh = opts?.isZh ?? true
  const canonical = normalizeToolName(rawName)

  if (canonical === 'download_submit' && Array.isArray(args?.items) && args.items.length > 1) {
    const count = args.items.length
    if (isZh) return running ? `正在批量下载 ${count} 个文件` : `批量下载 ${count} 个文件`
    return running ? `Downloading ${count} files` : `Queued ${count} downloads`
  }

  let actionKey =
    canonical === 'ui_generate_submit'
      ? (typeof args?.mode === 'string' ? args.mode.trim().toLowerCase() : '')
      : (typeof args?.action === 'string' ? args.action.trim().toLowerCase() : '')
  if (canonical === 'download_tasks' && !actionKey) {
    const hasCheck = Boolean(args?.path || args?.filename || args?.model_type || (Array.isArray(args?.files) && args.files.length > 0))
    actionKey = hasCheck ? 'check' : 'snapshot'
  }

  const pair = (actionKey ? ACTION_TENSE_PHRASES[canonical]?.[actionKey] : undefined)
    ?? TENSE_TOOL_PHRASES[canonical]
  if (pair) {
    return isZh ? (running ? pair[0] : pair[1]) : (running ? pair[2] : pair[3])
  }
  return formatToolShortLabel(rawName, args, isZh, opts?.fallbackLabel)
}

export function formatToolResultBadge(
  summary?: AgentToolResultSummary,
  isZh = true,
): string {
  if (!summary) return ''
  switch (summary.kind) {
    case 'count':
      if (isZh) {
        return summary.total && summary.total > summary.count
          ? `${summary.count}/${summary.total} 项`
          : `${summary.count} 项`
      }
      return summary.total && summary.total > summary.count
        ? `${summary.count}/${summary.total}`
        : `${summary.count} items`
    case 'downloads_batch': {
      const parts: string[] = []
      if (summary.submitted > 0) {
        parts.push(isZh ? `提交 ${summary.submitted}` : `${summary.submitted} queued`)
      }
      if (summary.existed && summary.existed > 0) {
        parts.push(isZh ? `${summary.existed} 存在` : `${summary.existed} installed`)
      }
      if (summary.failed && summary.failed > 0) {
        parts.push(isZh ? `${summary.failed} 失败` : `${summary.failed} failed`)
      }
      return parts.join(' · ')
    }
    case 'download_single':
      if (summary.status === 'already_exists') return isZh ? '本地存在' : 'Installed'
      if (summary.status === 'done') return isZh ? '完成' : 'Done'
      return ''
    case 'download_check':
      return isZh
        ? `${summary.installed}/${summary.total} 本地可用`
        : `${summary.installed}/${summary.total} installed`
    case 'queue': {
      if (summary.running === 0 && summary.pending === 0) {
        return isZh ? '队列空闲' : 'Idle'
      }
      const parts: string[] = []
      if (summary.running > 0) parts.push(isZh ? `运行 ${summary.running}` : `${summary.running} running`)
      if (summary.pending > 0) parts.push(isZh ? `排队 ${summary.pending}` : `${summary.pending} queued`)
      return parts.join(' · ')
    }
  }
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
  if (canonical === 'download_submit' && Array.isArray(args.items) && args.items.length > 0) {
    const names = args.items
      .map((item) => {
        if (!item || typeof item !== 'object') return ''
        const rec = item as Record<string, unknown>
        return (
          formatScalarArg(rec.filename)
          || (rec.model_id !== undefined ? `#${formatScalarArg(rec.model_id)}` : '')
          || formatScalarArg(rec.target_path)
          || formatScalarArg(rec.url)
        )
      })
      .filter(Boolean)
    if (names.length > 0) {
      const preview = names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`
      return truncateSubtitle(preview, maxLen)
    }
    return `${args.items.length} items`
  }
  if (canonical === 'model_local' && Array.isArray(args.local_model_ids) && args.local_model_ids.length > 0) {
    const ids = args.local_model_ids.map(v => `#${formatScalarArg(v)}`).filter(s => s.length > 1)
    if (ids.length > 0) {
      const preview = ids.length <= 3 ? ids.join(', ') : `${ids.slice(0, 3).join(', ')} +${ids.length - 3}`
      return truncateSubtitle(preview, maxLen)
    }
  }
  if (canonical === 'wildcard' && Array.isArray(args.names) && args.names.length > 0) {
    const names = args.names.map(formatScalarArg).filter(Boolean)
    if (names.length > 0) {
      const preview = names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`
      return truncateSubtitle(preview, maxLen)
    }
  }
  if (canonical === 'download_tasks' && Array.isArray(args.download_ids) && args.download_ids.length > 0) {
    const ids = args.download_ids.map(formatScalarArg).filter(Boolean)
    if (ids.length > 0) {
      const preview = ids.length <= 2 ? ids.join(', ') : `${ids.slice(0, 2).join(', ')} +${ids.length - 2}`
      return truncateSubtitle(preview, maxLen)
    }
  }
  if (canonical === 'download_tasks' && Array.isArray(args.files) && args.files.length > 0) {
    const names = args.files
      .map((item) => {
        if (!item || typeof item !== 'object') return ''
        const rec = item as Record<string, unknown>
        return formatScalarArg(rec.filename) || formatScalarArg(rec.path)
      })
      .filter(Boolean)
    if (names.length > 0) {
      const preview = names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`
      return truncateSubtitle(preview, maxLen)
    }
    return `${args.files.length} files`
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
