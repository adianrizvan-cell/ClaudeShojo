import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { AvatarAnimator } from '@shared/animator'
import type { AppInfo, CursorUpdate, InstalledModel } from '@shared/ipc'
import { modelConfigFor, type Settings } from '@shared/settings'
import type { AvatarSnapshot } from '@shared/stateMachine'
import type { ExpressionName } from '@shared/live2dParams'
import { EMOTE_FALLBACK, emoteFor, type EmoteKey } from '@shared/emotes'
import { skinById } from '@shared/skins'
import { displayText, textToSpeak } from '@shared/voice'
import { Icon } from '../common/icons'
import { Live2DRenderer } from './renderers/live2d'
import { PlaceholderRenderer } from './renderers/placeholder'
import type { AvatarRenderer, RendererInfo } from './renderers/types'
import { SpeechController } from './speech'
import { MusicListener } from './music'

const api = window.shojo

type LoadState = { phase: 'loading'; message: string } | { phase: 'ready' } | { phase: 'error'; message: string }

interface Bubble {
  text: string
  kind: 'status' | 'reply' | 'error'
  until: number | null
}

const DRAG_THRESHOLD = 4

/** How replies are spoken: the voice settings, the older "speak replies" switch, or not at all. */
function voiceFor(s: Settings | null): { engine: 'voicevox' | 'system'; language: 'ja' | 'same'; systemVoice: string; systemPitch: number } | null {
  if (!s) return null
  if (s.voice.enabled) return s.voice
  if (s.integrations.anthropic.speakReplies) return { engine: 'system', language: 'same', systemVoice: s.integrations.anthropic.voiceName ?? '', systemPitch: 1.25 }
  return null
}
const clamp = (v: number, lo = -1, hi = 1): number => Math.min(hi, Math.max(lo, v))

export function AvatarApp(): ReactElement {
  const stageRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<AvatarRenderer | null>(null)
  const animatorRef = useRef(new AvatarAnimator())
  const speechRef = useRef(new SpeechController())
  const snapshotRef = useRef<AvatarSnapshot | null>(null)
  const settingsRef = useRef<Settings | null>(null)
  const gazeRef = useRef<{ x: number; y: number; at: number } | null>(null)
  const hitRef = useRef(false)
  const previewRef = useRef<{ name: ExpressionName; until: number } | null>(null)
  const replyRef = useRef<{ id: string; text: string } | null>(null)
  const musicRef = useRef(new MusicListener())
  const dancingRef = useRef(false)
  /** Test/demo only: a pretend beat (BPM) so dancing can be shown without real audio. */
  const fakeBeatRef = useRef<{ bpm: number; t0: number } | null>(null)
  const composeRef = useRef<HTMLTextAreaElement>(null)
  /** Which skin the current renderer shows (applied from the animation loop when either changes). */
  const appliedSkin = useRef<{ id: string; renderer: AvatarRenderer | null }>({ id: '', renderer: null })

  const [settings, setSettings] = useState<Settings | null>(null)
  const [snapshot, setSnapshot] = useState<AvatarSnapshot | null>(null)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [load, setLoad] = useState<LoadState>({ phase: 'loading', message: 'Starting…' })
  const [info, setInfo] = useState<RendererInfo | null>(null)
  const [fallbackNote, setFallbackNote] = useState<string | null>(null)
  const [hover, setHover] = useState(false)
  const [bubble, setBubble] = useState<Bubble | null>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const bubbleTextRef = useRef<HTMLDivElement>(null)
  /** Follow the end of a streaming reply unless you scrolled up to read. */
  const followRef = useRef(true)
  const [bubbleHover, setBubbleHover] = useState(false)
  const [bubbleLong, setBubbleLong] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [mouthSource, setMouthSource] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState('')
  const [emotes, setEmotes] = useState<Record<EmoteKey, string[]> | null>(null)
  const [emoteTick, setEmoteTick] = useState(0)
  const [dancing, setDancing] = useState(false)

  // ---- bootstrap & subscriptions -------------------------------------------
  useEffect(() => {
    void api.invoke('settings:get').then((s) => {
      settingsRef.current = s
      setSettings(s)
    })
    void api.invoke('state:get').then((s) => {
      snapshotRef.current = s
      setSnapshot(s)
    })
    void api.invoke('app:info').then(setAppInfo)
    void api.invoke('emotes:list').then(setEmotes)
    const offs = [
      api.on('settings:changed', (s) => {
        settingsRef.current = s
        setSettings(s)
      }),
      api.on('state:changed', (s) => {
        const prev = snapshotRef.current
        snapshotRef.current = s
        setSnapshot(s)
        if (!prev || prev.state !== s.state || prev.flash !== s.flash) rendererRef.current?.onStateChange?.(s.state, s.flash)
      }),
      api.on('cursor:update', onCursor),
      api.on('emotes:changed', setEmotes),
      api.on('avatar:command', (cmd) => {
        if (cmd.type === 'reloadModel') setReloadToken((n) => n + 1)
        if (cmd.type === 'compose') setComposing(true)
        if (cmd.type === 'testVoice') {
          const s = settingsRef.current
          const voice = voiceFor(s) ?? (s ? s.voice : null)
          const ja = 'やっほー！クロードちゃんだよ。今日も一緒にがんばろうね！'
          if (voice) void speakReply(voice.language === 'ja' ? `Hi! I'm Claude-chan.\n[ja] ${ja}` : "Hi! I'm Claude-chan. Let's do our best today!", voice)
        }
        if (cmd.type === 'playAudio') void speechRef.current.playAudio(cmd.url)
        if (cmd.type === 'speakText') {
          const ok = speechRef.current.speak(cmd.text, settingsRef.current?.integrations.anthropic.voiceName ?? null)
          if (ok) void api.invoke('state:dispatch', { type: 'speech.start', source: 'manual', lipSync: 'text' })
        }
        if (cmd.type === 'previewExpression') previewRef.current = { name: cmd.name as ExpressionName, until: performance.now() + 2500 }
      }),
      api.on('models:changed', () => setReloadToken((n) => n + 1)),
      api.on('chat:message', (m) => {
        if (m.role !== 'assistant') return
        replyRef.current = { id: m.id, text: m.text }
        followRef.current = true
        if (m.error) {
          setBubble({ text: m.text, kind: 'error', until: Date.now() + 8000 })
          return
        }
        setBubble({ text: m.text, kind: 'reply', until: null })
        if (!voiceFor(settingsRef.current)) {
          speechRef.current.beginText()
          if (m.text) speechRef.current.pushText(m.text)
        }
      }),
      api.on('chat:delta', (d) => {
        const r = replyRef.current
        if (!r || r.id !== d.messageId) return
        r.text += d.text
        setBubble({ text: r.text, kind: 'reply', until: null })
        if (!voiceFor(settingsRef.current)) speechRef.current.pushText(d.text)
      }),
      api.on('chat:status', (st) => {
        if (st.phase !== 'idle' && st.phase !== 'error') return
        const r = replyRef.current
        if (!r) return
        const voice = voiceFor(settingsRef.current)
        if (voice && st.phase === 'idle') void speakReply(r.text, voice)
        speechRef.current.endText()
        setBubble((b) => (b && b.kind === 'reply' ? { ...b, until: Date.now() + Math.max(6000, r.text.length * 70) } : b))
      })
    ]
    /** Say a finished reply: VOICEVOX audio (real lip sync), else the system's voice. */
    async function speakReply(reply: string, voice: NonNullable<ReturnType<typeof voiceFor>>): Promise<void> {
      const text = textToSpeak(reply, voice.language)
      if (!text) return
      const lang = voice.language === 'ja' ? 'ja-JP' : undefined
      if (voice.engine === 'voicevox') {
        const res = await api.invoke('voice:synthesize', text)
        if (res.url) return speechRef.current.playAudio(res.url)
        setBubble((b) => b ?? { text: res.error ?? 'VOICEVOX failed', kind: 'error', until: Date.now() + 6000 })
      }
      const ok = speechRef.current.speak(text, voice.systemVoice || null, { lang, pitch: voice.systemPitch })
      if (!ok) {
        speechRef.current.beginText()
        speechRef.current.pushText(text)
        speechRef.current.endText()
      }
    }
    const speech = speechRef.current
    speech.onSpeechEnd = () => void api.invoke('state:dispatch', { type: 'speech.end', source: 'manual' })
    speech.onSpeechStart = (mode) => void api.invoke('state:dispatch', { type: 'speech.start', source: 'manual', lipSync: mode })
    return () => {
      offs.forEach((off) => off())
      speech.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- microphone lip sync -------------------------------------------------
  const micWanted = settings?.avatar.micLipSync ?? false
  useEffect(() => {
    void speechRef.current.setMicrophone(micWanted).then((err) => {
      if (err) setBubble({ text: err, kind: 'error', until: Date.now() + 6000 })
    })
  }, [micWanted])

  // ---- dance to music ------------------------------------------------------------
  const danceWanted = settings?.avatar.danceToMusic ?? false
  useEffect(() => {
    const music = musicRef.current
    if (!danceWanted) {
      music.stop()
      return
    }
    void music.start().then((err) => {
      if (err) setBubble({ text: err, kind: 'error', until: Date.now() + 9000 })
    })
    return () => music.stop()
  }, [danceWanted])

  // ---- renderer selection ----------------------------------------------------
  const rendererPref = settings?.avatar.renderer
  const activeModelId = settings?.avatar.activeModelId ?? null
  useEffect(() => {
    if (!rendererPref || !stageRef.current) return
    let cancelled = false
    const stage = stageRef.current
    const swap = (r: AvatarRenderer): void => {
      rendererRef.current?.destroy()
      rendererRef.current = r
      setInfo(r.info)
      setLoad({ phase: 'ready' })
    }
    const usePlaceholder = (note: string | null): void => {
      if (cancelled) return
      swap(new PlaceholderRenderer(stage))
      setFallbackNote(note)
    }

    void (async () => {
      setLoad({ phase: 'loading', message: 'Loading avatar…' })
      if (rendererPref === 'placeholder') return usePlaceholder(null)
      const [core, models] = await Promise.all([api.invoke('core:status'), api.invoke('models:list')])
      const model: InstalledModel | undefined = models.find((m) => m.id === activeModelId)
      const why = !core.available
        ? 'Live2D Cubism Core not installed'
        : !model
          ? 'No Live2D model selected'
          : null
      if (why) {
        if (rendererPref === 'live2d') {
          setLoad({ phase: 'error', message: `${why}. Open Settings → Model to set it up.` })
          rendererRef.current?.destroy()
          rendererRef.current = null
          return
        }
        return usePlaceholder(why)
      }
      try {
        setLoad({ phase: 'loading', message: `Loading ${model!.name}…` })
        const r = await Live2DRenderer.create(stage, {
          coreUrl: core.url!,
          modelUrl: `shojo://models/${encodeURIComponent(model!.id)}/${model!.entry.split('/').map(encodeURIComponent).join('/')}`,
          name: model!.name,
          config: modelConfigFor(settingsRef.current!, model!.id)
        })
        if (cancelled) return r.destroy()
        swap(r)
        setFallbackNote(null)
      } catch (e) {
        const msg = `Could not load Live2D model: ${(e as Error).message}`
        console.error(msg, e)
        if (rendererPref === 'live2d') setLoad({ phase: 'error', message: msg })
        else usePlaceholder(msg)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [rendererPref, activeModelId, reloadToken])

  // Per-model config (parameter overrides, expression map, scale) updates live.
  const modelConfigJson = settings && activeModelId ? JSON.stringify(settings.modelConfigs[activeModelId] ?? {}) : ''
  useEffect(() => {
    if (settings && activeModelId) rendererRef.current?.updateConfig?.(modelConfigFor(settings, activeModelId))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelConfigJson])

  // ---- animation loop ----------------------------------------------------------
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let lastSource: string | null = null
    let headTop = -1
    let frameNo = 0
    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const r = rendererRef.current
      const snap = snapshotRef.current
      const s = settingsRef.current
      if (!r || !snap || !s) return
      // Bubbles sit just above her head, wherever the model puts it.
      if (frameNo++ % 15 === 0 && rootRef.current) {
        const y = Math.round(r.headAnchor().y)
        if (y !== headTop) {
          headTop = y
          rootRef.current.style.setProperty('--head-top', `${y}px`)
        }
      }
      const mouth = speechRef.current.sample(dt)
      const src = speechRef.current.source
      if (src !== lastSource) {
        lastSource = src
        setMouthSource(src)
      }
      const g = gazeRef.current
      const gaze = s.avatar.eyeTracking && g && now - g.at < 6000 ? { x: g.x, y: g.y } : null
      const fake = fakeBeatRef.current
      const beat = fake
        ? { active: true, bpm: fake.bpm, phase: (((now - fake.t0) / 1000) * fake.bpm / 60) % 1, strength: 1 }
        : musicRef.current.running
          ? musicRef.current.sample(dt)
          : null
      if (!!beat?.active !== dancingRef.current) {
        dancingRef.current = !!beat?.active
        setDancing(dancingRef.current)
      }
      const out = animatorRef.current.update(dt, {
        state: snap.state,
        sleepy: snap.sleepy,
        flash: snap.flash,
        stateAge: (Date.now() - snap.since) / 1000,
        gaze,
        mouth,
        intensity: s.avatar.motionIntensity,
        music: beat ? { phase: beat.phase, strength: beat.strength } : null
      })
      const p = previewRef.current
      if (p && now < p.until) out.expression = p.name
      r.apply(out, dt)
      if (s.avatar.skin !== appliedSkin.current.id || r !== appliedSkin.current.renderer) {
        appliedSkin.current = { id: s.avatar.skin, renderer: r }
        r.setSkin?.(skinById(s.avatar.skin), `shojo://skins/${encodeURIComponent(s.avatar.skin)}`)
      }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    const onResize = (): void => {
      const st = stageRef.current
      if (st) rendererRef.current?.resize(st.clientWidth, st.clientHeight)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // ---- cursor, hit testing (smart click-through) & eye tracking -----------------
  const hoverTimer = useRef<number | null>(null)
  function onCursor(c: CursorUpdate): void {
    const prev = gazeRef.current
    const nx = clamp(c.screenNX * 1.4)
    const ny = clamp(c.screenNY * 1.4)
    if (!prev || Math.abs(prev.x - nx) > 0.002 || Math.abs(prev.y - ny) > 0.002) gazeRef.current = { x: nx, y: ny, at: performance.now() }

    let hit = false
    if (c.inside) {
      const el = document.elementFromPoint(c.x, c.y)
      hit = !!el?.closest('[data-interactive]') || !!rendererRef.current?.hitTest(c.x, c.y)
    }
    if (hit !== hitRef.current) {
      hitRef.current = hit
      void api.invoke('avatar:setHit', hit)
    }
    if (hit) {
      if (hoverTimer.current) window.clearTimeout(hoverTimer.current)
      hoverTimer.current = null
      setHover(true)
    } else if (!hoverTimer.current) {
      hoverTimer.current = window.setTimeout(() => {
        hoverTimer.current = null
        setHover(false)
      }, 1400)
    }
  }

  // ---- pointer: drag, poke, menus ----------------------------------------------
  const pointer = useRef<{ x: number; y: number; dragging: boolean; id: number } | null>(null)
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return
    if ((e.target as Element).closest('[data-interactive]')) return
    if (!rendererRef.current?.hitTest(e.clientX, e.clientY)) return
    pointer.current = { x: e.screenX, y: e.screenY, dragging: false, id: e.pointerId }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }, [])
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const p = pointer.current
    if (!p || p.dragging) return
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) > DRAG_THRESHOLD) {
      p.dragging = true
      void api.invoke('avatar:dragStart', e.clientX, e.clientY)
    }
  }, [])
  const onPointerUp = useCallback((e: React.PointerEvent) => {
    const p = pointer.current
    pointer.current = null
    if (!p) return
    ;(e.currentTarget as HTMLElement).releasePointerCapture(p.id)
    if (p.dragging) void api.invoke('avatar:dragEnd')
    else void api.invoke('state:dispatch', { type: 'poke', source: 'manual' })
  }, [])

  // ---- thought bubble (emotes) ----------------------------------------------------
  const emoteKey = snapshot && settings?.avatar.showThoughtBubble ? emoteFor(snapshot, dancing) : null
  const emoteImages = emoteKey ? (emotes?.[emoteKey] ?? []) : []
  const emoteChoices = emoteKey ? (emoteImages.length ? emoteImages : EMOTE_FALLBACK[emoteKey]) : []
  useEffect(() => {
    if (emoteChoices.length < 2) return
    const t = window.setInterval(() => setEmoteTick((n) => n + 1), 1800)
    return () => window.clearInterval(t)
  }, [emoteKey, emoteChoices.length])
  const emote = emoteChoices.length ? emoteChoices[emoteTick % emoteChoices.length] : null

  // ---- speech bubble --------------------------------------------------------------
  useEffect(() => {
    if (!snapshot || !settings) return
    const show = settings.avatar.showSpeechBubble
    const thoughts = settings.avatar.showThoughtBubble
    setBubble((b) => {
      if (b && (b.kind === 'reply' || b.kind === 'error') && (b.until === null || b.until > Date.now())) return b
      if (!show) return null
      // The thought bubble already shows these (errors from the chat itself still get the red bubble).
      if (thoughts && emoteFor(snapshot)) return null
      switch (snapshot.state) {
        case 'thinking':
        case 'working':
        case 'waitingApproval':
          return { text: snapshot.label, kind: 'status', until: null }
        case 'error':
          return { text: snapshot.label, kind: 'error', until: Date.now() + 6000 }
        case 'success':
          return { text: snapshot.label, kind: 'status', until: Date.now() + 2500 }
        case 'listening':
          return { text: snapshot.label, kind: 'status', until: Date.now() + 4000 }
        default:
          return snapshot.sleepy ? { text: 'zzz…', kind: 'status', until: null } : null
      }
    })
  }, [snapshot, settings])
  useEffect(() => {
    // Never hide a message you are reading (mouse over it); give a few seconds after you leave.
    if (!bubble?.until || bubbleHover) return
    const t = window.setTimeout(() => setBubble((b) => (b === bubble ? null : b)), Math.max(4000, bubble.until - Date.now()))
    return () => window.clearTimeout(t)
  }, [bubble, bubbleHover])

  // Long messages: if the bubble doesn't fit above her head it grows over her (top of the
  // window) and scrolls; while a reply streams it follows the newest text.
  useLayoutEffect(() => {
    const el = bubbleRef.current
    const text = bubbleTextRef.current
    if (!el || !text || !bubble) {
      setBubbleLong(false)
      return
    }
    const headTop = parseFloat(getComputedStyle(el.parentElement!).getPropertyValue('--head-top')) || window.innerHeight * 0.18
    setBubbleLong(text.scrollHeight + 40 > headTop - 18)
    if (followRef.current) text.scrollTop = text.scrollHeight
  }, [bubble])

  // ---- typing a message into her bubble -------------------------------------------
  useEffect(() => {
    if (!composing) return
    void api.invoke('avatar:focus')
    const t = window.setTimeout(() => composeRef.current?.focus(), 30)
    return () => window.clearTimeout(t)
  }, [composing])
  const sendDraft = (): void => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    setComposing(false)
    setBubble({ text: '…', kind: 'status', until: null })
    void api.invoke('chat:send', text)
  }

  // ---- debug hooks for automated tests --------------------------------------------
  useEffect(() => {
    if (!appInfo?.e2e) return
    ;(window as unknown as Record<string, unknown>).__shojoDebug = {
      info: () => rendererRef.current?.info ?? null,
      readParam: (id: string) => rendererRef.current?.readParam?.(id),
      snapshot: () => snapshotRef.current,
      hitTest: (x: number, y: number) => rendererRef.current?.hitTest(x, y) ?? false,
      mouthSource: () => speechRef.current.source,
      meshPoints: () => (rendererRef.current as unknown as { debugMeshPoints?: () => unknown[] })?.debugMeshPoints?.() ?? [],
      /** Show a skin on another model by naming its anchor meshes (tests). */
      trySkin: (id: string, anchors: { hornLeft: string; hornRight: string; neck: string }) =>
        rendererRef.current?.setSkin?.(skinById(id), `shojo://skins/${id}`, anchors),
      fakeMusic: (bpm: number | null) => (fakeBeatRef.current = bpm ? { bpm, t0: performance.now() } : null)
    }
  }, [appInfo])

  const s = settings?.avatar
  const cssOpacity = appInfo && !appInfo.opacitySupported && s ? s.opacity : 1
  const locked = s?.interaction === 'clickThrough'

  return (
    <div
      ref={rootRef}
      className={`avatar-root ${hover ? 'is-hover' : ''}`}
      style={{ opacity: cssOpacity }}
      data-state={snapshot?.state ?? 'idle'}
      data-sleepy={snapshot?.sleepy ? 'true' : 'false'}
      data-renderer={info?.kind ?? 'none'}
      data-load={load.phase}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={() => setComposing(true)}
      onContextMenu={(e) => {
        e.preventDefault()
        void api.invoke('avatar:contextMenu')
      }}
    >
      {composing && (
        <form
          className="bubble bubble-compose"
          data-interactive
          onSubmit={(e) => {
            e.preventDefault()
            sendDraft()
          }}
        >
          <textarea
            ref={composeRef}
            value={draft}
            rows={2}
            placeholder="Ask Claude…"
            aria-label="Message to Claude"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                sendDraft()
              }
              if (e.key === 'Escape') setComposing(false)
            }}
            onBlur={() => {
              if (!draft.trim()) setComposing(false)
            }}
          />
          <button type="submit" disabled={!draft.trim()} title="Send (Enter)">
            ➤
          </button>
        </form>
      )}

      {!composing && bubble && s?.showSpeechBubble !== false && (
        <div
          ref={bubbleRef}
          className={`bubble bubble-${bubble.kind} ${bubbleLong ? 'bubble-long' : ''}`}
          data-interactive
          onMouseEnter={() => setBubbleHover(true)}
          onMouseLeave={() => setBubbleHover(false)}
        >
          <div
            ref={bubbleTextRef}
            className="bubble-text"
            onScroll={(e) => {
              const t = e.currentTarget
              followRef.current = t.scrollTop + t.clientHeight >= t.scrollHeight - 8
            }}
          >
            {bubble.kind === 'reply' ? displayText(bubble.text) : bubble.text}
          </div>
          {(bubble.kind === 'reply' || bubble.kind === 'error') && (
            <div className="bubble-actions">
              {mouthSource && (
                <span className="bubble-meta" title="How the mouth is being animated">
                  {mouthSource === 'audio-file' || mouthSource === 'microphone' ? 'audio lip sync' : 'text-driven mouth'}
                </span>
              )}
              <button title="Reply" onClick={() => setComposing(true)}>
                Reply
              </button>
              <button title="Show the whole conversation in Settings → Chat" onClick={() => void api.invoke('avatar:openPanel', 'chat')}>
                Open chat
              </button>
              <button title="Close" aria-label="Close" onClick={() => setBubble(null)}>
                ✕
              </button>
            </div>
          )}
        </div>
      )}

      {!composing && !(bubble && (bubble.kind === 'reply' || bubble.kind === 'error')) && emote && (
        <div className="thought" data-emote={emoteKey ?? ''} title={snapshot?.label}>
          <div className="thought-cloud">
            {emote.startsWith('shojo://') ? <img src={emote} alt="" draggable={false} /> : <span className="thought-emoji">{emote}</span>}
          </div>
          <span className="thought-dot thought-dot-1" />
          <span className="thought-dot thought-dot-2" />
        </div>
      )}

      {!composing && load.phase === 'ready' && (
        <button className="chat-bubble-button" data-interactive title="Talk to Claude (double-click her, or Ctrl+Alt+Shift+K)" onClick={() => setComposing(true)}>
          <Icon name="chat" size={16} />
        </button>
      )}

      <div className="stage" ref={stageRef} />

      {load.phase === 'loading' && (
        <div className="overlay">
          <div className="spinner" />
          <span>{load.message}</span>
        </div>
      )}
      {load.phase === 'error' && (
        <div className="overlay overlay-error" data-interactive>
          <span>{load.message}</span>
          <button onClick={() => void api.invoke('avatar:openPanel', 'model')}>Open settings</button>
        </div>
      )}

      <div className="toolbar" data-interactive>
        <button title="Settings (Ctrl+Alt+Shift+S)" onClick={() => void api.invoke('avatar:openPanel', 'appearance')}>
          <Icon name="settings" />
        </button>
        <button title="Chat (Ctrl+Alt+Shift+K)" onClick={() => void api.invoke('avatar:openPanel', 'chat')}>
          <Icon name="chat" />
        </button>
        <button
          title="Lock click-through (unlock with Ctrl+Alt+Shift+L or the tray)"
          onClick={() => void api.invoke('settings:update', { avatar: { interaction: 'clickThrough' } })}
        >
          <Icon name="lock" />
        </button>
        <button title="Hide (Ctrl+Alt+Shift+H)" onClick={() => void api.invoke('avatar:hide')}>
          <Icon name="minimize" />
        </button>
        <button title="Quit Claude Shojo" className="danger" onClick={() => void api.invoke('app:quit')}>
          <Icon name="close" />
        </button>
      </div>

      {(hover || locked) && (
        <div className="badges">
          {locked && <span className="badge">click-through on</span>}
          {hover && info?.kind === 'placeholder' && (
            <span className="badge badge-warn" title={fallbackNote ?? 'Selected in settings'}>
              placeholder · not Live2D
            </span>
          )}
        </div>
      )}
    </div>
  )
}
