import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  sideChatPassagesEqual,
  type SideChatPassage
} from '#shared/native-chat/side-chat/side-chat-passage'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { isStructuredTab } from '#shared/agent-session/view/structured-agent-session-tab'
import {
  getStructuredAgentSessionStatusFeed,
  type StructuredAgentSessionStatusFeedOwner
} from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { resolveSideChatPassageRange } from './side-chat-passage-dom'

/** A passage of a parent reply that a side chat was asked about. */
export type SideChatSource = {
  /** Null while the side chat is still being created. */
  sessionId: string | null
  passage: SideChatPassage
  agent?: string
}

const EMPTY_SOURCES: readonly SideChatSource[] = Object.freeze([])
const EMPTY_BY_ITEM: ReadonlyMap<string, readonly SideChatSource[]> = new Map()
const EMPTY_IDS: ReadonlySet<string> = new Set()

const pendingByParent = new Map<string, readonly SideChatSource[]>()
const pendingListeners = new Set<() => void>()

function notifyPending(): void {
  for (const listener of pendingListeners) {
    listener()
  }
}

/** Shows the highlight on the click that asks, before the fork RPC returns. */
export function addPendingSideChatSource(
  parentSessionId: string,
  passage: SideChatPassage
): () => void {
  const entry: SideChatSource = { sessionId: null, passage }
  pendingByParent.set(parentSessionId, [
    ...(pendingByParent.get(parentSessionId) ?? EMPTY_SOURCES),
    entry
  ])
  notifyPending()
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    const rest = (pendingByParent.get(parentSessionId) ?? EMPTY_SOURCES).filter(
      (candidate) => candidate !== entry
    )
    if (rest.length === 0) {
      pendingByParent.delete(parentSessionId)
    } else {
      pendingByParent.set(parentSessionId, rest)
    }
    notifyPending()
  }
}

function subscribePending(listener: () => void): () => void {
  pendingListeners.add(listener)
  return () => {
    pendingListeners.delete(listener)
  }
}

function sameSourceList(a: readonly SideChatSource[], b: readonly SideChatSource[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (entry, index) =>
        entry.sessionId === b[index]!.sessionId &&
        entry.agent === b[index]!.agent &&
        sideChatPassagesEqual(entry.passage, b[index]!.passage)
    )
  )
}

function groupByItem(
  sources: readonly SideChatSource[],
  previous: ReadonlyMap<string, readonly SideChatSource[]>
): ReadonlyMap<string, readonly SideChatSource[]> {
  if (sources.length === 0) {
    return EMPTY_BY_ITEM
  }
  const grouped = new Map<string, SideChatSource[]>()
  for (const source of sources) {
    const list = grouped.get(source.passage.itemId)
    if (list) {
      list.push(source)
    } else {
      grouped.set(source.passage.itemId, [source])
    }
  }
  let unchanged = grouped.size === previous.size
  const next = new Map<string, readonly SideChatSource[]>()
  for (const [itemId, list] of grouped) {
    const prior = previous.get(itemId)
    if (prior && sameSourceList(prior, list)) {
      next.set(itemId, prior)
    } else {
      unchanged = false
      next.set(itemId, list)
    }
  }
  return unchanged ? previous : next
}

type CachedParentSources = {
  namingRevision: number
  pending: readonly SideChatSource[]
  byItem: ReadonlyMap<string, readonly SideChatSource[]>
}

const feedSourceCaches = new WeakMap<
  StructuredAgentSessionStatusFeedOwner,
  Map<string, CachedParentSources>
>()

function readCachedSessionSideChatSources(
  feed: StructuredAgentSessionStatusFeedOwner,
  parentSessionId: string,
  namingRevision: number,
  pending: readonly SideChatSource[]
): ReadonlyMap<string, readonly SideChatSource[]> {
  let byParent = feedSourceCaches.get(feed)
  if (!byParent) {
    byParent = new Map()
    feedSourceCaches.set(feed, byParent)
  }
  const prior = byParent.get(parentSessionId)
  if (prior && prior.namingRevision === namingRevision && prior.pending === pending) {
    return prior.byItem
  }
  const stored: SideChatSource[] = []
  for (const note of feed.getNamingSnapshot().values()) {
    if (note.forkedFrom?.sessionId !== parentSessionId || !note.forkedFrom.passage) {
      continue
    }
    stored.push({
      sessionId: note.sessionId,
      passage: note.forkedFrom.passage,
      ...(note.agent ? { agent: note.agent } : {})
    })
  }
  const combined =
    pending.length === 0
      ? stored
      : [
          ...stored,
          ...pending.filter(
            (entry) => !stored.some((saved) => sideChatPassagesEqual(saved.passage, entry.passage))
          )
        ]
  const next = groupByItem(combined, prior?.byItem ?? EMPTY_BY_ITEM)
  byParent.set(parentSessionId, { namingRevision, pending, byItem: next })
  return next
}

/** Side-chat sources for `parentSessionId`, keyed by message item ID with stable per-item arrays. */
export function useSessionSideChatSources(
  target: RuntimeClientTarget,
  parentSessionId: string
): ReadonlyMap<string, readonly SideChatSource[]> {
  const feed = getStructuredAgentSessionStatusFeed(target)
  useEffect(() => feed.activate(), [feed])
  const subscribeFeed = useCallback(
    (listener: () => void) => feed.subscribe(() => listener()),
    [feed]
  )
  const namingRevision = useSyncExternalStore(subscribeFeed, () => feed.getNamingRevision())
  const pending = useSyncExternalStore(
    subscribePending,
    () => pendingByParent.get(parentSessionId) ?? EMPTY_SOURCES
  )
  return useMemo(
    () => readCachedSessionSideChatSources(feed, parentSessionId, namingRevision, pending),
    [feed, namingRevision, parentSessionId, pending]
  )
}

/** Session IDs currently shown in sibling panes of `parentTabId` within `worktreeId`. */
export function useActiveSideChatIds(
  worktreeId: string | null,
  parentTabId: string
): ReadonlySet<string> {
  const activeKey = useAppStoreFields(['groupsByWorktree', 'unifiedTabsByWorktree'], (state) => {
    if (!worktreeId) {
      return ''
    }
    const tabs = state.unifiedTabsByWorktree[worktreeId]
    const groups = state.groupsByWorktree[worktreeId]
    if (!tabs || !groups || groups.length < 2) {
      return ''
    }
    const parentGroupId = tabs.find((tab) => tab.id === parentTabId)?.groupId
    const ids: string[] = []
    for (const group of groups) {
      if (group.id === parentGroupId || !group.activeTabId) {
        continue
      }
      const activeTab = tabs.find((tab) => tab.id === group.activeTabId)
      if (activeTab && isStructuredTab(activeTab)) {
        ids.push(activeTab.entityId)
      }
    }
    return ids.join('\n')
  })
  return useMemo(() => (activeKey ? new Set(activeKey.split('\n')) : EMPTY_IDS), [activeKey])
}

const HIGHLIGHT = 'orca-side-chat-source'
const ACTIVE_HIGHLIGHT = 'orca-side-chat-source-active'
const HOVER_HIGHLIGHT = 'orca-side-chat-source-hover'
const ACTIVE_HOVER_HIGHLIGHT = 'orca-side-chat-source-active-hover'
const MARKER = 'data-side-chat-sources'
const FORMULA_ATTRIBUTE = 'data-side-chat-source'
const FORMULA_HOVER_ATTRIBUTE = 'data-side-chat-source-hover'
const MATH_SELECTOR = '[data-math-source]'

type WindowHighlightRegistry = {
  normal: Highlight
  active: Highlight
  hover: Highlight
  activeHover: Highlight
  painters: number
}

const registries = new WeakMap<Window, WindowHighlightRegistry>()

function windowRegistry(view: (Window & typeof globalThis) | null): WindowHighlightRegistry | null {
  if (!view) {
    return null
  }
  const existing = registries.get(view)
  if (existing) {
    return existing
  }
  if (view.Highlight === undefined || !view.CSS?.highlights) {
    return null
  }
  const registry: WindowHighlightRegistry = {
    normal: new view.Highlight(),
    active: new view.Highlight(),
    hover: new view.Highlight(),
    activeHover: new view.Highlight(),
    painters: 0
  }
  // Beneath find matches and selection highlights, which carry their own stronger colors.
  for (const highlight of [
    registry.normal,
    registry.active,
    registry.hover,
    registry.activeHover
  ]) {
    highlight.priority = -1
  }
  view.CSS.highlights.set(HIGHLIGHT, registry.normal)
  view.CSS.highlights.set(ACTIVE_HIGHLIGHT, registry.active)
  view.CSS.highlights.set(HOVER_HIGHLIGHT, registry.hover)
  view.CSS.highlights.set(ACTIVE_HOVER_HIGHLIGHT, registry.activeHover)
  registries.set(view, registry)
  return registry
}

type PaintedSource = {
  source: SideChatSource
  active: boolean
  ranges: Range[]
  formulas: HTMLElement[]
}

/**
 * Paints `sources` in the reply under `root` and repaints when its DOM changes (e.g. late syntax
 * highlighting or KaTeX math). Formulas take a whole tint instead of a text highlight.
 */
export function paintSideChatSources(
  root: HTMLElement,
  sources: readonly SideChatSource[],
  activeSessionIds: ReadonlySet<string>
): {
  dispose: () => void
  sourceAt: (event: MouseEvent) => SideChatSource | null
  setHovered: (source: SideChatSource | null) => void
} {
  const doc = root.ownerDocument
  const shared = windowRegistry(doc.defaultView)
  let painted: PaintedSource[] = []
  let hovered: SideChatSource | null = null

  const highlightFor = (entry: PaintedSource, hover: boolean): Highlight | undefined =>
    hover
      ? entry.active
        ? shared?.activeHover
        : shared?.hover
      : entry.active
        ? shared?.active
        : shared?.normal

  const shade = (entry: PaintedSource, hover: boolean): void => {
    for (const range of entry.ranges) {
      highlightFor(entry, !hover)?.delete(range)
      highlightFor(entry, hover)?.add(range)
    }
    for (const formula of entry.formulas) {
      if (hover) {
        formula.setAttribute(FORMULA_HOVER_ATTRIBUTE, '')
      } else {
        formula.removeAttribute(FORMULA_HOVER_ATTRIBUTE)
      }
    }
  }

  const clear = (): void => {
    for (const entry of painted) {
      for (const range of entry.ranges) {
        highlightFor(entry, false)?.delete(range)
        highlightFor(entry, true)?.delete(range)
      }
      for (const formula of entry.formulas) {
        formula.removeAttribute(FORMULA_ATTRIBUTE)
        formula.removeAttribute(FORMULA_HOVER_ATTRIBUTE)
      }
    }
    painted = []
  }

  const paint = (): void => {
    clear()
    const formulaTints = new Map<HTMLElement, boolean>()
    for (const source of sources) {
      const range = resolveSideChatPassageRange(root, source.passage)
      if (!range) {
        continue
      }
      const active = source.sessionId !== null && activeSessionIds.has(source.sessionId)
      const entry: PaintedSource = { source, active, ranges: [], formulas: [] }
      const ancestor = range.commonAncestorContainer
      const container = ancestor instanceof Element ? ancestor : ancestor.parentElement
      let rest = range.cloneRange()
      for (const formula of container?.querySelectorAll<HTMLElement>(MATH_SELECTOR) ?? []) {
        if (!range.intersectsNode(formula)) {
          continue
        }
        rest.setEndBefore(formula)
        if (!rest.collapsed) {
          entry.ranges.push(rest)
        }
        entry.formulas.push(formula)
        formulaTints.set(formula, (formulaTints.get(formula) ?? false) || active)
        rest = range.cloneRange()
        rest.setStartAfter(formula)
      }
      if (!rest.collapsed) {
        entry.ranges.push(rest)
      }
      for (const part of entry.ranges) {
        highlightFor(entry, false)?.add(part)
      }
      painted.push(entry)
    }
    for (const [formula, active] of formulaTints) {
      formula.setAttribute(FORMULA_ATTRIBUTE, active ? 'active' : '')
    }
    for (const entry of painted) {
      if (entry.source === hovered) {
        shade(entry, true)
      }
    }
  }

  if (shared) {
    shared.painters += 1
  }
  doc.documentElement.setAttribute(MARKER, '')
  paint()
  // Attribute changes are not observed, so formula tints do not trigger a repaint loop.
  const observer = new MutationObserver(paint)
  observer.observe(root, { childList: true, subtree: true, characterData: true })

  return {
    dispose: () => {
      observer.disconnect()
      clear()
      if (shared) {
        shared.painters -= 1
      }
      if (!shared || shared.painters === 0) {
        doc.documentElement.removeAttribute(MARKER)
      }
    },
    sourceAt: (event) => {
      let hit: PaintedSource | null = null
      const target = event.target instanceof Node ? event.target : null
      for (const entry of painted) {
        const inFormula =
          target !== null && entry.formulas.some((formula) => formula.contains(target))
        const inText =
          inFormula ||
          entry.ranges.some((range) =>
            Array.from(range.getClientRects()).some(
              (rect) =>
                event.clientX >= rect.left &&
                event.clientX <= rect.right &&
                event.clientY >= rect.top &&
                event.clientY <= rect.bottom
            )
          )
        if (!inText) {
          continue
        }
        if (!hit || entry.source.passage.text.length < hit.source.passage.text.length) {
          hit = entry
        }
      }
      return hit?.source ?? null
    },
    setHovered: (source) => {
      if (source === hovered) {
        return
      }
      for (const entry of painted) {
        if (entry.source === hovered) {
          shade(entry, false)
        }
        if (entry.source === source) {
          shade(entry, true)
        }
      }
      hovered = source
    }
  }
}
