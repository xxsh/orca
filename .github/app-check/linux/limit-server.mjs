/* oxlint-disable curly, unicorn/prefer-at, max-lines -- throwaway check scripts, never merged */
// Local stand-in server for PR #87596 Linux QA.
// Serves Claude (/v1/messages, /api/oauth/usage) and Codex (/v1/responses, /backend-api/wham/usage, /accounts/check).
// Supports per-provider limit control, signed-out 401 responses, CLI login usage, and controllable usage-check delays (for B7 mid-switch tests).
import http from 'node:http'
import zlib from 'node:zlib'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const [portArg, controlPathArg, logPathArg] = process.argv.slice(2)
if (!portArg || !controlPathArg || !logPathArg) {
  console.error('Usage: node limit-server.mjs <port> <controlJsonPath> <logPath>')
  process.exit(2)
}
const port = Number(portArg)
const controlPath = controlPathArg
const logPath = logPathArg
const runDir = dirname(logPath)
const reqDir = join(runDir, 'requests')
mkdirSync(reqDir, { recursive: true })
const BASE_RESET_AT = Math.floor(Date.now() / 1000) + 3600
let reqSeq = 0

function logEntry(entry) {
  appendFileSync(logPath, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`)
}

function readControl() {
  if (!controlPath || !existsSync(controlPath)) return {}
  try {
    return JSON.parse(readFileSync(controlPath, 'utf8'))
  } catch {
    return {}
  }
}

function decodeJwtPayload(token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3) return null
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

function classifyTag(raw) {
  if (!raw || typeof raw !== 'string') return null
  const s = raw.toLowerCase()
  if (
    s.includes('cli-login') ||
    s.includes('acct_cli') ||
    s.includes('qa-fake-oauth-cli') ||
    s.includes('cli.')
  ) {
    return 'CLI'
  }
  if (
    s.includes('fake-acct-a') ||
    s.includes('acct_fake_a') ||
    s.includes('qa-fake-oauth-a') ||
    s.includes('qa-claude-a') ||
    s.includes('alice.') ||
    s.endsWith('-a') ||
    s.endsWith('_a')
  )
    return 'A'
  if (
    s.includes('fake-acct-b') ||
    s.includes('acct_fake_b') ||
    s.includes('qa-fake-oauth-b') ||
    s.includes('qa-claude-b') ||
    s.includes('bob.') ||
    s.endsWith('-b') ||
    s.endsWith('_b')
  )
    return 'B'
  if (
    s.includes('fake-acct-c') ||
    s.includes('acct_fake_c') ||
    s.includes('qa-fake-oauth-c') ||
    s.includes('qa-claude-c') ||
    s.includes('carol.') ||
    s.endsWith('-c') ||
    s.endsWith('_c')
  )
    return 'C'
  return null
}

function identifyAccount(req) {
  const codexHome = req.headers['x-qa-codex-home']
  const fromCodexHome = classifyTag(Array.isArray(codexHome) ? codexHome[0] : codexHome)
  if (fromCodexHome) return fromCodexHome

  const chatgptAcct = req.headers['chatgpt-account-id']
  const fromHeader = classifyTag(Array.isArray(chatgptAcct) ? chatgptAcct[0] : chatgptAcct)
  if (fromHeader) return fromHeader

  const auth = req.headers.authorization
  const authStr = Array.isArray(auth) ? auth[0] : auth
  const bearer = authStr ? authStr.replace(/^Bearer\s+/i, '').trim() : ''
  const fromBearer = classifyTag(bearer)
  if (fromBearer) return fromBearer

  const jwt = decodeJwtPayload(bearer)
  if (jwt) {
    const authClaim = jwt['https://api.openai.com/auth'] ?? {}
    for (const candidate of [authClaim.chatgpt_account_id, jwt.email, jwt.sub]) {
      const tag = classifyTag(candidate)
      if (tag) return tag
    }
  }

  const apiKey = req.headers['x-api-key']
  const fromKey = classifyTag(Array.isArray(apiKey) ? apiKey[0] : apiKey)
  if (fromKey) return fromKey

  return 'unknown'
}

function compactText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(-1200)
}

function claudeMessageTexts(msg) {
  if (!msg) return []
  if (typeof msg.content === 'string') return [msg.content.trim()].filter(Boolean)
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text.trim())
      .filter(Boolean)
  }
  return []
}

function extractClaudeLastUser(parsed) {
  if (!parsed || !Array.isArray(parsed.messages)) return ''
  for (let i = parsed.messages.length - 1; i >= 0; i -= 1) {
    const msg = parsed.messages[i]
    if (!msg || msg.role !== 'user') continue
    const texts = claudeMessageTexts(msg)
    const nonReminder = texts.filter((t) => !t.startsWith('<system-reminder>'))
    const chosen =
      nonReminder.length > 0 ? nonReminder[nonReminder.length - 1] : texts[texts.length - 1]
    if (chosen) return compactText(chosen)
  }
  return ''
}

function isClaudeAuxiliary(parsed, lastUser) {
  if (!parsed) return false
  if (lastUser === 'Hi') return true
  if (
    parsed.stream === false &&
    lastUser.length < 400 &&
    /title|suggestion|concise|topic|quota/i.test(lastUser)
  ) {
    return true
  }
  const sysText =
    typeof parsed.system === 'string'
      ? parsed.system
      : Array.isArray(parsed.system)
        ? parsed.system.map((s) => s?.text || '').join(' ')
        : ''
  if (/prompt suggestion|generate a.*title|extract.*title/i.test(sysText)) return true
  if (/prompt suggestion|Reply with ONLY the suggestion/i.test(lastUser)) return true
  return false
}

function extractCodexLastUser(parsed) {
  if (!parsed) return ''
  const inp = parsed.input
  if (typeof inp === 'string') return compactText(inp)
  if (!Array.isArray(inp)) return ''
  const texts = []
  for (const item of inp) {
    if (!item || item.role !== 'user') continue
    if (typeof item.content === 'string') {
      const t = item.content.trim()
      if (t) texts.push(t)
    } else if (Array.isArray(item.content)) {
      const parts = item.content
        .filter((c) => c && typeof c.text === 'string')
        .map((c) => c.text.trim())
        .filter(Boolean)
      if (parts.length > 0) texts.push(parts.join(' '))
    }
  }
  const nonWrapper = texts.filter(
    (t) =>
      !t.startsWith('<environment_context>') &&
      !t.startsWith('<permissions instructions>') &&
      !t.startsWith('# AGENTS.md') &&
      !t.startsWith('<turn_aborted>') &&
      !t.startsWith('<command_sessions>')
  )
  const chosen = nonWrapper.length > 0 ? nonWrapper[nonWrapper.length - 1] : texts[texts.length - 1]
  return chosen ? compactText(chosen) : ''
}

function writeClaudeTextSse(res, model, text, resetAt, utilRatio = 0.05) {
  const msgId = `msg_mock_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`
  const events = [
    [
      'message_start',
      {
        type: 'message_start',
        message: {
          id: msgId,
          type: 'message',
          role: 'assistant',
          model: model || 'claude-sonnet-4-6',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 12, output_tokens: 1 }
        }
      }
    ],
    [
      'content_block_start',
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }
    ],
    [
      'content_block_delta',
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }
    ],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    [
      'message_delta',
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 8 }
      }
    ],
    ['message_stop', { type: 'message_stop' }]
  ]
  const body = events
    .map(([ev, data]) => `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('')
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    'anthropic-ratelimit-unified-status': 'allowed',
    'anthropic-ratelimit-unified-reset': String(resetAt),
    'anthropic-ratelimit-unified-5h-status': 'allowed',
    'anthropic-ratelimit-unified-5h-reset': String(resetAt),
    'anthropic-ratelimit-unified-5h-utilization': String(utilRatio)
  })
  res.end(body)
}

function writeCodexTextSse(res, text) {
  const rid = `resp_mock_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`
  const mid = `msg_${rid}`
  const events = [
    [
      'response.created',
      { type: 'response.created', response: { id: rid, status: 'in_progress' } }
    ],
    [
      'response.output_item.added',
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { id: mid, type: 'message', role: 'assistant', status: 'in_progress', content: [] }
      }
    ],
    [
      'response.content_part.added',
      {
        type: 'response.content_part.added',
        item_id: mid,
        output_index: 0,
        content_index: 0,
        part: { type: 'output_text', text: '' }
      }
    ],
    [
      'response.output_text.delta',
      {
        type: 'response.output_text.delta',
        item_id: mid,
        output_index: 0,
        content_index: 0,
        delta: text
      }
    ],
    [
      'response.output_text.done',
      { type: 'response.output_text.done', item_id: mid, output_index: 0, content_index: 0, text }
    ],
    [
      'response.content_part.done',
      {
        type: 'response.content_part.done',
        item_id: mid,
        output_index: 0,
        content_index: 0,
        part: { type: 'output_text', text }
      }
    ],
    [
      'response.output_item.done',
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          id: mid,
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text }]
        }
      }
    ],
    [
      'response.completed',
      {
        type: 'response.completed',
        response: {
          id: rid,
          status: 'completed',
          output: [
            {
              id: mid,
              type: 'message',
              role: 'assistant',
              status: 'completed',
              content: [{ type: 'output_text', text }]
            }
          ],
          usage: {
            input_tokens: 12,
            input_tokens_details: { cached_tokens: 0 },
            output_tokens: 8,
            output_tokens_details: { reasoning_tokens: 0 },
            total_tokens: 20
          }
        }
      }
    ]
  ]
  const body = events
    .map(([ev, data]) => `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('')
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache'
  })
  res.end(body)
}

function getAccountConfig(provider, account, ctrl) {
  const nowSec = Math.floor(Date.now() / 1000)
  const pCtrl = ctrl?.[provider] || {}
  const aCtrl = pCtrl?.accounts?.[account] || ctrl?.accounts?.[account] || {}
  const resetAtSec =
    Number(aCtrl.resetAtSec ?? pCtrl.resetAtSec ?? ctrl?.resetAtSec) || BASE_RESET_AT
  const resetPassed = resetAtSec <= nowSec
  if (aCtrl.signedOut) {
    return {
      signedOut: true,
      limited: false,
      pct5h: 0,
      pct7d: 0,
      resetAtSec,
      planType: aCtrl.planType || 'plus'
    }
  }
  if (resetPassed) {
    return {
      signedOut: false,
      limited: false,
      pct5h: 5,
      pct7d: 5,
      resetAtSec: nowSec + 3600,
      planType: aCtrl.planType || 'plus'
    }
  }
  const pct5h =
    typeof aCtrl.pct5h === 'number'
      ? aCtrl.pct5h
      : typeof aCtrl.utilization === 'number'
        ? aCtrl.utilization
        : 12
  const pct7d = typeof aCtrl.pct7d === 'number' ? aCtrl.pct7d : 8
  const limited = aCtrl.limited === true || pct5h >= 100
  const planType = aCtrl.planType || (account === 'B' ? 'pro' : account === 'C' ? 'team' : 'plus')
  return {
    signedOut: false,
    limited,
    pct5h,
    pct7d,
    resetAtSec,
    planType,
    usageDelayMs: Number(aCtrl.usageDelayMs ?? pCtrl.usageDelayMs ?? 0)
  }
}

const server = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  const answer = () => {
    const raw = Buffer.concat(chunks)
    const rawBody = (
      req.headers['content-encoding'] === 'zstd' ? zlib.zstdDecompressSync(raw) : raw
    ).toString('utf8')
    // No WebSocket here: the program goes to plain requests at once.
    if (req.method === 'GET' && (req.url || '').includes('/v1/responses')) {
      res.writeHead(426)
      res.end()
      return
    }
    const urlPath = (req.url || '/').split('?')[0]
    let parsed = null
    if (rawBody) {
      try {
        parsed = JSON.parse(rawBody)
      } catch {}
    }
    const account = identifyAccount(req)
    // A turn whose prompt says SLOWLY is answered late, so an account can be picked while it runs.
    const last =
      req.method === 'POST' ? extractClaudeLastUser(parsed) || extractCodexLastUser(parsed) : ''
    if (/SLOWLY/.test(last) && !req.waited) {
      req.waited = true
      logEntry({ event: 'slow', account, lastUser: last })
      setTimeout(answer, 9000)
      return
    }
    const ctrl = readControl()

    if (req.method === 'POST' && urlPath.endsWith('/v1/messages/count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ input_tokens: 12 }))
      return
    }
    if (urlPath.includes('/event_logging') || urlPath.includes('/telemetry')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
      return
    }

    // Claude /v1/messages
    if (req.method === 'POST' && urlPath.includes('/v1/messages')) {
      const cfg = getAccountConfig('claude', account, ctrl)
      const lastUser = extractClaudeLastUser(parsed)
      const aux = isClaudeAuxiliary(parsed, lastUser)
      const seq = ++reqSeq
      const reqFile = !aux
        ? join(reqDir, `req-${String(seq).padStart(4, '0')}-claude-${account}.json`)
        : null
      if (reqFile) {
        try {
          writeFileSync(reqFile, rawBody)
        } catch {}
      }
      const shouldLimit = cfg.limited && !aux
      logEntry({
        event: 'input',
        seq,
        provider: 'claude',
        account,
        aux,
        limited: shouldLimit,
        reqFile,
        lastUser
      })

      if (shouldLimit) {
        logEntry({
          provider: 'claude',
          method: req.method,
          url: urlPath,
          account,
          status: 429,
          limited: true,
          seq,
          lastUser
        })
        res.writeHead(429, {
          'content-type': 'application/json',
          'anthropic-ratelimit-unified-status': 'rejected',
          'anthropic-ratelimit-unified-representative-claim': 'five_hour',
          'anthropic-ratelimit-unified-reset': String(cfg.resetAtSec),
          'anthropic-ratelimit-unified-5h-status': 'rejected',
          'anthropic-ratelimit-unified-5h-reset': String(cfg.resetAtSec),
          'anthropic-ratelimit-unified-5h-utilization': '1.0',
          'anthropic-ratelimit-unified-overage-status': 'rejected',
          'anthropic-ratelimit-unified-overage-disabled-reason': 'org_level_disabled',
          'x-should-retry': 'false'
        })
        res.end(
          JSON.stringify({
            type: 'error',
            error: {
              type: 'rate_limit_error',
              message: "This request would exceed your account's rate limit."
            }
          })
        )
        return
      }

      if (aux) {
        if (parsed?.stream === false) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              id: `msg_mock_${Date.now()}`,
              type: 'message',
              role: 'assistant',
              model: parsed?.model || 'claude-sonnet-4-6',
              content: [{ type: 'text', text: 'OK' }],
              stop_reason: 'end_turn',
              stop_sequence: null,
              usage: { input_tokens: 12, output_tokens: 4 }
            })
          )
        } else {
          writeClaudeTextSse(res, parsed?.model, 'OK', cfg.resetAtSec, cfg.pct5h / 100)
        }
        return
      }

      const replyText = `Mock Claude reply from account ${account}.`
      logEntry({
        provider: 'claude',
        method: req.method,
        url: urlPath,
        account,
        status: 200,
        limited: false,
        seq,
        lastUser
      })
      if (parsed?.stream === false) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            id: `msg_mock_${Date.now()}`,
            type: 'message',
            role: 'assistant',
            model: parsed?.model || 'claude-sonnet-4-6',
            content: [{ type: 'text', text: replyText }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 12, output_tokens: 8 }
          })
        )
        return
      }
      writeClaudeTextSse(res, parsed?.model, replyText, cfg.resetAtSec, cfg.pct5h / 100)
      return
    }

    // Codex /responses
    if (
      req.method === 'POST' &&
      (urlPath.endsWith('/responses') || urlPath.endsWith('/responses/compact'))
    ) {
      const cfg = getAccountConfig('codex', account, ctrl)
      const lastUser = extractCodexLastUser(parsed)
      const seq = ++reqSeq
      const reqFile = join(reqDir, `req-${String(seq).padStart(4, '0')}-codex-${account}.json`)
      try {
        writeFileSync(reqFile, rawBody)
      } catch {}
      const shouldLimit = cfg.limited && lastUser !== 'Hi'
      logEntry({
        event: 'input',
        seq,
        provider: 'codex',
        account,
        limited: shouldLimit,
        reqFile,
        lastUser
      })

      if (shouldLimit) {
        logEntry({
          provider: 'codex',
          method: req.method,
          url: urlPath,
          account,
          status: 429,
          limited: true,
          seq,
          lastUser
        })
        res.writeHead(429, {
          'content-type': 'application/json',
          'x-codex-primary-used-percent': '100',
          'x-codex-primary-window-minutes': '300',
          'x-codex-primary-reset-at': String(cfg.resetAtSec),
          'x-codex-secondary-used-percent': '8',
          'x-codex-secondary-window-minutes': '10080'
        })
        res.end(
          JSON.stringify({
            error: {
              type: 'usage_limit_reached',
              message: 'The usage limit has been reached',
              plan_type: cfg.planType,
              resets_at: cfg.resetAtSec,
              resets_in_seconds: Math.max(1, cfg.resetAtSec - Math.floor(Date.now() / 1000))
            }
          })
        )
        return
      }

      const replyText = `Mock Codex reply from account ${account}.`
      logEntry({
        provider: 'codex',
        method: req.method,
        url: urlPath,
        account,
        status: 200,
        limited: false,
        seq,
        lastUser
      })
      writeCodexTextSse(res, replyText)
      return
    }

    // Usage endpoints (with optional controllable delay for B7 mid-switch tests!)
    if (req.method === 'GET' && (urlPath.includes('/wham/usage') || urlPath.endsWith('/usage'))) {
      const isClaudeUsage = urlPath.includes('/api/oauth/usage')
      const providerKey = isClaudeUsage ? 'claude' : 'codex'
      const cfg = getAccountConfig(providerKey, account, ctrl)
      const respond = () => {
        if (cfg.signedOut) {
          logEntry({
            provider: providerKey,
            method: req.method,
            url: urlPath,
            account,
            status: 401,
            signedOut: true
          })
          res.writeHead(401, { 'content-type': 'application/json' })
          res.end(
            isClaudeUsage
              ? JSON.stringify({
                  type: 'error',
                  error: { type: 'authentication_error', message: 'Invalid bearer token' }
                })
              : JSON.stringify({
                  detail: 'Provided authentication token is expired. Please try signing in again.'
                })
          )
          return
        }
        logEntry({
          provider: providerKey,
          method: req.method,
          url: urlPath,
          account,
          status: 200,
          limited: cfg.limited,
          pct5h: cfg.pct5h,
          pct7d: cfg.pct7d,
          planType: cfg.planType,
          resetAtSec: cfg.resetAtSec
        })
        if (isClaudeUsage) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              five_hour: {
                utilization: cfg.pct5h,
                resets_at: new Date(cfg.resetAtSec * 1000).toISOString()
              },
              seven_day: {
                utilization: cfg.pct7d,
                resets_at: new Date((cfg.resetAtSec + 86400) * 1000).toISOString()
              }
            })
          )
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            plan_type: cfg.planType,
            rate_limit: {
              allowed: !cfg.limited,
              limit_reached: cfg.limited,
              primary_window: {
                used_percent: cfg.pct5h,
                limit_window_seconds: 18000,
                reset_at: cfg.resetAtSec,
                reset_after_seconds: Math.max(1, cfg.resetAtSec - Math.floor(Date.now() / 1000))
              },
              secondary_window: {
                used_percent: cfg.pct7d,
                limit_window_seconds: 604800,
                reset_at: cfg.resetAtSec + 86400,
                reset_after_seconds: 86400
              }
            }
          })
        )
      }
      if (cfg.usageDelayMs > 0) {
        logEntry({
          event: 'usage_delay_start',
          provider: providerKey,
          account,
          delayMs: cfg.usageDelayMs
        })
        setTimeout(() => {
          logEntry({ event: 'usage_delay_end', provider: providerKey, account })
          respond()
        }, cfg.usageDelayMs)
      } else {
        respond()
      }
      return
    }

    // Codex accounts/check
    if (req.method === 'GET' && /\/accounts\/check\b/.test(urlPath)) {
      const cfg = getAccountConfig('codex', account, ctrl)
      if (cfg.signedOut) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ detail: 'Provided authentication token is expired.' }))
        return
      }
      const acctId =
        req.headers['chatgpt-account-id'] ||
        (account === 'CLI'
          ? 'acct_cli_codex'
          : account === 'C'
            ? 'acct_fake_c'
            : account === 'B'
              ? 'acct_fake_b'
              : 'acct_fake_a')
      const origin = `http://127.0.0.1:${port}`
      const entry = {
        account_id: acctId,
        id: acctId,
        name:
          account === 'A'
            ? 'Acme Codex'
            : account === 'B'
              ? 'Beta Codex'
              : account === 'C'
                ? 'Gamma Codex'
                : 'CLI Codex',
        structure: 'workspace',
        plan_type: cfg.planType,
        is_deactivated: false,
        can_access_with_session: true,
        is_fedramp_compliant_workspace: false,
        workspace_backend_origin: origin
      }
      if (urlPath.endsWith('/wham/accounts/check')) {
        // The shape the Codex program itself reads after a sign-in.
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            accounts: [
              {
                ...entry,
                workspace_backend_origin: 'https://chatgpt.com',
                account_routing_override: 'NO_CONSTRAINT'
              }
            ],
            account_ordering: [acctId]
          })
        )
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          accounts: { [acctId]: { ...entry, account: entry, features: [], entitlement: {} } },
          workspace_backend_origin: origin,
          account_ordering: [acctId]
        })
      )
      return
    }

    logEntry({ provider: 'other', method: req.method, url: urlPath, account, status: 404 })
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not_found', path: urlPath }))
  }
  req.on('end', answer)
})

server.listen(port, '127.0.0.1', () => {
  logEntry({ event: 'listening', port, controlPath })
})
