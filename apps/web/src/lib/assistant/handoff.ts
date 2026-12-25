// A prompt the user submitted in this app, on its way to the assistant. It lives
// in memory only: a link from outside can fill the composer (?q=) but not send.

const EVENT = 'safeops:assistant-prompt'
let pending: string | null = null

export function handOffAssistantPrompt(prompt: string): void {
  pending = prompt
  window.dispatchEvent(new Event(EVENT))
}

export function takeAssistantPrompt(): string | null {
  const prompt = pending
  pending = null
  return prompt
}

/** Runs `listener` when a prompt is handed off while the assistant is already open. */
export function onAssistantPrompt(listener: () => void): () => void {
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}
