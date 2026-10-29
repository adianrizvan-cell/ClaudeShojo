import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { ApiKeyStatus, ChatMessage, ChatStatus } from '@shared/ipc'
import { useSettings } from '../../common/hooks'
import { Notice, Row, Section, Select, Slider, Toggle } from '../ui'
import { displayText } from '@shared/voice'

const api = window.shojo

const MODELS = [
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 (default)' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { value: 'claude-fable-5-1', label: 'Claude Fable 5.1' }
]

export function ChatTab(): ReactElement {
  const [settings, update] = useSettings()
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [persist, setPersist] = useState(true)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [status, setStatus] = useState<ChatStatus>({ phase: 'idle' })
  const [input, setInput] = useState('')
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [keyError, setKeyError] = useState<string | null>(null)
  const [ccInfo, setCcInfo] = useState<{ cliPath: string | null; cwd: string; sessionId: string | null; updatedAt: number | null } | null>(null)
  const [termError, setTermError] = useState<string | null>(null)
  const [voicevox, setVoicevox] = useState<string | null>(null)
  const [styles, setStyles] = useState<Array<{ id: number; name: string }>>([])
  const refreshVoicevox = (): void => {
    void api.invoke('voice:status').then((st) => {
      setVoicevox(st.voicevox)
      if (st.voicevox) void api.invoke('voice:styles').then((r) => setStyles(r.styles))
    })
  }
  useEffect(refreshVoicevox, [])
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void api.invoke('apiKey:status').then(setKeyStatus)
    void api.invoke('claudeCode:chatInfo').then(setCcInfo)
    void api.invoke('chat:history').then((h) => {
      setMessages(h.messages)
      setStatus(h.status)
    })
    const offs = [
      api.on('chat:message', (m) => setMessages((list) => [...list, m])),
      api.on('chat:delta', (d) => setMessages((list) => list.map((m) => (m.id === d.messageId ? { ...m, text: m.text + d.text } : m)))),
      api.on('chat:status', setStatus)
    ]
    const loadVoices = (): void => setVoices(speechSynthesis.getVoices())
    loadVoices()
    speechSynthesis.addEventListener('voiceschanged', loadVoices)
    return () => {
      offs.forEach((o) => o())
      speechSynthesis.removeEventListener('voiceschanged', loadVoices)
    }
  }, [])
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [messages])

  if (!settings || !keyStatus) return <p>Loading…</p>
  const cfg = settings.integrations.anthropic
  const cc = settings.integrations.claudeCode
  const v = settings.voice
  const viaClaudeCode = settings.integrations.chatBackend === 'claudeCode'
  const busy = status.phase === 'waiting' || status.phase === 'streaming'
  const ready = viaClaudeCode ? !!ccInfo?.cliPath : cfg.enabled && keyStatus.configured
  const refreshInfo = (): void => void api.invoke('claudeCode:chatInfo').then(setCcInfo)

  const send = (): void => {
    const text = input.trim()
    if (!text || busy) return
    setInput('')
    void api.invoke('chat:send', text)
  }

  return (
    <>
      <Section title="Chat with Claude">
        {!ready && viaClaudeCode && ccInfo && (
          <Notice kind="warn">Claude Code (the `claude` command) was not found. Install it from claude.com/claude-code, or set its path below.</Notice>
        )}
        {!ready && !viaClaudeCode && (
          <Notice kind="warn">
            Chat uses the Anthropic API with your own API key (billed to your Anthropic account). {!keyStatus.configured && 'Add a key below. '}
            {!cfg.enabled && 'Then enable chat.'}
          </Notice>
        )}
        <div className="chat-log" ref={logRef}>
          {messages.length === 0 && <p className="muted center">Say hi! Replies appear in her speech bubble too.</p>}
          {messages.map((m) => (
            <div key={m.id} className={`chat-msg chat-${m.role} ${m.error ? 'chat-error' : ''}`}>
              {(m.role === 'assistant' && !m.error ? displayText(m.text) : m.text) || <span className="typing">…</span>}
            </div>
          ))}
        </div>
        {status.phase === 'error' && <Notice kind="error">{status.message}</Notice>}
        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault()
            send()
          }}
        >
          <textarea
            value={input}
            disabled={!ready}
            placeholder={ready ? 'Message Claude…  (Enter to send, Shift+Enter for a new line)' : 'Configure chat below to start'}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
          />
          {busy ? (
            <button type="button" className="btn" onClick={() => void api.invoke('chat:cancel')}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={!ready || !input.trim()}>
              Send
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => void api.invoke('chat:reset').then(() => setMessages([]))}>
            New chat
          </button>
        </form>
      </Section>

      <Section title="Where chats go">
        <Row label="Chat with" hint="Claude Code uses your Claude login and subscription, and every chat is a normal Claude Code session you can continue in a terminal. The Anthropic API needs an API key and is billed per use.">
          <Select
            value={settings.integrations.chatBackend}
            options={[
              { value: 'claudeCode', label: 'Claude Code (recommended)' },
              { value: 'anthropicApi', label: 'Anthropic API key' }
            ]}
            onChange={(chatBackend) => void update({ integrations: { chatBackend } }).then(() => api.invoke('chat:history')).then((h) => {
              setMessages(h.messages)
              setStatus(h.status)
            })}
          />
        </Row>
      </Section>

      {viaClaudeCode && (
        <Section title="Claude Code">
          <Row label="Claude Code" hint={ccInfo?.cliPath ? `Found: ${ccInfo.cliPath}` : 'Not found yet. Set the path to the `claude` command if it is installed somewhere unusual.'}>
            <div className="inline-row">
              <input
                className="input"
                placeholder="Find automatically"
                defaultValue={cc.cliPath}
                onBlur={(e) => void update({ integrations: { claudeCode: { cliPath: e.target.value.trim() } } }).then(refreshInfo)}
              />
              <button className="btn btn-small" onClick={refreshInfo}>
                Check again
              </button>
            </div>
          </Row>
          <Row
            label="Send messages to"
            hint={
              cc.chatTarget === 'latest'
                ? ccInfo?.sessionId
                  ? `Now: session ${ccInfo.sessionId.slice(0, 8)}… in ${ccInfo.cwd}${ccInfo.updatedAt ? `, last used ${new Date(ccInfo.updatedAt).toLocaleString()}` : ''}. "New chat" starts a fresh session instead.`
                  : 'No Claude Code sessions found yet: the first message starts one in the working folder below.'
                : 'Her own session, in the working folder below.'
            }
          >
            <Select
              value={cc.chatTarget}
              options={[
                { value: 'latest', label: 'Your most recent Claude Code session' },
                { value: 'own', label: 'Her own session' }
              ]}
              onChange={(chatTarget) => void update({ integrations: { claudeCode: { chatTarget } } }).then(refreshInfo)}
            />
            <button className="btn btn-small" onClick={refreshInfo}>
              Refresh
            </button>
          </Row>
          <Row label="Working folder" hint="Where new sessions start (and her own session runs). Its CLAUDE.md and project settings apply.">
            <div className="inline-row">
              <code className="path">{ccInfo?.cwd ?? '…'}</code>
              <button
                className="btn btn-small"
                onClick={async () => {
                  const dir = await api.invoke('app:pickFolder')
                  if (dir) await update({ integrations: { claudeCode: { chatCwd: dir } } })
                  refreshInfo()
                }}
              >
                Choose…
              </button>
            </div>
          </Row>
          <Row
            label="Permissions"
            hint="She can't show Claude Code's approval prompts, so anything that would ask is declined and she tells you. Accept edits lets Claude edit files in the working folder without asking; Auto lets Claude Code's safety classifier decide; Plan only reads."
          >
            <Select
              value={cc.chatPermissionMode}
              options={[
                { value: 'default', label: 'Ask (declined in chat)' },
                { value: 'acceptEdits', label: 'Accept edits' },
                { value: 'auto', label: 'Auto' },
                { value: 'plan', label: 'Plan (read-only)' }
              ]}
              onChange={(chatPermissionMode) => void update({ integrations: { claudeCode: { chatPermissionMode } } })}
            />
          </Row>
          <Row label="Model" hint="Leave on default to use your Claude Code model setting.">
            <Select
              value={cc.chatModel}
              options={[
                { value: '', label: 'Claude Code default' },
                { value: 'opus', label: 'Opus' },
                { value: 'sonnet', label: 'Sonnet' },
                { value: 'haiku', label: 'Haiku (fastest)' }
              ]}
              onChange={(chatModel) => void update({ integrations: { claudeCode: { chatModel } } })}
            />
          </Row>
          <Row label="Continue in a terminal" hint={ccInfo?.sessionId ? `Opens session ${ccInfo.sessionId.slice(0, 8)}… (also listed under claude --resume)` : 'Starts after your first message.'}>
            <button
              className="btn"
              onClick={async () => {
                const r = await api.invoke('claudeCode:openInTerminal')
                setTermError(r.error ?? null)
              }}
            >
              Open in Terminal
            </button>
            {termError && <Notice kind="error">{termError}</Notice>}
          </Row>
        </Section>
      )}

      {!viaClaudeCode && (
      <Section title="Anthropic API">
        <Row label="Enable chat">
          <Toggle checked={cfg.enabled} onChange={(enabled) => void update({ integrations: { anthropic: { enabled } } })} label="Enable chat" />
        </Row>
        <Row
          label="API key"
          hint={
            keyStatus.configured
              ? `Configured (${keyStatus.source === 'stored' ? 'saved, encrypted by your OS' : keyStatus.source === 'environment' ? 'from ANTHROPIC_API_KEY' : 'this session only'}). Stored only in the main process.`
              : 'Create one at console.anthropic.com. Never shared with the avatar or panel pages.'
          }
        >
          <div className="inline-row">
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder={keyStatus.configured ? '••••••••  (enter a new key to replace)' : 'sk-ant-…'}
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
            />
            <button
              className="btn btn-primary"
              disabled={!keyInput.trim()}
              onClick={async () => {
                try {
                  setKeyStatus(await api.invoke('apiKey:set', keyInput, persist))
                  setKeyInput('')
                  setKeyError(null)
                } catch (e) {
                  setKeyError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
                }
              }}
            >
              Save
            </button>
            {keyStatus.configured && keyStatus.source !== 'environment' && (
              <button className="btn btn-ghost" onClick={() => void api.invoke('apiKey:clear').then(setKeyStatus)}>
                Forget
              </button>
            )}
          </div>
          <label className="check">
            <input type="checkbox" checked={persist && keyStatus.encryptionAvailable} disabled={!keyStatus.encryptionAvailable} onChange={(e) => setPersist(e.target.checked)} />
            Remember (encrypted with the OS keychain){!keyStatus.encryptionAvailable && ' — unavailable on this system, the key is kept for this session only'}
          </label>
          {keyError && <Notice kind="error">{keyError}</Notice>}
        </Row>
        <Row label="Model">
          <Select value={MODELS.some((m) => m.value === cfg.model) ? cfg.model : 'claude-opus-5-5'} options={MODELS} onChange={(model) => void update({ integrations: { anthropic: { model } } })} />
        </Row>
        <Row label="Effort" hint="Low is quick and well suited to short companion chat.">
          <Select
            value={cfg.effort}
            options={[
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' }
            ]}
            onChange={(effort) => void update({ integrations: { anthropic: { effort } } })}
          />
        </Row>
      </Section>
      )}

      <Section title="Voice & lip sync">
        <Row label="Speak replies aloud" hint="She says each reply out loud and her mouth follows the voice.">
          <Toggle checked={v.enabled} onChange={(enabled) => void update({ voice: { enabled } })} label="Speak replies" />
        </Row>
        {v.enabled && (
          <>
            <Row label="Language" hint="Japanese: Claude adds a short, casual Japanese version of each reply for her to say (the bubble keeps your language).">
              <Select
                value={v.language}
                options={[
                  { value: 'ja', label: 'Japanese (anime girl)' },
                  { value: 'same', label: 'The reply itself' }
                ]}
                onChange={(language) => void update({ voice: { language } })}
              />
            </Row>
            <Row
              label="Voice engine"
              hint={
                v.engine === 'voicevox'
                  ? voicevox
                    ? `VOICEVOX ${voicevox} is running.`
                    : 'VOICEVOX is a free Japanese voice app with anime-girl voices. Install and open it; she uses it while it runs.'
                  : 'Your computer’s built-in voices (on a Mac: Kyoko or O-ren for Japanese), pitched up.'
              }
            >
              <Select
                value={v.engine}
                options={[
                  { value: 'voicevox', label: 'VOICEVOX (anime voices)' },
                  { value: 'system', label: 'System voice' }
                ]}
                onChange={(engine) => void update({ voice: { engine } })}
              />
              {v.engine === 'voicevox' && !voicevox && (
                <button className="btn btn-small" onClick={() => void api.invoke('app:openExternal', 'https://voicevox.hiroshiba.jp/')}>
                  Get VOICEVOX
                </button>
              )}
              {v.engine === 'voicevox' && (
                <button className="btn btn-small" onClick={refreshVoicevox}>
                  Check again
                </button>
              )}
            </Row>
            {v.engine === 'voicevox' && (
              <>
                <Row label="Voice" hint={styles.length ? 'Each VOICEVOX character has its own terms: if you post videos, credit it, e.g. “VOICEVOX:春日部つむぎ”.' : 'Open VOICEVOX to choose a voice.'}>
                  <select className="select" value={v.speaker} disabled={!styles.length} onChange={(e) => void update({ voice: { speaker: Number(e.target.value) } })}>
                    {!styles.some((st) => st.id === v.speaker) && <option value={v.speaker}>Voice #{v.speaker}</option>}
                    {styles.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row label="Speed">
                  <Slider value={v.speed} min={0.5} max={2} step={0.05} onChange={(speed) => void update({ voice: { speed } })} format={(x) => `${Math.round(x * 100)}%`} />
                </Row>
                <Row label="Pitch">
                  <Slider value={v.pitch} min={-0.15} max={0.15} step={0.01} onChange={(pitch) => void update({ voice: { pitch } })} format={(x) => (x > 0 ? `+${x.toFixed(2)}` : x.toFixed(2))} />
                </Row>
              </>
            )}
            {v.engine === 'system' && (
              <>
                <Row label="Voice">
                  <select className="select" value={v.systemVoice} onChange={(e) => void update({ voice: { systemVoice: e.target.value } })}>
                    <option value="">{v.language === 'ja' ? 'First Japanese voice' : 'System default'}</option>
                    {voices
                      .filter((x) => v.language !== 'ja' || x.lang.toLowerCase().startsWith('ja'))
                      .map((x) => (
                        <option key={x.name} value={x.name}>
                          {x.name} ({x.lang})
                        </option>
                      ))}
                  </select>
                </Row>
                <Row label="Pitch">
                  <Slider value={v.systemPitch} min={0.5} max={2} step={0.05} onChange={(systemPitch) => void update({ voice: { systemPitch } })} format={(x) => `${Math.round(x * 100)}%`} />
                </Row>
              </>
            )}
            <Row label="Test">
              <button className="btn" onClick={() => void api.invoke('avatar:command', { type: 'testVoice' })}>
                Say hello
              </button>
            </Row>
          </>
        )}
        <Row label="Microphone lip sync" hint="VTuber mode: her mouth follows your microphone (real audio analysis). Audio is analysed locally and never recorded or sent anywhere.">
          <Toggle checked={settings.avatar.micLipSync} onChange={(micLipSync) => void update({ avatar: { micLipSync } })} label="Microphone lip sync" />
        </Row>
        <Row label="Audio lip sync test" hint="Play an audio file through the avatar; the mouth is driven by the audio signal.">
          <button
            className="btn"
            onClick={async () => {
              const url = await api.invoke('app:pickAudioFile')
              if (url) await api.invoke('avatar:command', { type: 'playAudio', url })
            }}
          >
            Choose audio file…
          </button>
        </Row>
      </Section>
    </>
  )
}
