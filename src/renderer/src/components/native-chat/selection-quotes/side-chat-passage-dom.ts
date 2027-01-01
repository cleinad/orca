import {
  createSideChatPassage,
  findSideChatPassage,
  type SideChatPassage
} from '#shared/native-chat/side-chat/side-chat-passage'
import { selectedTextEdges } from '#shared/native-chat/input/quotes/selection-edge-walker'

export const SIDE_CHAT_QUOTE_ITEM_ATTR = 'data-native-chat-quote-item-id'
const QUOTE_SOURCE_SELECTOR = '[data-native-chat-quote-source]'
const MATH_SELECTOR = '[data-math-source]'
const CONTROL_SELECTOR = 'button, input, textarea, select, [role=button], [contenteditable]'
const EXCLUDED_SELECTOR = `${CONTROL_SELECTOR}, [data-native-chat-secret], [data-native-chat-find-skip], [hidden], [aria-hidden=true], script, style, template, noscript, svg`
const BLOCK_SELECTOR =
  'address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul'

type TextChunk = { node: Text | Element; start: number; end: number }

const isText = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE

function mathWrapperOf(node: Node | null): HTMLElement | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null)
  return element?.closest<HTMLElement>(MATH_SELECTOR) ?? null
}

function excludedAncestor(node: Node): Element | null {
  const element = node instanceof Element ? node : node.parentElement
  return element?.closest(EXCLUDED_SELECTOR) ?? null
}

function readAssistantText(root: HTMLElement): { text: string; chunks: TextChunk[] } {
  const parts: string[] = []
  const chunks: TextChunk[] = []
  let length = 0
  let separator = false

  const append = (node: Text | Element, text: string): void => {
    if (separator && length > 0) {
      parts.push('\n')
      length += 1
    }
    separator = false
    chunks.push({ node, start: length, end: length + text.length })
    parts.push(text)
    length += text.length
  }

  const visit = (node: Node): void => {
    if (isText(node)) {
      if (node.length > 0) {
        append(node, node.data)
      }
      return
    }
    if (!(node instanceof Element)) {
      return
    }
    if (node.matches(EXCLUDED_SELECTOR)) {
      return
    }
    const block = node.matches(BLOCK_SELECTOR)
    if (block || node.tagName === 'BR') {
      separator = true
    }
    if (node.matches(MATH_SELECTOR)) {
      append(node, node.getAttribute('data-math-source')?.trim() ?? '')
    } else {
      for (const child of node.childNodes) {
        visit(child)
      }
    }
    if (block) {
      separator = true
    }
  }

  visit(root)
  return { text: parts.join(''), chunks }
}

function isUsableRange(root: HTMLElement, range: Range): boolean {
  return (
    !range.collapsed &&
    root.contains(range.startContainer) &&
    root.contains(range.endContainer) &&
    excludedAncestor(range.startContainer) === null &&
    excludedAncestor(range.endContainer) === null
  )
}

function rawTextOffset(text: string, normalizedOffset: number): number {
  let offset = 0
  for (const match of text.matchAll(/\s+|\S+/g)) {
    const whitespace = /\s/.test(match[0][0]!)
    const length = whitespace ? 1 : match[0].length
    if (normalizedOffset <= offset + length) {
      return (
        match.index +
        (whitespace && normalizedOffset > offset ? match[0].length : normalizedOffset - offset)
      )
    }
    offset += length
  }
  return text.length
}

/** Captures a stable passage anchor for a selection inside a chat reply; null outside a marked reply. */
export function captureSideChatPassage(
  root: HTMLElement,
  sourceRange: Range
): SideChatPassage | null {
  if (sourceRange.collapsed) {
    return null
  }
  const range = sourceRange.cloneRange()
  const edges = selectedTextEdges(range)
  if (!edges) {
    return null
  }
  const source = edges.first.parentElement?.closest<HTMLElement>(QUOTE_SOURCE_SELECTOR)
  if (!source || !root.contains(source)) {
    return null
  }
  const itemId = source.getAttribute(SIDE_CHAT_QUOTE_ITEM_ATTR)
  if (!itemId) {
    return null
  }
  const startFormula = mathWrapperOf(edges.first)
  const endFormula = mathWrapperOf(edges.last)
  if (startFormula && source.contains(startFormula)) {
    range.setStartBefore(startFormula)
  } else {
    range.setStart(edges.first, edges.first === range.startContainer ? range.startOffset : 0)
  }
  if (endFormula && source.contains(endFormula)) {
    range.setEndAfter(endFormula)
  } else {
    range.setEnd(
      edges.last,
      edges.last === range.endContainer ? range.endOffset : edges.last.length
    )
  }
  if (!isUsableRange(source, range)) {
    return null
  }
  const stream = readAssistantText(source)
  let rawStart: number | null = null
  let rawEnd = 0
  for (const chunk of stream.chunks) {
    if (!range.intersectsNode(chunk.node)) {
      continue
    }
    const start = range.startContainer === chunk.node ? range.startOffset : 0
    const end = range.endContainer === chunk.node ? range.endOffset : chunk.end - chunk.start
    if (start === end) {
      continue
    }
    rawStart ??= chunk.start + start
    rawEnd = chunk.start + end
  }
  return rawStart === null ? null : createSideChatPassage(itemId, stream.text, rawStart, rawEnd)
}

/** Resolves a saved side-chat passage back to a DOM Range inside `root`. */
export function resolveSideChatPassageRange(
  root: HTMLElement,
  passage: SideChatPassage
): Range | null {
  if (excludedAncestor(root) !== null) {
    return null
  }
  const stream = readAssistantText(root)
  const match = findSideChatPassage(stream.text, passage)
  if (match === null) {
    return null
  }
  const start = rawTextOffset(stream.text, match.start)
  const end = rawTextOffset(stream.text, match.end)
  const first = stream.chunks.find((chunk) => chunk.end > start)
  const last = stream.chunks.findLast((chunk) => chunk.start < end)
  if (first === undefined || last === undefined) {
    return null
  }
  const range = root.ownerDocument.createRange()
  if (isText(first.node)) {
    range.setStart(first.node, Math.max(0, start - first.start))
  } else {
    range.setStartBefore(first.node)
  }
  if (isText(last.node)) {
    range.setEnd(last.node, Math.min(last.node.length, end - last.start))
  } else {
    range.setEndAfter(last.node)
  }
  return isUsableRange(root, range) ? range : null
}
