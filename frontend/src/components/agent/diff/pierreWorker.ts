import { WorkerPoolManager } from '@pierre/diffs/worker'
// 使用 portable 单文件 Worker，兼容默认 Vite IIFE worker 构建且避免多 chunk 动态加载问题。
import DiffsWorker from '@pierre/diffs/worker/worker-portable.js?worker'
import { PIERRE_HIGHLIGHT_OPTIONS, ensurePierreThemesRegistered } from './pierreTheme'

export type PoolLineDiffMode = 'word-line' | 'none'

export type PoolReadiness = 'none' | 'ready' | 'initializing' | 'broken'

/** Worker 池初始化超时后降级主线程渲染，避免大文件或 Safari 环境挂死。 */
export const POOL_INIT_TIMEOUT_MS = 10_000

let wordLinePool: WorkerPoolManager | undefined
let plainPool: WorkerPoolManager | undefined

function createPool(lineDiffType: PoolLineDiffMode): WorkerPoolManager {
  ensurePierreThemesRegistered()

  const pool = new WorkerPoolManager(
    {
      workerFactory: () => new DiffsWorker(),
      // poolSize 设为 2 而非默认 8，降低内存占用并避免 Safari 启动多 Worker 卡顿。
      poolSize: 2,
    },
    {
      ...PIERRE_HIGHLIGHT_OPTIONS,
      lineDiffType,
      // Worker 池渲染选项优先于单组件选项，none 池专供超大文件兜底，关闭词级 Diff 与高亮。
      ...(lineDiffType === 'none'
        ? { maxLineDiffLength: 0, tokenizeMaxLineLength: 1 }
        : { maxLineDiffLength: 1000, tokenizeMaxLineLength: 1000 }),
    },
  )

  void pool.initialize().catch(() => {
    // 失败时由 readPoolState 返回 broken，调用方自动回退主线程渲染。
  })

  return pool
}

export function getWorkerPool(mode: PoolLineDiffMode = 'word-line'): WorkerPoolManager | undefined {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return undefined

  if (mode === 'none') {
    if (!plainPool) plainPool = createPool('none')
    return plainPool
  }

  if (!wordLinePool) wordLinePool = createPool('word-line')
  return wordLinePool
}

export function readPoolState(pool: WorkerPoolManager | undefined): PoolReadiness {
  if (!pool) return 'none'
  if (pool.isInitialized()) return 'ready'
  return pool.isWorkingPool() ? 'initializing' : 'broken'
}

export function terminateWorkerPools(): void {
  wordLinePool?.terminate()
  wordLinePool = undefined
  plainPool?.terminate()
  plainPool = undefined
}
