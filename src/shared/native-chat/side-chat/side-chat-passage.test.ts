import { describe, expect, it } from 'vitest'
import {
  createSideChatPassage,
  findSideChatPassage,
  readSideChatPassage,
  SIDE_CHAT_PASSAGE_CONTEXT_LENGTH,
  SIDE_CHAT_PASSAGE_MAX_TEXT_LENGTH,
  sideChatPassagesEqual
} from './side-chat-passage'
import { ForkSource } from '../../rpc-contract/structured-agent-session/structured-agent-session-resume-params'
import { applyAgentSessionConversationNames } from '../../agent-session/conversation-naming/agent-session-conversation-names'
import type { AgentSessionConversationName } from '../../agent-session/agent-session-wire'

describe('side-chat-passage', () => {
  it('captures normalized offsets with surrounding context and disambiguates repeated quotes', () => {
    const text = 'Alpha   beta gamma.\nSecond beta delta.\nThird beta epsilon.'
    const secondIndex = text.indexOf('beta delta')
    const passage = createSideChatPassage('item-1', text, secondIndex, secondIndex + 4)
    expect(passage).not.toBeNull()
    expect(passage?.itemId).toBe('item-1')
    expect(passage?.text).toBe('beta')

    // Re-matching after extra whitespace drift still finds the exact second occurrence via prefix/suffix.
    const drifted = 'Intro added. Alpha beta gamma. Second   beta   delta. Third beta epsilon.'
    const found = findSideChatPassage(drifted, passage!)
    expect(found).not.toBeNull()
    const normalizedDrifted = drifted.replace(/\s+/g, ' ')
    expect(normalizedDrifted.slice(found!.start, found!.end)).toBe('beta')
    expect(normalizedDrifted.slice(found!.start - 7, found!.end + 6)).toBe('Second beta delta')
  })

  it('rejects malformed or out-of-bounds passages in both runtime reader and ForkSource schema', () => {
    const valid = createSideChatPassage('item-2', 'Hello world from Orca', 6, 11)!
    const validSessionId = '11111111-1111-4111-8111-111111111111'
    expect(readSideChatPassage(valid)).toEqual(valid)
    expect(
      ForkSource.safeParse({
        sessionId: validSessionId,
        throughItemId: 'item-2',
        passage: valid
      }).success
    ).toBe(true)

    expect(readSideChatPassage({ ...valid, start: 11, end: 11 })).toBeUndefined()
    expect(readSideChatPassage({ ...valid, text: '   ' })).toBeUndefined()
    expect(
      readSideChatPassage({ ...valid, text: 'a'.repeat(SIDE_CHAT_PASSAGE_MAX_TEXT_LENGTH + 1) })
    ).toBeUndefined()
    expect(
      readSideChatPassage({
        ...valid,
        prefix: 'p'.repeat(SIDE_CHAT_PASSAGE_CONTEXT_LENGTH + 1)
      })
    ).toBeUndefined()
    expect(
      ForkSource.safeParse({
        sessionId: validSessionId,
        throughItemId: 'item-2',
        passage: { ...valid, start: 10, end: 5 }
      }).success
    ).toBe(false)
  })

  it('preserves forkedFrom.passage through conversation-name status folding', () => {
    const passage = createSideChatPassage('item-3', 'Explain this invariant carefully.', 8, 22)!
    const names = new Map<string, AgentSessionConversationName>()
    const changed = applyAgentSessionConversationNames(names, {
      type: 'snapshot',
      sessions: [],
      conversationNames: [
        {
          sessionId: 'side-1',
          conversationName: 'Side question',
          forkedFrom: { sessionId: 'parent-1', plainName: true, passage }
        }
      ]
    })
    expect(changed).toHaveLength(1)
    expect(sideChatPassagesEqual(names.get('side-1')?.forkedFrom?.passage, passage)).toBe(true)
  })
})
