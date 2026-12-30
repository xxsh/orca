/* oxlint-disable no-unused-vars, prefer-template, curly, unicorn/prefer-array-flat-map -- throwaway check scripts, never merged */
import fs from 'node:fs'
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
  acctOf,
  active,
  sessions,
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
  select,
  size,
  noOldName,
  esc,
  rpc,
  paneHandle,
  providerSwitch
} from './lib.mjs'
const F = RUN + '/ids.json',
  save = (x) => fs.writeFileSync(F, JSON.stringify({ ...load(), ...x })),
  load = () => (fs.existsSync(F) ? JSON.parse(fs.readFileSync(F)) : {})
const limit = (prov, ...ids) =>
  control((c) => {
    for (const k of ['A', 'B', 'C']) {
      const a = c[prov].accounts[k]
      a.limited = ids.includes(k)
      a.pct5h = ids.includes(k) ? 100 : 9
      a.resetAtSec = Math.floor(Date.now() / 1000) + 5400
    }
  })
const conts = (from, prov, acct) =>
  server()
    .slice(from)
    .filter((e) => e.event === 'input' && e.provider === prov && e.account === acct && !e.aux)
const ID = {
  claude: { A: 'qa-claude-a', B: 'qa-claude-b', C: 'qa-claude-c' },
  codex: { A: 'fake-acct-a', B: 'fake-acct-b', C: 'fake-acct-c' }
}
const hit = async (prov, word) => {
  const s = load(),
    m = server().length
  await send(s[prov].sid, `Chat ${word}`)
  await type(await paneHandle(s[prov + 'T']), `Terminal ${word}`)
  for (const w of ['Chat', 'Terminal'])
    await waitServer(
      (e) => e.status === 429 && e.provider === prov && e.lastUser.includes(`${w} ${word}`),
      m,
      45000,
      `${prov} ${w} limit`
    )
  return m
}
const moved = async (prov, to, m) => {
  await until(() => conts(m, prov, to).length >= 2, 60000, `${prov} chat and terminal on ${to}`)
  await sleep(6000)
  const n = conts(m, prov, to)
  check(
    `${prov}: chat and terminal each went on once on ${to}`,
    n.length === 2 &&
      acctOf(load()[prov].sid) === ID[prov][to] &&
      (await active(prov)) === ID[prov][to],
    n.map((e) => e.lastUser.slice(0, 60))
  )
}
const stayed = async (prov, at, m, why) => {
  const other = ['A', 'B', 'C'].filter((x) => x !== at).flatMap((x) => conts(m, prov, x))
  check(
    `${prov}: ${why}`,
    !other.length &&
      acctOf(load()[prov].sid) === ID[prov][at] &&
      (await active(prov)) === ID[prov][at],
    { sentElsewhere: other.length, account: acctOf(load()[prov].sid), active: await active(prov) }
  )
}
const terminalFacts = async (a) => {
  const t = load()[a + 'T']
  const h = await paneHandle(t)
  const l = await rpc('terminal.list', {})
  const row = (l.terminals ?? l.items ?? []).find((x) => x.handle === h)
  log(a, 'terminal', { asked: t.handle, now: h }, row ?? 'no row')
  log(
    a,
    'screen',
    (await tail(h))
      .split('\n')
      .filter((x) => x.trim())
      .slice(-14)
  )
}
await run({
  async start() {
    await settings({
      agentDefaultSurface: 'chat',
      nativeChatProviders: { claude: true, codex: true, antigravity: false }
    })
    await addRepo()
    await readUsage()
    const m = server().length
    const r = {}
    for (const a of ['claude', 'codex']) {
      r[a] = await launch(a, 'chat', `Hello ${a} chat`, a === 'claude' ? 'focused' : 'background')
      r[a + 'T'] = await launch(a, 'terminal', `Hello ${a} terminal`)
    }
    save(r)
    for (const a of ['claude', 'codex'])
      for (const w of ['chat', 'terminal'])
        await waitServer(
          (e) =>
            e.event === 'input' &&
            e.provider === a &&
            e.account === 'A' &&
            e.lastUser.includes(`Hello ${a} ${w}`),
          m,
          45000,
          `${a} ${w} first turn`
        )
    await idle(r.claude.sid)
    await idle(r.codex.sid)
    await sleep(2500)
    check('real Claude and Codex answered in chat and terminal on account A', true)
  },
  async on() {
    for (const a of ['claude', 'codex']) limit(a, 'A')
    const mc = await hit('claude', 'one'),
      mx = await hit('codex', 'one')
    await moved('claude', 'B', mc)
    await moved('codex', 'B', mx)
    const s = load()
    await reveal(s.claude.sid, 'Hello claude chat')
    await shot('on-claude-chat')
    await reveal(s.codex.sid, 'Hello codex chat')
    await shot('on-codex-chat')
  },
  async facts() {
    for (const a of ['claude', 'codex']) await terminalFacts(a)
    check('terminals read', true)
  },
  async claudeOff() {
    await providerSwitch('Claude', false)
    await sleep(800)
    log('choices', (await settings()).automaticAccountSwitchingByProvider)
    for (const a of ['claude', 'codex']) limit(a, 'A', 'B')
    const n = sessions().length
    const mc = await hit('claude', 'two'),
      mx = await hit('codex', 'two')
    await moved('codex', 'C', mx)
    await sleep(8000)
    await stayed('claude', 'B', mc, 'off, stays on B in chat and terminal')
    check('no extra chat appeared', sessions().length === n, { before: n, now: sessions().length })
    save({ mc, n })
  },
  async card() {
    await reveal(load().claude.sid, 'Hello claude chat')
    await sleep(800)
    await shot('off-claude-card')
    const btn = p
      .locator('button')
      .filter({ has: p.locator('svg.lucide-clock') })
      .last()
    log('clock', await btn.getAttribute('aria-label').catch((e) => e.message.slice(0, 90)))
    log('card text', (await ev(() => document.body.innerText)).slice(-900))
    await btn.click()
    await sleep(600)
    const m = await ev(() =>
      [...document.querySelectorAll('[role=menu]')]
        .map((x) =>
          [...x.querySelectorAll('[role=menuitemradio],[role=menuitem]')].map(
            (i) => i.innerText.replace(/\n/g, ' ') + ' ' + (i.getAttribute('aria-checked') ?? '')
          )
        )
        .flat()
    )
    log('clock menu', m)
    await shot('off-claude-clock')
    check(
      'clock menu: switching not ticked, resume ticked',
      /Switch accounts automatically.*false/.test(m.join('|')) && /Resume.*true/.test(m.join('|')),
      m
    )
    await esc()
    await reveal(load().codex.sid, 'Hello codex chat')
    await shot('off-codex-still-on')
  },
  async chatSettings() {
    await pane(/^Chat & voice$|^Chat$/i)
    const f = () =>
      ev(() => {
        const s = [...document.querySelectorAll('[role=switch]')].find((e) =>
          /usage limit|usage reset/i.test(
            (e.getAttribute('aria-label') || '') +
              ' ' +
              (e.closest('[data-settings-row],[id]')?.textContent || '')
          )
        )
        s?.scrollIntoView({ block: 'center' })
        return {
          found: !!s,
          disabled: !!s?.disabled || s?.getAttribute('aria-disabled') === 'true',
          forced: /Always on while Switch accounts/i.test(document.body.innerText)
        }
      })
    const off = await f()
    await shot('chat-settings-claude-off')
    check(
      'chat settings: choice editable while one provider is off',
      off.found && !off.disabled && !off.forced,
      off
    )
    await accounts()
    const t = await text('#accounts-automatic-switch')
    await shot('page-off-for-claude')
    check('page says Off for Claude', /Off for Claude/.test(t), t)
  },
  async afterRestart() {
    const s = load()
    const c = (await settings()).automaticAccountSwitchingByProvider
    check('choice kept after restart', c?.claude === false, c)
    await reveal(s.claude.sid, 'Hello claude chat')
    await sleep(38000)
    await stayed(
      'claude',
      'B',
      s.mc,
      'off, still on B 40 s after the restart, nothing sent elsewhere'
    )
    check('no late chat after the restart', sessions().length === s.n, {
      before: s.n,
      now: sessions().length
    })
    await shot('off-claude-after-restart')
    const m = server().length
    await send(s.codex.sid, 'Codex still here')
    await waitServer(
      (e) =>
        e.status === 200 &&
        e.provider === 'codex' &&
        e.account === 'C' &&
        e.lastUser.includes('still here'),
      m,
      40000,
      'codex answers on C'
    )
    check('codex answers on C after the restart', true)
  },
  async flip() {
    const s = load(),
      m = server().length
    await providerSwitch('Claude', true)
    await providerSwitch('Codex', false)
    await sleep(1500)
    log('choices', (await settings()).automaticAccountSwitchingByProvider)
    await sleep(20000)
    log('claude after turning on', {
      acct: acctOf(s.claude.sid),
      onC: conts(m, 'claude', 'C').length
    })
    limit('codex', 'C')
    const mx = server().length
    await send(s.codex.sid, 'Chat three')
    await waitServer(
      (e) => e.status === 429 && e.provider === 'codex' && e.lastUser.includes('Chat three'),
      mx,
      45000,
      'codex limit'
    )
    await sleep(15000)
    await stayed('codex', 'C', mx, 'off, chat stays on C although A and B are free')
    save({ mx, n: sessions().length })
    await reveal(s.codex.sid, 'Hello codex chat')
    await sleep(600)
    await shot('off-codex-card')
    log('codex card', (await ev(() => document.body.innerText)).slice(-700))
  },
  async flipRestart() {
    const s = load()
    await sleep(38000)
    await stayed(
      'codex',
      'C',
      s.mx,
      'off, still on C 40 s after the restart, nothing sent elsewhere'
    )
    check('no late chat after the restart', sessions().length === s.n)
  },
  async codexTerminalOff() {
    await settings({ automaticAccountSwitchingByProvider: { codex: false } })
    const m0 = server().length
    const t = await launch('codex', 'terminal', 'Hello off terminal')
    await select('codex', 'fake-acct-c')
    await waitServer(
      (e) => e.event === 'input' && e.lastUser.includes('Hello off terminal'),
      m0,
      45000,
      'terminal start'
    )
    await sleep(2500)
    const m = server().length
    await type(t.handle, 'Terminal off limit')
    await sleep(16000)
    const e = server()
      .slice(m)
      .filter((e) => e.event === 'input' && e.provider === 'codex')
    check(
      'codex: off, terminal stays',
      e.length >= 1 && e.every((x) => x.account === 'C'),
      e.map((x) => [x.account, x.limited, x.lastUser.slice(0, 40)])
    )
    log((await tail(t.handle)).slice(-300))
  }
})
