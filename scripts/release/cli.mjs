import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { buildRelease, verifyRelease } from './build/build.mjs'
import { attempt, GitCommandError, readJson, ReleaseError, requireRelease } from './common/io.mjs'
import { orderedTargets, validatePlan, marketScope, plannedMarkets } from './common/schema.mjs'
import { reconcileRelease } from './reconcile.mjs'
import { remoteReservation } from './version/git.mjs'
import { officialRemote, resolveCandidate, verifyVersionPlan, versionStatus, writeDraft } from './version/version.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const string = { type: 'string' }
const flag = { type: 'boolean' }
const repeated = { type: 'string', multiple: true }
const common = { help: { ...flag, short: 'h' }, json: flag }
const identity = { publisher: string, offline: string, market: string }
const resolver = { ...identity, channel: string, change: string, cycle: string, base: string, major: string, approve: flag }
const commands = {
    doctor: identity,
    prepare: { ...resolver, commit: string, out: string, analysis: string, target: repeated, 'maintenance-ref': string, build: flag },
    'version status': identity,
    'version resolve': resolver,
    'version plan': { ...resolver, commit: string, out: string, analysis: string, target: repeated, 'maintenance-ref': string },
    'version verify': { ...identity, plan: string, 'maintenance-ref': string },
    build: { plan: string, target: repeated, out: string, 'allow-unreserved': flag, 'vscode-executable': string },
    verify: { plan: string, artifacts: string, 'smoke-out': string, 'vscode-executable': string },
    reconcile: { plan: string, artifacts: string, market: string, target: repeated },
}

const help = {
    doctor: 'Read-only checks for toolchain and market history; does not authenticate to Marketplace.',
    prepare: 'Create scoped local draft in --out; --build optionally builds unreserved artifacts.',
    'version status': 'Read Git and both stores. --offline points to a mock history JSON.',
    'version resolve': 'Allocate a candidate for --channel stable|preview. Cycles: initial, continue, next, promote, hotfix, major.',
    'version plan': 'Write an immutable .draft.json for --commit and --out. Hotfixes need a dedicated full --maintenance-ref.',
    'version verify': 'Validate identity, source, reservation (when present) and conflicts.',
    build: 'Build the frozen source. Drafts need --allow-unreserved. Repeat --target to select a subset.',
    verify: 'Verify all artifact bytes. --smoke-out exercises this host; --vscode-executable enables install/activation.',
,
    reconcile: 'Compare each market and target using public metadata and original VSIX hashes.',
}

function argumentsFor(argv) {
    const positionals = argv[0] === 'version' ? 2 : 1
    const command = argv.slice(0, positionals).join(' ')
    if (!argv.length || argv[0] === '--help' || argv[0] === '-h') return { command: 'help' }
    requireRelease(Object.hasOwn(commands, command), 'Unknown release command. Use --help')
    let values
    try {
        values = parseArgs({ args: argv.slice(positionals), options: { ...commands[command], ...common }, strict: true }).values
    } catch {
        throw new ReleaseError(2, 'Unknown option or missing option value. Use --help')
    }
    const options = Object.fromEntries(Object.entries(values).map(([key, value]) =>
        [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]))
    if (options.target) options.target = orderedTargets(options.target)
    if (options.market) marketScope(options.market)
    return { command, options }
}

async function execute(command, options) {
    if (command === 'help') return { commands: Object.keys(commands), usage: 'node scripts/release/cli.mjs <command> --help' }
    if (options.help) return { command, description: help[command], options: Object.entries({ ...commands[command], ...common })
        .map(([key, spec]) => '--' + key + (spec.type === 'string' ? ' <value>' : '') + (spec.multiple ? ' (repeatable)' : '')) }

    if (command === 'prepare') requireRelease(options.market, 'Explicit --market is required')
    if (command === 'doctor') {
        const gh = await attempt('gh', ['--version'])
        const vsce = await attempt(process.execPath, [join(root, 'node_modules', '@vscode/vsce/vsce'), 'package', '--help'])
        const state = await versionStatus(root, options)
        return { node: process.version, gh: gh.pass ? 'available' : 'missing', packagingCli: vsce.pass ? 'available' : 'missing',
            state, code: state.configurationMissing || !gh.pass || !vsce.pass ? 2 : state.complete ? 0 : 3 }
    }
    if (['version status', 'version resolve', 'version plan', 'prepare'].includes(command)) {
        const status = await versionStatus(root, options)
        if (command === 'version status') return { ...status, code: status.configurationMissing ? 2 : status.complete ? 0 : 3 }
        const candidate = resolveCandidate(status, options)
        if (command === 'version resolve') return { ...candidate, code: candidate.status === 'recoveryRequired' ? 4 : 0 }
        if (command === 'prepare') {
            requireRelease(options.out, 'Prepare requires --out directory')
            const draft = writeDraft(root, status, candidate, { ...options, out: join(options.out, 'release-plan.draft.json') })
            if (!options.build) return draft
            return { draft, build: await buildRelease(root, draft.plan, draft.file, { ...options, allowUnreserved: true }) }
        }
        return writeDraft(root, status, candidate, options)
    }

    requireRelease(options.plan, '--plan is required')
    const plan = validatePlan(readJson(options.plan))
    if (command === 'version verify') {
        const source = verifyVersionPlan(root, plan, options)
        const scope = plannedMarkets(plan)
        if (options.market !== undefined) requireRelease(marketScope(options.market).join() === scope.join(), 'Verification market differs from Plan', 4)
        const status = await versionStatus(root, { ...options, market: scope.length === 2 ? 'all' : scope[0] })
        const reservation = !plan.status && !options.offline ? remoteReservation(officialRemote(plan), plan) : null
        const release = status.releases.find(item => item.version === plan.version)
        const verified = status.complete && !status.offlineMock && (plan.status ? !release : Boolean(reservation) && release?.status !== 'conflict')
        return { ...source, verified, offlineMock: status.offlineMock, marketStatus: release?.status ?? (status.complete ? 'available' : 'unknown'),
            reservation, code: verified || status.offlineMock ? 0 : status.configurationMissing ? 2 : status.complete ? 4 : 3 }
    }
    if (command === 'build') return buildRelease(root, plan, options.plan, options)

    requireRelease(options.artifacts, '--artifacts is required')
    const manifest = readJson(options.artifacts)
    if (command === 'verify') return verifyRelease(root, plan, manifest, options.artifacts, options)
    return reconcileRelease(plan, manifest, options.artifacts, options)
}

try {
    const { command, options } = argumentsFor(process.argv.slice(2))
    const { code = 0, ...output } = await execute(command, options)
    console.log(JSON.stringify(output, null, options?.json ? 0 : 2))
    process.exitCode = code
} catch (error) {
    const code = error instanceof ReleaseError ? error.code : 5
    const output = { error: error instanceof ReleaseError ? error.message : 'Local release operation failed', code }
    if (error instanceof GitCommandError) output.git = error.git
    console.log(JSON.stringify(output))
    process.exitCode = code
}
