<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MsIcon from '@/components/ui/MsIcon.vue'
import { useToast } from '@/composables/useToast'
import { useAgentStore } from '@/stores/agent'
import type { AgentTreeNode } from '@/types/agent'
import { formatShortTime, toEpochMs } from './agentImageUtils'

defineOptions({ name: 'AgentBranchPanel' })

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  navigated: [nodeId: string]
  restoreInput: [text: string]
}>()

const { t, locale } = useI18n({ useScope: 'global' })
const { toast } = useToast()
const agentStore = useAgentStore()

const popoverRef = ref<HTMLElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)
const navigatingId = ref<string | null>(null)

interface RailLane {
  top: boolean
  bottom: boolean
  elbowRight: boolean
  elbowLeft: boolean
  activeTop: boolean
  activeBottom: boolean
  activeElbow: boolean
  hasDot: boolean
}

interface FlatTreeRow {
  node: AgentTreeNode
  depth: number
  lanes: RailLane[]
}

const MAX_DEPTH = 5

const flatTree = computed<FlatTreeRow[]>(() => {
  const nodes = agentStore.treeNodes
  if (!nodes.length) return []

  const byId = new Map<string, AgentTreeNode>()
  const childrenMap = new Map<string, AgentTreeNode[]>()
  const roots: AgentTreeNode[] = []

  for (const n of nodes) {
    byId.set(n.id, n)
  }

  for (const n of nodes) {
    if (n.parent_id && byId.has(n.parent_id)) {
      const list = childrenMap.get(n.parent_id) ?? []
      list.push(n)
      childrenMap.set(n.parent_id, list)
    } else {
      roots.push(n)
    }
  }

  const sortSiblings = (arr: AgentTreeNode[]) =>
    arr.sort((a, b) => {
      if (a.is_on_active_branch !== b.is_on_active_branch) {
        return a.is_on_active_branch ? -1 : 1
      }
      return toEpochMs(a.timestamp) - toEpochMs(b.timestamp)
    })

  sortSiblings(roots)
  for (const list of childrenMap.values()) sortSiblings(list)

  const ordered: Array<{ node: AgentTreeNode; depth: number; parentRowIdx: number | null }> = []
  const visited = new Set<string>()
  const rowIndexById = new Map<string, number>()

  const dfs = (node: AgentTreeNode, depth: number) => {
    if (visited.has(node.id)) return
    visited.add(node.id)
    const clampedDepth = Math.min(depth, MAX_DEPTH)
    const parentRowIdx = node.parent_id ? (rowIndexById.get(node.parent_id) ?? null) : null
    const rowIdx = ordered.length
    rowIndexById.set(node.id, rowIdx)
    ordered.push({ node, depth: clampedDepth, parentRowIdx })

    const kids = childrenMap.get(node.id) ?? []
    const splits = kids.length > 1
    kids.forEach((child, idx) => {
      const nextDepth = splits && idx > 0 ? clampedDepth + 1 : clampedDepth
      dfs(child, nextDepth)
    })
  }

  for (const r of roots) dfs(r, 0)

  const rows: FlatTreeRow[] = ordered.map(({ node, depth }) => ({
    node,
    depth,
    lanes: Array.from({ length: depth + 1 }, (_, col) => ({
      top: false,
      bottom: false,
      elbowRight: false,
      elbowLeft: false,
      activeTop: false,
      activeBottom: false,
      activeElbow: false,
      hasDot: col === depth,
    })),
  }))

  const ensureLane = (row: FlatTreeRow, col: number): RailLane => {
    while (row.lanes.length <= col) {
      row.lanes.push({
        top: false,
        bottom: false,
        elbowRight: false,
        elbowLeft: false,
        activeTop: false,
        activeBottom: false,
        activeElbow: false,
        hasDot: false,
      })
    }
    return row.lanes[col]!
  }

  // 为每条父子边绘制连续 1px 竖向引导线与分叉折线
  for (let i = 0; i < ordered.length; i += 1) {
    const { node, depth, parentRowIdx } = ordered[i]!
    if (parentRowIdx === null || parentRowIdx >= i) continue
    const parentRow = rows[parentRowIdx]!
    const childRow = rows[i]!
    const isActiveEdge = Boolean(node.is_on_active_branch && parentRow.node.is_on_active_branch)
    const parentCol = parentRow.depth

    const pLane = ensureLane(parentRow, parentCol)
    pLane.bottom = true
    if (isActiveEdge) pLane.activeBottom = true

    for (let k = parentRowIdx + 1; k < i; k += 1) {
      const midLane = ensureLane(rows[k]!, parentCol)
      midLane.top = true
      midLane.bottom = true
      if (isActiveEdge) {
        midLane.activeTop = true
        midLane.activeBottom = true
      }
    }

    if (depth === parentCol) {
      const cLane = ensureLane(childRow, parentCol)
      cLane.top = true
      if (isActiveEdge) cLane.activeTop = true
    } else {
      const cornerLane = ensureLane(childRow, parentCol)
      cornerLane.top = true
      cornerLane.elbowRight = true
      if (isActiveEdge) {
        cornerLane.activeTop = true
        cornerLane.activeElbow = true
      }
      for (let col = parentCol + 1; col < depth; col += 1) {
        const bridgeLane = ensureLane(childRow, col)
        bridgeLane.elbowLeft = true
        bridgeLane.elbowRight = true
        if (isActiveEdge) bridgeLane.activeElbow = true
      }
      const targetLane = ensureLane(childRow, depth)
      targetLane.elbowLeft = true
      if (isActiveEdge) targetLane.activeElbow = true
    }
  }

  return rows
})

async function scrollToCurrentLeaf() {
  if (!props.open) return
  await nextTick()
  const container = bodyRef.value
  if (!container) return
  const leafEl = container.querySelector<HTMLElement>('.tree-node-btn.is-leaf')
  leafEl?.scrollIntoView({ block: 'center', behavior: 'auto' })
}

async function checkoutNode(node: AgentTreeNode) {
  if (navigatingId.value) return
  if (node.id === agentStore.leafId && node.role !== 'user') return
  navigatingId.value = node.id
  try {
    const res = await agentStore.navigateTree(node.id)
    if (res.ok) {
      if (res.editorText !== undefined) {
        emit('restoreInput', res.editorText)
      }
      toast(t('agent.tree.checkout_done'), 'info')
      emit('navigated', node.id)
      emit('close')
    }
  } finally {
    navigatingId.value = null
  }
}

function onDocKeydown(event: KeyboardEvent) {
  if (!props.open || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

function onDocPointerDown(event: PointerEvent) {
  if (!props.open) return
  const target = event.target as HTMLElement | null
  if (!target) return
  if (popoverRef.value?.contains(target)) return
  if (target.closest('[data-popover-trigger="branch"]')) return
  emit('close')
}

function bindListeners(active: boolean) {
  if (active) {
    document.addEventListener('keydown', onDocKeydown, true)
    document.addEventListener('pointerdown', onDocPointerDown, true)
  } else {
    document.removeEventListener('keydown', onDocKeydown, true)
    document.removeEventListener('pointerdown', onDocPointerDown, true)
  }
}

watch(
  () => props.open,
  async (isOpen) => {
    bindListeners(isOpen)
    if (isOpen && agentStore.activeSessionId) {
      await scrollToCurrentLeaf()
      await agentStore.loadTree()
      await scrollToCurrentLeaf()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  bindListeners(false)
})
</script>

<template>
  <Transition name="popover-fade">
    <div v-if="props.open" class="branch-popover-layer">
      <div class="branch-popover-backdrop" aria-hidden="true" @click="emit('close')" />
      <aside
        ref="popoverRef"
        class="branch-popover"
        role="dialog"
        :aria-label="t('agent.tree.title')"
      >
        <div class="branch-caption">
          <span class="branch-caption-title">{{ t('agent.tree.title') }}</span>
          <button
            type="button"
            class="branch-refresh-btn"
            :disabled="agentStore.treeLoading"
            :aria-label="t('agent.tree.refresh')"
            :title="t('agent.tree.refresh')"
            @click="agentStore.loadTree()"
          >
            <MsIcon name="refresh" size="xxs" :class="{ 'is-spin': agentStore.treeLoading }" />
          </button>
        </div>

        <div ref="bodyRef" class="branch-body">
          <div v-if="agentStore.treeLoading && !flatTree.length" class="branch-empty">
            <MsIcon name="progress_activity" size="sm" class="is-spin" />
          </div>

          <div v-else-if="!flatTree.length" class="branch-empty">
            <p>{{ t('agent.tree.empty') }}</p>
          </div>

          <ul v-else class="tree-list">
            <li
              v-for="row in flatTree"
              :key="row.node.id"
              class="tree-row"
            >
              <button
                type="button"
                class="tree-node-btn"
                :class="{
                  'is-active-branch': row.node.is_on_active_branch,
                  'is-leaf': row.node.id === agentStore.leafId,
                }"
                :disabled="navigatingId !== null"
                :title="row.node.label || row.node.preview || ''"
                @click="checkoutNode(row.node)"
              >
                <span class="tree-lanes" aria-hidden="true">
                  <span
                    v-for="(lane, col) in row.lanes"
                    :key="col"
                    class="tree-lane"
                  >
                    <span
                      v-if="lane.top"
                      class="lane-seg lane-seg--top"
                      :class="{ 'is-active': lane.activeTop }"
                    />
                    <span
                      v-if="lane.bottom"
                      class="lane-seg lane-seg--bottom"
                      :class="{ 'is-active': lane.activeBottom }"
                    />
                    <span
                      v-if="lane.elbowRight"
                      class="lane-seg lane-seg--elbow-r"
                      :class="{ 'is-active': lane.activeElbow }"
                    />
                    <span
                      v-if="lane.elbowLeft"
                      class="lane-seg lane-seg--elbow-l"
                      :class="{ 'is-active': lane.activeElbow }"
                    />
                    <span
                      v-if="lane.hasDot"
                      class="tree-dot"
                    />
                  </span>
                </span>

                <span class="tree-preview">
                  {{ row.node.label || row.node.preview || '…' }}
                </span>

                <span class="tree-meta">
                  <span class="tree-time">
                    {{ formatShortTime(row.node.timestamp, locale, t('agent.sessions.created_just_now')) }}
                  </span>
                  <MsIcon
                    v-if="navigatingId === row.node.id"
                    name="progress_activity"
                    size="xs"
                    class="tree-status-icon is-spin"
                  />
                  <MsIcon
                    v-else-if="row.node.id === agentStore.leafId"
                    name="check"
                    size="xs"
                    class="tree-check-icon"
                  />
                </span>
              </button>
            </li>
          </ul>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.branch-popover-layer {
  position: absolute;
  inset: 0;
  z-index: 30;
  pointer-events: none;
}

.branch-popover-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  background: transparent;
}

.branch-popover {
  position: absolute;
  top: 6px;
  right: 8px;
  width: min(280px, calc(100% - 16px));
  max-height: calc(100% - 16px);
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  border-radius: var(--r-lg);
  border: 1px solid color-mix(in srgb, var(--bd) 85%, transparent);
  background: var(--bg3);
  box-shadow: var(--sh);
  overflow: hidden;
}

:global([data-theme="light"]) .branch-popover {
  box-shadow: 0 12px 32px color-mix(in srgb, var(--t1) 10%, transparent), var(--sh);
}

.branch-caption {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px 5px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--bd) 55%, transparent);
}

.branch-caption-title {
  font-size: var(--text-xxs);
  font-weight: 600;
  color: var(--t3);
  letter-spacing: 0.02em;
}

.branch-refresh-btn {
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--t3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.branch-refresh-btn:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .branch-refresh-btn:hover:not(:disabled) {
  background: var(--bg);
}

.branch-refresh-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.branch-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 5px;
}

.branch-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px 12px;
  color: var(--t3);
  font-size: var(--text-xs);
  text-align: center;
}

.branch-empty p {
  margin: 0;
}

.tree-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}

.tree-row {
  display: flex;
}

.tree-node-btn {
  width: 100%;
  display: flex;
  align-items: stretch;
  gap: 6px;
  padding: 0 8px 0 4px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}

.tree-node-btn:hover:not(:disabled) {
  background: var(--bg4);
  color: var(--t1);
}

:global([data-theme="light"]) .tree-node-btn:hover:not(:disabled) {
  background: var(--bg);
}

.tree-node-btn.is-active-branch {
  color: var(--t1);
}

.tree-node-btn.is-leaf {
  background: color-mix(in srgb, var(--ac) 10%, transparent);
  color: var(--t1);
  cursor: default;
}

.tree-node-btn.is-leaf:hover {
  background: color-mix(in srgb, var(--ac) 10%, transparent);
}

.tree-lanes {
  display: inline-flex;
  align-items: stretch;
  flex-shrink: 0;
}

.tree-lane {
  position: relative;
  width: 14px;
  flex-shrink: 0;
}

.lane-seg {
  position: absolute;
  background: color-mix(in srgb, var(--bd) 85%, transparent);
}

.lane-seg.is-active {
  background: color-mix(in srgb, var(--ac) 52%, var(--bd));
}

.lane-seg--top {
  left: 50%;
  top: 0;
  height: 17px;
  width: 1px;
  transform: translateX(-0.5px);
}

.lane-seg--bottom {
  left: 50%;
  top: 17px;
  bottom: 0;
  width: 1px;
  transform: translateX(-0.5px);
}

.lane-seg--elbow-r {
  left: 50%;
  top: 17px;
  right: 0;
  height: 1px;
  transform: translateY(-0.5px);
}

.lane-seg--elbow-l {
  left: 0;
  top: 17px;
  width: 50%;
  height: 1px;
  transform: translateY(-0.5px);
}

.tree-dot {
  position: absolute;
  left: 50%;
  top: 17px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  background: var(--t3);
  border: 1.5px solid var(--bg3);
  z-index: 1;
}

.is-active-branch .tree-dot {
  background: var(--ac);
}

.is-leaf .tree-dot {
  background: var(--ac);
  box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--ac) 22%, transparent);
}

.tree-preview {
  flex: 1;
  min-width: 0;
  padding: 8px 0;
  font-size: var(--text-xs);
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.tree-node-btn.is-leaf .tree-preview {
  font-weight: 500;
}

.tree-meta {
  flex-shrink: 0;
  display: inline-flex;
  align-items: flex-start;
  gap: 4px;
  padding-top: 9px;
}

.tree-time {
  font-size: var(--text-xxs);
  font-family: var(--font-tabular);
  color: var(--t3);
  white-space: nowrap;
  line-height: 1.3;
}

.tree-check-icon {
  color: var(--ac2);
  flex-shrink: 0;
}

:global([data-theme="light"]) .tree-check-icon {
  color: var(--ac);
}

.tree-status-icon {
  color: var(--t3);
  flex-shrink: 0;
}

.is-spin {
  animation: spin 1s linear infinite;
}

.popover-fade-enter-active,
.popover-fade-leave-active {
  transition: opacity .15s ease;
}

.popover-fade-enter-active .branch-popover,
.popover-fade-leave-active .branch-popover {
  transition: opacity .15s ease, transform .16s cubic-bezier(.22, 1, .36, 1);
}

.popover-fade-enter-from,
.popover-fade-leave-to {
  opacity: 0;
}

.popover-fade-enter-from .branch-popover,
.popover-fade-leave-to .branch-popover {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}
</style>
