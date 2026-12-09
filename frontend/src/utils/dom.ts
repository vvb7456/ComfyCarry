export interface FindScrollParentOptions {
  /** 仅匹配当前实际存在纵向溢出的滚动容器（`scrollHeight > clientHeight`）。 */
  requireOverflow?: boolean
  /** 将遗留的 `overflow-y: overlay` 也视为可滚动容器（默认 false，仅 `auto`/`scroll`）。 */
  includeOverlay?: boolean
}

export function findScrollParent(
  el: HTMLElement | null | undefined,
  opts?: FindScrollParentOptions,
): HTMLElement | null {
  const requireOverflow = opts?.requireOverflow ?? false
  const includeOverlay = opts?.includeOverlay ?? false
  let cur = el?.parentElement ?? null
  while (cur) {
    const oy = window.getComputedStyle(cur).overflowY
    const isScrollable = oy === 'auto' || oy === 'scroll' || (includeOverlay && oy === 'overlay')
    if (isScrollable && (!requireOverflow || cur.scrollHeight > cur.clientHeight)) {
      return cur
    }
    cur = cur.parentElement
  }
  return null
}
