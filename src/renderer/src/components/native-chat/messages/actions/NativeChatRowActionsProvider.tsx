import '../../selection-quotes/native-chat-side-chat-sources.css'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { useCallback, useMemo } from 'react'
import { isStructuredTab } from '#shared/agent-session/view/structured-agent-session-tab'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '#shared/execution-host/execution-host'
import { useAppStore } from '@/store'
import { requestNativeChatComposerFocus } from '@/lib/text-input/focus/native-chat-composer-focus-intent'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectNativeChatForkSourceOpenable } from './native-chat-fork-source-openable'
import { openDesktopStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { beginNativeChatSideChatPlacement } from './native-chat-side-chat-placement'
import { NativeChatSideChatSourcesContext } from '../../selection-quotes/native-chat-side-chat-sources-context'
import {
  useActiveSideChatIds,
  useSessionSideChatSources
} from '../../selection-quotes/side-chat-sources'
import {
  NativeChatForkContext,
  NativeChatForkedFromContext,
  NativeChatSideChatForkPointContext
} from '@/components/native-chat/messages/actions/native-chat-fork-context'
import { NativeChatRewindContext } from '@/components/native-chat/messages/actions/native-chat-rewind-context'
import { useNativeChatTabOwnerWorktreeId } from '@/lib/agent-session/tab-identity/use-native-chat-tab-owner'
import type { NativeChatStructuredViewProps } from '@/components/native-chat/native-chat-view-types'
import type { NativeChatRewindSurface } from '@/components/native-chat/messages/actions/use-native-chat-rewind-host'
import type { NativeChatPaneForks } from '@/components/native-chat/messages/actions/use-native-chat-fork'
import {
  NativeChatWaitingAgentMailContext,
  NativeChatWaitingAgentMailRowsContext,
  type NativeChatWaitingAgentMail
} from '@/components/native-chat/queue/NativeChatWaitingAgentMailActions'

/** What the pane's transcript rows offer: rewind on prompts, fork on responses, the chat a
 *  "Forked from" divider opens, and Steer and Delete on other agents' waiting mail. */
export function NativeChatRowActionsProvider({
  pane,
  chat,
  forks,
  children
}: {
  pane: Pick<NativeChatStructuredViewProps, 'sessionId' | 'tabId' | 'agent' | 'target'>
  chat: {
    rewind: { surface: NativeChatRewindSurface | undefined }
    waitingAgentMail: NativeChatWaitingAgentMail
    waitingAgentRows: readonly NativeChatMessage[]
  }
  /** The session's fork, shared with its `/fork` and `/btw` commands. */
  forks: NativeChatPaneForks
  children: React.ReactNode
}): React.JSX.Element {
  const worktreeId = useNativeChatTabOwnerWorktreeId(pane.tabId)
  const { agent, target } = pane
  // An unreachable host cannot open the source, so its divider shows plain words until it returns.
  const sourceOpenable = useAppStoreWithHostStatuses(
    (state, statuses) =>
      worktreeId !== null && selectNativeChatForkSourceOpenable(state, statuses, worktreeId, target)
  )
  // A fork and its source share a workspace and host.
  const openSource = useMemo(
    () =>
      worktreeId && sourceOpenable
        ? (sourceSessionId: string) =>
            void openDesktopStructuredSession(
              {
                kind: 'history',
                structuredSession: { sessionId: sourceSessionId, workspaceId: worktreeId },
                agent
              },
              { target, retry: 'open' }
            )
        : undefined,
    [agent, target, worktreeId, sourceOpenable]
  )
  const sourcesByItemId = useSessionSideChatSources(target, pane.sessionId)
  const activeSideChatIds = useActiveSideChatIds(worktreeId, pane.tabId)
  const openSideChat = useCallback(
    (sideSessionId: string, sideAgent?: string) => {
      if (!worktreeId) {
        return
      }
      const executionHostId =
        target.kind === 'local'
          ? LOCAL_EXECUTION_HOST_ID
          : toRuntimeExecutionHostId(target.environmentId)
      const state = useAppStore.getState()
      const tabs = state.unifiedTabsByWorktree[worktreeId] ?? []
      const existing = tabs.find((tab) => isStructuredTab(tab) && tab.entityId === sideSessionId)
      const parentGroupId = tabs.find((tab) => tab.id === pane.tabId)?.groupId
      if (existing) {
        if (parentGroupId && existing.groupId === parentGroupId) {
          const placement = beginNativeChatSideChatPlacement(worktreeId, pane.tabId)
          placement.settle({ sessionId: sideSessionId, executionHostId })
          return
        }
        state.activateTab(existing.id, { worktreeId })
        requestNativeChatComposerFocus(existing.id)
        return
      }
      if (!sourceOpenable) {
        return
      }
      const placement = beginNativeChatSideChatPlacement(worktreeId, pane.tabId)
      void openDesktopStructuredSession(
        {
          kind: 'history',
          structuredSession: { sessionId: sideSessionId, workspaceId: worktreeId },
          agent: sideAgent ?? agent
        },
        { target, retry: 'open' }
      ).then((opened) =>
        placement.settle(opened ? { sessionId: sideSessionId, executionHostId } : undefined)
      )
    },
    [agent, pane.tabId, sourceOpenable, target, worktreeId]
  )
  const sideChatSources = useMemo(
    () => ({ sourcesByItemId, activeSideChatIds, openSideChat }),
    [activeSideChatIds, openSideChat, sourcesByItemId]
  )
  return (
    <NativeChatRewindContext.Provider value={chat.rewind.surface}>
      <NativeChatForkContext.Provider value={forks.fork}>
        <NativeChatSideChatForkPointContext.Provider value={forks.sideChat?.reportForkPoint}>
          <NativeChatForkedFromContext.Provider value={openSource}>
            <NativeChatSideChatSourcesContext.Provider value={sideChatSources}>
              <NativeChatWaitingAgentMailContext.Provider value={chat.waitingAgentMail}>
                <NativeChatWaitingAgentMailRowsContext.Provider value={chat.waitingAgentRows}>
                  {children}
                </NativeChatWaitingAgentMailRowsContext.Provider>
              </NativeChatWaitingAgentMailContext.Provider>
            </NativeChatSideChatSourcesContext.Provider>
          </NativeChatForkedFromContext.Provider>
        </NativeChatSideChatForkPointContext.Provider>
      </NativeChatForkContext.Provider>
    </NativeChatRewindContext.Provider>
  )
}
