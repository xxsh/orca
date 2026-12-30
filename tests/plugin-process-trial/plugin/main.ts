import type { OrcaWorkerApi } from 'orca/worker'

type Files = { appendFileSync(path: string, text: string): void; existsSync(path: string): boolean }
type Children = {
  spawn(command: string, args: string[], options: { env: object; stdio: string; detached: boolean; windowsHide: boolean }): void
}
declare const process: {
  pid: number
  platform: string
  env: object
  execPath: string
  exit(code: number): never
  getBuiltinModule(name: 'node:fs'): Files
  getBuiltinModule(name: 'node:child_process'): Children
}
const { appendFileSync, existsSync } = process.getBuiltinModule('node:fs')
const { spawn } = process.getBuiltinModule('node:child_process')

/** A chat app that starts a helper, which starts another one and leaves. */
export default function activate(orca: OrcaWorkerApi) {
  orca.chat.register('trial-chat', {
    async connect({ login }) {
      const folder = login.server
      const env = {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        TRIAL_FOLDER: folder,
        TRIAL_OF: String(process.pid)
      }
      const stay = `setInterval(() => {}, 1000)`
      const note = (what: string) =>
        `require('fs').appendFileSync(require('path').join(process.env.TRIAL_FOLDER,'pids'),['${what}',process.pid,process.env.TRIAL_OF].join(' ')+'\\n')`
      // On Windows Node ends its children with itself unless they are detached.
      const detached = process.platform === 'win32'
      const options = { env, stdio: 'ignore', detached, windowsHide: true }
      spawn(process.execPath, ['-e', `${note('helper')};${stay}`], options)
      const orphan = JSON.stringify(`${note('orphan')};${stay}`)
      spawn(
        process.execPath,
        [
          '-e',
          `require('child_process').spawn(process.execPath,['-e',${orphan}],{stdio:'ignore',windowsHide:true,detached:${detached}}).unref();setTimeout(()=>process.exit(0),300)`
        ],
        options
      )
      appendFileSync(`${folder}/pids`, `plugin ${process.pid} ${process.pid}\n`)
      const watch = setInterval(() => {
        if (existsSync(`${folder}/exit-${process.pid}`)) {
          process.exit(1)
        }
        if (existsSync(`${folder}/stuck-${process.pid}`)) {
          appendFileSync(`${folder}/pids`, `isstuck ${process.pid} ${process.pid}\n`)
          for (;;) {}
        }
      }, 100)
      return {
        me: { id: 'scout', name: 'Scout' },
        limits: { text: { max: 4000, countIn: 'characters' as const } },
        async send() {
          return { kind: 'done' as const, id: 'p' }
        },
        async close() {
          clearInterval(watch)
        }
      }
    }
  })
}
