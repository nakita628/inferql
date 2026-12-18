import { spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { CheckRequest } from './protocol.js'
import { createCheckSync } from './sync.js'

const fixtures = fileURLToPath(new URL('./rules/fixtures/', import.meta.url))

/** A request to the probe dialect, which sleeps, prints or throws when the text says so. */
function probe(text: string): CheckRequest {
  return { connection: { dialect: './dialects/probe.mjs' }, projectDir: fixtures, text }
}

describe('createCheckSync', () => {
  const check = createCheckSync(30_000)

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('blocks until the worker answers', () => {
    expect(check(probe('first'))).toMatchObject({ ok: true, target: { value: [{ key: 'first' }] } })
  })

  it('writes out what the worker printed before it returns', () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    check(probe('print hello'))
    expect(stdout).toHaveBeenCalledWith('hello\n', 'utf8')
    expect(stderr).toHaveBeenCalledWith('hello on stderr\n', 'utf8')
  })

  it('rethrows what the worker threw, with the fields structured clone drops', () => {
    expect(() => check(probe('throw reset'))).toThrow(
      expect.objectContaining({ message: 'reset', code: 'E_PROBE' }),
    )
  })

  it('still answers when what the worker threw cannot be cloned', () => {
    expect(() => check(probe('throw-uncloneable gone'))).toThrow('gone')
  })

  it('gives up at the timeout, and the late reply does not answer the next call', async () => {
    const impatient = createCheckSync(1000)
    expect(() => impatient(probe('sleep 1200'))).toThrow(
      "inferql's worker did not answer within 1000 ms",
    )
    // The late reply lands in the meantime; the next call must skip it for its own.
    await sleep(1500)
    expect(impatient(probe('after'))).toMatchObject({
      ok: true,
      target: { value: [{ key: 'after' }] },
    })
  })
})

describe('checkSync', () => {
  it('does not keep the process alive', () => {
    const plugin = new URL('../dist/oxlint.js', import.meta.url).href
    const child = spawnSync(
      process.execPath,
      ['--input-type=module', '--eval', `await import(${JSON.stringify(plugin)})`],
      { timeout: 10_000 },
    )
    expect(child.error).toBeUndefined()
    expect(child.status).toBe(0)
  })
})
