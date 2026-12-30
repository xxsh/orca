import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync as exec } from 'node:child_process'
import crypto from 'node:crypto'

const root = fs.realpathSync(process.cwd())
const temp = fs.realpathSync(process.env.RUNNER_TEMP)
const checkDir = path.join(temp, 'check')
const sessionRoot = fs.realpathSync(process.env.ORCA_CHECK_SESSION_ROOT)
const { _electron } = createRequire(path.join(root, 'package.json'))('playwright-core')

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const host = path.join(root, 'native', 'orca-terminal-host', '.build', 'win32-x64', 'orca-terminal-host.exe')
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
const hash = crypto.createHash('sha256').update(fs.readFileSync(host)).digest('hex')

let name, run, page, app, currentExtraEnv = {}

function sanitize(text) {
  let s = text
  for (const [val, tag] of [
    [run, '<fixture>'],
    [root, '<repo>'],
    [temp, '<temp>'],
    [process.env.USERPROFILE, '<home>']
  ]) {
    if (!val) continue
    s = s.replaceAll(val, tag)
    s = s.replaceAll(val.replaceAll('\\', '\\\\'), tag)
    s = s.replaceAll(val.replaceAll('\\', '/'), tag)
  }
  return s
}

const log = (...args) => console.log(name, sanitize(JSON.stringify(args)))
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const starts = () => {
  const f = path.join(run, 'starts.jsonl')
  if (!fs.existsSync(f)) return []
  const raw = fs.readFileSync(f, 'utf8').trim()
  return raw ? raw.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []
}
const rpc = (method, params) =>
  page.evaluate(([m, p]) => window.api.runtime.call({ method: m, params: p }), [method, params])
const wt = () =>
  page.evaluate(
    () =>
      window.__store.getState().activeWorktreeId ??
      Object.values(window.__store.getState().worktreesByRepo).flat()[0]?.id
  )
const wait = async (f, ms = 25000) => {
  const t = Date.now()
  for (;;) {
    const v = await f()
    if (v) return v
    if (Date.now() - t > ms) throw Error('timeout ' + name)
    await page.waitForTimeout(200)
  }
}
const seen = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-terminal-account-refusal],[data-terminal-error-toast]')].map((e) => ({
      kind: e.dataset.terminalAccountRefusal ?? 'CARD',
      surface: e.dataset.surface,
      text: e.innerText,
      buttons: [...e.querySelectorAll('button')].map((x) => x.innerText),
      leaf: e.closest('[data-leaf-id]')?.dataset.leafId,
      w: e.clientWidth,
      h: e.clientHeight,
      shown: e.checkVisibility()
    }))
  )
const toasts = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-sonner-toast]')].map((e) =>
      e.innerText.replace(/\s+/g, ' ').trim()
    )
  )
const allPaneStarts = () =>
  page.evaluate(() =>
    Object.entries(window.__store.getState().terminalPaneStartsByPaneKey ?? {}).map(([k, v]) => [
      k,
      v.status,
      v.reason
    ])
  )
const readActiveBuffers = () =>
  page.evaluate(() => {
    const s = window.__store.getState()
    return window.__paneManagers.get(s.activeTabId)?.getPanes().map((p) => {
      const b = p.terminal.buffer.active
      const lines = []
      for (let i = Math.max(0, b.length - 48); i < b.length; i++) {
        const t = b.getLine(i)?.translateToString(true)
        if (t) lines.push(t)
      }
      return lines.slice(-24)
    })
  })

const steps = {
  async openProject(subdir = 'project', activate = true) {
    await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
    const proj = path.join(run, subdir)
    const wtId = await page.evaluate(
      async ([p, act]) => {
        const r = await window.api.repos.add({ path: p })
        const s = window.__store.getState()
        await s.fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
        await s.updateRepo(r.repo.id, { externalWorktreeVisibility: 'show' })
        await s.fetchWorktrees(r.repo.id)
        const id = window.__store.getState().worktreesByRepo[r.repo.id][0].id
        if (act) s.setActiveWorktree(id)
        return id
      },
      [proj, activate]
    )
    return wtId
  },
  async open() {
    return this.openProject('project', true)
  },
  async agent(agentName, presentation = 'focused', targetSubdir = 'project') {
    const n = starts().length
    const r = await rpc('agent.launch', {
      agent: agentName,
      surface: 'terminal',
      target: { kind: 'existing', worktree: 'path:' + path.join(run, targetSubdir) },
      presentation
    })
    log('launch rpc', agentName, r.ok, r.error, r.result?.outcome?.paneKey)
    if (!r.ok) throw Error('launch failed ' + agentName + ': ' + JSON.stringify(r.error))
    await wait(() => starts().length > n, 24000)
    await delay(2800)
    const paneKey = r.result?.outcome?.paneKey
    const id = paneKey?.split(':')[0] ?? (await page.evaluate(() => window.__store.getState().activeTabId))
    return {
      tab: id,
      paneKey,
      start: starts().at(-1),
      session: await page.evaluate(
        (t) =>
          [...window.__store.getState().agentStatusByPaneKey]
            .filter(([k]) => k.startsWith(t))
            .map(([, v]) => [v.state, v.providerSession]),
        id
      )
    }
  },
  tab: (id) =>
    page.evaluate((id) => {
      window.__store.getState().setActiveTab(id)
    }, id),
  select: (p, id) => rpc('accounts.selectData', { provider: p, accountId: id }),
  remove: (p, id) => rpc('accounts.removeData', { provider: p, accountId: id }),
  sleep: async (worktreeId = null) => {
    const w = worktreeId ?? (await wt())
    const r = await rpc('worktree.sleep', { worktree: 'id:' + w })
    await page.waitForTimeout(2000)
    return r
  },
  wake: async (worktreeId = null) => {
    const w = worktreeId ?? (await wt())
    await page.evaluate((w) => {
      const s = window.__store.getState()
      s.setActiveWorktree(null)
      s.setActiveWorktree(w)
    }, w)
    await page.waitForTimeout(3400)
    return seen()
  },
  clickWorktree: async (worktreeId) => {
    const opt = page.locator(`[role="option"][data-worktree-id=${JSON.stringify(worktreeId)}]`).first()
    await opt.waitFor({ state: 'visible', timeout: 12000 })
    await opt.click()
    await page.waitForFunction((w) => window.__store.getState().activeWorktreeId === w, worktreeId, {
      timeout: 12000
    })
  },
  tabs: (worktreeId = null) =>
    page.evaluate((wArg) => {
      const s = window.__store.getState()
      const w = wArg ?? s.activeWorktreeId
      return (s.tabsByWorktree[w] ?? []).map((t) => ({
        id: t.id,
        title: t.title,
        agent: t.launchAgent,
        ptys: s.ptyIdsByTabId[t.id],
        leaves: Object.keys(s.terminalLayoutsByTabId[t.id]?.ptyIdsByLeafId ?? {}),
        starts: Object.entries(s.terminalPaneStartsByPaneKey ?? {})
          .filter(([k]) => k.startsWith(t.id))
          .map(([, v]) => [v.status, v.reason])
      }))
    }, worktreeId),
  records: () =>
    page.evaluate(() =>
      Object.entries(window.__store.getState().sleepingAgentSessionsByPaneKey ?? {}).map(([k, r]) => ({
        k,
        wt: r.worktreeId,
        tabId: r.tabId,
        agent: r.agent,
        origin: r.origin,
        state: r.state,
        account: r.launchConfig?.agentEnv?.ORCA_DATA_ACCOUNT_ID,
        cmd: r.launchConfig?.command,
        args: r.launchConfig?.agentArgs,
        session: r.providerSession?.id
      }))
    ),
  type: async (text) => {
    await page.evaluate(() => {
      if (document.activeElement?.classList?.contains('xterm-helper-textarea')) return
      const s = window.__store.getState()
      window.__paneManagers.get(s.activeTabId)?.getActivePane()?.terminal?.focus()
    })
    await page.waitForTimeout(150)
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1800)
    return readActiveBuffers()
  }
}

const services = new Map()

function pwshJson(script) {
  const raw = exec('pwsh.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 25000 }).trim()
  if (!raw) return []
  const parsed = JSON.parse(raw)
  return Array.isArray(parsed) ? parsed : [parsed]
}

function snapshot() {
  return pwshJson(`
$names = @('orca-terminal-host.exe','electron.exe','opencode.exe','opencode2.exe','opencode-custom.exe','devin.exe','muse.exe','muse-custom.exe','codex.exe','claude.exe','pwsh.exe','powershell.exe','cmd.exe','conhost.exe','OpenConsole.exe','conpty-agent.exe','winpty-agent.exe')
$rows = Get-CimInstance Win32_Process | Where-Object { $names -contains $_.Name } | ForEach-Object {
  [pscustomobject]@{
    pid = [int]$_.ProcessId
    parent = [int]$_.ParentProcessId
    name = $_.Name
    exe = $_.ExecutablePath
    cmd = $_.CommandLine
    born = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { '' }
  }
}
if ($rows) { $rows | ConvertTo-Json -Compress -Depth 3 } else { '[]' }
`)
}

function findHostPidFiles(dir) {
  const found = []
  const walk = (cur, depth) => {
    if (depth > 4 || !fs.existsSync(cur)) return
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name)
      if (ent.isDirectory()) walk(full, depth + 1)
      else if (ent.name === 'pty-host-v2.pid') {
        try {
          found.push(fs.readFileSync(full, 'utf8').trim())
        } catch {}
      }
    }
  }
  walk(dir, 0)
  return found
}

function killProcessChecked(pid, born) {
  exec(
    'pwsh.exe',
    [
      '-NoProfile',
      '-Command',
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if ($p -and $p.CreationDate.ToUniversalTime().ToString('o') -eq '${born}') { Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue }`
    ],
    { encoding: 'utf8', timeout: 15000 }
  )
}

function proof() {
  const procs = snapshot()
  const hostLower = host.toLowerCase()
  const hostRows = procs.filter((p) => (p.exe || '').toLowerCase() === hostLower)
  const hostPids = []
  for (const p of hostRows) {
    services.set(p.pid, { born: p.born, name: p.name })
    hostPids.push([p.pid, p.parent, p.born])
  }
  const electronPids = new Set()
  for (const p of procs) {
    if ((p.name || '').toLowerCase() === 'electron.exe') {
      electronPids.add(p.pid)
      if (p.pid !== app?.process().pid && (p.cmd || '').includes('daemon-entry')) {
        services.set(p.pid, { born: p.born, name: 'daemon' })
      }
    }
  }
  const hostPidSet = new Set(hostRows.map((p) => p.pid))
  const hostChildren = procs
    .filter((p) => hostPidSet.has(p.parent))
    .map((p) => [p.pid, p.parent, p.name])
  const ptyChildNames = new Set([
    'pwsh.exe',
    'powershell.exe',
    'openconsole.exe',
    'conpty-agent.exe',
    'winpty-agent.exe'
  ])
  const electronPtyChildren = procs
    .filter((p) => electronPids.has(p.parent) && ptyChildNames.has((p.name || '').toLowerCase()))
    .map((p) => [p.pid, p.parent, p.name])
  const pidFiles = findHostPidFiles(path.join(run, 'profile'))
  log('live mapping', hash, hostPids, { hostChildren, electronPtyChildren, pidFiles })
  if (!hostPids.length) throw Error('missing terminal host')
  if (electronPtyChildren.length) {
    throw Error('node-pty child under electron: ' + JSON.stringify(electronPtyChildren))
  }
}

async function dismiss() {
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => {
      for (const b of document.querySelectorAll('button')) {
        if (
          b.checkVisibility() &&
          /^(Keep Minimal|Stay in terminal|Got it|Dismiss|Skip|Not now|Later|No thanks|Überspringen|Später|Verstanden|Schließen)$/i.test(
            b.textContent.trim()
          )
        ) {
          b.click()
        }
      }
    })
    await delay(280)
  }
}

function buildWindowsEnv(runDir, extra = {}) {
  const home = path.join(runDir, 'home')
  const appData = path.join(home, 'AppData', 'Roaming')
  const localAppData = path.join(home, 'AppData', 'Local')
  const tmpDir = path.join(runDir, 'tmp')
  const keepKeys = [
    'SystemRoot',
    'SystemDrive',
    'WINDIR',
    'COMSPEC',
    'PATHEXT',
    'OS',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'CommonProgramFiles',
    'CommonProgramFiles(x86)',
    'ProgramData',
    'PUBLIC',
    'ALLUSERSPROFILE',
    'PSModulePath',
    'USERNAME',
    'USERDOMAIN',
    'COMPUTERNAME'
  ]
  const env = {}
  for (const k of keepKeys) {
    const match = Object.keys(process.env).find((ek) => ek.toLowerCase() === k.toLowerCase())
    if (match && process.env[match] !== undefined) env[match] = process.env[match]
  }
  const origPathKey = Object.keys(process.env).find((ek) => ek.toLowerCase() === 'path')
  const origPath = origPathKey ? process.env[origPathKey] : ''
  env.Path = path.join(runDir, 'bin') + ';' + origPath
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    TEMP: tmpDir,
    TMP: tmpDir,
    TMPDIR: tmpDir,
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    RIG_RUN: runDir,
    ORCA_E2E_USER_DATA_DIR: path.join(runDir, 'profile'),
    ORCA_E2E_HOME_DIR: home,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HEADLESS: '1',
    ORCA_TELEMETRY_DISABLED: '1',
    NODE_ENV: 'development',
    DO_NOT_TRACK: '1',
    GIT_CONFIG_GLOBAL: path.join(runDir, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...extra
  }
}

function initGitRepo(projDir, gitconfig, title) {
  fs.mkdirSync(projDir, { recursive: true })
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' }
  exec('git', ['init', '-qb', 'main'], { cwd: projDir, env: gitEnv })
  exec('git', ['config', 'user.name', 'Test'], { cwd: projDir, env: gitEnv })
  exec('git', ['config', 'user.email', 't@example.invalid'], { cwd: projDir, env: gitEnv })
  fs.writeFileSync(path.join(projDir, 'README.md'), `# ${title}\n`)
  exec('git', ['add', '.'], { cwd: projDir, env: gitEnv })
  exec('git', ['commit', '-qm', 'init'], { cwd: projDir, env: gitEnv })
}

function seed(runDir, opts = {}) {
  for (const sub of [
    'bin',
    'home',
    path.join('home', 'AppData', 'Roaming'),
    path.join('home', 'AppData', 'Local'),
    path.join('home', '.local', 'share'),
    path.join('home', '.local', 'state'),
    path.join('home', '.config'),
    path.join('home', '.cache'),
    path.join('home', '.claude'),
    path.join('home', '.codex'),
    'profile',
    'tmp',
    'project'
  ]) {
    fs.mkdirSync(path.join(runDir, sub), { recursive: true })
  }
  const gitconfig = path.join(runDir, 'gitconfig')
  fs.writeFileSync(gitconfig, '')

  for (const a of ['opencode', 'opencode2', 'opencode-custom', 'devin', 'muse', 'muse-custom']) {
    fs.copyFileSync(path.join(checkDir, 'standin.exe'), path.join(runDir, 'bin', `${a}.exe`))
  }
  if (opts.standinCodexClaude) {
    for (const a of ['codex', 'claude']) {
      fs.copyFileSync(path.join(checkDir, 'standin.exe'), path.join(runDir, 'bin', `${a}.exe`))
    }
    fs.copyFileSync(path.join(checkDir, 'blocked.exe'), path.join(runDir, 'bin', 'agy.exe'))
  } else {
    for (const a of ['agy', 'claude', 'codex']) {
      fs.copyFileSync(path.join(checkDir, 'blocked.exe'), path.join(runDir, 'bin', `${a}.exe`))
    }
  }

  initGitRepo(path.join(runDir, 'project'), gitconfig, 'field-notes')
  if (opts.secondWorkspace) {
    initGitRepo(path.join(runDir, 'project2'), gitconfig, 'field-notes-2')
  }

  for (const p of ['opencode', 'devin', 'muse']) {
    for (const id of [A, B]) {
      fs.mkdirSync(path.join(runDir, 'profile', 'managed-data-accounts', p, id, 'data'), {
        recursive: true
      })
    }
    fs.writeFileSync(
      path.join(runDir, 'profile', 'managed-data-accounts', p, 'accounts.json'),
      JSON.stringify({
        accounts: [
          { id: A, label: 'A', integrations: [], createdAt: 1 },
          { id: B, label: 'B', integrations: [], createdAt: 1 }
        ],
        activeAccountId: A
      })
    )
  }

  const settings = {
    theme: 'dark',
    disabledTuiAgents: [],
    agentStatusHooksEnabled: true,
    telemetry: {
      optedIn: false,
      installId: '00000000-0000-4000-8000-000000000000',
      existedBeforeTelemetryRelease: false
    },
    ...(opts.settings ?? {})
  }

  fs.writeFileSync(
    path.join(runDir, 'profile', 'orca-data.json'),
    JSON.stringify({
      settings,
      onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 },
      ui: { contextualToursAutoEligible: false }
    })
  )
}

function seedHistory(runDir) {
  exec('python', [path.join(checkDir, 'seed-history.py'), runDir, path.join(runDir, 'project')], {
    encoding: 'utf8',
    timeout: 20000
  })
}

async function start(extraEnv = currentExtraEnv) {
  const env = buildWindowsEnv(run, extraEnv)
  app = await _electron.launch({
    executablePath: electronExe,
    args: [root, '--password-store=basic', '--disable-background-networking'],
    env,
    timeout: 45000
  })
  log('launch', 'head', app.process().pid)
  page = await app.firstWindow({ timeout: 30000 })
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1366, height: 807 })
  await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady, null, {
    timeout: 35000
  })
  await delay(2200)
  await page.keyboard.press('Escape')
  await dismiss()
}

async function stop(cold = true) {
  if (app) {
    try {
      proof()
    } catch (e) {
      log('proof error', e.message)
    }
    const child = app.process()
    await Promise.race([app.close().catch(() => {}), delay(15000)])
    if (child.exitCode == null && child.signalCode == null) {
      try {
        process.kill(child.pid)
      } catch {}
    }
    log('quit', child.exitCode, child.signalCode)
    app = null
    page = null
    await delay(1000)
  }
  const snap = snapshot()
  for (const [pid, info] of services) {
    if (!snap.some((p) => p.pid === pid && p.born === info.born)) continue
    log('survived', pid, info.name)
    if (cold) killProcessChecked(pid, info.born)
  }
  if (cold) {
    const binPrefix = path.join(run, 'bin').toLowerCase() + '\\'
    for (const p of snap) {
      if ((p.exe || '').toLowerCase().startsWith(binPrefix)) {
        killProcessChecked(p.pid, p.born)
      }
    }
    await delay(1500)
    const after = snapshot()
    log(
      'still alive',
      after.filter((p) => services.get(p.pid)?.born === p.born).map((p) => p.pid)
    )
    services.clear()
  }
}

async function crashStop() {
  if (app) {
    try {
      proof()
    } catch (e) {
      log('proof error', e.message)
    }
    const pid = app.process().pid
    try {
      exec('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
    } catch {}
    log('crashed', pid)
    app = null
    page = null
    await delay(1200)
  }
  const snap = snapshot()
  for (const [pid, info] of services) {
    if (snap.some((p) => p.pid === pid && p.born === info.born)) {
      killProcessChecked(pid, info.born)
    }
  }
  const binPrefix = path.join(run, 'bin').toLowerCase() + '\\'
  for (const p of snap) {
    if ((p.exe || '').toLowerCase().startsWith(binPrefix)) {
      killProcessChecked(p.pid, p.born)
    }
  }
  await delay(1500)
  const after = snapshot()
  log(
    'still alive',
    after.filter((p) => services.get(p.pid)?.born === p.born).map((p) => p.pid)
  )
  services.clear()
}

async function inspect(label, worktreeId = null) {
  log(
    label,
    await steps.tabs(worktreeId),
    await seen(),
    await steps.records(),
    starts(),
    await allPaneStarts()
  )
}

async function makeLeftoverRecords(wt1, wt2, tabIds) {
  const result = await page.evaluate(
    async ([w1, w2, rmIds]) => {
      const s = window.__store.getState()
      const savedRecords = []
      for (let i = 0; i < rmIds.length; i++) {
        const tid = rmIds[i]
        const rec = Object.values(s.sleepingAgentSessionsByPaneKey ?? {}).find(
          (r) => r.worktreeId === w1 && (r.tabId === tid || r.paneKey.startsWith(tid + ':'))
        )
        if (!rec) throw new Error('missing sleeping record for ' + tid)
        const leafId = rec.paneKey.includes(':') ? rec.paneKey.split(':')[1] : 'leaf-' + i
        const goneTabId = `tab-gone-${i}-${crypto.randomUUID().slice(0, 8)}`
        savedRecords.push({
          ...structuredClone(rec),
          tabId: goneTabId,
          paneKey: `${goneTabId}:${leafId}`
        })
      }
      for (const tid of rmIds) {
        window.__store.getState().closeTab(tid)
      }
      await new Promise((r) => setTimeout(r, 900))
      for (const rec of savedRecords) {
        window.__store.getState().rememberSleepingAgentSession(rec)
      }
      await new Promise((r) => setTimeout(r, 1200))
      await window.api.session.flush()
      const st = window.__store.getState()
      return {
        wt1TabsAfter: (st.tabsByWorktree[w1] ?? []).map((t) => t.id),
        sleepKeysAfter: Object.keys(st.sleepingAgentSessionsByPaneKey ?? {}),
        activeAfter: st.activeWorktreeId,
        goneIds: savedRecords.map((r) => r.paneKey)
      }
    },
    [wt1, wt2, tabIds]
  )
  log('make-leftover', result)
  if (result.wt1TabsAfter.some((id) => tabIds.includes(id))) {
    throw Error('closed tab still present: ' + JSON.stringify(result))
  }
  return result
}

async function openVaultAndRefresh(lang) {
  await page.evaluate(() => window.__store.getState().setRightSidebarTab('vault'))
  await delay(1000)
  const refreshLabel = lang === 'de' ? 'Sitzungsverlauf aktualisieren' : 'Refresh Session History'
  const refreshBtn = page.locator(`button[title="${refreshLabel}"], button[aria-label="${refreshLabel}"]`).first()
  if (await refreshBtn.count()) {
    await refreshBtn.click()
    log('vault-refreshed', lang, refreshLabel)
  } else {
    log('vault-refresh-btn-missing', lang)
  }
  await wait(async () => (await page.getByTestId('ai-vault-session-resume').count()) >= 4, 25000)
  await delay(600)
}

async function trial(label, opts, fn) {
  name = label
  currentExtraEnv = opts.extraEnv ?? {}
  run = path.join(sessionRoot, label)
  fs.mkdirSync(run, { recursive: true })
  run = fs.realpathSync(run)
  seed(run, opts)
  try {
    await start()
    await fn()
  } catch (e) {
    log('error', e.stack?.slice(0, 1400))
    const callsPath = path.join(run, 'calls')
    if (fs.existsSync(callsPath)) log('calls', fs.readFileSync(callsPath, 'utf8').slice(-400))
    if (page) {
      log('buffers', await readActiveBuffers().catch(() => []))
      await inspect('error').catch(() => {})
    }
  } finally {
    currentExtraEnv = {}
    await stop(true)
    const hooksPath = path.join(run, 'hooks.log')
    if (fs.existsSync(hooksPath)) log('hooks', fs.readFileSync(hooksPath, 'utf8'))
    const blockedPath = path.join(run, 'blocked.log')
    if (fs.existsSync(blockedPath)) log('blocked', fs.readFileSync(blockedPath, 'utf8'))
  }
}

// =========================================================================
// CASE 1: warm restart, cold restart, crash, sleep+wake for all 4 agents
// =========================================================================
await trial('case1-four-agents', {}, async () => {
  await steps.open()
  await delay(2000)
  await dismiss()

  const launched = {}
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    launched[ag] = await steps.agent(ag)
    log('start', ag, launched[ag])
  }
  for (const p of ['opencode', 'devin', 'muse']) {
    log('select B', p, (await steps.select(p, B)).ok)
  }
  await inspect('initial')

  // Warm restart
  const preWarmStarts = starts().length
  await stop(false)
  await start()
  await delay(2500)
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    await steps.tab(launched[ag].tab)
    await delay(1000)
    log('warm-pong', ag, await steps.type(`warm-${ag}`))
  }
  log('warm-starts-delta', starts().length - preWarmStarts)

  // Cold restart
  const preColdStarts = starts().length
  await stop(true)
  await start()
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    await steps.tab(launched[ag].tab)
    await delay(2400)
  }
  await wait(() => starts().length >= preColdStarts + 4, 30000)
  await delay(1800)
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    await steps.tab(launched[ag].tab)
    await delay(900)
    log('cold-pong', ag, await steps.type(`cold-${ag}`))
  }
  log('cold-starts', starts().slice(preColdStarts))

  // Crash of Orca
  const preCrashStarts = starts().length
  await crashStop()
  await start()
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    await steps.tab(launched[ag].tab)
    await delay(2400)
  }
  await wait(() => starts().length >= preCrashStarts + 4, 30000)
  await delay(1800)
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    await steps.tab(launched[ag].tab)
    await delay(900)
    log('crash-pong', ag, await steps.type(`crash-${ag}`))
  }
  log('crash-starts', starts().slice(preCrashStarts))

  // Sleep + Wake
  const preWakeStarts = starts().length
  log('sleep', await steps.sleep())
  await steps.wake()
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    await steps.tab(launched[ag].tab)
    await delay(2400)
  }
  await wait(() => starts().length >= preWakeStarts + 4, 30000)
  await delay(2000)
  for (const ag of ['opencode', 'opencode2', 'devin', 'muse']) {
    await steps.tab(launched[ag].tab)
    await delay(900)
    log('wake-pong', ag, await steps.type(`wake-${ag}`))
  }
  log('wake-starts', starts().slice(preWakeStarts))
  await inspect('final')
})

// =========================================================================
// CASE 2a: Unreadable account -> view with Try again -> repair -> Try again
// =========================================================================
await trial('case2-unreadable', {}, async () => {
  await steps.open()
  await delay(2000)
  await dismiss()

  const launched = await steps.agent('opencode')
  log('start', 'opencode', launched)
  log('select B', (await steps.select('opencode', B)).ok)
  log('sleep', await steps.sleep())

  const file = path.join(run, 'profile', 'managed-data-accounts', 'opencode', 'accounts.json')
  const saved = fs.readFileSync(file)
  fs.writeFileSync(file, '{')

  const preWakeStarts = starts().length
  await steps.wake()
  await steps.tab(launched.tab)
  await delay(3000)
  await inspect('unreadable-view')

  const retryBtn = page.locator('[data-terminal-account-refusal] button:visible').first()
  await retryBtn.waitFor({ state: 'visible', timeout: 10000 })
  await retryBtn.click()
  await delay(3500)
  log('retry-corrupt-starts-delta', starts().length - preWakeStarts)
  await inspect('retry-still-unreadable')

  fs.writeFileSync(file, saved)
  await retryBtn.click()
  await wait(() => starts().length > preWakeStarts, 24000)
  await delay(2500)
  log('repaired-starts', starts().slice(preWakeStarts))
  log('repaired-pong', await steps.type('case2-ping'))
  await inspect('repaired-final')
})

// =========================================================================
// CASE 2b: Removed account -> view without button, 0 starts, also after restart
// =========================================================================
await trial('case2-removed', {}, async () => {
  await steps.open()
  await delay(2000)
  await dismiss()

  const launched = await steps.agent('devin')
  log('start', 'devin', launched)
  log('select B', (await steps.select('devin', B)).ok)
  log('sleep', await steps.sleep())
  log('remove A', (await steps.remove('devin', A)).ok)

  const preWakeStarts = starts().length
  await steps.wake()
  await steps.tab(launched.tab)
  await delay(3000)
  log('wake-starts-delta', starts().length - preWakeStarts)
  await inspect('removed-view')

  await stop(true)
  await start()
  await steps.tab(launched.tab)
  await delay(3500)
  log('restart-starts-delta', starts().length - preWakeStarts)
  await inspect('removed-after-restart')
})

// =========================================================================
// CASE 3: History refused (EN & DE, unreadable & removed) + repaired -> A
// =========================================================================
async function runCase3(label, lang, mode) {
  await trial(label, { settings: { uiLanguage: lang } }, async () => {
    await steps.open()
    await delay(2000)
    await dismiss()

    log(
      'ui-lang',
      await page.evaluate(() => [
        window.__store.getState().settings?.uiLanguage,
        document.documentElement.lang
      ])
    )
    seedHistory(run)
    for (const p of ['opencode', 'devin', 'muse']) {
      log('select B', p, (await steps.select(p, B)).ok)
    }
    await openVaultAndRefresh(lang)

    const btns = page.getByTestId('ai-vault-session-resume')
    const count = await btns.count()
    const labels = []
    for (let i = 0; i < count; i++) labels.push(await btns.nth(i).getAttribute('aria-label'))
    log('vault-buttons', count, labels)

    const savedFiles = {}
    if (mode === 'unreadable') {
      for (const p of ['opencode', 'devin', 'muse']) {
        const f = path.join(run, 'profile', 'managed-data-accounts', p, 'accounts.json')
        savedFiles[p] = fs.readFileSync(f)
        fs.writeFileSync(f, '{')
      }
    } else {
      for (const p of ['opencode', 'devin', 'muse']) {
        log('remove A', p, (await steps.remove(p, A)).ok)
      }
    }

    for (let i = 0; i < count; i++) {
      const lbl = await btns.nth(i).getAttribute('aria-label')
      await btns.nth(i).evaluate((b) => b.click())
      await delay(2200)
      log(`${mode}-click`, i, lbl, await toasts(), (await steps.tabs()).length, starts().length)
    }
    await inspect(`after-${mode}-clicks`)

    // Cold restart -> verify still no tabs created
    await stop(true)
    await start()
    await delay(2500)
    await inspect('after-restart-no-tabs')

    if (mode === 'unreadable') {
      for (const p of ['opencode', 'devin', 'muse']) {
        const f = path.join(run, 'profile', 'managed-data-accounts', p, 'accounts.json')
        fs.writeFileSync(f, savedFiles[p])
      }
      await openVaultAndRefresh(lang)
      const btns2 = page.getByTestId('ai-vault-session-resume')
      const count2 = await btns2.count()
      for (let i = 0; i < count2; i++) {
        await page.evaluate(() => window.__store.getState().setRightSidebarTab('vault'))
        await delay(600)
        const before = starts().length
        const lbl = await btns2.nth(i).getAttribute('aria-label')
        await btns2.nth(i).evaluate((b) => b.click())
        await wait(() => starts().length > before, 22000)
        await delay(2200)
        log('repaired-click', i, lbl, starts().slice(before))
      }
      await inspect('final')
    }
  })
}

await runCase3('case3-history-en-unreadable', 'en', 'unreadable')
await runCase3('case3-history-en-removed', 'en', 'removed')
await runCase3('case3-history-de-unreadable', 'de', 'unreadable')
await runCase3('case3-history-de-removed', 'de', 'removed')

// =========================================================================
// CASE 4a (NEW): Leftover sleep record (tab gone), unreadable -> 5 switches ->
// exactly 1 tab with view, record stays -> repair + Try again -> same conv on A
// =========================================================================
await trial('case4-leftover-unreadable', { secondWorkspace: true }, async () => {
  const wt1 = await steps.openProject('project', true)
  const wt2 = await steps.openProject('project2', false)
  await delay(2000)
  await dismiss()
  log('workspaces', wt1, wt2)

  const launched = await steps.agent('opencode', 'focused', 'project')
  log('start', 'opencode', launched)
  log('select B', (await steps.select('opencode', B)).ok)

  await steps.clickWorktree(wt2)
  await delay(1200)
  log('sleep-wt1', await steps.sleep(wt1))
  log('records-after-sleep', await steps.records())

  await makeLeftoverRecords(wt1, wt2, [launched.tab])
  const preRestartStarts = starts().length
  await stop(true)

  const file = path.join(run, 'profile', 'managed-data-accounts', 'opencode', 'accounts.json')
  const saved = fs.readFileSync(file)
  fs.writeFileSync(file, '{')

  await start()
  await delay(2500)
  const tabsBefore = await steps.tabs(wt1)
  const recsBefore = await steps.records()
  log('before-switches', await wt(), tabsBefore, recsBefore, starts().length)
  if (tabsBefore.length !== 1 || !recsBefore.some((r) => r.k.startsWith('tab-gone-'))) {
    throw Error('leftover precondition not met: ' + JSON.stringify({ tabsBefore, recsBefore }))
  }

  for (let i = 1; i <= 5; i++) {
    await steps.clickWorktree(wt1)
    await delay(2800)
    log(
      `switch-${i}-wt1`,
      (await steps.tabs(wt1)).length,
      await steps.tabs(wt1),
      await seen(),
      await steps.records(),
      starts().length - preRestartStarts
    )
    if (i < 5) {
      await steps.clickWorktree(wt2)
      await delay(1200)
    }
  }

  // Repair and click Try again
  fs.writeFileSync(file, saved)
  const retryBtn = page.locator('[data-terminal-account-refusal] button:visible').first()
  await retryBtn.waitFor({ state: 'visible', timeout: 10000 })
  await retryBtn.click()
  await wait(() => starts().length > preRestartStarts, 24000)
  await delay(2500)
  log('repaired-starts', starts().slice(preRestartStarts))
  log('repaired-pong', await steps.type('leftover-ping'))
  await inspect('final', wt1)
})

// =========================================================================
// CASE 4b (NEW): Leftover sleep record (tab gone), removed -> 5 switches ->
// exactly 1 tab with removed view (no button), 0 starts
// =========================================================================
await trial('case4-leftover-removed', { secondWorkspace: true }, async () => {
  const wt1 = await steps.openProject('project', true)
  const wt2 = await steps.openProject('project2', false)
  await delay(2000)
  await dismiss()
  log('workspaces', wt1, wt2)

  const launched = await steps.agent('devin', 'focused', 'project')
  log('start', 'devin', launched)
  log('select B', (await steps.select('devin', B)).ok)

  await steps.clickWorktree(wt2)
  await delay(1200)
  log('sleep-wt1', await steps.sleep(wt1))
  log('records-after-sleep', await steps.records())

  await makeLeftoverRecords(wt1, wt2, [launched.tab])
  const preRestartStarts = starts().length
  await stop(true)

  await start()
  await delay(2500)
  log('remove A', (await steps.remove('devin', A)).ok)
  const tabsBefore = await steps.tabs(wt1)
  const recsBefore = await steps.records()
  log('before-switches', await wt(), tabsBefore, recsBefore, starts().length)
  if (tabsBefore.length !== 1 || !recsBefore.some((r) => r.k.startsWith('tab-gone-'))) {
    throw Error('leftover precondition not met: ' + JSON.stringify({ tabsBefore, recsBefore }))
  }

  for (let i = 1; i <= 5; i++) {
    await steps.clickWorktree(wt1)
    await delay(2800)
    log(
      `switch-${i}-wt1`,
      (await steps.tabs(wt1)).length,
      await steps.tabs(wt1),
      await seen(),
      await steps.records(),
      starts().length - preRestartStarts
    )
    if (i < 5) {
      await steps.clickWorktree(wt2)
      await delay(1200)
    }
  }
  await inspect('final', wt1)
})

// =========================================================================
// CASE 5: Second sleep directly after wake before any message keeps all settings
// =========================================================================
await trial(
  'case5-second-sleep',
  {
    extraEnv: { RIG_SILENT_RESUME: '1' },
    settings: {
      agentCmdOverrides: {
        opencode: 'opencode-custom',
        muse: 'muse-custom'
      },
      agentDefaultArgs: {
        opencode: '--custom-flag alpha',
        muse: '--custom-flag beta'
      },
      agentDefaultEnv: {
        opencode: {
          RIG_CUSTOM_ENV: 'kept-oc',
          HTTPS_PROXY: 'http://127.0.0.1:18081'
        },
        muse: {
          RIG_CUSTOM_ENV: 'kept-muse',
          HTTPS_PROXY: 'http://127.0.0.1:18082'
        }
      }
    }
  },
  async () => {
    await steps.open()
    await delay(2000)
    await dismiss()

    const oc = await steps.agent('opencode')
    log('start', 'opencode', oc)
    const mu = await steps.agent('muse')
    log('start', 'muse', mu)
    log('select B oc', (await steps.select('opencode', B)).ok)
    log('select B muse', (await steps.select('muse', B)).ok)
    log('starts-initial', starts())

    // Sleep 1 -> Wake 1 (silent, no user message)
    const preW1 = starts().length
    log('sleep1', await steps.sleep())
    await steps.wake()
    await steps.tab(oc.tab)
    await delay(2500)
    await steps.tab(mu.tab)
    await delay(2500)
    await wait(() => starts().length >= preW1 + 2, 26000)
    await delay(1500)
    log('starts-wake1', starts().slice(preW1))

    // Sleep 2 directly after Wake 1 -> Wake 2
    const preW2 = starts().length
    log('sleep2', await steps.sleep())
    await steps.wake()
    await steps.tab(oc.tab)
    await delay(2500)
    await steps.tab(mu.tab)
    await delay(2500)
    await wait(() => starts().length >= preW2 + 2, 26000)
    await delay(1500)
    log('starts-wake2', starts().slice(preW2))
    await inspect('final')
  }
)

// =========================================================================
// CASE 6: Codex and Claude: sleep, wake, restart, and leftover sleep record
// =========================================================================
await trial('case6-codex-claude', { secondWorkspace: true, standinCodexClaude: true }, async () => {
  const wt1 = await steps.openProject('project', true)
  const wt2 = await steps.openProject('project2', false)
  await delay(2000)
  await dismiss()
  log('workspaces', wt1, wt2)

  const cx = await steps.agent('codex', 'focused', 'project')
  log('start', 'codex', cx)
  const cl = await steps.agent('claude', 'focused', 'project')
  log('start', 'claude', cl)
  await inspect('initial', wt1)

  // Sleep + Wake
  const preWake = starts().length
  log('sleep', await steps.sleep(wt1))
  await steps.wake(wt1)
  await steps.tab(cx.tab)
  await delay(2200)
  await steps.tab(cl.tab)
  await delay(2200)
  await wait(() => starts().length >= preWake + 2, 26000)
  await delay(1500)
  await steps.tab(cx.tab)
  log('wake-pong-codex', await steps.type('wake-codex'))
  await steps.tab(cl.tab)
  log('wake-pong-claude', await steps.type('wake-claude'))
  log('wake-starts', starts().slice(preWake))

  // Cold restart
  const preCold = starts().length
  await stop(true)
  await start()
  await steps.tab(cx.tab)
  await delay(2400)
  await steps.tab(cl.tab)
  await delay(2400)
  await wait(() => starts().length >= preCold + 2, 30000)
  await delay(1500)
  await steps.tab(cx.tab)
  log('cold-pong-codex', await steps.type('cold-codex'))
  await steps.tab(cl.tab)
  log('cold-pong-claude', await steps.type('cold-claude'))
  log('cold-starts', starts().slice(preCold))

  // Leftover sleep record for Codex and Claude
  await steps.clickWorktree(wt2)
  await delay(1200)
  log('sleep-for-leftover', await steps.sleep(wt1))
  log('records-after-sleep', await steps.records())

  await makeLeftoverRecords(wt1, wt2, [cx.tab, cl.tab])
  const preLeftover = starts().length
  await stop(true)

  await start()
  await delay(2500)
  const tabsBefore = await steps.tabs(wt1)
  const recsBefore = await steps.records()
  log('before-leftover-switch', await wt(), tabsBefore, recsBefore, starts().length)
  if (tabsBefore.length !== 1 || recsBefore.filter((r) => r.k.startsWith('tab-gone-')).length !== 2) {
    throw Error('leftover codex/claude precondition not met: ' + JSON.stringify({ tabsBefore, recsBefore }))
  }

  await steps.clickWorktree(wt1)
  await delay(3000)
  const tabsAfterSweep = await steps.tabs(wt1)
  for (const t of tabsAfterSweep) {
    if (t.agent === 'codex' || t.agent === 'claude') {
      await steps.tab(t.id)
      await delay(2400)
    }
  }
  await wait(() => starts().length >= preLeftover + 2, 28000)
  await delay(1800)
  log('leftover-starts', starts().slice(preLeftover))
  log('leftover-tabs-after-sweep', await steps.tabs(wt1))
  for (const t of await steps.tabs(wt1)) {
    if (t.agent === 'codex' || t.agent === 'claude') {
      await steps.tab(t.id)
      await delay(900)
      log(`leftover-pong-${t.agent}`, await steps.type(`leftover-${t.agent}`))
    }
  }

  // Re-switch WT2 -> WT1 to confirm no duplicate tabs/starts
  const afterSweepStarts = starts().length
  await steps.clickWorktree(wt2)
  await delay(1200)
  await steps.clickWorktree(wt1)
  await delay(2200)
  log(
    'after-reswitch',
    (await steps.tabs(wt1)).length,
    await steps.tabs(wt1),
    starts().length - afterSweepStarts
  )
  await inspect('final', wt1)
})

process.exit(0)
