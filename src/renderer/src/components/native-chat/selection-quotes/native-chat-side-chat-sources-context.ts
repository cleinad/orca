import { createContext } from 'react'
import type { SideChatSource } from './side-chat-sources'

type NativeChatSideChatSourcesSurface = {
  sourcesByItemId: ReadonlyMap<string, readonly SideChatSource[]>
  activeSideChatIds: ReadonlySet<string>
  openSideChat: (sessionId: string, agent?: string) => void
}

/** Side-chat source passages for the current chat's assistant messages; absent outside structured chats. */
export const NativeChatSideChatSourcesContext = createContext<
  NativeChatSideChatSourcesSurface | undefined
>(undefined)
