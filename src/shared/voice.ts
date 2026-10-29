/**
 * Her voice. With the Japanese voice on, Claude ends each reply with one extra line,
 * "[ja] …", a short casual Japanese version for her to say aloud. The bubble and the
 * chat show the reply without it; the voice speaks it.
 */

export const JA_MARKER = '[ja]'

export const JA_VOICE_PROMPT = `Your replies are also spoken aloud by a Japanese anime-girl voice. After your reply, add exactly one final line that starts with "${JA_MARKER} " followed by a short, natural, cute and casual spoken Japanese version of what you said (one to three sentences, plain Japanese text only: no romaji, no Markdown, no code, no URLs). Write the rest of your reply as you normally would.`

/** Split a reply into what is shown and the Japanese line to speak (if any). */
export function splitSpoken(text: string): { display: string; spoken: string | null } {
  const i = text.lastIndexOf(JA_MARKER)
  if (i < 0) return { display: hidePartialMarker(text), spoken: null }
  const spoken = text.slice(i + JA_MARKER.length).trim()
  return { display: text.slice(0, i).trimEnd(), spoken: spoken || null }
}

/** What to show while a reply is still streaming: never a half-arrived "[ja" marker. */
export function displayText(text: string): string {
  return splitSpoken(text).display
}

function hidePartialMarker(text: string): string {
  // The marker arrives in pieces ("\n[", "j", "a]"): hold back a trailing prefix of it.
  for (let n = JA_MARKER.length - 1; n > 0; n--) {
    if (text.endsWith(JA_MARKER.slice(0, n))) return text.slice(0, -n).trimEnd()
  }
  return text
}

/** The text her voice says for a finished reply. */
export function textToSpeak(reply: string, language: 'ja' | 'same'): string {
  const { display, spoken } = splitSpoken(reply)
  if (language === 'ja' && spoken) return spoken
  // No Japanese line (or speaking the reply's own language): read the reply, minus code.
  return display.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/https?:\/\/\S+/g, '').trim()
}
