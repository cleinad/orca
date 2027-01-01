import * as z from 'zod'
import {
  SIDE_CHAT_PASSAGE_CONTEXT_LENGTH,
  SIDE_CHAT_PASSAGE_MAX_TEXT_LENGTH
} from '../../native-chat/side-chat/side-chat-passage'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { Identifier, SessionId, WorkspaceIdentifier } from './structured-agent-session-identifiers'

/** Identity only: derive transcript/account paths host-side so clients cannot choose imported files or credential directories. */
export const ResumeSource = lazyZodSchema(() =>
  z
    .object({
      providerSessionId: Identifier('Invalid provider session id'),
      cliSource: z
        .object({
          workspaceId: WorkspaceIdentifier,
          paneKey: Identifier('Invalid pane key')
        })
        .strict()
        .optional()
    })
    .strict()
)

const SideChatPassageParam = lazyZodSchema(() =>
  z
    .object({
      itemId: Identifier('Invalid passage item id'),
      text: z.string().min(1).max(SIDE_CHAT_PASSAGE_MAX_TEXT_LENGTH),
      start: z.number().int().min(0),
      end: z.number().int().min(1),
      prefix: z.string().max(SIDE_CHAT_PASSAGE_CONTEXT_LENGTH),
      suffix: z.string().max(SIDE_CHAT_PASSAGE_CONTEXT_LENGTH)
    })
    .strict()
    .refine((value) => value.end > value.start && value.text.trim().length > 0, {
      message: 'Invalid side chat passage range'
    })
)

/** Native-history fork: the host resolves the provider cut from the source chat's own transcript. */
export const ForkSource = lazyZodSchema(() =>
  z
    .object({
      sessionId: SessionId,
      throughItemId: Identifier('Invalid fork item id'),
      passage: SideChatPassageParam.optional()
    })
    .strict()
)

/** A chat starts fresh, resumes a provider conversation, or forks a native chat. */
export const SOURCE_FIELDS = {
  resumeFrom: ResumeSource.optional(),
  forkFrom: ForkSource.optional()
}

/** createSupport's resume question, sent only to hosts advertising
 *  agent-session.structured.resume-writer-admission.v1: does another terminal run the conversation,
 *  apart from the panes the client closes before create? */
export const ResumeWriterAdmission = lazyZodSchema(() =>
  z
    .object({
      providerSessionId: Identifier('Invalid provider session id'),
      closingPaneKeys: z.array(Identifier('Invalid pane key')).max(256).optional()
    })
    .strict()
)
