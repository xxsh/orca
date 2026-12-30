/* oxlint-disable curly -- throwaway check scripts, never merged */
// Prepares an isolated throwaway run directory for PR #87596 Linux QA.
// Seeds invented Claude and Codex accounts pointed ONLY at local stand-ins.
// Never reads any real home or credentials.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'

const positional = []
let preset = 'b-default'
let accountCount = 3
let theme = 'dark'

for (let i = 2; i < process.argv.length; i += 1) {
  const a = process.argv[i]
  if (a === '--preset') preset = String(process.argv[++i] || 'b-default')
  else if (a === '--accounts') accountCount = Number(process.argv[++i] || 3)
  else if (a === '--theme') theme = String(process.argv[++i] || 'dark')
  else positional.push(a)
}

const [runDirArg, portArg, codexBinArg, claudeBinArg, realHomeArg] = positional
if (!runDirArg || !portArg) {
  console.error(
    'Usage: node prepare-run.mjs <runDir> <mockPort> [codexBin] [claudeBin] [realHome] [--preset <p>]'
  )
  process.exit(2)
}

const runDir = resolve(runDirArg)
const mockPort = Number(portArg)
const codexBin = codexBinArg ? resolve(codexBinArg) : 'codex'
const claudeBin = claudeBinArg ? resolve(claudeBinArg) : 'claude'
const realHome = realHomeArg || '/nonexistent'

if (existsSync(join(runDir, 'userData'))) throw new Error(`Refusing to reuse ${runDir}`)

const homeDir = join(runDir, 'home')
const userData = join(runDir, 'userData')
const repoDir = join(runDir, 'repo')
const binDir = join(runDir, 'bin')
const wsDir = join(runDir, 'workspaces')
const tmpDir = join(runDir, 'tmp')

mkdirSync(runDir, { recursive: true })
const realRunDir = realpathSync(runDir)
for (const d of [
  homeDir,
  join(homeDir, '.codex'),
  join(homeDir, '.claude'),
  join(homeDir, '.config'),
  join(homeDir, '.local', 'share'),
  join(homeDir, '.local', 'state'),
  join(homeDir, '.cache'),
  userData,
  repoDir,
  binDir,
  wsDir,
  tmpDir,
  join(runDir, 'requests')
]) {
  if (existsSync(d) && lstatSync(d).isSymbolicLink()) {
    throw new Error(`Refusing to write through symlink: ${d}`)
  }
  mkdirSync(d, { recursive: true })
  const realD = realpathSync(d)
  if (realD !== realRunDir && !realD.startsWith(`${realRunDir}/`)) {
    throw new Error(`Refusing to write outside runDir: ${d} -> ${realD}`)
  }
}

if (codexBin && existsSync(codexBin)) {
  symlinkSync(codexBin, join(binDir, 'codex'))
}

if (claudeBin && existsSync(claudeBin)) {
  const claudeRealDir = join(binDir, '.claude-real')
  mkdirSync(claudeRealDir, { recursive: true })
  const claudeRealLink = join(claudeRealDir, 'claude')
  symlinkSync(claudeBin, claudeRealLink)
  const claudeWrapper = join(binDir, 'claude')
  writeFileSync(
    claudeWrapper,
    `#!/usr/bin/env bash
export ANTHROPIC_BASE_URL="http://127.0.0.1:${mockPort}"
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
export DISABLE_AUTOUPDATER=1
exec -a claude "${claudeRealLink}" "$@"
`
  )
  chmodSync(claudeWrapper, 0o755)
}

// Local TLS cert for sink-proxy usage relay
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '2',
    '-keyout',
    join(tmpDir, 'usage-proxy.key'),
    '-out',
    join(tmpDir, 'usage-proxy.crt'),
    '-subj',
    '/CN=qa-local-relay',
    '-addext',
    'subjectAltName=DNS:api.anthropic.com,DNS:chatgpt.com'
  ],
  { stdio: 'ignore' }
)

// Synthetic git repo
writeFileSync(
  join(repoDir, 'README.md'),
  '# QA Synthetic Repo\n\nThrowaway repository for PR #87596 Linux QA.\n'
)
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir })
execFileSync('git', ['config', 'user.name', 'QA Test User'], { cwd: repoDir })
execFileSync('git', ['config', 'user.email', 'qa-test@example.test'], { cwd: repoDir })
execFileSync('git', ['add', 'README.md'], { cwd: repoDir })
execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoDir })

function makeFakeCodexJwt(email, sub, provId, planType = 'plus') {
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: 'none', typ: 'JWT' }
  const payload = {
    email,
    email_verified: true,
    sub,
    iat: now - 60,
    exp: now + 30 * 86400,
    'https://api.openai.com/auth': {
      chatgpt_account_id: provId,
      chatgpt_plan_type: planType,
      chatgpt_user_id: sub,
      user_id: sub
    },
    'https://api.openai.com/profile': { email, email_verified: true }
  }
  return `${b64u(header)}.${b64u(payload)}.qa_fake_sig`
}

const codexConfigToml = `model = "gpt-5.4"
model_provider = "mock"
chatgpt_base_url = "http://127.0.0.1:${mockPort}/backend-api"
approval_policy = "never"
sandbox_mode = "danger-full-access"

[features]
apps = false

[model_providers.mock]
name = "Mock"
base_url = "http://127.0.0.1:${mockPort}/v1"
env_key = "MOCK_OPENAI_KEY"
wire_api = "responses"
supports_websockets = false
env_http_headers = { "x-qa-codex-home" = "CODEX_HOME" }

[projects.${JSON.stringify(repoDir)}]
trust_level = "trusted"
`
const codexCliConfigToml = preset.startsWith('a2-')
  ? `model = "gpt-5.4"
openai_base_url = "http://127.0.0.1:${mockPort}/v1"
chatgpt_base_url = "http://127.0.0.1:${mockPort}/backend-api"
approval_policy = "never"
sandbox_mode = "danger-full-access"

[features]
apps = false
`
  : codexConfigToml
writeFileSync(join(homeDir, '.codex', 'config.toml'), codexCliConfigToml)

const claudeBaseSettings = {
  skipDangerousModePermissionPrompt: true,
  claudeMdExcludes: [
    `${realHome}/.claude/CLAUDE.md`,
    `${realHome}/.claude/rules/**`,
    `${realHome}/CLAUDE.md`,
    `${realHome}/CLAUDE.local.md`
  ]
}
writeFileSync(
  join(homeDir, '.claude', 'settings.json'),
  JSON.stringify(claudeBaseSettings, null, 2)
)

const nowMs = Date.now()
const effectiveCount = preset === 'a3-one-account' ? 1 : preset.startsWith('a2-') ? 2 : accountCount
const cSignedOut = preset === 'a1'
const bPaused = preset === 'a1'

const codexDefs = [
  {
    id: 'fake-acct-a',
    email: 'alice.codex@example.test',
    provId: 'acct_fake_a',
    label: 'Alice Codex',
    workspaceLabel: 'Acme Codex',
    planType: 'plus'
  },
  {
    id: 'fake-acct-b',
    email: 'bob.codex@example.test',
    provId: 'acct_fake_b',
    label: 'Bob Codex',
    workspaceLabel: 'Beta Codex',
    planType: 'pro'
  },
  {
    id: 'fake-acct-c',
    email: 'carol.codex@example.test',
    provId: 'acct_fake_c',
    label: 'Carol Codex',
    workspaceLabel: 'Gamma Codex',
    planType: 'team'
  }
].slice(0, effectiveCount)

const codexManagedAccounts = codexDefs.map(
  ({ id, email, provId, label, workspaceLabel, planType }, i) => {
    const managedHomePath = join(userData, 'codex-accounts', id, 'home')
    mkdirSync(managedHomePath, { recursive: true })
    writeFileSync(join(managedHomePath, '.orca-managed-home'), `${id}\n`)
    const isSignedOut = cSignedOut && id === 'fake-acct-c'
    const jwt = makeFakeCodexJwt(email, `user_${id}`, provId, planType)
    const auth = {
      auth_mode: 'chatgpt',
      OPENAI_API_KEY: null,
      tokens: {
        id_token: jwt,
        access_token: jwt,
        refresh_token: `fake-refresh-${id}`,
        account_id: provId
      },
      last_refresh: new Date().toISOString()
    }
    writeFileSync(join(managedHomePath, 'auth.json'), JSON.stringify(auth, null, 2), {
      mode: 0o600
    })
    writeFileSync(join(managedHomePath, 'config.toml'), codexConfigToml)
    return {
      id,
      email,
      displayName: label,
      managedHomePath,
      managedHomeRuntime: 'host',
      providerAccountId: provId,
      workspaceAccountId: provId,
      workspaceLabel,
      chatgptUser: { id: `user_${id}` },
      createdAt: nowMs - 120_000 + i,
      updatedAt: nowMs - 120_000 + i,
      lastAuthenticatedAt: nowMs - (isSignedOut ? 86400_000 : 120_000) + i
    }
  }
)

const claudeDefs = [
  {
    tag: 'a',
    id: 'qa-claude-a',
    email: 'alice.claude@example.test',
    label: 'Alice Claude',
    org: 'Acme Claude',
    sub: 'max',
    tier: 'default_claude_max_20x'
  },
  {
    tag: 'b',
    id: 'qa-claude-b',
    email: 'bob.claude@example.test',
    label: 'Bob Claude',
    org: 'Beta Studio',
    sub: 'pro',
    tier: 'default_claude_pro'
  },
  {
    tag: 'c',
    id: 'qa-claude-c',
    email: 'carol.claude@example.test',
    label: 'Carol Claude',
    org: 'Gamma Corp',
    sub: 'team',
    tier: 'default_claude_team'
  }
].slice(0, effectiveCount)

const claudeManagedAccounts = claudeDefs.map(({ tag, id, email, label, org, sub, tier }, i) => {
  const profileHome = join(userData, 'claude-profiles', id, 'home')
  mkdirSync(profileHome, { recursive: true, mode: 0o700 })
  const hexTag = Buffer.from(`qa-${tag}`).toString('hex').padStart(12, '0').slice(-12)
  const accountUuid = `00000000-0000-4000-8000-${hexTag}`
  const orgUuid = `00000000-0000-4000-9000-${hexTag}`
  const isSignedOut = cSignedOut && id === 'qa-claude-c'
  if (!isSignedOut) {
    writeFileSync(
      join(profileHome, '.credentials.json'),
      JSON.stringify(
        {
          claudeAiOauth: {
            accessToken: `sk-ant-oat01-qa-fake-oauth-${tag}`,
            refreshToken: `sk-ant-ort01-qa-fake-refresh-${tag}`,
            expiresAt: Date.now() + 30 * 24 * 3600 * 1000,
            scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code'],
            subscriptionType: sub,
            rateLimitTier: tier
          }
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
  }
  writeFileSync(
    join(profileHome, '.claude.json'),
    JSON.stringify(
      {
        oauthAccount: {
          accountUuid,
          emailAddress: email,
          organizationUuid: orgUuid,
          organizationName: org,
          organizationRole: 'admin',
          billingType: 'stripe_subscription',
          displayName: label
        },
        hasCompletedOnboarding: true,
        bypassPermissionsModeAccepted: true,
        projects: {
          [repoDir]: {
            allowedTools: [],
            hasTrustDialogAccepted: true,
            hasCompletedProjectOnboarding: true
          }
        }
      },
      null,
      2
    )
  )
  writeFileSync(join(profileHome, 'settings.json'), JSON.stringify(claudeBaseSettings, null, 2))
  return {
    id,
    email,
    displayName: label,
    managedAuthPath: '',
    managedAuthRuntime: 'host',
    authMethod: 'subscription-oauth',
    organizationUuid: orgUuid,
    organizationName: org,
    createdAt: nowMs - 120_000 + i,
    updatedAt: nowMs - 120_000 + i,
    lastAuthenticatedAt: nowMs - (isSignedOut ? 86400_000 : 120_000) + i
  }
})

// CLI login seeding for A2 presets
const cliClaudeBase = {
  hasCompletedOnboarding: true,
  bypassPermissionsModeAccepted: true,
  projects: {
    [repoDir]: {
      allowedTools: [],
      hasTrustDialogAccepted: true,
      hasCompletedProjectOnboarding: true
    }
  }
}

if (preset === 'a2-unsaved') {
  // Distinct CLI login NOT saved in Orca -> "Add to Orca" MUST appear!
  const cliCodexJwt = makeFakeCodexJwt(
    'cli.codex@example.test',
    'user_cli_codex',
    'acct_cli_codex',
    'plus'
  )
  writeFileSync(
    join(homeDir, '.codex', 'auth.json'),
    JSON.stringify(
      {
        auth_mode: 'chatgpt',
        OPENAI_API_KEY: null,
        tokens: {
          id_token: cliCodexJwt,
          access_token: cliCodexJwt,
          refresh_token: 'fake-refresh-cli-login',
          account_id: 'acct_cli_codex'
        },
        last_refresh: new Date().toISOString()
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  const hexCli = Buffer.from('qa-cli').toString('hex').padStart(12, '0').slice(-12)
  writeFileSync(
    join(homeDir, '.claude', '.credentials.json'),
    JSON.stringify(
      {
        claudeAiOauth: {
          accessToken: 'sk-ant-oat01-qa-fake-oauth-cli-login',
          refreshToken: 'sk-ant-ort01-qa-fake-refresh-cli-login',
          expiresAt: Date.now() + 30 * 24 * 3600 * 1000,
          scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code'],
          subscriptionType: 'pro',
          rateLimitTier: 'default_claude_pro'
        }
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  const claudeCliJson = JSON.stringify(
    {
      ...cliClaudeBase,
      oauthAccount: {
        accountUuid: `00000000-0000-4000-8000-${hexCli}`,
        emailAddress: 'cli.claude@example.test',
        organizationUuid: `00000000-0000-4000-9000-${hexCli}`,
        organizationName: 'CLI Local Org',
        organizationRole: 'admin',
        billingType: 'stripe_subscription',
        displayName: 'CLI Claude'
      }
    },
    null,
    2
  )
  writeFileSync(join(homeDir, '.claude.json'), claudeCliJson)
  writeFileSync(join(homeDir, '.claude', '.claude.json'), claudeCliJson)
} else if (preset === 'a2-saved') {
  // CLI login matches saved Account A (same email + workspace/org) -> "Add to Orca" MUST be hidden!
  const sameCodexJwt = makeFakeCodexJwt(
    'alice.codex@example.test',
    'user_fake-acct-a',
    'acct_fake_a',
    'plus'
  )
  writeFileSync(
    join(homeDir, '.codex', 'auth.json'),
    JSON.stringify(
      {
        auth_mode: 'chatgpt',
        OPENAI_API_KEY: null,
        tokens: {
          id_token: sameCodexJwt,
          access_token: sameCodexJwt,
          refresh_token: 'fake-refresh-fake-acct-a',
          account_id: 'acct_fake_a'
        },
        last_refresh: new Date().toISOString()
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  const hexA = Buffer.from('qa-a').toString('hex').padStart(12, '0').slice(-12)
  writeFileSync(
    join(homeDir, '.claude', '.credentials.json'),
    JSON.stringify(
      {
        claudeAiOauth: {
          accessToken: 'sk-ant-oat01-qa-fake-oauth-a',
          refreshToken: 'sk-ant-ort01-qa-fake-refresh-a',
          expiresAt: Date.now() + 30 * 24 * 3600 * 1000,
          scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code'],
          subscriptionType: 'max',
          rateLimitTier: 'default_claude_max_20x'
        }
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  const claudeSavedJson = JSON.stringify(
    {
      ...cliClaudeBase,
      oauthAccount: {
        accountUuid: `00000000-0000-4000-8000-${hexA}`,
        emailAddress: 'alice.claude@example.test',
        organizationUuid: `00000000-0000-4000-9000-${hexA}`,
        organizationName: 'Acme Claude',
        organizationRole: 'admin',
        billingType: 'stripe_subscription',
        displayName: 'Alice Claude'
      }
    },
    null,
    2
  )
  writeFileSync(join(homeDir, '.claude.json'), claudeSavedJson)
  writeFileSync(join(homeDir, '.claude', '.claude.json'), claudeSavedJson)
} else if (preset === 'a2-no-creds') {
  // Claude CLI login has oauthAccount in .claude.json, but NO .credentials.json -> hover AND 'Add to Orca' must BOTH disappear!
  const hexNo = Buffer.from('qa-noc').toString('hex').padStart(12, '0').slice(-12)
  const claudeNoCredsJson = JSON.stringify(
    {
      ...cliClaudeBase,
      oauthAccount: {
        accountUuid: `00000000-0000-4000-8000-${hexNo}`,
        emailAddress: 'nocreds.claude@example.test',
        organizationUuid: `00000000-0000-4000-9000-${hexNo}`,
        organizationName: 'NoCreds Org',
        organizationRole: 'admin',
        billingType: 'stripe_subscription',
        displayName: 'NoCreds Claude'
      }
    },
    null,
    2
  )
  writeFileSync(join(homeDir, '.claude.json'), claudeNoCredsJson)
  writeFileSync(join(homeDir, '.claude', '.claude.json'), claudeNoCredsJson)
} else {
  // No CLI login signed in (default / a2-signed-out / a1 / b-default)
  const claudeEmptyJson = JSON.stringify(cliClaudeBase, null, 2)
  writeFileSync(join(homeDir, '.claude.json'), claudeEmptyJson)
  writeFileSync(join(homeDir, '.claude', '.claude.json'), claudeEmptyJson)
}

// Initial stand-in server usage control
const initialControl = {
  claude: {
    accounts: {
      A: { pct5h: 18, pct7d: 42 },
      B: { pct5h: 63, pct7d: 14 },
      C: cSignedOut ? { signedOut: true } : { pct5h: 7, pct7d: 9 },
      CLI: { pct5h: 27, pct7d: 11 }
    }
  },
  codex: {
    accounts: {
      A: { pct5h: 22, pct7d: 35, planType: 'plus' },
      B: { pct5h: 71, pct7d: 19, planType: 'pro' },
      C: cSignedOut
        ? { signedOut: true, planType: 'team' }
        : { pct5h: 9, pct7d: 6, planType: 'team' },
      CLI: { pct5h: 31, pct7d: 15, planType: 'plus' }
    }
  }
}
writeFileSync(join(runDir, 'control.json'), JSON.stringify(initialControl, null, 2))

const settings = {
  workspaceDir: wsDir,
  theme,
  agentStatusHooksEnabled: true,
  claudeOAuthUsageEnabled: true,
  codexShareHistoryAcrossAccounts: true,
  automaticAccountSwitching: true,
  nativeChatAutoContinueAfterUsageLimit: true,
  nativeChatAutoContinueAfterUsageLimitDefaultedOn: true,
  nativeChatInheritShellEnvironment: false,
  agentDefaultSurface: 'chat',
  nativeChatProviders: { claude: true, codex: true, antigravity: false },
  botsEnabled: true,
  telemetry: {
    optedIn: false,
    installId: '00000000-0000-4000-8000-000000000000',
    existedBeforeTelemetryRelease: false
  },
  ...(bPaused ? { pausedAccounts: { claude: ['qa-claude-b'], codex: ['fake-acct-b'] } } : {}),
  automaticAccountSwitchFloors: {
    codex: nowMs - 60_000,
    claude: nowMs - 60_000,
    antigravity: nowMs - 60_000
  },
  codexManagedAccounts,
  activeCodexManagedAccountId: codexManagedAccounts[0]?.id ?? null,
  activeCodexManagedAccountIdsByRuntime: { host: codexManagedAccounts[0]?.id ?? null, wsl: {} },
  claudeManagedAccounts,
  activeClaudeManagedAccountId: claudeManagedAccounts[0]?.id ?? null,
  activeClaudeManagedAccountIdsByRuntime: { host: claudeManagedAccounts[0]?.id ?? null, wsl: {} },
  providerAccountOrder: {
    codex: codexManagedAccounts.map((a) => a.id),
    claude: claudeManagedAccounts.map((a) => a.id)
  }
}

const orcaData = {
  settings,
  onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 },
  ui: {
    contextualToursAutoEligible: false,
    usagePercentageDisplayChangeNoticeDismissed: true
  }
}

writeFileSync(join(userData, 'orca-data.json'), JSON.stringify(orcaData, null, 2))
writeFileSync(join(userData, 'settings.json'), JSON.stringify(settings, null, 2))

console.log(
  JSON.stringify({ runDir, preset, effectiveCount, cSignedOut, bPaused, mockPort }, null, 2)
)
