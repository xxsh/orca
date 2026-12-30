import {
  _electron as electron,
  type ElectronApplication,
  type Page
} from '@stablyai/playwright-test'
import { spawnSync, type ChildProcess } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { waitForExit } from '../e2e/desktop/electron-fixtures/electron-process-shutdown'
import { getE2ECompletedOnboardingProfile } from '../e2e/desktop/electron-fixtures/e2e-completed-onboarding-profile'
import { createElectronHomeIsolation } from '../e2e/desktop/electron-fixtures/electron-home-isolation'
import { getOrcaElectronLaunchArgs } from '../e2e/desktop/electron-fixtures/electron-launch-args'
const TOKEN = 'trial-token-0000'

const HERE = join(process.cwd(), 'tests', 'plugin-process-trial')
const IS_WINDOWS = process.platform === 'win32'
// A blank and a letter beyond ASCII, as in the names of real people.
const root = mkdtempSync(join(tmpdir(), 'orca trial ü '))
const userData = join(root, 'data')
const plugin = join(root, 'plugins', 'trial chat')
const bin = join(root, 'bin')
for (const folder of [userData, bin]) {
  mkdirSync(folder, { recursive: true })
}
cpSync(join(HERE, 'plugin'), plugin, { recursive: true })
const agent = join(bin, IS_WINDOWS ? 'claude.cmd' : 'claude')
const script = join(HERE, 'pretend-agent.cjs')
writeFileSync(
  agent,
  IS_WINDOWS
    ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`
)
chmodSync(agent, 0o755)
const finished = getE2ECompletedOnboardingProfile()
const profile = {
  ...finished,
  settings: {
    ...finished.settings,
    pluginSystemEnabled: true,
    agentCmdOverrides: { claude: `"${agent}"` }
  }
}
writeFileSync(join(userData, 'orca-data.json'), JSON.stringify(profile))

const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
const inherited = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/TOKEN|SECRET|KEY|PASSWORD|ANTHROPIC|ORCA_|^GITHUB|^ACTIONS/i.test(key)
  )
)
const { env } = createElectronHomeIsolation({
  // Elsewhere only the system's own folders, so that no real agent of the computer is found.
  inheritedEnv: {
    ...inherited,
    [pathKey]: IS_WINDOWS
      ? `${bin};${process.env[pathKey]}`
      : `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`
  },
  launchEnv: {
    NODE_ENV: 'development',
    ORCA_E2E_HEADLESS: '1',
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_RUNTIME_WS_PORT: '0'
  },
  extraEnv: {},
  userDataDir: userData
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until<T>(
  what: string,
  look: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  ms = IS_WINDOWS ? 45_000 : 15_000
): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const found = await look()
    if (found) {
      return found
    }
  }
  throw new Error(`waited ${ms} ms for ${what}`)
}
const same = (is: unknown, wanted: unknown) => {
  if (JSON.stringify(is) !== JSON.stringify(wanted)) {
    throw new Error(`is ${JSON.stringify(is)}, not ${JSON.stringify(wanted)}`)
  }
}

let app: ElectronApplication
let page: Page
let log = ''
async function start(): Promise<void> {
  const args = getOrcaElectronLaunchArgs(join(process.cwd(), 'out', 'main', 'index.js'), false)
  app = await electron.launch({
    args: ['--disable-breakpad', '--disable-crash-reporter', ...args],
    env
  })
  for (const stream of [app.process().stdout, app.process().stderr]) {
    stream?.on('data', (text: Buffer) => (log += text.toString()))
  }
  page = await app.firstWindow({ timeout: 90_000 })
  await page.waitForLoadState('domcontentloaded')
}
type Said = {
  bot?: { id: string }
  value?: { accounts?: { state: string }[] }
}
const rpc = async (method: string, params: unknown): Promise<Said> => {
  const call = JSON.stringify({ method, params })
  return page.evaluate<Said>(
    `window.api.runtime.call(${call}).then((said) => (said.ok ? said.result : said))`
  )
}
const cli = (...args: string[]) => {
  const said = spawnSync(
    process.execPath,
    [join(process.cwd(), 'out', 'cli', 'index.js'), ...args],
    {
      env: { ...env, ORCA_USER_DATA_PATH: userData },
      encoding: 'utf8',
      timeout: 60_000
    }
  )
  return { code: said.status, text: `${said.stdout}${said.stderr}` }
}

let failed = 0
const OVER = Date.now() + 12 * 60_000
async function check(what: string, run: () => Promise<unknown>): Promise<void> {
  const since = Date.now()
  if (since > OVER) {
    failed += 1
    return console.log(`FAIL  ${what}: not begun, the time is over`)
  }
  try {
    await run()
    console.log(`ok    ${what} (${Date.now() - since} ms)`)
  } catch (error) {
    failed += 1
    console.log(`FAIL  ${what}: ${String(error).slice(0, 900)}`)
  }
}

type Left = { what: string; pid: number; of: number }
const pidsFile = join(root, 'pids')
writeFileSync(pidsFile, '')
const all = (): Left[] =>
  readFileSync(pidsFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [what, pid, of] = line.split(' ')
      return { what: what!, pid: Number(pid), of: Number(of) }
    })
const lives = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH')
  }
}
const living = () => all().filter(({ what, pid }) => what !== 'isstuck' && lives(pid))
const names = (left: Left[]) => left.map(({ what }) => what).toSorted()
/** The set that runs now, once it is whole. */
const whole = (after = 0) =>
  until('a plugin with its helpers', () => {
    const of = all().findLast(({ what }) => what === 'plugin')?.of
    const set = living().filter((each) => each.of === of)
    return of !== after && set.length === 3 ? of : null
  })
const gone = async (of: number, ms: number) => {
  const since = Date.now()
  const left = () => living().filter((each) => each.of === of)
  while (left().length > 0 && Date.now() - since < ms) {
    await wait(50)
  }
  const now = names(left())
  console.log(
    `      ${now.length === 0 ? `all gone after ${Date.now() - since} ms` : `still there after ${ms} ms: ${now}`}`
  )
  same(now, [])
}

await check('Orca starts without a window on the screen', async () => {
  await start()
  same(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((it) => it.isVisible())
    ),
    [false]
  )
})
await check('dev load, after it asked for the approval', async () => {
  const first = cli('plugin', 'dev', 'load', plugin)
  const print = /ap1-[0-9a-f]+/.exec(first.text)?.[0]
  if (first.code === 0 || !print) {
    throw new Error(`it did not ask: ${first.text}`)
  }
  const second = cli('plugin', 'dev', 'load', plugin, '--approve', print)
  if (second.code !== 0) {
    throw new Error(second.text)
  }
})
await check('connect starts the plugin with its helpers', async () => {
  const { bot } = await rpc('bots.create', { name: 'Scout', agent: 'claude' })
  await until('the plugin', async () => {
    const tried = await rpc('bots.plugin.connect', {
      botId: bot?.id,
      pluginKey: 'example.trial-chat',
      app: 'trial-chat',
      login: { server: root, token: TOKEN }
    })
    return tried?.value ? tried : ((log += `\nconnect: ${JSON.stringify(tried)}`), null)
  })
  await whole()
})
await check('the plugin ends by itself: its helpers end, and only one set runs again', async () => {
  const of = await whole()
  writeFileSync(join(root, `exit-${of}`), '')
  await gone(of, 8_000)
  await whole(of)
  same(names(living()), ['helper', 'orphan', 'plugin'])
})
const ended = async (proc: ChildProcess) => {
  const isOver = await waitForExit(proc, 30_000)
  proc.stdio.forEach((stream) => stream?.destroy())
  if (!isOver) {
    throw new Error('Orca did not end within 30 s')
  }
}
const again = async (of: number) => {
  await start()
  await whole(of)
  same(names(living()), ['helper', 'orphan', 'plugin'])
}
// A quit first, so that the key for the saved login is on the disk before the first hard end.
await check('Orca quits and starts again: one set', async () => {
  const of = await whole()
  const proc = app.process()
  void app.close().catch(() => undefined)
  await ended(proc)
  await gone(of, 5_000)
  await again(of)
})
await check('Orca is ended the hard way', async () => {
  const of = await whole()
  const proc = app.process()
  proc.kill('SIGKILL')
  await ended(proc)
  await gone(of, 10_000)
})
await check('start again: one set', () => again(0))
await check('Orca is ended the hard way while the plugin is stuck', async () => {
  const of = await whole()
  writeFileSync(join(root, `stuck-${of}`), '')
  await until('it is stuck', () => all().some((each) => each.what === 'isstuck' && each.of === of))
  const proc = app.process()
  proc.kill('SIGKILL')
  await ended(proc)
  await gone(of, 10_000)
})
await check('start again: one set', () => again(0))
// Not on a Mac: its crash window would come up on the desktop of a person.
if (process.platform !== 'darwin') {
  await check('Orca crashes', async () => {
    const of = await whole()
    const proc = app.process()
    void app.evaluate(() => process.abort()).catch(() => undefined)
    await ended(proc)
    await gone(of, 10_000)
  })
  await check('start again: one set', () => again(0))
}
await check('Orca quits', async () => {
  const of = await whole()
  const proc = app.process()
  void app.close().catch(() => undefined)
  await ended(proc)
  await gone(of, 2_000)
})
await check('a plugin that cannot be loaded says so and is not tried again', async () => {
  await start()
  const of = await whole()
  writeFileSync(join(plugin, 'main.ts'), 'export default function activate( {')
  cli('plugin', 'dev', 'reload', plugin)
  const list = () =>
    page.evaluate<{ pluginKey: string; status: string; error?: string }[]>(
      'window.api.plugins.list()'
    )
  const seen = await until('the error', async () => {
    const one = (await list()).find((each) => each.pluginKey === 'example.trial-chat')
    return one?.status === 'errored' ? one : null
  }).catch(async (error) => {
    throw new Error(`${String(error)} ${JSON.stringify(await list()).slice(0, 700)}`)
  })
  console.log(`      ${seen.status}: ${String(seen.error).slice(0, 200)}`)
  await gone(of, 2_000)
})
await check('quit at the end', async () => {
  const proc = app.process()
  void app.close().catch(() => undefined)
  await ended(proc)
})
for (const { pid } of living()) {
  process.kill(pid, 'SIGKILL')
}
if (failed > 0) {
  console.log(`\n--- the end of Orca's log\n${log.slice(-5_000)}`)
}
console.log(failed === 0 ? 'everything works' : `${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
