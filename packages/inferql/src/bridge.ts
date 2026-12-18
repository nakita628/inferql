import type { MessagePort } from 'node:worker_threads'

import type { CheckRequest, CheckResponse } from './protocol.js'

// The messages between the rule's thread (sync.ts), which blocks until it has an answer, and the
// worker (worker.ts), which works it out. Internal, so kept out of protocol.ts: index.ts exports
// that file's types, and what it imports would reach the published index.d.ts.

/** What the rule's thread hands the worker when it starts it. */
export type WorkerData = {
  /** Calls arrive on it; replies leave on it. */
  readonly port: MessagePort
  /** Set to 1 and notified after each reply is posted: what the blocked caller waits on. */
  readonly signal: Int32Array
}

/** One request, numbered so that its reply can be told apart from a late one. */
export type Call = {
  readonly id: number
  readonly request: CheckRequest
}

/** A chunk the worker wrote to stdout or stderr, for the caller to write out. */
export type Output = {
  readonly stream: 'stdout' | 'stderr'
  readonly chunk: string | Uint8Array
  readonly encoding: BufferEncoding
}

/** How a call ended: the response, or what was thrown on the way to it. */
export type Settled =
  | { readonly ok: true; readonly value: CheckResponse }
  | {
      readonly ok: false
      readonly error: unknown
      /** The error's own fields (a driver's `code`, ...): structured clone drops them. */
      readonly properties: Readonly<Record<string, unknown>> | undefined
    }

export type Reply = Settled & {
  readonly id: number
  /** What the worker printed since the previous reply. */
  readonly output: readonly Output[]
}
