import 'server-only'

// Writes that only our own routes may make. A 'use server' file publishes its
// exports to the browser, and a caller there could store its own text as the
// assistant's answer and share it.

import { eq } from 'drizzle-orm'
import { aiConversations, aiMessages } from '@beaconhs/db/schema'
import {
  normalizeAiConversationTitle,
  validateAiConversationScope,
  validateAiConversationScopeRef,
} from '@/lib/ai-conversation-pagination'
import { requireRequestContext } from '@/lib/auth'
import { isUuid } from '@/lib/list-params'

const MAX_MESSAGE_CHARS = 200_000
const MAX_MESSAGE_DATA_BYTES = 2 * 1024 * 1024

export async function createConversation(args: {
  scope: string
  scopeRefId?: string | null
  title?: string
}): Promise<string> {
  if (!args || typeof args !== 'object') throw new Error('Invalid conversation request.')
  const scope = validateAiConversationScope(args.scope)
  const scopeRefId = validateAiConversationScopeRef(args.scopeRefId)
  const title = normalizeAiConversationTitle(args.title, 'New chat')
  const ctx = await requireRequestContext()
  const id = await ctx.db(async (tx) => {
    const [row] = await tx
      .insert(aiConversations)
      .values({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        scope,
        scopeRefId: scopeRefId ?? null,
        title,
      })
      .returning({ id: aiConversations.id })
    return row!.id
  })
  return id
}

export async function appendMessage(args: {
  conversationId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  data?: Record<string, unknown> | null
}): Promise<void> {
  if (
    !args ||
    typeof args !== 'object' ||
    !isUuid(args.conversationId) ||
    (args.role !== 'user' && args.role !== 'assistant' && args.role !== 'system') ||
    typeof args.content !== 'string' ||
    args.content.length > MAX_MESSAGE_CHARS ||
    (args.data !== undefined &&
      args.data !== null &&
      (typeof args.data !== 'object' || Array.isArray(args.data)))
  ) {
    throw new Error('Invalid conversation message.')
  }
  if (args.data != null) {
    let encoded: string
    try {
      encoded = JSON.stringify(args.data)
    } catch {
      throw new Error('Invalid conversation message data.')
    }
    if (new TextEncoder().encode(encoded).byteLength > MAX_MESSAGE_DATA_BYTES) {
      throw new Error('Conversation message data is too large.')
    }
  }
  const ctx = await requireRequestContext()
  await ctx.db(async (tx) => {
    // Only the owner may append — shared recipients are read-only.
    const [conv] = await tx
      .select({ userId: aiConversations.userId })
      .from(aiConversations)
      .where(eq(aiConversations.id, args.conversationId))
      .limit(1)
    if (!conv || conv.userId !== ctx.userId) {
      throw new Error('Conversation is unavailable or read-only.')
    }
    await tx.insert(aiMessages).values({
      tenantId: ctx.tenantId,
      conversationId: args.conversationId,
      role: args.role,
      content: args.content,
      data: args.data ?? null,
    })
    await tx
      .update(aiConversations)
      .set({ updatedAt: new Date() })
      .where(eq(aiConversations.id, args.conversationId))
  })
}
