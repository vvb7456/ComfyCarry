const CHROME_SELECTOR = [
  'button',
  'textarea',
  'select',
  'script',
  'style',
  'template',
  'svg',
  '[aria-hidden="true"]',
  '.sr-only',
  '[data-stream-markdown="code-block-header"]',
  '[data-stream-markdown="actions"]',
  '[data-stream-markdown="table-controls"]',
  '[data-stream-markdown="zoom-controls"]',
  '[data-stream-markdown="image-download-button"]',
  '[data-stream-markdown="image-mask"]',
  '[data-stream-markdown="fade-overlay"]',
  '[data-stream-markdown="caret"]',
  '[data-stream-markdown="tooltip"]',
  '[data-stream-markdown="dropdown"]',
].join(',')

const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'HR',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'CODE',
  'STRONG',
  'B',
  'EM',
  'I',
  'DEL',
  'S',
  'U',
  'SUB',
  'SUP',
  'A',
  'TABLE',
  'THEAD',
  'TBODY',
  'TFOOT',
  'TR',
  'TH',
  'TD',
  'IMG',
])

const ALLOWED_ATTRS: Record<string, Set<string>> = {
  A: new Set(['href']),
  IMG: new Set(['src', 'alt']),
  TD: new Set(['colspan', 'rowspan']),
  TH: new Set(['colspan', 'rowspan']),
  OL: new Set(['start']),
}

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'TABLE',
  'TR',
  'HR',
])

function extractCodeText(el: Element): string {
  const lines = el.querySelectorAll<HTMLElement>('[data-stream-markdown="code-line"], .line')
  if (lines.length > 0) {
    return Array.from(lines, (line) => (line.textContent ?? '').replace(/\r?\n$/, '')).join('\n')
  }
  return el.textContent ?? ''
}

function sanitizeNode(node: Node, doc: Document): Node | DocumentFragment | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return doc.createTextNode(node.nodeValue ?? '')
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null

  const el = node as Element
  const tag = el.tagName.toUpperCase()

  if (tag === 'INPUT') {
    const input = el as HTMLInputElement
    if (input.type === 'checkbox') {
      return doc.createTextNode(input.checked ? '[x] ' : '[ ] ')
    }
    return null
  }

  if (el.matches(CHROME_SELECTOR)) return null

  if (tag === 'PRE') {
    const pre = doc.createElement('pre')
    const code = doc.createElement('code')
    code.textContent = extractCodeText(el)
    pre.appendChild(code)
    return pre
  }

  if (tag === 'A' && el.hasAttribute('data-local-link')) {
    const frag = doc.createDocumentFragment()
    for (const child of Array.from(el.childNodes)) {
      const clean = sanitizeNode(child, doc)
      if (clean) frag.appendChild(clean)
    }
    return frag
  }

  if (!ALLOWED_TAGS.has(tag)) {
    const frag = doc.createDocumentFragment()
    for (const child of Array.from(el.childNodes)) {
      const clean = sanitizeNode(child, doc)
      if (clean) frag.appendChild(clean)
    }
    return frag
  }

  const out = doc.createElement(tag.toLowerCase())
  const allowedAttrSet = ALLOWED_ATTRS[tag]
  if (allowedAttrSet) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (!allowedAttrSet.has(name)) continue
      if (name === 'href' && !/^(?:https?:|mailto:|#)/i.test(attr.value.trim())) continue
      out.setAttribute(name, attr.value)
    }
  }

  for (const child of Array.from(el.childNodes)) {
    const clean = sanitizeNode(child, doc)
    if (clean) out.appendChild(clean)
  }

  return out
}

function serializePlainText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.nodeValue ?? ''
  }
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
    return ''
  }

  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element
    const tag = el.tagName.toUpperCase()
    if (tag === 'BR') return '\n'
    if (tag === 'HR') return '\n---\n'
    if (tag === 'PRE') return `${el.textContent ?? ''}\n\n`
    if (tag === 'TR') {
      const cells = Array.from(el.children)
        .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
        .map((c) => serializePlainText(c).replace(/\s+/g, ' ').trim())
      return `${cells.join('\t')}\n`
    }
    if (tag === 'LI') {
      const inner = Array.from(el.childNodes).map(serializePlainText).join('').trim()
      return `${inner}\n`
    }
    if (BLOCK_TAGS.has(tag)) {
      const inner = Array.from(el.childNodes).map(serializePlainText).join('')
      if (!inner) return ''
      return `${inner.replace(/^\n+|\n+$/g, '')}\n\n`
    }
  }

  return Array.from(node.childNodes).map(serializePlainText).join('')
}

export function handleMarkdownCopy(event: ClipboardEvent, root: HTMLElement | null): void {
  const clipboard = event.clipboardData
  if (!clipboard || !root || typeof window === 'undefined') return

  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return

  const anchor = selection.anchorNode
  const focus = selection.focusNode
  if (!anchor || !focus || !root.contains(anchor) || !root.contains(focus)) return

  const range = selection.getRangeAt(0)
  const ancestorEl = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
    ? (range.commonAncestorContainer as Element)
    : range.commonAncestorContainer.parentElement

  const fragment = range.cloneContents()
  const scratch = document.createElement('div')
  scratch.appendChild(fragment)

  // 选区完全落在单个代码块内部时，保留纯代码换行语义
  const insidePre = Boolean(ancestorEl?.closest('pre'))
  if (insidePre) {
    for (const el of Array.from(scratch.querySelectorAll(CHROME_SELECTOR))) {
      el.remove()
    }
    const codeText = extractCodeText(scratch)
    if (!codeText) return
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = codeText
    pre.appendChild(code)
    clipboard.setData('text/plain', codeText)
    clipboard.setData('text/html', pre.outerHTML)
    event.preventDefault()
    return
  }

  const cleanContainer = document.createElement('div')
  const insideInlineCode = Boolean(ancestorEl?.closest('code')) && !scratch.querySelector('code')
  const targetParent = insideInlineCode
    ? cleanContainer.appendChild(document.createElement('code'))
    : cleanContainer

  for (const child of Array.from(scratch.childNodes)) {
    const clean = sanitizeNode(child, document)
    if (clean) targetParent.appendChild(clean)
  }

  const cleanHtml = cleanContainer.innerHTML
  const cleanText = serializePlainText(cleanContainer)
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')

  if (!cleanText && !cleanHtml) return

  clipboard.setData('text/plain', cleanText)
  clipboard.setData('text/html', cleanHtml)
  event.preventDefault()
}
