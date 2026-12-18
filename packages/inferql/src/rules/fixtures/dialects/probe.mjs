// A dialect that misbehaves on cue, to pin down what the bridge to the worker does when a check
// is slow, throws or prints (sync.test.ts). The query text is `<command> <argument>`; its one
// column is named after the whole text, so a response shows which query it answers.
export const dialect = {
  name: 'probe',
  toTsType: () => 'number',
  connect: async () => ({
    describe: async (text) => {
      const [command, argument] = text.split(' ')
      if (command === 'sleep') {
        await new Promise((resolve) => setTimeout(resolve, Number(argument)))
      }
      if (command === 'print') {
        console.log(argument)
        process.stderr.write(`${argument} on stderr\n`)
      }
      if (command === 'throw') {
        throw Object.assign(new Error(argument), { code: 'E_PROBE' })
      }
      if (command === 'throw-uncloneable') {
        throw Object.assign(new Error(argument), { retry: () => undefined })
      }
      return { ok: true, columns: [{ name: text, dataType: 'INT', nullability: 'not-null' }] }
    },
    exec: async () => {},
    close: async () => {},
  }),
}
