// Calls to the scheduling app. The token is never in this code: the owner
// enters it once on the phone and it lives in the Even app's local storage.
import type { Today } from './lens'

/// Production by default; `?api=http://<laptop-ip>:3000` overrides it for local testing.
export const API_BASE = new URLSearchParams(location.search).get('api') ?? 'https://bookwithhunter.com'

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`${status} ${code}`)
  }
}

async function call<T>(path: string, token: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: ctl.signal,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
    })
    const body = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) throw new ApiError(res.status, body.error ?? 'error')
    return body
  } finally {
    clearTimeout(timer)
  }
}

/// Sections view: everything happening today without the reserved blocks
/// (sleep, meals, email), which the owner does not want on the lens.
/// `fresh` skips the server's 15 s cache: used right after Alex changes something.
export const getToday = (token: string, fresh = false) =>
  call<Today>(`/api/agent/today?view=sections${fresh ? '&fresh=1' : ''}`, token)

/// Send speech (base64 PCM) or typed text, with the conversation so far.
export const ask = (token: string, input: { audio: string } | { text: string }, history: ChatTurn[]) =>
  call<{ heard: string; reply: string }>(
    '/api/agent/ask',
    token,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, history }) },
    60000,
  )

/// Concatenate PCM chunks and base64 them for the JSON body.
export function pcmToBase64(chunks: Uint8Array[]): string {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const all = new Uint8Array(total)
  let o = 0
  for (const c of chunks) {
    all.set(c, o)
    o += c.length
  }
  let bin = ''
  for (let i = 0; i < all.length; i += 0x8000) bin += String.fromCharCode(...all.subarray(i, i + 0x8000))
  return btoa(bin)
}
