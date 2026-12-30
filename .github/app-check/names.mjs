/* oxlint-disable no-unused-vars, prefer-template, unicorn/prefer-string-starts-ends-with, curly -- throwaway check scripts, never merged */
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import {
  RUN,
  run,
  log,
  check,
  control,
  server,
  until,
  waitServer,
  sleep,
  addRepo,
  readUsage,
  settings,
  launch,
  send,
  type,
  idle,
  active,
  select,
  reveal,
  shot,
  ev,
  p,
  tail,
  accounts,
  pane,
  expand,
  text,
  usageMenu,
  back,
  size,
  noOldName,
  esc,
  rpc,
  sessions,
  clear
} from './lib.mjs'
const HOME = process.env.APP_HOME
const F = RUN + '/names.json',
  load = () => JSON.parse(fs.readFileSync(F))
// On Windows both programs open the system browser themselves: read the link from its command line.
const browserLink = () => {
  if (process.platform !== 'win32') return null
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object CommandLine'],
    { encoding: 'utf8' }
  )
  const links = (r.stdout.match(/https:\/\/[^\s"']+/g) ?? []).filter((x) =>
    /[?&]redirect_uri=/.test(x)
  )
  return links.find((x) => !usedLinks.has(new URL(x).href)) ?? null
}
const usedLinks = new Set()
const login = async (prov) => {
  const n0 = fs.existsSync(RUN + '/opened.log')
    ? fs
        .readFileSync(RUN + '/opened.log', 'utf8')
        .split('\n')
        .filter(Boolean).length
    : 0
  return async () => {
    const u = new URL(
      await until(
        async () => {
          const l = fs.existsSync(RUN + '/opened.log')
            ? fs
                .readFileSync(RUN + '/opened.log', 'utf8')
                .split('\n')
                .filter(Boolean)
            : []
          return (
            l
              .slice(n0)
              .find((x) => /authorize/.test(x))
              ?.split(' ')
              .find((x) => /^https/.test(x)) ??
            browserLink() ??
            (await ev(
              (k) =>
                k === 'codex'
                  ? window.api.codexAccounts.getPendingLoginUrl()
                  : navigator.userAgent.includes('Windows')
                    ? null
                    : window.api.claudeAccounts.waitForSignInLink(),
              prov
            ))
          )
        },
        30000,
        prov + ' sign-in page'
      )
    )
    usedLinks.add(u.href)
    log(prov, 'opened', u.origin + u.pathname)
    const r = await fetch(
      u.searchParams.get('redirect_uri') +
        '?code=invented&state=' +
        encodeURIComponent(u.searchParams.get('state')),
      { redirect: 'manual' }
    )
    const l = r.headers.get('location')
    if (l && /127\.0\.0\.1|localhost/.test(l)) await fetch(l)
    log(prov, 'browser answered', r.status)
  }
}
await run({
  async start() {
    await settings({
      agentDefaultSurface: 'chat',
      nativeChatProviders: { claude: true, codex: true, antigravity: false }
    })
    await addRepo()
    await select('claude', null)
    await select('codex', null)
    await readUsage()
    const m = server().length,
      r = {}
    for (const a of ['claude', 'codex']) {
      r[a] = await launch(a, 'chat', `Hello ${a} login`, a === 'claude' ? 'focused' : 'background')
      await waitServer(
        (e) =>
          e.event === 'input' &&
          e.provider === a &&
          e.account === 'CLI' &&
          e.lastUser.includes(`Hello ${a} login`),
        m,
        45000,
        a + ' on the CLI login'
      )
      await idle(r[a].sid)
    }
    fs.writeFileSync(F, JSON.stringify(r))
    check('real Claude and Codex answered on their own CLI logins', true)
  },
  async chat() {
    for (const a of ['claude', 'codex']) {
      const N = a === 'claude' ? 'Claude CLI login' : 'Codex CLI login'
      await reveal(load()[a].sid, `Hello ${a} login`)
      const btns = await ev(() =>
        [...document.querySelectorAll('button')]
          .filter((b) => b.offsetWidth)
          .map((b) => b.getAttribute('aria-label') || b.innerText.slice(0, 40))
      )
      log('buttons', btns.join(' | '))
      const box = p.locator('[contenteditable=true],textarea').last()
      await box.click()
      await box.pressSequentially('/usage', { delay: 30 })
      await sleep(700)
      await p.keyboard.press('Enter')
      await sleep(2500)
      const t = await ev(() => document.body.innerText)
      check(
        `chat usage card says ${N}`,
        t.includes(N),
        t.match(/.{0,30}CLI login.{0,40}/)?.[0] ?? t.slice(-300)
      )
      await shot('chat-usage-' + a)
      await noOldName('in the ' + a + ' chat')
      await esc()
    }
  },
  async limitWords() {
    control((c) => {
      for (const a of ['claude', 'codex'])
        for (const k of Object.keys(c[a].accounts))
          Object.assign(c[a].accounts[k], {
            limited: true,
            pct5h: 100,
            resetAtSec: Math.floor(Date.now() / 1000) + 5400
          })
    })
    for (const a of ['claude', 'codex']) {
      const m = server().length
      await send(load()[a].sid, 'Limit on the login')
      await waitServer(
        (e) => e.status === 429 && e.provider === a && e.lastUser.includes('Limit on the login'),
        m,
        40000,
        a + ' limit'
      )
      await sleep(6000)
      await reveal(load()[a].sid, `Hello ${a} login`)
      await sleep(600)
      log(a + ' words', (await ev(() => document.body.innerText)).slice(-600))
      await shot('chat-limit-login-' + a)
      await noOldName('in the limited ' + a + ' chat')
    }
    control((c) => {
      for (const a of ['claude', 'codex'])
        for (const k of Object.keys(c[a].accounts))
          Object.assign(c[a].accounts[k], { limited: false, pct5h: 27, pct7d: 11 })
    })
  },
  async history() {
    await back()
    await clear()
    const l = await ev(() =>
      [...document.querySelectorAll('button,[role=tab]')]
        .filter((b) => b.offsetWidth)
        .map((b) => b.getAttribute('aria-label') || b.innerText.slice(0, 30))
        .filter((x) => /histor|vault|session/i.test(x))
    )
    log('history buttons', l)
    await reveal(load().claude.sid)
    const h = p.locator('button[aria-label^="Agents"],[role=tab][aria-label^="Agents"]').last()
    if (!(await h.isVisible().catch(() => false)))
      await p.locator('button[aria-label*="ight sidebar" i]').first().click()
    await h.click()
    await sleep(3500)
    let all = ''
    for (const a of ['claude', 'codex']) {
      const title = p.getByText(`Hello ${a} login`, { exact: true }).last()
      await title.click({ timeout: 3000 }).catch(() => title.evaluate((e) => e.click()))
      await sleep(2000)
      const line = p.getByText(new RegExp(`^${a} CLI login`, 'i')).last()
      await line.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {})
      const seen = await ev(() => document.body.innerText)
      all += seen
      log(
        'history',
        a,
        seen.match(/[^\n]*CLI login[^\n]*/g) ?? seen.slice(-900).replace(/\n+/g, ' / ')
      )
      await shot('history-' + a)
    }
    check(
      'session history names both logins',
      /Claude CLI login/.test(all) && /Codex CLI login/.test(all)
    )
    await noOldName('in session history')
  },
  async statusBar() {
    for (const a of ['Claude', 'Codex']) {
      const t = await usageMenu(a)
      await shot('status-' + a.toLowerCase())
      check(`status bar menu says ${a} CLI login`, t.includes(a + ' CLI login'), t.slice(0, 500))
      await noOldName('in the status bar menu of ' + a)
      await esc()
    }
  },
  async pick() {
    for (const [a, k, id, mail] of [
      ['Claude', 'claude', 'qa-claude-b', 'bob.claude'],
      ['Codex', 'codex', 'fake-acct-b', 'bob.codex']
    ]) {
      await usageMenu(a)
      await p
        .locator('[role=menuitem],[role=menuitemradio]')
        .filter({ hasText: mail })
        .last()
        .click()
      await sleep(2500)
      const got = await active(k)
      await shot('status-picked-' + k)
      check(`${a}: account picked in the status bar menu is in use`, got === id, got)
      await esc()
      const m = server().length
      await send(load()[k].sid, 'After the pick')
      await waitServer(
        (e) =>
          e.status === 200 &&
          e.provider === k &&
          e.account === 'B' &&
          e.lastUser.includes('After the pick'),
        m,
        45000,
        a + ' answers on the picked account'
      )
      check(`${a}: the real program answers on the picked account`, true)
      await usageMenu(a)
      await p
        .locator('[role=menuitem],[role=menuitemradio]')
        .filter({ hasText: a + ' CLI login' })
        .last()
        .click()
      await sleep(2500)
      check(`${a}: back to the CLI login from the menu`, (await active(k)) === null)
      await esc()
    }
  },
  async cli() {
    const c = await rpc('terminal.create', { worktree: 'path:' + RUN + '/repo', title: 'cli' })
    const h = c.terminal?.handle ?? c.handle
    await sleep(2500)
    await type(h, 'clear; orca account list')
    await sleep(6000)
    const t = await tail(h)
    log('cli', t)
    fs.writeFileSync(RUN + '/cli.txt', t)
    check(
      'orca account list names both logins',
      /Claude CLI login/.test(t) &&
        /Codex CLI login/.test(t) &&
        !/System default/.test(t.replace(/(OpenCode|Devin|Muse)[\s\S]*/, '')),
      ''
    )
  },
  async page() {
    await accounts()
    await readUsage()
    for (const a of ['codex', 'claude']) {
      await expand(a)
      await shot('page-login-' + a)
      const t = await text('#accounts-' + a)
      check(
        `page row says ${a === 'codex' ? 'Codex' : 'Claude'} CLI login with Add to Orca`,
        /CLI login/.test(t) && /Add to Orca/.test(t),
        t.slice(0, 400)
      )
    }
    await noOldName('on the accounts page')
  },
  // The button stands right after the login's name, on its line in narrow rows, and nothing runs out of the page.
  async beside() {
    for (const w of [1280, 724, 500]) {
      await size(w)
      for (const a of ['codex', 'claude']) {
        await accounts()
        await expand(a)
        await sleep(600)
        const r = await ev((a) => {
          const R = (e) => e.getBoundingClientRect()
          const c = [...document.querySelectorAll(`#accounts-${a} [data-account-card]`)].find((c) =>
            /CLI login/.test(c.innerText)
          )
          const b = [...c.querySelectorAll('button')].find(
            (b) => b.innerText.trim() === 'Add to Orca'
          )
          if (!b) return { missing: c.innerText }
          const br = R(b)
          const left = [...c.querySelectorAll('*')]
            .filter((e) => !e.children.length && e.textContent.trim() && !b.contains(e))
            .map((e) => ({ t: e.textContent.trim(), r: R(e) }))
            .filter(
              (x) =>
                x.r.width > 1 &&
                x.r.right <= br.left + 1 &&
                x.r.top < br.bottom &&
                x.r.bottom > br.top
            )
          const last = left.sort((x, y) => y.r.right - x.r.right)[0]
          const hits = [...c.querySelectorAll('button,span')].filter((e) => {
            const r = R(e)
            return (
              !e.children.length &&
              !b.contains(e) &&
              r.width > 1 &&
              e.textContent.trim() &&
              r.left < br.right &&
              r.right > br.left &&
              r.top < br.bottom &&
              r.bottom > br.top &&
              getComputedStyle(e).opacity > 0.4
            )
          }).length
          return {
            after: last?.t,
            gap: last && Math.round(br.left - last.r.right),
            level:
              last && Math.round(Math.abs((br.top + br.bottom - last.r.top - last.r.bottom) / 2)),
            inside: br.right <= R(c).right + 1,
            hits,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
          }
        }, a)
        check(
          `${a} at ${w} px: Add to Orca right after the name, nothing overlaps or runs out`,
          r.gap >= 0 && r.gap <= 16 && r.inside && !r.hits && r.overflow <= 0,
          r
        )
        await shot(`beside-${a}-${w}`)
      }
    }
    await size(1280)
  },
  async add() {
    for (const [a, k] of [
      ['codex', 'codexAccounts'],
      ['claude', 'claudeAccounts']
    ]) {
      await accounts()
      await expand(a)
      const n = (await ev((k) => window.api[k].list(), k)).accounts.length,
        before = fs.readFileSync(
          HOME + (a === 'codex' ? '/.codex/auth.json' : '/.claude/.credentials.json'),
          'utf8'
        )
      // A browser that already runs would take the next link without showing it on its command line.
      if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/IM', 'msedge.exe'])
      const finish = await login(a)
      await p
        .locator(`#accounts-${a} [data-account-card] button`, { hasText: /^Add to Orca$/ })
        .click()
      await sleep(1500)
      await shot('add-waiting-' + a)
      const go = p.locator(`#accounts-${a} button`, { hasText: /^Open browser$/ })
      if (await go.isVisible().catch(() => false)) await go.click()
      await finish()
      const s = await until(
        async () => {
          const l = await ev((k) => window.api[k].list(), k)
          return l.accounts.length > n && l
        },
        40000,
        a + ' account saved'
      )
      await readUsage()
      await expand(a)
      await sleep(1000)
      await shot('add-done-' + a)
      const t = await text('#accounts-' + a)
      check(
        `${a}: login added from its row by the real program`,
        s.accounts.some((x) => x.email === `cli.${a}@example.test`),
        { accounts: s.accounts.map((x) => x.email), active: s.activeAccountId }
      )
      check(
        `${a}: Add to Orca is gone, CLI login file unchanged`,
        !/Add to Orca/.test(t) &&
          before ===
            fs.readFileSync(
              HOME + (a === 'codex' ? '/.codex/auth.json' : '/.claude/.credentials.json'),
              'utf8'
            ),
        t.slice(0, 300)
      )
    }
  },
  async unreadable() {
    const f = HOME + '/.codex/auth.json',
      o = fs.readFileSync(f)
    fs.writeFileSync(f, o.subarray(0, Math.floor(o.length / 2)))
    await p.reload()
    await p.waitForFunction(() => window.api?.runtime?.call, null, { timeout: 20000 })
    await sleep(2500)
    await accounts()
    await readUsage()
    await expand('codex')
    await sleep(800)
    const t = await text('#accounts-codex')
    const r = await ev(() => {
      const c = [...document.querySelectorAll('#accounts-codex [data-account-card]')].find((c) =>
        /CLI login/.test(c.innerText)
      )
      return (
        c && {
          text: c.innerText,
          buttons: [...c.querySelectorAll('button')].map((b) => b.innerText).filter(Boolean)
        }
      )
    })
    await shot('unreadable')
    check(
      'unreadable Codex login: its row stays, with neither Sign in nor Add to Orca',
      !!r && !/Sign in|Add to Orca/.test(r.buttons.join()),
      r ?? t.slice(0, 300)
    )
    log('state', (await ev(() => window.api.codexAccounts.list())).systemDefault ?? 'not reported')
    fs.writeFileSync(f, o)
  }
})
