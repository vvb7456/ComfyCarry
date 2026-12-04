import { watch, type Ref } from 'vue'

const obstructions = new Map<symbol, number>()

function syncCssVar() {
  let maxPx = 0
  for (const h of obstructions.values()) {
    if (h > maxPx) maxPx = h
  }
  if (maxPx > 0) {
    document.documentElement.style.setProperty('--bottom-obstruction-h', `${Math.ceil(maxPx)}px`)
  } else {
    document.documentElement.style.removeProperty('--bottom-obstruction-h')
  }
}

/**
 * 追踪固定在视口底部的障碍物高度（含其自身 bottom 偏移），聚合最大值写入
 * `:root` 的 `--bottom-obstruction-h`，供右下角 AI 浮窗等浮层自动避让。
 */
export function useBottomObstruction(element: Ref<HTMLElement | null>) {
  const id = Symbol('bottom-obstruction')
  watch(element, (el, _, onCleanup) => {
    if (!el) return
    const update = () => {
      const bottomOffset = parseFloat(window.getComputedStyle(el).bottom) || 0
      obstructions.set(id, Math.max(0, bottomOffset) + el.offsetHeight)
      syncCssVar()
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    update()
    observer?.observe(el)
    window.addEventListener('resize', update)
    onCleanup(() => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
      obstructions.delete(id)
      syncCssVar()
    })
  }, { flush: 'post' })
}
