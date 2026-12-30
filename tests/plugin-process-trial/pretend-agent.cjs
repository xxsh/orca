// Answers like the command line of an agent, without a model and without a login. The last line
// "do <what>" of a message says what it does.
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { isAbsolute, join } = require('node:path')

const args = process.argv.slice(2)
if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write('2.1.280 (Claude Code)\n')
  process.exit(0)
}
const valueOf = (name) =>
  args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ??
  (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const session_id = valueOf('--session-id') ?? valueOf('--resume') ?? randomUUID()
const write = (frame) =>
  process.stdout.write(`${JSON.stringify({ uuid: randomUUID(), session_id, ...frame })}\n`)
const asked = new Map()
let isStopped = () => undefined

function answer(text) {
  const content = [{ type: 'text', text }]
  const message = { id: randomUUID(), role: 'assistant', model: 'pretend', content }
  write({ type: 'assistant', parent_tool_use_id: null, message })
  const end = { subtype: 'success', is_error: false, terminal_reason: 'completed', result: text }
  write({ type: 'result', ...end })
}

/** True once a person allowed it. */
function mayRun(command) {
  const request_id = randomUUID()
  const tool_use_id = `toolu_${randomUUID().replaceAll('-', '')}`
  const input = { command, description: command }
  const content = [{ type: 'tool_use', id: tool_use_id, name: 'Bash', input }]
  const message = { id: randomUUID(), role: 'assistant', model: 'pretend', content }
  write({ type: 'assistant', parent_tool_use_id: null, message })
  const request = { subtype: 'can_use_tool', tool_name: 'Bash', input, tool_use_id }
  write({ type: 'control_request', request_id, request })
  return new Promise((resolve) =>
    asked.set(request_id, (said) => {
      const isAllowed = said?.behavior === 'allow'
      const result = { type: 'tool_result', tool_use_id, content: 'done', is_error: !isAllowed }
      write({
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: [result] }
      })
      resolve(isAllowed)
    })
  )
}

async function run(text) {
  const [what, ...rest] = (text.match(/^do (.+)$/gm) ?? ['do say ready']).at(-1).slice(3).split(' ')
  const more = rest.join(' ').trim()
  if (what === 'say') {
    return more
  }
  if (what === 'read') {
    // Each start of a line or word that a path to the note could have: there are blanks in it.
    const ends = text
      .split('.txt')
      .slice(0, -1)
      .map((part) => `${part.split('\n').at(-1)}.txt`)
    const path = ends
      .flatMap((line) => [...line].map((_letter, at) => line.slice(at)))
      .find((it) => isAbsolute(it) && fs.existsSync(it))
    return path ? fs.readFileSync(path, 'utf8') : `no file in: ${text}`
  }
  if (what === 'touch') {
    if (!(await mayRun(`touch ${more}`))) {
      return 'refused'
    }
    fs.writeFileSync(more, 'x')
    return 'allowed'
  }
  if (what === 'send') {
    // As a tool of the agent would: through a shell. Only the developer build on Windows has a .cmd
    // here, which cmd reads in an older code page; the installed app has a program.
    const cli =
      process.platform === 'win32'
        ? `"${process.execPath}" "${join(__dirname, '..', '..', 'out', 'cli', 'index.js')}"`
        : `"${process.env.ORCA_CLI_COMMAND ?? 'orca'}"`
    execFileSync(`${cli} bot reply --file "${more}"`, { shell: true, encoding: 'utf8' })
    return 'sent'
  }
  // Goes on until somebody stops it.
  await new Promise((resolve) => (isStopped = resolve))
  return null
}

async function turn(frame) {
  write({ ...frame, isReplay: true })
  const { content } = frame.message
  const text =
    typeof content === 'string' ? content : content.map((part) => part.text ?? '').join('\n')
  let said
  try {
    said = await run(text)
  } catch (error) {
    said = `failed: ${error.stderr || error.message}`
  }
  if (said !== null) {
    setTimeout(() => answer(said), 300)
  }
}

let rest = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  const lines = `${rest}${chunk.toString()}`.split('\n')
  rest = lines.pop()
  for (const frame of lines.filter((line) => line.trim()).map((line) => JSON.parse(line))) {
    if (frame.type === 'user') {
      void turn(frame)
    } else if (frame.type === 'control_response') {
      const { request_id, response } = frame.response
      asked.get(request_id)?.(response)
    } else if (frame.type === 'control_request') {
      const { subtype } = frame.request
      const isFirst = subtype === 'initialize'
      const models = [{ value: 'default', displayName: 'Default', description: '' }]
      const styles = { output_style: 'default', available_output_styles: ['default'] }
      const response = isFirst ? { commands: [], models, account: {}, ...styles } : {}
      const { request_id } = frame
      write({ type: 'control_response', response: { subtype: 'success', request_id, response } })
      if (isFirst) {
        const about = { model: 'pretend', cwd: process.cwd(), tools: [], mcp_servers: [] }
        const more = { permissionMode: 'default', slash_commands: [], apiKeySource: 'none' }
        write({ type: 'system', subtype: 'init', ...about, ...more, output_style: 'default' })
      }
      if (subtype === 'interrupt') {
        isStopped()
        write({ type: 'result', subtype: 'error_during_execution', is_error: true })
      }
    }
  }
})
process.stdin.on('end', () => process.exit(0))
