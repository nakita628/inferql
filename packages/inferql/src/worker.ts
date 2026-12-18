import { MessagePort, workerData } from 'node:worker_threads'

import type { Call, Output, Reply, Settled, WorkerData } from './bridge.js'
import { inferResultTarget } from './core/index.js'
import type { CheckRequest, CheckResponse } from './protocol.js'
import { isStageError, session } from './session.js'
import type { Session } from './session.js'

async function describe(request: CheckRequest, current: Session): Promise<CheckResponse> {
  const described = await current.connection.describe(request.text)
  if (!described.ok) {
    return { ok: false, kind: 'query', message: described.message, position: described.position }
  }
  const learned = described.types ?? {}
  const inferred = inferResultTarget(described.columns, {
    toTsType: (dataType) => learned[dataType] ?? current.dialect.toTsType(dataType),
    overrides: request.connection.overrides,
  })
  return {
    ok: true,
    target: inferred.target,
    unknownColumns: inferred.unknownColumns,
    duplicateColumns: inferred.duplicateColumns,
    parameterCount: described.parameters?.length,
  }
}

function setupFailure(error: unknown): CheckResponse {
  const stage = isStageError(error) ? error.stage : 'connection'
  const message = error instanceof Error ? error.message : String(error)
  return { ok: false, kind: stage, message }
}

async function check(request: CheckRequest): Promise<CheckResponse> {
  const opened = await session(request.connection, request.projectDir).then(
    (current) => ({ ok: true as const, current }),
    (error: unknown) => ({ ok: false as const, response: setupFailure(error) }),
  )
  if (!opened.ok) return opened.response
  const { current } = opened
  const key = JSON.stringify([request.text, request.connection.overrides])
  const cached = current.results.get(key)
  if (cached !== undefined) return cached
  const response = await describe(request, current)
  current.results.set(key, response)
  return response
}

function isWorkerData(value: unknown): value is WorkerData {
  return (
    typeof value === 'object' &&
    value !== null &&
    Reflect.get(value, 'port') instanceof MessagePort &&
    Reflect.get(value, 'signal') instanceof Int32Array
  )
}

/**
 * Holds what this thread writes to stdout and stderr, to travel with the next reply. A worker's
 * own output reaches the terminal only when the rule's thread gets back to its event loop,
 * which a blocked thread does not; the caller writes it out as soon as the reply arrives.
 */
function holdOutput(): () => Output[] {
  const held: Output[] = []
  for (const stream of ['stdout', 'stderr'] as const) {
    // oxlint-disable-next-line no-underscore-dangle -- a worker's stdio streams implement only `_writev`, which every write goes through
    process[stream]._writev = (
      chunks: readonly { readonly chunk: string | Uint8Array; readonly encoding: BufferEncoding }[],
      callback: () => void,
    ) => {
      for (const { chunk, encoding } of chunks) held.push({ stream, chunk, encoding })
      callback()
    }
  }
  return () => held.splice(0)
}

async function settle(request: CheckRequest): Promise<Settled> {
  try {
    return { ok: true, value: await check(request) }
  } catch (error) {
    const properties = typeof error === 'object' && error !== null ? { ...error } : undefined
    return { ok: false, error, properties }
  }
}

/**
 * The reply to send when structured clone refuses one (an error whose fields hold a function,
 * say): the failure's message and stack alone. The caller is blocked until a reply arrives.
 */
function plainReply(reply: Reply, cloneError: unknown): Reply {
  const failure = reply.ok ? cloneError : reply.error
  const error =
    failure instanceof Error
      ? Object.assign(new Error(failure.message), { stack: failure.stack })
      : new Error(String(failure))
  return { id: reply.id, output: reply.output, ok: false, error, properties: undefined }
}

function serve({ port, signal }: WorkerData): void {
  const takeOutput = holdOutput()
  function post(reply: Reply): void {
    try {
      port.postMessage(reply)
    } catch (error) {
      port.postMessage(plainReply(reply, error))
    }
    Atomics.store(signal, 0, 1)
    Atomics.notify(signal, 0)
  }
  async function answer(call: Call): Promise<void> {
    const settled = await settle(call.request)
    post({ ...settled, id: call.id, output: takeOutput() })
  }
  port.on('message', (call: Call) => {
    void answer(call)
  })
}

// Started by sync.ts, which passes the port and the signal; imported anywhere else, it does nothing.
if (isWorkerData(workerData)) serve(workerData)
