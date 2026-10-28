/**
 * Validation for Live2D Cubism 3/4/5 `.model3.json` settings files.
 * See the Cubism SDK manual, "model3.json" specification.
 */

export interface Model3Summary {
  ok: boolean
  errors: string[]
  warnings: string[]
  /** All files referenced by the model, relative to the model3.json directory. */
  files: string[]
  mocFile?: string
  textures: string[]
  expressions: string[]
  motionGroups: Record<string, number>
  hasPhysics: boolean
  hasPose: boolean
  /** Parameter IDs declared in Groups (EyeBlink / LipSync), useful for mapping. */
  eyeBlinkIds: string[]
  lipSyncIds: string[]
}

/** Reject absolute paths and any `..` traversal: a model must be self-contained. */
export function isSafeRelativePath(p: string): boolean {
  if (typeof p !== 'string' || p.length === 0 || p.length > 512) return false
  if (p.includes('\0')) return false
  if (/^[a-zA-Z]:/.test(p) || p.startsWith('/') || p.startsWith('\\')) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return false // URLs / schemes
  return !p.split(/[\\/]+/).some((seg) => seg === '..')
}

export function validateModel3Json(json: unknown): Model3Summary {
  const summary: Model3Summary = {
    ok: false,
    errors: [],
    warnings: [],
    files: [],
    textures: [],
    expressions: [],
    motionGroups: {},
    hasPhysics: false,
    hasPose: false,
    eyeBlinkIds: [],
    lipSyncIds: []
  }
  const err = (m: string): Model3Summary => {
    summary.errors.push(m)
    return summary
  }
  if (!json || typeof json !== 'object') return err('File is not a JSON object.')
  const root = json as Record<string, unknown>

  // Cubism 2 models use model.json with a "model" key and .moc files.
  if (typeof root.model === 'string' && !root.FileReferences) {
    return err('This looks like a Cubism 2 model (model.json / .moc). Only Cubism 3+ models (.model3.json / .moc3) are supported.')
  }
  const refs = root.FileReferences as Record<string, unknown> | undefined
  if (!refs || typeof refs !== 'object') return err('Missing "FileReferences".')

  const addFile = (p: unknown, what: string): string | undefined => {
    if (typeof p !== 'string') {
      summary.errors.push(`${what}: expected a file path.`)
      return undefined
    }
    if (!isSafeRelativePath(p)) {
      summary.errors.push(`${what}: unsafe or absolute path "${p}".`)
      return undefined
    }
    if (!summary.files.includes(p)) summary.files.push(p)
    return p
  }

  if (typeof refs.Moc !== 'string') summary.errors.push('Missing "FileReferences.Moc" (.moc3 file).')
  else {
    summary.mocFile = addFile(refs.Moc, 'Moc')
    if (summary.mocFile && !summary.mocFile.toLowerCase().endsWith('.moc3')) {
      summary.warnings.push(`Moc file "${summary.mocFile}" does not end in .moc3.`)
    }
  }

  if (!Array.isArray(refs.Textures) || refs.Textures.length === 0) {
    summary.errors.push('Missing "FileReferences.Textures".')
  } else {
    refs.Textures.forEach((t, i) => {
      const f = addFile(t, `Textures[${i}]`)
      if (f) summary.textures.push(f)
    })
  }

  if (refs.Physics !== undefined) summary.hasPhysics = !!addFile(refs.Physics, 'Physics')
  else summary.warnings.push('No physics3.json: hair, tails and wings will not have physics.')
  if (refs.Pose !== undefined) summary.hasPose = !!addFile(refs.Pose, 'Pose')
  if (refs.UserData !== undefined) addFile(refs.UserData, 'UserData')
  if (refs.DisplayInfo !== undefined) addFile(refs.DisplayInfo, 'DisplayInfo')

  if (Array.isArray(refs.Expressions)) {
    refs.Expressions.forEach((e, i) => {
      const ex = e as Record<string, unknown>
      if (!ex || typeof ex.Name !== 'string') {
        summary.errors.push(`Expressions[${i}]: missing Name.`)
        return
      }
      if (addFile(ex.File, `Expressions[${i}] (${ex.Name})`)) summary.expressions.push(ex.Name)
    })
  } else {
    summary.warnings.push('No expressions: state-specific faces will rely on procedural parameters only.')
  }

  if (refs.Motions && typeof refs.Motions === 'object') {
    for (const [group, list] of Object.entries(refs.Motions as Record<string, unknown>)) {
      if (!Array.isArray(list)) {
        summary.errors.push(`Motions.${group}: expected an array.`)
        continue
      }
      let count = 0
      list.forEach((m, i) => {
        const mo = m as Record<string, unknown>
        if (addFile(mo?.File, `Motions.${group}[${i}]`)) count++
        if (mo?.Sound !== undefined) addFile(mo.Sound, `Motions.${group}[${i}].Sound`)
      })
      summary.motionGroups[group] = count
    }
  }

  if (Array.isArray(root.Groups)) {
    for (const g of root.Groups as Array<Record<string, unknown>>) {
      const ids = Array.isArray(g?.Ids) ? (g.Ids as unknown[]).filter((x): x is string => typeof x === 'string') : []
      if (g?.Name === 'EyeBlink') summary.eyeBlinkIds = ids
      if (g?.Name === 'LipSync') summary.lipSyncIds = ids
    }
  }

  summary.ok = summary.errors.length === 0
  return summary
}
