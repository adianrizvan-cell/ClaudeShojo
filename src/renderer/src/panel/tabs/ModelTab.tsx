import { useEffect, useState, type ReactElement } from 'react'
import type { CubismCoreStatus, InstalledModel } from '@shared/ipc'
import { EXPRESSION_NAMES, LOGICAL_PARAMS, autoMapExpressions, type LogicalParam } from '@shared/live2dParams'
import { modelConfigFor } from '@shared/settings'
import { AVATAR_STATES } from '@shared/stateMachine'
import { useSettings } from '../../common/hooks'
import { Notice, Row, Section, Select, Slider, StatusDot } from '../ui'

const api = window.shojo
const CUBISM_SDK_URL = 'https://www.live2d.com/en/sdk/download/web/'

export function ModelTab(): ReactElement {
  const [settings, update] = useSettings()
  const [core, setCore] = useState<CubismCoreStatus | null>(null)
  const [models, setModels] = useState<InstalledModel[]>([])
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.invoke('core:status').then(setCore)
    void api.invoke('models:list').then(setModels)
    return api.on('models:changed', setModels)
  }, [])

  if (!settings) return <p>Loading…</p>
  const active = models.find((m) => m.id === settings.avatar.activeModelId) ?? null

  const importCore = async (): Promise<void> => {
    const r = await api.invoke('core:import')
    if (r.canceled) return
    if (r.error) setMessage({ kind: 'error', text: r.error })
    else {
      setCore(r.status!)
      setMessage({ kind: 'ok', text: 'Cubism Core installed.' })
    }
  }
  const importModel = async (): Promise<void> => {
    setBusy(true)
    const r = await api.invoke('models:import')
    setBusy(false)
    if (r.canceled) return
    if (r.error) setMessage({ kind: 'error', text: r.error })
    else if (r.model) {
      setMessage({ kind: 'ok', text: `Imported “${r.model.name}”.` })
      await update({ avatar: { activeModelId: r.model.id } })
    }
  }

  return (
    <>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      <Section title="1 · Live2D Cubism Core">
        <p className="inline-row">
          <StatusDot ok={!!core?.available} />
          {core?.available ? (
            <span>
              Installed ({core.location === 'userData' ? 'imported' : 'bundled'}) — <code>{core.banner}</code>
            </span>
          ) : (
            <span>Not installed</span>
          )}
        </p>
        <p className="muted">
          The Cubism Core is Live2D’s proprietary runtime and cannot be distributed with this open-source app. Download the <b>Cubism SDK for Web</b> from Live2D, accept their license, then
          select <code>Core/live2dcubismcore.min.js</code> from the download.
        </p>
        <div className="inline-row">
          <button className="btn btn-primary" onClick={() => void importCore()}>
            {core?.available ? 'Replace Core…' : 'Locate live2dcubismcore.min.js…'}
          </button>
          <button className="btn" onClick={() => void api.invoke('app:openExternal', CUBISM_SDK_URL)}>
            Open Live2D download page
          </button>
          {core?.location === 'userData' && (
            <button className="btn btn-ghost" onClick={() => void api.invoke('core:remove').then(setCore)}>
              Remove
            </button>
          )}
        </div>
      </Section>

      <Section title="2 · Models" aside={<button className="btn btn-primary" disabled={busy} onClick={() => void importModel()}>{busy ? 'Importing…' : 'Import .model3.json…'}</button>}>
        {models.length === 0 ? (
          <Notice>
            No models imported yet. Import a model exported from Cubism Editor (“Export For Runtime”: <code>.model3.json</code>, <code>.moc3</code>, textures, physics, expressions, motions).
            Until then the avatar uses the built-in <b>placeholder</b>, which is not a Live2D model.
          </Notice>
        ) : (
          <ul className="model-list">
            {models.map((m) => (
              <li key={m.id} className={m.id === active?.id ? 'is-active' : ''}>
                <div>
                  <strong>{m.name}</strong>
                  <small>
                    {m.summary.expressions.length} expressions · {Object.keys(m.summary.motionGroups).length} motion groups · physics {m.summary.hasPhysics ? 'yes' : 'no'}
                  </small>
                  {m.summary.warnings.map((w) => (
                    <small key={w} className="warn-text">
                      {w}
                    </small>
                  ))}
                </div>
                <div className="inline-row">
                  {m.id === active?.id ? (
                    <span className="tag">Active</span>
                  ) : (
                    <button className="btn btn-small" onClick={() => void update({ avatar: { activeModelId: m.id } })}>
                      Use
                    </button>
                  )}
                  <button className="btn btn-small btn-ghost" onClick={() => void api.invoke('models:remove', m.id).then(setModels)}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Row label="Renderer" hint="Auto uses Live2D when a Core and model are available, otherwise the placeholder.">
          <Select
            value={settings.avatar.renderer}
            onChange={(renderer) => void update({ avatar: { renderer } })}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'live2d', label: 'Live2D only (show errors)' },
              { value: 'placeholder', label: 'Placeholder (development)' }
            ]}
          />
        </Row>
      </Section>

      {active && <ModelMapping model={active} />}
    </>
  )
}

function ModelMapping({ model }: { model: InstalledModel }): ReactElement {
  const [settings, update] = useSettings()
  if (!settings) return <></>
  const cfg = modelConfigFor(settings, model.id)
  const auto = autoMapExpressions(model.summary.expressions)
  const setCfg = (patch: Partial<typeof cfg>): void => void update({ modelConfigs: { [model.id]: { ...cfg, ...patch } } })
  const groups = Object.keys(model.summary.motionGroups)

  return (
    <Section title={`3 · Mapping for “${model.name}”`}>
      <Row label="Scale">
        <Slider value={cfg.scale} min={0.3} max={3} step={0.05} onChange={(scale) => setCfg({ scale })} format={(v) => `${Math.round(v * 100)}%`} />
      </Row>
      <Row label="Vertical offset">
        <Slider value={cfg.offsetY} min={-0.6} max={0.6} step={0.01} onChange={(offsetY) => setCfg({ offsetY })} format={(v) => v.toFixed(2)} />
      </Row>

      <h3>Expressions</h3>
      <p className="muted">Which of the model’s expressions to use for each mood. Blank = automatic (by name).</p>
      <div className="map-grid">
        {EXPRESSION_NAMES.map((name) => (
          <label key={name}>
            <span>{name}</span>
            <select
              className="select"
              value={cfg.expressionMap[name] === null ? '__none' : cfg.expressionMap[name] || ''}
              onChange={(e) => {
                const v = e.target.value
                // '' = automatic (settings are deep-merged, so keys are blanked rather than deleted)
                setCfg({ expressionMap: { ...cfg.expressionMap, [name]: v === '__none' ? null : v } })
              }}
            >
              <option value="">{auto[name] ? `auto (${auto[name]})` : 'auto (none found)'}</option>
              <option value="__none">— none —</option>
              {model.summary.expressions.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
            <button className="btn btn-small btn-ghost" title="Preview on the avatar" onClick={() => void api.invoke('avatar:command', { type: 'previewExpression', name })}>
              ▶
            </button>
          </label>
        ))}
      </div>

      <h3>Accent motions</h3>
      <p className="muted">Optional motion to play when entering a state (procedural animation always runs).</p>
      <div className="map-grid">
        {AVATAR_STATES.map((state) => (
          <label key={state}>
            <span>{state}</span>
            <select
              className="select"
              value={cfg.motionMap[state]?.group ?? ''}
              onChange={(e) => setCfg({ motionMap: { ...cfg.motionMap, [state]: e.target.value ? { group: e.target.value } : null } })}
            >
              <option value="">— none —</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g} (random of {model.summary.motionGroups[g]})
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <details>
        <summary>Parameter ID overrides (advanced)</summary>
        <p className="muted">For models that don’t use Cubism standard parameter IDs. Leave blank for the default shown.</p>
        <div className="map-grid">
          {(Object.keys(LOGICAL_PARAMS) as LogicalParam[]).map((p) => (
            <label key={p}>
              <span>{p}</span>
              <input
                className="input"
                placeholder={LOGICAL_PARAMS[p]}
                defaultValue={cfg.parameterOverrides[p] ?? ''}
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  // '' = use the default ID (settings are deep-merged, so keys are blanked rather than deleted)
                  setCfg({ parameterOverrides: { ...cfg.parameterOverrides, [p]: v } })
                }}
              />
            </label>
          ))}
        </div>
      </details>
    </Section>
  )
}
