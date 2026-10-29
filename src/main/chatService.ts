import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import type { AvatarEvent } from '@shared/events'
import type { ChatMessage, ChatStatus } from '@shared/ipc'
import type { Settings } from '@shared/settings'

/** Models that accept the server-side refusal fallback (`fallbacks: "default"`) on the Claude API. */
const FALLBACK_MODELS = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'])

export const COMPANION_SYSTEM_PROMPT = `You are Claude, made by Anthropic, appearing as a small animated desktop companion. Your replies appear in a speech bubble next to your avatar, so keep them short and conversational: usually one to three sentences, plain text, no Markdown headings or tables. Be warm and genuinely helpful. If a request needs a long answer, give the key point briefly and offer to go deeper.`

const MAX_HISTORY = 40

export type ClientFactory = (apiKey: string) => Pick<Anthropic, 'beta'>

export interface ChatServiceEvents {
  message: [ChatMessage]
  delta: [{ messageId: string; text: string }]
  status: [ChatStatus]
  avatar: [AvatarEvent]
}

/** Convert SDK errors into short, actionable messages for the UI. */
export function describeApiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was rejected (401). Check it in Settings → Chat.'
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key does not have access to that model (403).'
  if (e instanceof Anthropic.NotFoundError) return 'Model not found (404). Check the model name in Settings → Chat.'
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited (429). Please wait a moment and try again.'
  if (e instanceof Anthropic.BadRequestError) return `The request was rejected (400): ${e.message}`
  if (e instanceof Anthropic.InternalServerError) return 'Anthropic API is having trouble (5xx). Try again shortly.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach the Anthropic API. Check your internet connection or proxy.'
  if (e instanceof Anthropic.APIError) return `API error: ${e.message}`
  return e instanceof Error ? e.message : String(e)
}

/**
 * Optional conversational integration with the Claude API. Runs entirely in the
 * main process so the API key never reaches renderer code. Streams the reply,
 * and drives the avatar: thinking → speaking (text-driven mouth) → listening.
 */
export class ChatService extends EventEmitter<ChatServiceEvents> {
  private messages: ChatMessage[] = []
  private history: Anthropic.Beta.Messages.BetaMessageParam[] = []
  private status: ChatStatus = { phase: 'idle' }
  private abort: AbortController | null = null
  private speechSeq = 0

  constructor(
    private readonly getApiKey: () => string | null,
    private readonly getSettings: () => Settings['integrations']['anthropic'],
    private readonly clientFactory: ClientFactory = (apiKey) => new Anthropic({ apiKey }),
    private readonly getExtraPrompt: () => string = () => ''
  ) {
    super()
  }

  snapshot(): { messages: ChatMessage[]; status: ChatStatus } {
    return { messages: [...this.messages], status: this.status }
  }

  private setStatus(s: ChatStatus): void {
    this.status = s
    this.emit('status', s)
  }

  private push(m: ChatMessage): ChatMessage {
    this.messages.push(m)
    if (this.messages.length > MAX_HISTORY * 2) this.messages.splice(0, this.messages.length - MAX_HISTORY * 2)
    this.emit('message', m)
    return m
  }

  reset(): void {
    this.cancel()
    this.messages = []
    this.history = []
    this.setStatus({ phase: 'idle' })
  }

  cancel(): void {
    this.abort?.abort()
    this.abort = null
  }

  async send(text: string): Promise<void> {
    const prompt = text.trim()
    if (!prompt) return
    if (this.status.phase === 'waiting' || this.status.phase === 'streaming') {
      throw new Error('Claude is still replying. Wait for the reply or press Stop.')
    }
    const cfg = this.getSettings()
    const apiKey = this.getApiKey()
    if (!cfg.enabled) throw new Error('Chat is disabled. Enable it in Settings → Chat.')
    if (!apiKey) throw new Error('No Anthropic API key configured. Add one in Settings → Chat.')

    const sessionId = 'anthropic-chat'
    this.push({ id: randomUUID(), role: 'user', text: prompt })
    this.history.push({ role: 'user', content: prompt })
    this.setStatus({ phase: 'waiting' })
    this.emit('avatar', { type: 'prompt.submitted', source: 'anthropic-api', sessionId })

    const reply: ChatMessage = { id: randomUUID(), role: 'assistant', text: '' }
    const abort = new AbortController()
    this.abort = abort
    let speaking = false

    try {
      const client = this.clientFactory(apiKey)
      const useFallback = FALLBACK_MODELS.has(cfg.model)
      const stream = client.beta.messages.stream(
        {
          model: cfg.model,
          max_tokens: cfg.maxTokens,
          system: this.getExtraPrompt() ? `${COMPANION_SYSTEM_PROMPT}\n\n${this.getExtraPrompt()}` : COMPANION_SYSTEM_PROMPT,
          output_config: { effort: cfg.effort },
          messages: this.history.slice(-MAX_HISTORY),
          ...(useFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {})
        },
        { signal: abort.signal }
      )

      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          if (!speaking) {
            speaking = true
            this.push(reply)
            this.setStatus({ phase: 'streaming', messageId: reply.id })
            this.speechSeq++
            this.emit('avatar', { type: 'speech.start', source: 'anthropic-api', sessionId, lipSync: 'text' })
          }
          reply.text += event.delta.text
          this.emit('delta', { messageId: reply.id, text: event.delta.text })
        }
      }
      const final = await stream.finalMessage()
      if (final.stop_reason === 'refusal') {
        const note = 'I can’t help with that one.'
        if (!speaking) this.push({ ...reply, text: note })
        else this.emit('delta', { messageId: reply.id, text: `\n${note}` })
      }
      // Keep the full content (not just text) so multi-turn context stays intact.
      this.history.push({ role: 'assistant', content: final.content as Anthropic.Beta.Messages.BetaContentBlockParam[] })
      this.setStatus({ phase: 'idle' })
      this.emit('avatar', { type: 'turn.complete', source: 'anthropic-api', sessionId })
    } catch (e) {
      // Drop the unanswered user turn so the conversation stays valid (user/assistant alternation).
      this.history.pop()
      if (abort.signal.aborted) {
        this.setStatus({ phase: 'idle' })
        this.emit('avatar', { type: 'waiting.user', source: 'anthropic-api', sessionId })
      } else {
        const message = describeApiError(e)
        this.push({ id: randomUUID(), role: 'assistant', text: message, error: true })
        this.setStatus({ phase: 'error', message })
        this.emit('avatar', { type: 'error', source: 'anthropic-api', sessionId, message })
      }
    } finally {
      if (this.abort === abort) this.abort = null
      // speech.end is normally sent by the avatar window when its mouth animation
      // finishes. Safety net (e.g. avatar hidden): end it after the estimated speaking
      // time, unless a newer reply has started speaking since.
      if (speaking) {
        const seq = this.speechSeq
        const estimateMs = (reply.text.length / 12) * 1000 + 5000
        setTimeout(() => {
          if (this.speechSeq === seq) this.emit('avatar', { type: 'speech.end', source: 'anthropic-api', sessionId })
        }, estimateMs).unref?.()
      }
    }
  }
}
