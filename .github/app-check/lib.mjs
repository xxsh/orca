/* oxlint-disable no-unused-vars, prefer-template, curly, no-async-promise-executor -- throwaway check scripts, never merged */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
export const WT = process.env.WT
export const [, , RUN, PORT, ...CASES] = process.argv
const { chromium } = createRequire(import.meta.url)(WT + '/node_modules/playwright-core')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const REPO = path.join(RUN, 'repo'),
  UD = RUN + '/userData'
export const log = (...x) => {
  const l = x.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ')
  console.log(l.slice(0, 1800))
  fs.appendFileSync(RUN + '/result.txt', new Date().toISOString() + ' ' + l + '\n')
}
export const check = (name, ok, detail = '') => {
  log(ok ? 'PASS' : 'FAIL', name, detail)
  if (!ok) process.exitCode = 1
  return ok
}
export const control = (f) => {
  const p = RUN + '/control.json',
    c = JSON.parse(fs.readFileSync(p))
  f(c)
  fs.writeFileSync(p, JSON.stringify(c, null, 1))
}
export const server = () =>
  fs.existsSync(RUN + '/server.jsonl')
    ? fs
        .readFileSync(RUN + '/server.jsonl', 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => ({ lastUser: '', ...JSON.parse(l) }))
    : []
export const until = async (f, ms, d) => {
  const e = Date.now() + ms
  let r
  while (Date.now() < e) {
    r = await f()
    if (r) return r
    await sleep(300)
  }
  throw new Error('timed out: ' + d)
}
export const waitServer = (pred, from, ms, d) => until(() => server().slice(from).find(pred), ms, d)
export let b, ctx, p, cdp
export async function connect() {
  for (let i = 0; ; i++) {
    try {
      b = await chromium.connectOverCDP('http://127.0.0.1:' + PORT)
      break
    } catch (e) {
      if (i > 40) throw e
      await sleep(500)
    }
  }
  ctx = b.contexts()[0]
  while (!ctx.pages().length) await sleep(100)
  p = ctx.pages()[0]
  p.setDefaultTimeout(8000)
  cdp = await ctx.newCDPSession(p)
  await size(1280)
  await p.waitForFunction(() => window.api?.runtime?.call, null, { timeout: 30000 })
  await sleep(1500)
  await clear()
}
let vp = { width: 1280, height: 900 }
export const size = async (w, h = 900) => {
  vp = { width: w, height: h }
  await p.setViewportSize(vp)
  await sleep(400)
}
const NOTICE = [
  'Got it',
  'Keep Minimal',
  'Use Chat UI',
  'Dismiss',
  'Not now',
  'No thanks',
  'Later',
  'Maybe later'
]
export const clear = async () => {
  if (
    await p
      .getByText('Enable session search', { exact: true })
      .isVisible()
      .catch(() => false)
  ) {
    await p.keyboard.press('Escape')
    await sleep(500)
  }
  for (let i = 0; i < 8; i++) {
    const n = await p.evaluate((N) => {
      let n = 0
      for (const x of document.querySelectorAll('button'))
        if (N.includes(x.textContent.trim()) && x.getBoundingClientRect().width) {
          x.click()
          n++
        }
      return n
    }, NOTICE)
    if (!n) return
    await sleep(400)
  }
}
// one frame, so an open menu stays open
export const shot = async (n) => {
  await p
    .evaluate(() => {
      for (const b of document.querySelectorAll('[data-sonner-toast] [data-close-button]'))
        b.click()
    })
    .catch(() => {})
  await clear()
  fs.mkdirSync(RUN + '/shots', { recursive: true })
  let d = false
  const w = (async () => {
    for (let i = 0; !d && i < 40; i++) {
      await sleep(120)
      if (!d)
        await p
          .evaluate(() => {
            document.body.style.outline = document.body.style.outline ? '' : '0px solid transparent'
          })
          .catch(() => {})
    }
  })()
  const r = await Promise.race([cdp.send('Page.captureScreenshot', { format: 'png' }), sleep(9000)])
  d = true
  await w
  if (!r) {
    const g = await new Promise(async (ok) => {
      cdp.once('Page.screencastFrame', (f) => ok(f))
      await cdp.send('Page.startScreencast', { format: 'png' })
      setTimeout(() => ok(null), 4000)
    })
    await cdp.send('Page.stopScreencast').catch(() => {})
    if (g) fs.writeFileSync(`${RUN}/shots/${n}.png`, Buffer.from(g.data, 'base64'))
    return log(g ? 'shot(frame)' : 'NOSHOT', n)
  }
  fs.writeFileSync(`${RUN}/shots/${n}.png`, Buffer.from(r.data, 'base64'))
  log('shot', n)
}
export const ev = (f, a) => p.evaluate(f, a)
export async function rpc(method, params = {}, orch = false) {
  const r = await ev((a) => window.api.runtime.call(a), {
    method,
    params,
    ...(orch ? { orchestration: { contractVersion: 1, requestId: crypto.randomUUID() } } : {})
  })
  if (!r || r.ok === false)
    throw new Error('RPC ' + method + ' ' + JSON.stringify(r?.error ?? r).slice(0, 300))
  return r.result ?? r
}
export const settings = (x) =>
  x ? ev((x) => window.api.settings.set(x), x) : ev(() => window.api.settings.get())
export const q = (db, sql, a = []) => {
  if (!fs.existsSync(db)) return []
  const d = new DatabaseSync(db, { readOnly: true })
  try {
    return d.prepare(sql).all(...a)
  } finally {
    d.close()
  }
}
export const sessions = () =>
  q(
    UD + '/agent-session-domain.db',
    'SELECT session_id,record_json FROM agent_session_records'
  ).map((r) => ({ id: r.session_id, ...JSON.parse(r.record_json) }))
export const acctOf = (id) => sessions().find((s) => s.id === id)?.launchedAccount?.accountId
export const active = (k) =>
  ev(
    async (k) =>
      (await (k === 'codex' ? window.api.codexAccounts : window.api.claudeAccounts).list())
        .activeAccountId ?? null,
    k
  )
export const select = (k, id) =>
  ev(
    ({ k, id }) =>
      (k === 'codex' ? window.api.codexAccounts : window.api.claudeAccounts).select({
        accountId: id
      }),
    { k, id }
  )
export const readUsage = async () => {
  await ev(async () => {
    const r = window.api.rateLimits
    await r.refresh?.(true).catch(() => {})
    await r.refreshAll?.().catch(() => {})
    await r.fetchInactiveCodexAccounts?.(true).catch(() => {})
    await r.fetchInactiveClaudeAccounts?.(false, true).catch(() => {})
  })
  await sleep(2000)
}
export const addRepo = async () => {
  await ev((x) => window.api.repos.add({ path: x, kind: 'git' }), REPO)
  await sleep(1200)
}
export async function launch(agent, surface, text, presentation = 'background') {
  const x = await rpc('agent.launch', {
    agent,
    surface,
    target: { kind: 'existing', worktree: 'path:' + REPO },
    prompt: { text, delivery: 'submit' },
    presentation
  })
  const a = x.outcome ?? x
  const r = {
    sid: a.sessionId ?? a.orcaSessionId ?? null,
    handle: a.handle ?? a.terminalHandle ?? a.terminal?.handle,
    paneKey: a.paneKey
  }
  log('launched', agent, surface, r)
  return r
}
export const send = (id, text) => rpc('agent.send', { id, text }, true)
// Enter goes separately: a line and its Enter in one write count as a paste.
export const type = async (h, text) => {
  await rpc('terminal.send', { terminal: h, text })
  await sleep(1200)
  await rpc('terminal.send', { terminal: h, text: '', enter: true })
}
export const tail = async (h) =>
  ((await rpc('terminal.read', { terminal: h }).catch(() => null))?.terminal?.tail ?? []).join('\n')
export const idle = (id, ms = 40000) =>
  until(
    async () => {
      const s = (await rpc('agent.show', { id }).catch(() => null))?.places?.[0]?.state
      return s && !/working|running/.test(s) && s
    },
    ms,
    'chat idle ' + id
  )
export const reveal = async (id, title) => {
  await back()
  for (let i = 0; i < 2; i++) {
    await rpc('agentSession.reveal', { sessionId: id }).catch(() => {})
    await sleep(700)
    if (!i) {
      const w = p.locator('[role=option][data-worktree-id]').first()
      await w.click({ timeout: 2000 }).catch(() => w.evaluate((e) => e.click()).catch(() => {}))
    }
    await sleep(500)
  }
  if (title) {
    await until(async () => (await p.locator('[data-tab-id]').count()) > 0, 15000, 'chat tabs')
    const tab = p.locator('[data-tab-id]').filter({ hasText: title }).first()
    await tab.click({ timeout: 3000 }).catch(() => tab.evaluate((e) => e.click()))
    await sleep(900)
  }
  await clear()
}
export const esc = async () => {
  for (
    let i = 0;
    i < 4 &&
    (await p
      .locator('[role=dialog],[role=menu]')
      .first()
      .isVisible()
      .catch(() => false));
    i++
  ) {
    await p.keyboard.press('Escape')
    await sleep(350)
  }
}
export const back = async () => {
  await esc()
  const x = p.getByRole('button', { name: /Back to app/i }).first()
  if (await x.isVisible().catch(() => false)) {
    await x.click()
    await sleep(600)
  }
}
export const pane = async (re) => {
  for (let k = 0; k < 6; k++) {
    await clear()
    await esc()
    const n = p.locator('button,[role=tab]').filter({ hasText: re }).first()
    if (!(await n.isVisible().catch(() => false))) {
      await ev(() => document.querySelector('button[aria-label="Settings"]')?.click())
      await sleep(1300)
    }
    if (
      await n.click({ timeout: 1500 }).then(
        () => true,
        () => false
      )
    )
      break
  }
  await sleep(900)
}
export const accounts = async () => {
  await pane(/^AI Accounts$|^AI Provider Accounts$/i)
  await p.waitForSelector('#accounts-claude', { state: 'attached' })
  await sleep(500)
}
export const expand = async (id, open = true) => {
  const t = p.locator(`button[aria-controls="accounts-${id}-details"]`)
  if (((await t.getAttribute('aria-expanded')) === 'true') !== open)
    await t.click({ timeout: 3000 }).catch(() => t.evaluate((e) => e.click()))
  await sleep(500)
}
export const text = (s) => ev((s) => document.querySelector(s)?.innerText ?? '', s)
export const usageMenu = async (name) => {
  await back()
  await clear()
  const u = p.locator('button[aria-label="Usage"]').first()
  await u.click()
  await sleep(700)
  const s = p
    .locator('[role=menuitem]')
    .filter({ hasText: new RegExp(name, 'i') })
    .first()
  await s.hover()
  await sleep(900)
  return ev(() =>
    [...document.querySelectorAll('[role=menu]')].map((m) => m.innerText).join('\n---\n')
  )
}
export const noOldName = async (where) => {
  const t = await ev(
    () =>
      document.body.innerText +
      ' ' +
      [...document.querySelectorAll('[aria-label],[title]')]
        .map((e) => (e.getAttribute('aria-label') || '') + ' ' + (e.title || ''))
        .join(' ')
  )
  const m = t.match(/.{0,40}System default.{0,40}/i)
  return check('no "System default" ' + where, !m, m?.[0] ?? '')
}
export const run = async (cases) => {
  await connect()
  for (const c of CASES) {
    log('== ' + c)
    const t = Date.now()
    try {
      await cases[c]()
    } catch (e) {
      check(c, false, e.message.slice(0, 500))
      await shot('fail-' + c).catch(() => {})
    }
    log('-- ' + c, Math.round((Date.now() - t) / 1000) + ' s')
  }
  await b.close()
  process.exit(process.exitCode ?? 0)
}
// A terminal gets a new handle when it moves or restarts; its pane stays.
export const paneHandle = async (t) => {
  const l = await rpc('terminal.list', {})
  const items = l.terminals ?? l.items ?? []
  const hit =
    items.find((x) => [x.paneKey, x.paneId, x.leafId].includes(t.paneKey)) ??
    items.find((x) => t.paneKey?.endsWith(x.leafId ?? '?'))
  if (!hit) log('terminals', items)
  return hit?.handle ?? t.handle
}

// Switches one provider on or off where a person does: in that provider's settings on the page.
export const providerSwitch = async (name, on) => {
  await accounts()
  await p
    .getByRole('button', { name: new RegExp(`^${name} settings`, 'i') })
    .first()
    .click({ force: true })
  await sleep(700)
  const s = p
    .locator('[role=dialog]')
    .getByRole('switch', { name: /Switch accounts automatically/i })
    .first()
  if (((await s.getAttribute('aria-checked')) === 'true') !== on) await s.click()
  await sleep(700)
  await shot(`switch-${name.toLowerCase()}-${on ? 'on' : 'off'}`)
  await p.keyboard.press('Escape')
  await sleep(500)
}
