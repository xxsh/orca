/* oxlint-disable curly -- throwaway check scripts, never merged */
// One closed copy of the app on a throwaway Mac or Windows runner: node cross.mjs <suite>
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
const S = import.meta.dirname
const suite = process.argv[2]
const mac = process.platform === 'darwin'
const win = process.platform === 'win32'
const TEMP = process.env.RUNNER_TEMP ?? ''
const WT = process.env.WT ?? process.cwd()
const OUT = process.env.OUT ?? path.join(TEMP, 'out')
const AGENTS = process.env.AGENTS ?? path.join(TEMP, 'agents', 'node_modules', '.bin')
process.env.WT = WT
const { APP_COMMIT } = process.env
const RUN = path.join(OUT, suite)
// Each start gets its own debug port: Windows frees the old one late.
let PORT = suite === 'limits' ? 9500 : 9520
const [MOCK, SINK] = [PORT + 1, PORT + 2]
fs.mkdirSync(RUN, { recursive: true })
const HOME = mac ? os.homedir() : path.join(RUN, 'home')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (l) => {
  console.log(l)
  fs.appendFileSync(path.join(RUN, 'result.txt'), `${new Date().toISOString()} ${l}\n`)
}
const node = (f, args, env = {}) =>
  execFileSync(process.execPath, [path.join(S, f), ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8'
  })
const bin = path.join(RUN, 'bin')
const kids = []
const start = (cmd, args, opt = {}) => {
  const c = spawn(cmd, args, { stdio: 'ignore', ...opt })
  kids.push(c)
  return c
}

const preset = suite === 'limits' ? 'b-default' : 'a2-unsaved'
node('prepare-run.mjs', [RUN, String(MOCK), '-', '-', '/nonexistent', '--preset', preset], {
  APP_HOME: HOME
})
execFileSync('bash', [path.join(S, 'certs.sh').replaceAll('\\', '/'), RUN.replaceAll('\\', '/')], {
  stdio: 'inherit'
})
fs.writeFileSync(
  path.join(RUN, 'login.json'),
  JSON.stringify({
    codex: { email: 'cli.codex@example.test', sub: 'user_cli_codex', account: 'acct_cli_codex' },
    claude: {
      email: 'cli.claude@example.test',
      uuid: '00000000-0000-4000-8000-71612d636c69',
      org: '00000000-0000-4000-9000-71612d636c69',
      orgName: 'CLI Local Org',
      tag: 'cli-login'
    }
  })
)
if (win) {
  const pkgs = path.join(AGENTS, '..', '@anthropic-ai')
  const exe = fs
    .readdirSync(pkgs, { recursive: true })
    .map((x) => path.join(pkgs, String(x)))
    .find((x) => /claude\.exe$/i.test(x) && fs.statSync(x).size > 20e6)
  fs.copyFileSync(exe, path.join(bin, 'claude.exe'))
}

// A disposable keychain holds the invented Claude logins; prompts are counted by window owner.
const KEY = path.join(RUN, 'temporary.keychain-db')
const security = (...a) =>
  execFileSync('/usr/bin/security', a, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
if (mac) {
  security('create-keychain', '-p', 'fixture', KEY)
  security('set-keychain-settings', '-lut', '7200', KEY)
  security('list-keychains', '-d', 'user', '-s', KEY)
  security('default-keychain', '-d', 'user', '-s', KEY)
  security('unlock-keychain', '-p', 'fixture', KEY)
  const put = (service, file) => {
    security(
      'add-generic-password',
      '-U',
      '-a',
      os.userInfo().username,
      '-s',
      service,
      '-w',
      JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))),
      '-T',
      '/usr/bin/security',
      KEY
    )
  }
  const suffix = (dir) =>
    `Claude Code-credentials-${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`
  const profiles = path.join(RUN, 'userData', 'claude-profiles')
  for (const id of fs.readdirSync(profiles)) {
    const dir = path.join(profiles, id, 'home')
    put(suffix(dir), path.join(dir, '.credentials.json'))
  }
  const own = path.join(HOME, '.claude', '.credentials.json')
  if (preset !== 'b-default') {
    put('Claude Code-credentials', own)
    put(suffix(path.join(HOME, '.claude')), own)
  }
  log(
    `default keychain is the disposable one: ${security('default-keychain').includes('temporary.keychain-db')}`
  )
  start(path.join(TEMP, 'prompts'), [], {
    stdio: ['ignore', fs.openSync(path.join(RUN, 'prompts.log'), 'w'), 'ignore']
  })
}

start(process.execPath, [
  path.join(S, 'limit-server.mjs'),
  String(MOCK),
  path.join(RUN, 'control.json'),
  path.join(RUN, 'server.jsonl')
])
start(process.execPath, [path.join(S, 'sink.mjs'), String(SINK), String(MOCK), RUN])
await sleep(1000)

const keep = win
  ? [
      'SystemRoot',
      'windir',
      'ComSpec',
      'PATHEXT',
      'SystemDrive',
      'ProgramFiles',
      'ProgramFiles(x86)',
      'ProgramData',
      'CommonProgramFiles',
      'NUMBER_OF_PROCESSORS',
      'PROCESSOR_ARCHITECTURE',
      'OS',
      'USERNAME',
      'COMPUTERNAME',
      'PUBLIC',
      'PSModulePath'
    ]
  : []
const crt = path.join(RUN, 'tmp', 'usage-proxy.crt')
const env = {
  ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
  LANG: 'en_US.UTF-8',
  DO_NOT_TRACK: '1',
  QA_RUN: RUN,
  ORCA_BACKGROUND_LAUNCH: '1',
  ORCA_DISABLE_MACOS_LOGIN_SHELL: '1',
  ORCA_E2E_USER_DATA_DIR: path.join(RUN, 'userData'),
  ORCA_E2E_HOME_DIR: HOME,
  HOME,
  USERPROFILE: HOME,
  CLAUDE_CONFIG_DIR: path.join(HOME, '.claude'),
  CODEX_HOME: path.join(HOME, '.codex'),
  MOCK_OPENAI_KEY: 'fake',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1',
  AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
  HTTP_PROXY: `http://127.0.0.1:${SINK}`,
  HTTPS_PROXY: `http://127.0.0.1:${SINK}`,
  NO_PROXY: '127.0.0.1,localhost',
  NODE_TLS_REJECT_UNAUTHORIZED: '0',
  NODE_EXTRA_CA_CERTS: crt,
  SSL_CERT_FILE: crt,
  CODEX_CA_CERTIFICATE: crt,
  ...(win
    ? {
        APPDATA: path.join(HOME, 'AppData', 'Roaming'),
        LOCALAPPDATA: path.join(HOME, 'AppData', 'Local'),
        TEMP: path.join(RUN, 'tmp'),
        TMP: path.join(RUN, 'tmp'),
        QA_CREDENTIAL_LOG: path.join(RUN, 'credential-calls.log'),
        Path: [
          bin,
          AGENTS,
          path.dirname(process.execPath),
          `${process.env.ProgramFiles}\\Git\\cmd`,
          `${process.env.SystemRoot}\\System32`,
          process.env.SystemRoot,
          `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`
        ].join(';')
      }
    : {
        USER: os.userInfo().username,
        LOGNAME: os.userInfo().username,
        SHELL: '/bin/zsh',
        TERM: 'xterm-256color',
        TMPDIR: path.join(RUN, 'tmp'),
        PATH: [
          bin,
          AGENTS,
          path.dirname(process.execPath),
          '/usr/bin',
          '/bin',
          '/usr/sbin',
          '/sbin'
        ].join(':')
      })
}
if (win) {
  fs.mkdirSync(env.APPDATA, { recursive: true })
  fs.mkdirSync(env.LOCALAPPDATA, { recursive: true })
  fs.writeFileSync(env.QA_CREDENTIAL_LOG, '')
}
// Mac: every process of the app lives in a sandbox that may only reach this machine.
const PROFILE =
  '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))(allow network-outbound (remote unix-socket))'
const closed = (cmd, args) =>
  mac ? ['/usr/bin/sandbox-exec', ['-p', PROFILE, cmd, ...args]] : [cmd, args]
{
  const probe =
    "fetch('https://github.com',{signal:AbortSignal.timeout(6000)}).then(()=>process.exit(0),()=>process.exit(7))"
  const [c, a] = closed(process.execPath, ['-e', probe])
  const r = spawnSync(c, a, { env: { ...env, HTTPS_PROXY: '', HTTP_PROXY: '' } })
  log(`network closed for the app's programs: ${r.status === 7}`)
  if (r.status !== 7) process.exit(9)
}
const shell = win
const claude = win ? path.join(bin, 'claude.exe') : path.join(AGENTS, 'claude')
const version = (c, sh) =>
  spawnSync(c, ['--version'], { env, shell: sh, encoding: 'utf8' }).stdout?.trim()
log(`commit ${APP_COMMIT}`)
log(
  `Claude ${version(claude)}, Codex ${version(path.join(AGENTS, win ? 'codex.cmd' : 'codex'), shell)}, ${os.type()} ${os.release()} ${os.arch()}`
)

const electron = createRequire(path.join(WT, 'package.json'))('electron')
let app
let n = 0
const up = async () => {
  n += 1
  if (n > 1) PORT += 10
  const [c, a] = closed(electron, [
    WT,
    '--no-sandbox',
    '--disable-gpu',
    `--user-data-dir=${path.join(RUN, 'userData')}`,
    `--remote-debugging-port=${PORT}`,
    '--remote-debugging-address=127.0.0.1',
    '--password-store=basic',
    '--use-mock-keychain',
    '--ignore-certificate-errors',
    `--proxy-server=http://127.0.0.1:${SINK}`,
    '--proxy-bypass-list=localhost,127.0.0.1'
  ])
  const out = fs.openSync(path.join(RUN, `app${n}.log`), 'w')
  app = spawn(c, a, { cwd: WT, env, stdio: ['ignore', out, out] })
  for (let i = 0; i < 90; i++) {
    if (app.exitCode !== null) throw new Error(`app ended with ${app.exitCode}`)
    if (
      await fetch(`http://127.0.0.1:${PORT}/json/version`, {
        signal: AbortSignal.timeout(2000)
      }).then(
        (r) => r.ok,
        () => false
      )
    )
      return
    await sleep(1000)
  }
  throw new Error('app did not come up')
}
const down = async () => {
  if (!app || app.exitCode !== null) return
  const { chromium } = createRequire(path.join(WT, 'package.json'))('playwright-core')
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const s = await b.newBrowserCDPSession()
  await s.send('Browser.close').catch(() => {})
  for (let i = 0; i < 80 && app.exitCode === null && app.signalCode === null; i++) await sleep(250)
  const graceful = app.exitCode !== null || app.signalCode !== null
  log(`== app closed, graceful ${graceful}`)
  if (!graceful) app.kill()
  await sleep(1500)
}
let rc = 0
const drive = (f, ...cases) => {
  const r = spawnSync(process.execPath, [path.join(S, `${f}.mjs`), RUN, String(PORT), ...cases], {
    stdio: 'inherit',
    timeout: 900_000,
    env: { ...process.env, APP_HOME: HOME }
  })
  if (r.status) rc = 1
}
try {
  await up()
  if (suite === 'limits' && process.env.SHORT) {
    drive('limits', 'start', 'on', 'facts')
  } else if (suite === 'limits') {
    drive('limits', 'start', 'on', 'facts', 'claudeOff', 'card', 'chatSettings')
    await down()
    await up()
    drive('limits', 'afterRestart')
  } else {
    drive('names', 'start', 'chat', 'statusBar', 'page', 'beside', 'pick', 'add', 'unreadable')
  }
} catch (e) {
  rc = 1
  log(`FAIL runner ${e.message}`)
}
await down().catch((e) => log(`close: ${e.message}`))
if (mac) {
  const seen = fs.readFileSync(path.join(RUN, 'prompts.log'), 'utf8').trim().split('\n').map(Number)
  const ok = seen.length > 1 && Math.max(...seen) === 0
  log(`${ok ? 'PASS' : 'FAIL'} no keychain prompt in ${seen.length} samples ${Math.max(...seen)}`)
  if (!ok) rc = 1
  security('delete-keychain', KEY)
}
if (win) {
  const calls = fs.readFileSync(env.QA_CREDENTIAL_LOG, 'utf8').split('\n').filter(Boolean)
  log(
    `Windows credential calls blocked and counted: ${calls.length} ${[...new Set(calls)].join(' ')}`
  )
}
for (const k of kids) k.kill()
const all = fs.readFileSync(path.join(RUN, 'result.txt'), 'utf8')
log(
  `TOTAL ${(all.match(/ PASS /g) ?? []).length} passed, ${(all.match(/ FAIL /g) ?? []).length} failed`
)
process.exit(rc)
