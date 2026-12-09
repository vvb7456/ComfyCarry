/**
 * Safari fires `keyCode === 229` on Enter confirming an IME candidate after `isComposing` flips false.
 * Always check both flags across every chat/question/sidebar input.
 */
export function isImeEvent(
  event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>,
): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229
}

/**
 * Measures the text before the caret in an offscreen cloned textarea so soft-wrapped lines count too.
 */
export function caretOnFirstLine(field: HTMLTextAreaElement): boolean {
  if (typeof document === 'undefined') return field.selectionStart === 0
  const probe = field.cloneNode(false) as HTMLTextAreaElement
  probe.removeAttribute('id')
  probe.removeAttribute('name')
  probe.setAttribute('aria-hidden', 'true')
  probe.tabIndex = -1
  Object.assign(probe.style, {
    position: 'absolute',
    visibility: 'hidden',
    pointerEvents: 'none',
    height: 'auto',
    minHeight: '0px',
    maxHeight: 'none',
    overflow: 'hidden',
    width: `${field.offsetWidth}px`,
  })
  const parent = field.parentElement ?? document.body
  parent.appendChild(probe)
  try {
    probe.value = field.value.slice(0, field.selectionStart ?? 0)
    const before = probe.scrollHeight
    probe.value = ''
    const single = probe.scrollHeight
    return before <= single
  } finally {
    probe.remove()
  }
}

export interface ClipboardLike {
  readonly types: ArrayLike<string>
  readonly items: ArrayLike<Pick<DataTransferItem, 'kind'>>
}

/**
 * Word/Excel/Office apps attach both `text/rtf` and a rendered screenshot image beside `text/plain`;
 * those should paste as plain text rather than an unwanted image attachment.
 * Browsers' "Copy image" includes `text/plain` + `text/html` + file item, never `text/rtf`.
 */
export function shouldHandlePasteAsAttachment(
  clipboard: ClipboardLike | null | undefined,
  readClipboardImage = false,
): boolean {
  const types = Array.from(clipboard?.types ?? [])

  if (types.includes('text/plain') && types.includes('text/rtf')) {
    return false
  }

  if (Array.from(clipboard?.items ?? []).some(item => item.kind === 'file')) {
    return true
  }

  if (types.some(type => type.startsWith('text/'))) {
    return false
  }

  return readClipboardImage
}
