import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { AvatarAnimator } from '@shared/animator'
import type { AppInfo, CursorUpdate, InstalledModel } from '@shared/ipc'
import { modelConfigFor, type Settings } from '@shared/settings'
import type { AvatarSnapshot } from '@shared/stateMachine'
import { EMOTE_FALLBACK, emoteFor, type EmoteKey } from '@shared/emotes'
import { CHARACTER_ANCHORS, skinById } from '@shared/skins'
import { characterById, type CharacterId } from '@shared/characters'
import { Icon } from '../common/icons'
import { Live2DRenderer } from './renderers/live2d'
import { PlaceholderRenderer } from './renderers/placeholder'
import { StickerRenderer } from './renderers/sticker'
import type { AvatarRenderer, RendererInfo } from './renderers/types'
import { MusicListener } from './music'

const api = window.shojo

type LoadState = { phase: 'loading'; message: string } | { phase: 'ready' } | { phase: 'error'; message: string }

const DRAG_THRESHOLD = 4
const MUSIC_BUBBLE_MS = 5000
const MUSIC_REARM_MS = 10_000
const clamp = (v: number, lo = -1, hi = 1): number => Math.min(hi, Math.max(lo, v))

export function AvatarApp(): ReactElement {
  const stageRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<AvatarRenderer | null>(null)
  const animatorRef = useRef(new AvatarAnimator())
  const snapshotRef = useRef<AvatarSnapshot | null>(null)
  const settingsRef = useRef<Settings | null>(null)
  const gazeRef = useRef<{ x: number; y: number; at: number } | null>(null)
  const hitRef = useRef(false)
  const musicRef = useRef(new MusicListener())
  const dancingRef = useRef(false)
  /** Test/demo only: a pretend beat (BPM) so dancing can be shown without real audio. */
  const fakeBeatRef = useRef<{ bpm: number; t0: number } | null>(null)
  /** Which skin the current renderer shows (applied from the animation loop when either changes). */
  const appliedSkin = useRef<{ id: string; renderer: AvatarRenderer | null }>({ id: '', renderer: null })

  const [settings, setSettings] = useState<Settings | null>(null)
  const [snapshot, setSnapshot] = useState<AvatarSnapshot | null>(null)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [load, setLoad] = useState<LoadState>({ phase: 'loading', message: 'Starting…' })
  const [info, setInfo] = useState<RendererInfo | null>(null)
  const [fallbackNote, setFallbackNote] = useState<string | null>(null)
  const [hover, setHover] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [emotes, setEmotes] = useState<Record<EmoteKey, string[]> | null>(null)
  /** Who she is right now: Claude-chan or Codex-chan (follows the working agent unless chosen). */
  const [character, setCharacter] = useState<CharacterId | null>(null)
  const characterRef = useRef<CharacterId | null>(null)
  const [emoteTick, setEmoteTick] = useState(0)
  const [dancing, setDancing] = useState(false)
  /** A short note (e.g. music capture failed); fades after a few seconds. */
  const [notice, setNotice] = useState<string | null>(null)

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
    void api.invoke('character:get').then((c) => {
      characterRef.current = c
      setCharacter(c)
    })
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
      api.on('emotes:changed', (c) => {
        if (c === characterRef.current) void api.invoke('emotes:list', c).then(setEmotes)
      }),
      api.on('character:changed', (c) => {
        characterRef.current = c
        setCharacter(c)
      }),
      api.on('avatar:command', (cmd) => {
        if (cmd.type === 'reloadModel') setReloadToken((n) => n + 1)
      }),
      api.on('models:changed', () => setReloadToken((n) => n + 1))
    ]
    return () => offs.forEach((off) => off())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- dance to music ------------------------------------------------------------
  const danceWanted = settings?.avatar.danceToMusic ?? false
  useEffect(() => {
    const music = musicRef.current
    if (!danceWanted) {
      music.stop()
      return
    }
    void music.start().then((err) => {
      if (err) setNotice(err)
    })
    return () => music.stop()
  }, [danceWanted])

  // ---- renderer selection ----------------------------------------------------
  const rendererPref = settings?.avatar.renderer
  const activeModelId = settings?.avatar.activeModelId ?? null
  // Claude-chan uses the active model; another character uses her own bundled one.
  const shownModelId = character && character !== 'claude' ? characterById(character).modelId : activeModelId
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
      if (!character) return
      setLoad({ phase: 'loading', message: 'Loading avatar…' })
      const who = characterById(character)
      const [core, models, chars] = await Promise.all([api.invoke('core:status'), api.invoke('models:list'), api.invoke('characters:list')])
      const model: InstalledModel | undefined = models.find((m) => m.id === shownModelId)
      const sticker = chars.find((c) => c.id === character)?.sticker
      // Without her Live2D model (or the Core), a character with a sticker is drawn from it.
      if (sticker && (!core.available || !model || rendererPref === 'placeholder')) {
        try {
          const r = await StickerRenderer.create(stage, sticker, who.name)
          if (cancelled) return r.destroy()
          swap(r)
          setFallbackNote(null)
        } catch (e) {
          setLoad({ phase: 'error', message: `Could not load ${who.name}: ${(e as Error).message}` })
        }
        return
      }
      if (rendererPref === 'placeholder') return usePlaceholder(null)
      const why = !core.available
        ? 'Live2D Cubism Core not installed'
        : !model
          ? 'No Live2D model selected'
          : null
      if (why) {
        if (rendererPref === 'live2d') {
          setLoad({ phase: 'error', message: `${why}. Open Settings to set it up.` })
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
  }, [rendererPref, shownModelId, reloadToken, character])

  // Her emotes follow the character.
  useEffect(() => {
    if (character) void api.invoke('emotes:list', character).then(setEmotes)
  }, [character])

  // Per-model config (parameter overrides, expression map, scale) updates live.
  const modelConfigJson = settings && shownModelId ? JSON.stringify(settings.modelConfigs[shownModelId] ?? {}) : ''
  useEffect(() => {
    if (settings && shownModelId) rendererRef.current?.updateConfig?.(modelConfigFor(settings, shownModelId))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelConfigJson])

  // ---- animation loop ----------------------------------------------------------
  useEffect(() => {
    let raf = 0
    let last = performance.now()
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
        mouth: null,
        intensity: s.avatar.motionIntensity,
        music: beat ? { phase: beat.phase, strength: beat.strength } : null
      })
      r.apply(out, dt)
      // Outfits fit any character with horn and neck meshes, placed from her own.
      const skin = s.avatar.skin
      const who = characterRef.current ?? 'claude'
      if (skin !== appliedSkin.current.id || r !== appliedSkin.current.renderer) {
        appliedSkin.current = { id: skin, renderer: r }
        r.setSkin?.(skinById(skin), `shojo://skins/${encodeURIComponent(skin)}`, CHARACTER_ANCHORS[who])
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
  // The music bubble is a short hello when she starts dancing, not a fixture: it shows for
  // MUSIC_BUBBLE_MS, and only comes back once she has stopped dancing for MUSIC_REARM_MS
  // (so a gap between songs doesn't bring it back).
  const [musicBubble, setMusicBubble] = useState(false)
  const danceStoppedAt = useRef(-Infinity)
  const musicStarted = useRef(false)
  useEffect(() => {
    if (!dancing) {
      if (musicStarted.current) danceStoppedAt.current = performance.now()
      setMusicBubble(false)
      return
    }
    musicStarted.current = true
    if (performance.now() - danceStoppedAt.current < MUSIC_REARM_MS) return
    setMusicBubble(true)
    const t = window.setTimeout(() => setMusicBubble(false), MUSIC_BUBBLE_MS)
    return () => window.clearTimeout(t)
  }, [dancing])
  const thought = snapshot && settings?.avatar.showThoughtBubble ? emoteFor(snapshot, dancing) : null
  const emoteKey = thought === 'music' && !musicBubble ? null : thought
  const emoteImages = emoteKey ? (emotes?.[emoteKey] ?? []) : []
  const emoteChoices = emoteKey ? (emoteImages.length ? emoteImages : EMOTE_FALLBACK[emoteKey]) : []
  useEffect(() => {
    if (emoteChoices.length < 2) return
    const t = window.setInterval(() => setEmoteTick((n) => n + 1), 1800)
    return () => window.clearInterval(t)
  }, [emoteKey, emoteChoices.length])
  const emote = emoteChoices.length ? emoteChoices[emoteTick % emoteChoices.length] : null

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 9000)
    return () => window.clearTimeout(t)
  }, [notice])

  // ---- debug hooks for automated tests --------------------------------------------
  useEffect(() => {
    if (!appInfo?.e2e) return
    ;(window as unknown as Record<string, unknown>).__shojoDebug = {
      info: () => rendererRef.current?.info ?? null,
      readParam: (id: string) => rendererRef.current?.readParam?.(id),
      snapshot: () => snapshotRef.current,
      hitTest: (x: number, y: number) => rendererRef.current?.hitTest(x, y) ?? false,
      bite: () => (rendererRef.current as unknown as { debugBite?: () => unknown })?.debugBite?.() ?? null,
      meshPoints: () => (rendererRef.current as unknown as { debugMeshPoints?: () => unknown[] })?.debugMeshPoints?.() ?? [],
      /** Show a skin on another model by naming its anchor meshes (tests). */
      trySkin: (id: string, a: { hornLeft: string; hornRight: string; neck: string }) =>
        rendererRef.current?.setSkin?.(skinById(id), `shojo://skins/${id}`, { hornLeft: [a.hornLeft], hornRight: [a.hornRight], neck: [a.neck], mouth: [] }),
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
      data-character={character ?? ''}
      data-load={load.phase}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={(e) => {
        e.preventDefault()
        void api.invoke('avatar:contextMenu')
      }}
    >
      {emote && (
        <div className="thought" data-emote={emoteKey ?? ''} title={snapshot?.label}>
          <div className="thought-cloud">
            {emote.startsWith('shojo://') ? <img src={emote} alt="" draggable={false} /> : <span className="thought-emoji">{emote}</span>}
          </div>
          <span className="thought-dot thought-dot-1" />
          <span className="thought-dot thought-dot-2" />
        </div>
      )}

      {notice && <div className="notice">{notice}</div>}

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
          <button onClick={() => void api.invoke('avatar:openPanel', 'her')}>Open settings</button>
        </div>
      )}

      <div className="toolbar" data-interactive>
        <button title="Settings (Ctrl+Alt+Shift+S)" onClick={() => void api.invoke('avatar:openPanel', 'her')}>
          <Icon name="settings" />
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