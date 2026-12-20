import { spawn } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'

const isWin = process.platform === 'win32'
const taskkillPath = isWin
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
  : 'taskkill'

const COLORS = {
  api: '\x1b[34m',
  web: '\x1b[35m',
  red: '\x1b[31m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  reset: '\x1b[0m',
}

const children = []
let shuttingDown = false

function pipeWithPrefix(stream, name, color) {
  let buffer = ''
  const prefix = `${color}[${name}]${COLORS.reset} `
  stream.on('data', (chunk) => {
    buffer += chunk.toString()
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      process.stdout.write(`${prefix}${line}\n`)
    }
  })
  stream.on('end', () => {
    if (buffer.length > 0) {
      process.stdout.write(`${prefix}${buffer}\n`)
    }
  })
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return
  if (isWin) {
    const killer = spawn(taskkillPath, ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    killer.on('error', () => {
      try {
        child.kill()
      } catch {
        // ignore
      }
    })
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      // ignore
    }
  }
}

function stopAll(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of children) {
    killTree(child)
  }
  setTimeout(() => process.exit(exitCode), 300)
}

function start(name, script, color) {
  const child = spawn(`npm run ${script}`, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
    env: { ...process.env, FORCE_COLOR: '1' },
  })
  children.push(child)
  pipeWithPrefix(child.stdout, name, color)
  pipeWithPrefix(child.stderr, name, color)

  child.on('exit', (code) => {
    if (!shuttingDown) {
      process.stderr.write(
        `${COLORS.red}[${name}]${COLORS.reset} exited with code ${code ?? 'unknown'} — stopping the other server\n`,
      )
      stopAll(code ?? 1)
    }
  })
  return child
}

console.log(
  `\n  ${COLORS.bold}web${COLORS.reset}  http://localhost:5173   ${COLORS.dim}← open this one${COLORS.reset}`,
)
console.log(
  `  ${COLORS.bold}api${COLORS.reset}  http://localhost:3001   ${COLORS.dim}swagger at /api/docs${COLORS.reset}\n`,
)

start('api', 'dev:api', COLORS.api)
start('web', 'dev:web', COLORS.web)

process.on('SIGINT', () => {
  console.log(`\n${COLORS.dim}stopping api & web...${COLORS.reset}`)
  stopAll(0)
})
process.on('SIGTERM', () => stopAll(0))
