<script setup lang="ts">
/**
 * PathBrowserModal — 目录选择器 (本地 workspace / rclone remote 两种模式)。
 *
 * 路径约定:
 *  - 本地: 显式标记 {workspace} / {ComfyUI}，也可输入绝对路径。
 *  - 远程: **原样保留用户写法的前导 "/"**。s3 / webdav / drive / dropbox /
 *    onedrive 都会把前导 "/" Trim 掉, 但 sftp 上 "remote:path" 是登录用户
 *    home 相对、"remote:/path" 是服务器文件系统根 —— 语义不同, 面板不能
 *    替用户规范化。
 *
 * 根语义 (rootPath): 传入后该路径成为浏览器的**不可逾越的根**, 打开即位于
 * 根上, 面包屑/跳转/路径输入都不能越出根之外。S3 的存储桶就是根 —— 浏览、
 * 判定 (atRoot)、选中返回值全部围绕"桶内"展开, select 事件返回根内相对路径
 * (缺省无 rootPath 时根 = remote 端点根, 返回完整路径)。
 * 路径输入职责由面包屑承担: 点击面包屑的当前段展开为路径输入框 (预填当前
 * 路径, 可直接键入/粘贴深层路径), 回车跳转, Esc/失焦取消; 点击非当前段照旧
 * 跳到该目录。锁定根时草稿带根前缀 (bucket/sub) 或直接相对 (sub) 均可。
 *
 * staged 凭据 (mode=remote 可选): 凭据经 env 临时注入跑 rclone, 不落盘 ——
 * 浏览/新建目录发生在用户最终「确定」之前 (wizard 计划 / dashboard 保存前)。
 *
 * 新建目录 (仅 remote): footer 按钮 → 小弹窗输入名称 (无默认名),
 * 回车/点按钮即在当前位置创建 (无二次确认), 建完即进入。
 *
 * 后端 browse / mkdir 端点失败时返回真实 HTTP 4xx/5xx + {ok:false,error_key},
 * 这里以 silent:true 调用并把错误就地显示在弹窗内 (可重试), 不弹全局 toast。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useApiFetch } from '@/composables/useApiFetch'
import { apiErrorText } from '@/utils/apiError'
import BaseModal from '@/components/ui/BaseModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import MsIcon from '@/components/ui/MsIcon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { BrowseResponse, StagedCreds } from '@/types/sync'
import { FilePathError, normalizeFilePath } from '@/utils/filePath'

defineOptions({ name: 'PathBrowserModal' })

const props = withDefaults(defineProps<{
  modelValue: boolean
  /** local = 本地显式文件地址; remote = rclone remote */
  mode: 'local' | 'remote'
  remote?: string
  /** staged 凭据 (wizard 计划 / oauth 会话 / 表单直传); 缺省走已落盘 remote */
  staged?: StagedCreds
  /** 浏览范围的锁定根 (相对 remote; S3 = 存储桶): 该路径就是根, 不可向上越出,
   *  select 返回根内相对路径。缺省 = remote 端点根。 */
  rootPath?: string
  /** 禁止选择存储根 (同步文件夹必须是一个明确的目录); 根时「选择当前目录」置灰 */
  forbidRoot?: boolean
}>(), { remote: '', staged: undefined, rootPath: '', forbidRoot: false })

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  select: [path: string]
}>()

const { t } = useI18n({ useScope: 'global' })
const { postResult } = useApiFetch()

/** 锁定根的段 (rootPath 解析; S3 = ['my-bucket']); 空数组 = 端点根/本地根 */
const rootSegments = ref<string[]>([])
/** 当前位置相对锁定根的段 (根上为空; S3 即桶内相对路径) */
const segments = ref<string[]>([])
/** 远程路径沿用原本的前导斜杠，区分 SFTP 的 home 与系统根。 */
const rooted = ref(true)
const localRoot = ref('{workspace}')
const dirs = ref<string[]>([])
const loading = ref(false)
const error = ref('')
/** 面包屑编辑态: true 时面包屑行替换为路径输入框 (粘贴/键入深层路径用) */
const editing = ref(false)
  const draft = ref('')
  const mkdirOpen = ref(false)
const newDirName = ref('')
const mkdirError = ref('')
const creating = ref(false)
const mkdirInputRef = ref<HTMLInputElement | null>(null)
const draftInputRef = ref<HTMLInputElement | null>(null)
/** 请求序号: 只有最后一次 load() 的响应能落地, 关闭弹窗也让在途响应失效 */
let seq = 0

const show = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

/** API 请求用完整路径 = 锁定根 + 当前相对段 (S3 浏览必须带桶名) */
const currentPath = computed(() => {
  const all = [...rootSegments.value, ...segments.value]
  if (props.mode === 'local') return normalizeFilePath(localRoot.value + '/' + segments.value.join('/'))
  return (rooted.value ? '/' : '') + all.join('/')
})

const rootLabel = computed(() => {
  if (props.mode === 'local') return localRoot.value
  if (rootSegments.value.length) {
    // 锁定根: 面包屑根就是桶本身 (remote:my-bucket), 不再暴露端点根
    return `${props.remote}:${(rooted.value ? '/' : '') + rootSegments.value.join('/')}`
  }
  return `${props.remote}:${rooted.value ? '/' : ''}`
})

function remoteBody(path: string): Record<string, unknown> {
  const body: Record<string, unknown> = { remote: props.remote, path }
  if (props.staged) body.staged = props.staged
  return body
}

watch(() => props.modelValue, (open) => {
  if (!open) {
    seq += 1
    return
  }
  // 打开即位于锁定根上, 不预填表单当前值 (与常规文件选择器一致)
  const rp = (props.rootPath || '').trim()
  localRoot.value = '{workspace}'
  rooted.value = props.mode === 'local' ? true : rp.startsWith('/')
  rootSegments.value = props.mode === 'local' ? [] : rp.split('/').filter(Boolean)
  segments.value = []
  dirs.value = []
  error.value = ''
  editing.value = false
  load()
})

async function load() {
  const mySeq = ++seq
  if (props.mode === 'remote' && !props.remote) {
    dirs.value = []
    loading.value = false
    error.value = t('sync.browse.remote_required')
    return
  }
  loading.value = true
  error.value = ''
  const res = props.mode === 'remote'
    ? await postResult<BrowseResponse, BrowseResponse>('/api/sync/remotes/browse', remoteBody(currentPath.value), { silent: true })
    : await postResult<BrowseResponse, BrowseResponse>('/api/sync/local/browse', { path: currentPath.value }, { silent: true })
  if (mySeq !== seq) return  // 已被更晚的导航或关闭取代
  loading.value = false
  if (res.ok && res.data?.ok) {
    dirs.value = res.data.dirs || []
  } else {
    dirs.value = []
    error.value = apiErrorText(res.errorData ?? res.data, res.error || t('sync.browse.failed'))
  }
}

function enterDir(dir: string) {
  segments.value = [...segments.value, dir]
  load()
}

function chooseLocalRoot(root: string) {
  localRoot.value = root
  segments.value = []
  editing.value = false
  load()
}

/** 跳到面包屑第 i 段 (含); 点击当前段 = 展开路径输入框 (预填当前路径) */
function goToSegment(i: number) {
  if (i === segments.value.length - 1) {
    openEdit()
    return
  }
  segments.value = segments.value.slice(0, i + 1)
  load()
}

function goToRoot() {
  if (!segments.value.length) {
    openEdit()
    return
  }
  segments.value = []
  load()
}

function openEdit() {
  draft.value = currentPath.value
  editing.value = true
  nextTick(() => draftInputRef.value?.focus())
}

function cancelEdit() {
  editing.value = false
}

function applyDraft() {
  const raw = draft.value.trim()
  if (!raw || raw === currentPath.value) {
    editing.value = false
    return
  }
  editing.value = false
  if (props.mode === 'local') {
    try {
      const path = normalizeFilePath(raw)
      localRoot.value = path.startsWith('{') ? path.split('/')[0]! : '/'
      segments.value = path.slice(localRoot.value.length).split('/').filter(Boolean)
      load()
    } catch (e) {
      error.value = e instanceof FilePathError ? t(`sync.err.${e.key}`, e.params ?? {}) : String(e)
    }
    return
  }
  const full = raw.split('/').filter(Boolean)
  if (rootSegments.value.length) {
    // 锁定根: 草稿按"根内路径"解释; 带根前缀 (my-bucket/sub) 先剥前缀,
    // 其余 (sub 或越出根的写法) 一律当根内相对段 —— 越界的桶名只会落成
    // 不存在的子目录, 由后端 browse 报错兜底, 浏览器无法越出根
    const isRooted = full.length >= rootSegments.value.length
      && rootSegments.value.every((seg, i) => full[i] === seg)
    segments.value = isRooted ? full.slice(rootSegments.value.length) : full
  } else {
    rooted.value = raw.startsWith('/')
    segments.value = full
  }
  load()
}

const mkdirValid = computed(() => {
  const n = newDirName.value.trim()
  return !!n && !n.includes('/')
})

function openMkdir() {
  mkdirError.value = ''
  newDirName.value = ''
  mkdirOpen.value = true
  nextTick(() => {
    mkdirInputRef.value?.focus()
    mkdirInputRef.value?.select()
  })
}

/** 在当前位置新建目录 (mkdir 幂等, 无二次确认), 成功后进入该目录。
 *  路径原样保留前导 "/" (sftp 的绝对/相对语义, 见文件头注释), 仅拼接新段。 */
async function createDir() {
  const name = newDirName.value.trim()
  if (!name || creating.value || !mkdirValid.value) return
  const base = currentPath.value
  const target = base ? `${base.replace(/\/+$/, '')}/${name}` : name
  creating.value = true
  const res = await postResult<BrowseResponse, BrowseResponse>('/api/sync/remotes/mkdir', remoteBody(target), { silent: true })
  creating.value = false
  if (res.ok && res.data?.ok) {
    mkdirOpen.value = false
    enterDir(name)
  } else {
    // 失败留在小弹窗内就地重试, 不弹全局 toast
    mkdirError.value = apiErrorText(res.errorData ?? res.data, res.error || t('sync.browse.mkdir_failed'))
  }
}

/** 当前是否位于根上: 无锁定根 = 端点根 (home 相对根的空路径或绝对根的 "/");
 *  有锁定根 (S3) = 桶根 —— forbidRoot 时「选择当前目录」置灰
 *  (同步文件夹必须是明确目录) */
const atRoot = computed(() => props.mode === 'remote' && segments.value.length === 0)

function confirmSelect() {
  if (rootSegments.value.length) {
    // 锁定根 (S3 桶): select 返回桶内相对路径 (桶内根已被 forbidRoot 挡住)
    emit('select', segments.value.join('/'))
    show.value = false
    return
  }
  // SFTP 的 home 根是空字符串, 用显式的 "." 保留相对路径语义;
  // 绝对根仍返回 "/", 其他 remote 路径原样透传。
  const selectedPath = currentPath.value || (props.mode === 'remote' && !rooted.value ? '.' : currentPath.value)
  emit('select', selectedPath)
  show.value = false
}
</script>

<template>
  <BaseModal
    v-model="show"
    :title="mode === 'local' ? t('sync.browse.local_title') : t('sync.browse.remote_title')"
    width="480px"
  >
    <div v-if="mode === 'local'" class="pb-top">
      <BaseButton v-for="root in ['{workspace}', '{ComfyUI}']" :key="root" size="xs" @click="chooseLocalRoot(root)">{{ root }}</BaseButton>
    </div>
    <div class="pb-top">
      <template v-if="editing">
        <input
          ref="draftInputRef"
          v-model="draft"
          type="text"
          class="form-input pb-edit"
          spellcheck="false"
          :placeholder="t('sync.browse.path_placeholder')"
          @keyup.enter="applyDraft"
          @keyup.esc="cancelEdit"
          @blur="cancelEdit"
        >
        <BaseButton size="xs" class="pb-edit-btn" @mousedown.prevent @click="applyDraft">
          <MsIcon name="arrow_forward" size="xs" />
        </BaseButton>
      </template>
      <div v-else class="pb-crumbs">
        <button type="button" class="pb-crumb" :class="{ 'is-current': !segments.length }" @click="goToRoot">{{ rootLabel }}</button>
        <template v-for="(seg, i) in segments" :key="i">
          <span class="pb-sep">/</span>
          <button type="button" class="pb-crumb" :class="{ 'is-current': i === segments.length - 1 }" @click="goToSegment(i)">{{ seg }}</button>
        </template>
      </div>
    </div>

    <div class="pb-list">
      <div v-if="loading" class="pb-loading"><Spinner size="md" /></div>
      <div v-else-if="error" class="pb-error">
        <MsIcon name="error" />
        <span>{{ error }}</span>
        <BaseButton size="xs" @click="load">{{ t('common.btn.retry') }}</BaseButton>
      </div>
      <div v-else-if="!dirs.length" class="pb-hint">{{ t('sync.browse.no_subdirs') }}</div>
      <template v-else>
        <button type="button" v-for="dir in dirs" :key="dir" class="pb-item" @click="enterDir(dir)">
          <MsIcon name="folder" /> {{ dir }}
        </button>
      </template>
    </div>

    <template #footer>
      <BaseButton @click="show = false">{{ t('common.btn.cancel') }}</BaseButton>
      <BaseButton v-if="mode === 'remote'" :disabled="loading || !!error" @click="openMkdir">
        <MsIcon name="create_new_folder" size="xs" color="none" />
        {{ t('sync.browse.mkdir_btn') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        :disabled="loading || !!error || (forbidRoot && atRoot)"
        @click="confirmSelect"
      >
        {{ t('sync.browse.select') }}
      </BaseButton>
    </template>
  </BaseModal>

  <BaseModal
    v-model="mkdirOpen"
    :title="t('sync.browse.mkdir_btn')"
    :subtitle="currentPath"
    size="sm"
    density="compact"
    :z-index="1100"
  >
    <input
      ref="mkdirInputRef"
      v-model="newDirName"
      type="text"
      class="form-input"
      spellcheck="false"
      :placeholder="t('sync.dir.folder_new_placeholder')"
      @keyup.enter="createDir"
      @input="mkdirError = ''"
    >
    <p v-if="mkdirError" class="pb-mkdir-err">
      <MsIcon name="error" size="xs" />
      {{ mkdirError }}
    </p>
    <template #footer>
      <BaseButton @click="mkdirOpen = false">{{ t('common.btn.cancel') }}</BaseButton>
      <BaseButton variant="primary" :loading="creating" :disabled="!mkdirValid" @click="createDir">
        {{ t('sync.browse.mkdir_btn') }}
      </BaseButton>
    </template>
  </BaseModal>
</template>

<style scoped>
.pb-top { display: flex; align-items: center; gap: 4px; }
.pb-crumbs { display: flex; align-items: center; gap: 2px; min-width: 0; flex: 1; overflow-x: auto; white-space: nowrap; scrollbar-width: thin; }
.pb-edit { flex: 1; min-width: 0; font-size: .78rem; }
.pb-edit-btn { flex: none; }

.pb-crumb { background: transparent; border: none; padding: 2px 4px; border-radius: 4px; cursor: pointer; color: var(--t2); font-size: .78rem; }
.pb-crumb:hover { background: var(--bg3); color: var(--t1); }
.pb-crumb.is-current { color: var(--t1); font-weight: 600; cursor: default; }
.pb-crumb.is-current:hover { background: transparent; }
.pb-sep { color: var(--t3); font-size: .78rem; }

/* 固定高度 —— 每次导航列表都会重建, 不固定会整块塌陷再弹回 */
.pb-list { display: flex; flex-direction: column; gap: 2px; min-height: 180px; max-height: 280px; overflow-y: auto; }
.pb-item { display: flex; align-items: center; gap: 8px; padding: 6px 10px; text-align: left; background: transparent; border: none; border-radius: 4px; cursor: pointer; color: var(--t1); font-size: .85rem; transition: background .12s; }
.pb-item:hover { background: var(--bg3); }
.pb-hint { text-align: center; color: var(--t3); font-size: .8rem; padding: 16px; }
.pb-loading { display: flex; align-items: center; justify-content: center; min-height: 180px; flex: 1; }
.pb-error { display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--red); font-size: .8rem; padding: 16px; text-align: center; }

.pb-mkdir-err {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 8px 0 0;
  font-size: .78rem;
  color: var(--red);
}
</style>
