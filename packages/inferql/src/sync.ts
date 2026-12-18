import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads'

import type { Call, Output, Reply, WorkerData } from './bridge.js'
import type { CheckRequest, CheckResponse } from './protocol.js'

// oxlint's JS plugin API is synchronous, and every database driver is not. The worker runs the
// check on its own thread and this one blocks with `Atomics.wait` until it answers, which is
// the same bridge SafeQL uses under ESLint (there through synckit).
// When this file runs as source (the test suite), the worker is the built one under dist/:
// Node's type stripping does not rewrite `./session.js` to the `.ts` sibling, so the source
// worker cannot resolve its own imports. `vp test` therefore runs after `vp pack`.
const isSource = import.meta.url.endsWith('.ts')
const workerUrl = new URL(isSource ? '../dist/worker.js' : './worker.js', import.meta.url)

const FIVE_MINUTES = 5 * 60 * 1000

function isReply(value: unknown): value is Reply {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'id') === 'number' &&
    typeof Reflect.get(value, 'ok') === 'boolean' &&
    Array.isArray(Reflect.get(value, 'output'))
  )
}

/** Writes out what the worker printed, before the rule goes on: it lands where it was meant to. */
function replay(output: readonly Output[]): void {
  for (const { stream, chunk, encoding } of output) process[stream].write(chunk, encoding)
}

function settle(reply: Reply): CheckResponse {
  replay(reply.output)
  if (reply.ok) return reply.value
  if (reply.error instanceof Error) throw Object.assign(reply.error, reply.properties)
  throw reply.error
}

/**
 * Starts the worker and returns a function that hands it one request and blocks until it
 * answers, throwing when `timeout` ms pass first. The worker starts now rather than on the
 * first call, so it boots while oxlint is still reading files, and it does not keep the
 * process alive.
 */
export function createCheckSync(timeout: number): (request: CheckRequest) => CheckResponse {
  const { port1: port, port2: workerPort } = new MessageChannel()
  const signal = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  const workerData: WorkerData = { port: workerPort, signal }
  // An explicit (empty) `execArgv`: the worker takes NODE_OPTIONS, but not the flags this
  // process was started with.
  new Worker(workerUrl, { workerData, transferList: [workerPort], execArgv: [] }).unref()
  let lastId = 0
  return (request) => {
    lastId += 1
    const id = lastId
    const call: Call = { id, request }
    port.postMessage(call)
    const deadline = performance.now() + timeout
    for (;;) {
      const timedOut = Atomics.wait(signal, 0, 0, deadline - performance.now()) === 'timed-out'
      Atomics.store(signal, 0, 0)
      // Every reply posted before the flag was cleared is queued by now; read them all before
      // waiting again, so a reply whose signal the store above erased is not missed. One with
      // another id answers a call that timed out earlier, and is dropped.
      for (
        let received = receiveMessageOnPort(port);
        received !== undefined;
        received = receiveMessageOnPort(port)
      ) {
        const message: unknown = received.message
        if (isReply(message) && message.id === id) return settle(message)
      }
      if (timedOut) throw new Error(`inferql's worker did not answer within ${timeout} ms`)
    }
  }
}

export const checkSync: (request: CheckRequest) => CheckResponse = createCheckSync(FIVE_MINUTES)
