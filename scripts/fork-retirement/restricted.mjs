import { lookup } from 'node:dns/promises'
import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { remote, requireEvidence } from './audit.mjs'

const sandbox = '/usr/bin/sandbox-exec'
const profile = '(version 1) (allow default) (deny network-outbound) (allow network-outbound (remote ip "localhost:*"))'
const fork = remote('openscad')

export async function startPolicy({ scratch, root, env, report, command }) {
    const key = join(scratch, 'key.pem')
    const cert = join(scratch, 'cert.pem')
    const certs = join(scratch, 'ca.pem')
    const logfile = join(report, 'logs/network-proxy.jsonl')
    const home = join(scratch, 'home')
    mkdirSync(home, { mode: 0o700 })
    const userNpm = join(home, 'user.npmrc')
    const globalNpm = join(home, 'global.npmrc')
    writeFileSync(userNpm, '', { flag: 'wx', mode: 0o600 })
    writeFileSync(globalNpm, '', { flag: 'wx', mode: 0o600 })
    command('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=github.com',
        '-addext', 'subjectAltName=DNS:github.com', '-keyout', key, '-out', cert], { name: 'proxy-certificate' })
    writeFileSync(certs, Buffer.concat([readFileSync('/etc/ssl/cert.pem'), readFileSync(cert)]))
    const fd = openSync(logfile, 'wx', 0o600)
    const child = spawn('python3', [join(root, 'scripts/fork-retirement/network.py'), cert, key],
        { env, stdio: ['ignore', fd, fd] })
    child.on('error', () => {})
    closeSync(fd)

    function events() {
        return readFileSync(logfile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    }

    try {
        let port
        for (let tries = 0; tries < 100 && !port && child.exitCode === null; tries++) {
            const line = readFileSync(logfile, 'utf8').split('\n')[0]
            if (line.endsWith('}')) port = JSON.parse(line).port
            if (!port) await setTimeout(50)
        }
        requireEvidence(Number.isInteger(port), 'Restricted network proxy failed to start')
        const proxy = `http://127.0.0.1:${port}`
        const restrictedEnv = {
            ...env, HOME: home, XDG_CONFIG_HOME: home, CARGO_HOME: join(home, '.cargo'),
            RUSTUP_HOME: join(process.env.HOME ?? home, '.rustup'), TMPDIR: scratch,
            https_proxy: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, HTTP_PROXY: proxy,
            no_proxy: 'localhost,127.0.0.1,::1', NO_PROXY: 'localhost,127.0.0.1,::1',
            GIT_ALLOW_PROTOCOL: 'https:file', GIT_SSL_CAINFO: certs, GIT_TRACE2_EVENT: join(report, 'logs/git-trace.jsonl'),
            NODE_EXTRA_CA_CERTS: certs, SSL_CERT_FILE: certs, CARGO_HTTP_CAINFO: certs,
            npm_config_cafile: certs, npm_config_userconfig: userNpm, npm_config_globalconfig: globalNpm,
            npm_config_cache: join(home, '.npm'), npm_config_fetch_retries: '1', npm_config_fetch_timeout: '60000',
        }
        const run = (program, args, options) => command(sandbox, ['-p', profile, program, ...args],
            { ...options, env: restrictedEnv })
        let index = 0
        for (const url of [fork, 'https://github.com/PeterIsDev42/OpenSCAD', 'https://github.com/peterisdev42/%6fpenscad.git',
            'https://api.github.com/repos/peterisdev42/openscad', 'https://raw.githubusercontent.com/peterisdev42/openscad/master/COPYING',
            'https://codeload.github.com/peterisdev42/openscad/tar.gz/HEAD']) {
            const before = events().length
            const result = run('/usr/bin/curl', ['--fail', '--silent', '--show-error', '--max-time', '10', url],
                { name: `proxy-denial-${++index}`, allowed: [0, 22, 56] })
            requireEvidence(result.status !== 0 && events().slice(before).some(item =>
                ['fork-denied', 'connect-denied'].includes(item.event)), 'Fork network denial did not produce audit evidence')
        }
        for (const url of ['git@github.com:peterisdev42/openscad.git', 'ssh://git@github.com/peterisdev42/openscad.git',
            'git://github.com/peterisdev42/openscad.git']) {
            const result = run('git', ['ls-remote', url], { name: `proxy-denial-${++index}`, allowed: [0, 128] })
            requireEvidence(result.status !== 0 && /transport '(ssh|git)' not allowed/.test(result.stderr),
                'Fork transport denial did not happen before a connection')
        }
        const { address } = await lookup('github.com', { family: 4 })
        const direct = run('/usr/bin/curl', ['--noproxy', '*', '--resolve', `github.com:443:${address}`,
            '--fail', '--silent', '--show-error',
            '--max-time', '8', 'https://github.com/openscad/openscad.git/info/refs?service=git-upload-pack'],
        { name: 'direct-egress-denial', allowed: [0, 7, 28, 35, 56] })
        requireEvidence(direct.status !== 0 && events().some(item => item.event === 'fork-denied'),
            'Direct egress control could not be verified')
        for (const url of ['https://github.com/openscad/openscad.git', remote('openscad-LSP'), remote('vscode-openscad-preview')]) {
            run('git', ['ls-remote', url, 'HEAD'], { name: `proxy-allowed-${++index}` })
        }
        const negatives = events()
        return { run, events, negatives, stop: () => child.kill() }
    } catch (error) {
        child.kill()
        throw error
    }
}

// Electron cannot initialize its own Seatbelt profile inside sandbox-exec.
export function restrictedVSCode(scratch, executable) {
    const contents = join(scratch, 'code', 'Contents')
    const macos = join(contents, 'MacOS')
    mkdirSync(macos, { recursive: true, mode: 0o700 })
    symlinkSync(resolve(dirname(executable), '../Resources'), join(contents, 'Resources'), 'dir')
    const launcher = join(macos, 'Code')
    writeFileSync(launcher, `#!/usr/bin/env node
const { spawnSync } = require('node:child_process')
const { closeSync, openSync, readFileSync, unlinkSync } = require('node:fs')
const { join } = require('node:path')
const logPath = join(__dirname, 'vscode-' + process.pid + '.log')
const fd = openSync(logPath, 'wx', 0o600)
const args = process.env.ELECTRON_RUN_AS_NODE === '1' ? [] : ['--no-sandbox', '--disable-gpu']
const child = spawnSync(${JSON.stringify(executable)}, [...args, ...process.argv.slice(2)], {
    stdio: ['ignore', fd, fd], timeout: 105000, killSignal: 'SIGKILL',
})
closeSync(fd)
process.stderr.write(readFileSync(logPath))
unlinkSync(logPath)
if (child.error) console.error(child.error.code)
process.exitCode = child.status ?? 1
`, { flag: 'wx', mode: 0o700 })
    return launcher
}
