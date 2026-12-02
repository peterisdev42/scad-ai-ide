import { spawnSync } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { arch, platform, release } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
    baseline, builder, compareRefs, copyingBlob, copyingCommit, copyingHash, fileHash, historical, ide, lsp, lspPath,
    official, openscadPath, owner, readRefs, remote, requireEvidence, retainedPlans, scanReferences, sha256, treeLinks,
    verifyPriorArchive,
} from './fork-retirement/audit.mjs'
import { restrictedVSCode, startPolicy } from './fork-retirement/restricted.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const status = Object.fromEntries(Array.from({ length: 24 }, (_, index) =>
    [`T${String(index + 1).padStart(2, '0')}`, { status: 'BLOCKED', reason: 'Check has not run', evidence: [] }]))
const answer = {
    schemaVersion: 1, specId: 'SCAD-FORK-RETIREMENT-001', time: new Date().toISOString(),
    status: 'FORK_RETIREMENT_BLOCKED', technicalStatus: 'BLOCKED', candidate: null,
    host: { os: platform(), architecture: arch(), release: release(), tools: {} },
    repositories: [], tests: status, blockers: [],
    limitations: [
        'Only the macOS native release target is exercised in this run.',
        'VS Code host smoke uses --no-sandbox inside the macOS outbound-network sandbox to avoid nested Electron Seatbelt initialization.',
        'Repository inventory covers GitHub-visible data and the supplied local checkouts and retained release records.',
        'GitHub platform identities and externally held references require owner confirmation.',
    ],
    backup: null,
    forkNetworkAttemptsDuringBuild: null, deletionPerformed: false,
}
const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: 'C', CI: 'true',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_COUNT: '0',
    GIT_LFS_SKIP_SMUDGE: '1', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1',
    PYTHONDONTWRITEBYTECODE: '1', CARGO_NET_RETRY: '1',
}
let report
let sequence = 0
let code = 2
let scratch
let policy
const logs = []
const string = { type: 'string' }
const options = Object.fromEntries(['workspace', 'backup-dir', 'existing-backup', 'prior-evidence-dir', 'report-dir', 'vscode-executable',
    'retained-plans-dir', 'owner-confirmation', 'audit-mirrors-dir'].map(key => [key, string]))

function json(name, value) {
    writeFileSync(join(report, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    return name
}

function command(program, args, { cwd = root, env: commandEnv = env, name, allowed = [0], timeout = 90_000,
    binary = false, quiet = false } = {}) {
    const result = spawnSync(program, args, {
        cwd, env: commandEnv, timeout, killSignal: 'SIGKILL', maxBuffer: 96 * 1024 * 1024,
        encoding: binary ? null : 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    })
    let log
    if (!quiet || result.error || !allowed.includes(result.status)) {
        log = `logs/${String(++sequence).padStart(4, '0')}-${name ?? 'command'}.log`
        const fd = openSync(join(report, log), 'wx', 0o600)
        try {
            writeFileSync(fd, JSON.stringify({ program, args, cwd, exit: result.status,
                error: result.error?.code ?? null, signal: result.signal }) + '\n')
            if (!binary && !quiet) writeFileSync(fd, result.stdout ?? '')
            writeFileSync(fd, result.stderr ?? '')
        } finally {
            closeSync(fd)
        }
        logs.push(log)
    }
    requireEvidence(!result.error && allowed.includes(result.status),
        `${name ?? program} failed (${result.error?.code ?? result.status ?? result.signal}). See ${log}`)
    return result
}

const git = (cwd, args, allowed) => command('git', args, { cwd, allowed, quiet: true }).stdout
const gc = (cwd, args) => git(cwd, args).trim()
const blob = (cwd, object) => command('git', ['show', object], { cwd, binary: true, quiet: true }).stdout
const parseFile = path => JSON.parse(readFileSync(path, 'utf8'))

function result(ids, value, reason, evidence) {
    for (const id of ids.split(' ')) status[id] = { status: value, reason, evidence: [...new Set(evidence)] }
}

async function check(ids, title, work, failure = 'FAIL') {
    const start = logs.length
    try {
        const evidence = await work()
        result(ids, 'PASS', title, [...logs.slice(start), ...(evidence ?? [])])
    } catch (error) {
        result(ids, failure, error.message, logs.slice(start))
        console.error(`${ids} ${error.message}`)
    }
}

function outsideRepository(location) {
    let path = resolve(location)
    const parts = []
    while (!existsSync(path)) {
        parts.unshift(path.slice(dirname(path).length + (dirname(path) === '/' ? 0 : 1)))
        path = dirname(path)
    }
    path = join(realpathSync(path), ...parts)
    const repo = spawnSync('git', ['-C', realpathSync(dirname(path) === path ? path : existingParent(path)), 'rev-parse',
        '--is-inside-work-tree'], { env, encoding: 'utf8' })
    requireEvidence(repo.stdout?.trim() !== 'true', 'Report and backup directories must be outside Git worktrees')
    return path
}

function existingParent(path) {
    while (!existsSync(path)) path = dirname(path)
    return path
}

function metadata(endpoint) {
    const pages = JSON.parse(command('gh', ['api', '--method', 'GET', '--paginate', '--slurp', endpoint],
        { quiet: true, timeout: 180_000 }).stdout)
    requireEvidence(Array.isArray(pages) && pages.length > 0 && pages.every(Array.isArray), 'Incomplete GitHub metadata pages')
    return pages.flat()
}

function verifyReferenceReport(rows) {
    requireEvidence(rows.every(row => row.category !== 'UNRESOLVED'), 'References need individual review. See references.json')
}

function refSnapshot(name) {
    const scope = name === official ? ['HEAD', 'refs/heads/*', 'refs/tags/*'] : []
    const raw = git(root, ['ls-remote', '--symref', name, ...scope])
    const refs = readRefs(raw)
    requireEvidence(refs.HEAD, `Missing HEAD in ref snapshot for ${name}`)
    return { refs, defaultRef: /^ref: (refs\/heads\/[^\s]+)\s+HEAD$/m.exec(raw)?.[1] }
}

function storedRefs(repo) {
    return readRefs(git(repo, ['show-ref', '--dereference']))
}

function auditUpdatedIdeRefs(initial, final, repo, url, protectedRefs) {
    requireEvidence(initial.defaultRef === final.defaultRef && initial.refs.HEAD === final.refs.HEAD,
        'The IDE default branch changed during acceptance')
    const refs = new Set([...Object.keys(initial.refs), ...Object.keys(final.refs)])
    return [...refs].filter(ref => initial.refs[ref] !== final.refs[ref]).map(ref => {
        const before = initial.refs[ref] ?? null
        const after = final.refs[ref] ?? null
        requireEvidence(/^refs\/(?:heads|pull)\//.test(ref) && !protectedRefs.has(ref),
            `Protected IDE ref changed during acceptance: ${ref}`)
        if (!after) return { ref, before, after, references: [] }
        command('git', ['fetch', '--no-tags', url, after], { cwd: repo, name: 'audit-updated-ide-ref' })
        requireEvidence(gc(repo, ['cat-file', '-t', after]) === 'commit' &&
            !treeLinks(git, repo, after)[openscadPath], `New OpenSCAD gitlink or unknown object on ${ref}`)
        const references = scanReferences(git, ide, repo, after).map(row => ({ ...row, ref, commit: after }))
        return { ref, before, after, references }
    })
}

function verifyAuditMirror(path, url, advertised) {
    requireEvidence(gc(path, ['remote', 'get-url', 'origin']) === url &&
        gc(path, ['rev-parse', '--is-bare-repository']) === 'true' &&
        gc(path, ['rev-parse', '--is-shallow-repository']) === 'false' &&
        !existsSync(join(path, 'objects/info/alternates')), `Invalid independent audit mirror for ${url}`)
    const refs = storedRefs(path)
    compareRefs(advertised.refs, url === official ? Object.fromEntries(Object.entries(refs)
        .filter(([ref]) => /^refs\/(?:heads|tags)\//.test(ref))) : refs)
}

async function run() {
    const { values } = parseArgs({ options, strict: true })
    requireEvidence(values['report-dir'], '--report-dir is required')
    const parent = outsideRepository(values['report-dir'])
    mkdirSync(parent, { recursive: true, mode: 0o700 })
    report = mkdtempSync(join(parent, 'run-'))
    mkdirSync(join(report, 'logs'), { mode: 0o700 })
    mkdirSync(join(report, 'artifacts'), { mode: 0o700 })
    console.error(`Evidence: ${report}`)
    code = 2
    requireEvidence(platform() === 'darwin' && ['arm64', 'x64'].includes(arch()), 'A supported macOS host is required')
    const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number)
    requireEvidence(nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 15), 'Node.js 22.15 or newer is required')
    requireEvidence(values.workspace, '--workspace is required')
    const workspace = realpathSync(values.workspace)
    const auditMirrors = values['audit-mirrors-dir'] && realpathSync(values['audit-mirrors-dir'])
    if (values['backup-dir']) {
        const path = outsideRepository(values['backup-dir'])
        requireEvidence(!/^\/(?:private\/)?(?:tmp|var\/folders)(?:\/|$)/.test(path),
            'Temporary storage cannot be the persistent backup')
    }
    const vscode = values['vscode-executable'] ??
        '/Applications/Visual Studio Code.app/Contents/MacOS/Code'
    requireEvidence(isAbsolute(vscode) && existsSync(vscode), 'Provide the absolute VS Code application executable')
    for (const [program, args] of [
        ['node', ['--version']], ['npm', ['--version']], ['git', ['--version']], ['cargo', ['--version']],
        ['rustc', ['--version']], ['python3', ['--version']], ['openssl', ['version']], ['gh', ['--version']],
    ]) {
        answer.host.tools[program] = command(program, args, { name: 'tool-version' }).stdout.trim()
    }
    const vscodeCli = resolve(dirname(vscode), '../Resources/app/out/cli.js')
    answer.host.tools.vscode = command(vscode, [vscodeCli, '--version'],
        { name: 'vscode-version', env: { ...env, ELECTRON_RUN_AS_NODE: '1' } }).stdout.trim()
    requireEvidence(answer.host.tools.vscode, 'Unable to verify VS Code CLI version')
    const hostTarget = `darwin-${arch()}`
    const expectedBranch = gc(root, ['rev-parse', 'HEAD'])
    answer.candidate = expectedBranch
    requireEvidence(gc(root, ['status', '--porcelain', '--untracked-files=normal']) === '', 'Commit the candidate before acceptance')
    scratch = mkdtempSync('/tmp/sr-')
    code = 1

    const mirror = {}
    const advertised = {}
    const api = {}
    const urls = {}
    for (const [name, expected] of Object.entries(baseline)) {
        const url = urls[name] = remote(name)
        advertised[name] = refSnapshot(url)
        const source = auditMirrors && join(auditMirrors, `${name}.git`)
        const path = mirror[name] = join(scratch, `${name}.git`)
        if (source) verifyAuditMirror(source, url, advertised[name])
        command('git', ['clone', '--mirror', ...(source ? ['--no-local'] : []), source || url, path],
            { name: `clone-${name}`, timeout: 300_000 })
        compareRefs(advertised[name].refs, storedRefs(path))
        requireEvidence(advertised[name].refs[advertised[name].defaultRef] === gc(path, ['rev-parse', 'HEAD']),
            `Default branch changed for ${name}`)
        const head = advertised[name].refs.HEAD
        const local = join(workspace, name)
        let localRefs = null
        if (existsSync(join(local, '.git'))) {
            localRefs = {
                head: gc(local, ['rev-parse', 'HEAD']),
                origin: git(local, ['remote', 'get-url', 'origin'], [0, 2]).trim()
                    .replace(/(https?:\/\/)[^/@]+@/, '$1'),
                refs: git(local, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads']).trim(),
                changes: git(local, ['status', '--porcelain']),
                worktrees: git(local, ['worktree', 'list', '--porcelain']),
            }
        }
        let changes = null
        if (head !== expected) {
            requireEvidence(gc(path, ['cat-file', '-t', expected]) === 'commit', `Unavailable SPEC baseline for ${name}`)
            changes = { diff: git(path, ['diff', '--stat', expected, head]), history: git(path, ['log', '--oneline', `${expected}..${head}`]) }
        }
        answer.repositories.push({ name, url, expected, head, changes, local: localRefs,
            freshMirrorSource: source ?? url, ...advertised[name] })
    }
    const apiErrors = []
    await check('T18', 'Tracked references were classified and remote metadata inventoried', async () => {
        const inventory = metadata(`users/${owner}/repos?type=owner&per_page=100`)
        requireEvidence(inventory.length === Object.keys(baseline).length &&
            inventory.every(repo => Object.hasOwn(baseline, repo.name)), 'Owner repository inventory changed')
        for (const repo of Object.keys(mirror)) {
            api[repo] = {}
            for (const endpoint of ['releases', 'pulls', 'issues']) {
                try {
                    api[repo][endpoint] = metadata(`repos/${owner}/${repo}/${endpoint}?state=all&per_page=100`)
                } catch (error) {
                    apiErrors.push(`${repo}/${endpoint}: ${error.message}`)
                }
            }
        }
        json('github-inventory.json', { inventory, api, apiErrors })
        requireEvidence(!apiErrors.length, 'GitHub metadata inventory is incomplete')
        return ['github-inventory.json']
    }, 'BLOCKED')
    json('repository-baseline.json', answer.repositories)

    const candidate = join(scratch, 'i')
    command('git', ['clone', '--no-local', '--no-checkout', root, candidate], { name: 'clone-candidate' })
    command('git', ['checkout', '--detach', expectedBranch], { cwd: candidate, name: 'checkout-candidate' })
    git(candidate, ['remote', 'set-url', 'origin', remote(ide)])
    git(candidate, ['fetch', '--no-tags', mirror[ide], 'refs/heads/codex/cla-security-privacy'])
    const upstreamRefs = refSnapshot(official)
    const upstreamSource = auditMirrors && join(auditMirrors, 'upstream.git')
    const upstream = upstreamSource || join(scratch, 'upstream.git')
    if (!upstreamSource) {
        command('git', ['clone', '--mirror', '--filter=blob:none', official, upstream],
            { name: 'clone-upstream', timeout: 300_000 })
    }
    verifyAuditMirror(upstream, official, upstreamRefs)
    const retainedDirectories = [values['retained-plans-dir'], values['prior-evidence-dir'] &&
        join(values['prior-evidence-dir'], 'evidence')].filter(Boolean)
    const expectedHistory = [{ repo: ide, commit: historical }, ...retainedDirectories.flatMap(directory =>
        retainedPlans(directory, git, candidate).map(item => ({ repo: ide, directory, ...item })))]
    const refsToScan = {}
    for (const [name, repo] of Object.entries(mirror)) {
        refsToScan[name] = Object.keys(advertised[name].refs)
            .filter(ref => /^refs\/(?:heads|tags|pull)\//.test(ref) && !ref.endsWith('^{}'))
        if (name === ide) for (const ref of refsToScan[name]) {
            if (!/^refs\/(?:heads|tags)\//.test(ref)) continue
            const commit = gc(repo, ['rev-parse', `${ref}^{commit}`])
            const links = treeLinks(git, repo, commit)
            if (ref.startsWith('refs/tags/') || Object.hasOwn(links, openscadPath)) {
                git(candidate, ['fetch', '--no-tags', repo, commit])
                expectedHistory.push({ repo: ide, ref, commit })
            }
        }
        for (const item of api[name]?.releases ?? []) {
            requireEvidence(item.tag_name && advertised[name].refs[`refs/tags/${item.tag_name}`],
                `Release without a matching advertised tag: ${name}/${item.tag_name}`)
        }
    }
    const gitlinks = []
    for (const name of [ide, builder]) {
        const repo = mirror[name]
        const history = git(repo, ['log', '--all', '--format=%H', '--', openscadPath, '.gitmodules']).trim().split('\n')
        for (const commit of new Set([...history, ...refsToScan[name].map(ref => gc(repo, ['rev-parse', `${ref}^{commit}`]))])) {
            if (!commit) continue
            const links = treeLinks(git, repo, commit)
            if (links[openscadPath]) gitlinks.push({ repo: name, commit, links })
        }
    }
    const layouts = new Map()
    const layoutIdentity = commit => JSON.stringify(treeLinks(git, candidate, commit))
    const candidateLayout = layoutIdentity(expectedBranch)
    for (const { commit } of expectedHistory) {
        const layout = layoutIdentity(commit)
        if (layout !== candidateLayout && !layouts.has(layout)) layouts.set(layout, commit)
    }
    const representatives = [...layouts.values()]
    requireEvidence(representatives.includes(historical), 'Required historical layout representative is missing')
    const historyEvidence = json('historical-build-targets.json', { candidate: expectedBranch, candidateLayout: JSON.parse(candidateLayout),
        expectedHistory, gitlinks, representatives })
    const inventoryPassed = status.T18.status === 'PASS'
    await check('T18', 'Seven repository snapshots, candidate, retained plans and historical sources scanned', () => {
        const rows = [
            ...Object.entries(refsToScan).flatMap(([name, refs]) => refs.flatMap(ref =>
                scanReferences(git, name, mirror[name], ref, {
                    legacy: ref.startsWith('refs/pull/') &&
                        api[name]?.pulls?.some(pr => pr.number === Number(ref.split('/')[2]) && pr.state === 'closed'),
                }))),
            ...gitlinks.flatMap(({ repo, commit }) => scanReferences(git, repo, mirror[repo], commit, { legacy: true })),
            ...representatives.flatMap(commit => scanReferences(git, ide, candidate, commit, { legacy: true })),
            ...scanReferences(git, ide, candidate, expectedBranch),
        ]
        json('references.json', rows)
        verifyReferenceReport(rows)
        requireEvidence(inventoryPassed, 'Remote metadata inventory is incomplete')
        return ['references.json', 'github-inventory.json', 'repository-baseline.json', historyEvidence]
    }, 'BLOCKED')

    await check('T01', 'Candidate keeps the one frozen LSP gitlink and declared URL', () => {
        const links = treeLinks(git, candidate, expectedBranch)
        const config = gc(candidate, ['config', '--blob', `${expectedBranch}:.gitmodules`, '--list'])
        requireEvidence(Object.keys(links).length === 1 && links[lspPath] === lsp &&
            config === `submodule.${lspPath}.path=${lspPath}\nsubmodule.${lspPath}.url=${remote('openscad-LSP')}`,
        'Candidate LSP tree or origin differs from the SPEC')
        return [historyEvidence]
    })
    await check('T02', 'CLI Builder default gitlink and resolver use official OpenSCAD', () => {
        const repo = mirror[builder]
        requireEvidence(gc(repo, ['config', '--blob', 'HEAD:.gitmodules', '--get', `submodule.${openscadPath}.url`]) === official &&
            treeLinks(git, repo, 'HEAD')[openscadPath] === 'd7a210ed01e5db9f09a8164894b0d0b07d7f2c67' &&
            blob(repo, 'HEAD:scripts/openscad-ci/upstream_versions.py').includes('UPSTREAM = "openscad/openscad"'),
        'Unexpected CLI Builder source pin, URL or resolver')
        return [historyEvidence]
    })
    await check('T13', 'COPYING matches upstream and the candidate preserves historical provenance', () => {
        const path = 'resources/legal/source-provenance.json'
        const current = JSON.parse(blob(candidate, `${expectedBranch}:${path}`))
        const before = JSON.parse(blob(candidate, `${baseline[ide]}:${path}`))
        const { retrievalRepository, ...original } = current[0]
        requireEvidence(retrievalRepository === official.slice(0, -4) &&
            JSON.stringify([original, ...current.slice(1)]) === JSON.stringify(before), 'Historical provenance changed')
        const upstreamBlob = gc(upstream, ['rev-parse', `${copyingCommit}:COPYING`])
        const upstreamSha256 = sha256(blob(upstream, `${copyingCommit}:COPYING`))
        const trackedSha256 = sha256(blob(candidate, `${expectedBranch}:resources/legal/openscad/COPYING`))
        requireEvidence(upstreamBlob === copyingBlob && upstreamSha256 === copyingHash && trackedSha256 === copyingHash &&
            current[0].gitBlob === copyingBlob && current[0].sha256 === copyingHash &&
            current[0].referenceCommit === copyingCommit, 'OpenSCAD COPYING identity mismatch')
        const previewPath = 'resources/legal/vscode-openscad-preview/LICENSE.md'
        requireEvidence(blob(candidate, `${expectedBranch}:${previewPath}`).equals(blob(candidate, `${baseline[ide]}:${previewPath}`)),
            'Preview license changed')
        return [json('provenance-verification.json', { upstreamBlob, upstreamSha256, trackedSha256, record: current })]
    })
    await check('T14', 'Historical OpenSCAD pins are reachable from official refs', () => {
        const commits = [...new Set([copyingCommit, ...gitlinks.map(item => item.links[openscadPath])])]
        const evidence = commits.map(commit => {
            const objectType = command('git', ['cat-file', '-t', commit], { cwd: upstream,
                env: { ...env, GIT_NO_LAZY_FETCH: '1' }, allowed: [0, 128], quiet: true }).stdout.trim()
            const refs = objectType === 'commit' ? git(upstream, ['for-each-ref', '--contains', commit, '--format=%(refname)',
                'refs/heads', 'refs/tags']).trim().split('\n').filter(Boolean) : []
            return { commit, objectType: objectType || null, refs }
        })
        const nestedGitmodules = blob(upstream, `${copyingCommit}:.gitmodules`).toString()
        const path = json('upstream-reachability.json', { commits: evidence, nestedGitmodules, nestedCheckout: false })
        requireEvidence(evidence.every(item => item.objectType === 'commit' && item.refs.length), `Missing official gitlink. See ${path}`)
        return [path]
    })
    await check('T23', 'Eight existing bundles and the independent Clipper2 recovery were checked read-only', async () => {
        requireEvidence(values['prior-evidence-dir'], '--prior-evidence-dir or equivalent recovery evidence is required')
        const prior = verifyPriorArchive(git, realpathSync(values['prior-evidence-dir']))
        for (const item of prior.verified) item.sha256 = await fileHash(item.bundle)
        return [json('prior-evidence-verification.json', prior)]
    }, 'BLOCKED')

    const branchRefs = {
        'refs/heads/codex/cla-security-privacy': '372fc70655e62761babf68ad4ceccd8ff33835a8',
        'refs/heads/cla-signatures': 'e12a534adc1e65b67fc88ac3b17ba874b5dbb0fd',
    }
    await check('T24', 'CLA branch snapshots and prospective merge invariant were audited', () => {
        const branches = Object.entries(branchRefs).map(([ref, expected]) => {
            const commit = advertised[ide].refs[ref]
            requireEvidence(commit === expected, `CLA branch ${ref} changed; review the new tip`)
            const links = treeLinks(git, mirror[ide], commit)
            requireEvidence(!links[openscadPath], `CLA branch ${ref} introduces an OpenSCAD gitlink`)
            return { ref, commit, links, references: scanReferences(git, ide, mirror[ide], ref) }
        })
        requireEvidence(Object.keys(branches[1].links).length === 0, 'CLA signatures branch contains gitlinks')
        const merge = command('git', ['merge-tree', '--write-tree', expectedBranch, branches[0].commit],
            { cwd: candidate, allowed: [0, 1], name: 'cla-merge-tree' })
        requireEvidence(merge.status === 0, 'Prospective CLA merge needs manual review')
        const tree = merge.stdout.split('\n')[0]
        const merges = scanReferences(git, ide, candidate, tree)
        verifyReferenceReport([...branches.flatMap(branch => branch.references), ...merges])
        requireEvidence(!treeLinks(git, candidate, tree)[openscadPath], 'Prospective CLA merge introduces an OpenSCAD gitlink')
        return [json('branch-invariants.json', { branches, merge: { tree, references: merges } })]
    }, 'BLOCKED')

    const fork = mirror.openscad
    const forkRefs = Object.entries(advertised.openscad.refs).filter(([ref]) =>
        /^refs\/(?:heads|tags)\//.test(ref) && !ref.endsWith('^{}')).map(([ref, sha]) => {
        const same = upstreamRefs.refs[ref] === sha
        const peeled = advertised.openscad.refs[`${ref}^{}`] ?? sha
        const matchingTag = Object.entries(upstreamRefs.refs).some(([name, object]) => name.startsWith('refs/tags/') &&
            !name.endsWith('^{}') && object === sha)
        const available = command('git', ['cat-file', '-t', peeled], { cwd: upstream,
            env: { ...env, GIT_NO_LAZY_FETCH: '1' }, allowed: [0, 128], quiet: true }).stdout.trim()
        const reachable = available === 'commit' && Boolean(gc(upstream, ['for-each-ref', '--contains', peeled,
            '--count=1', '--format=%(refname)', 'refs/heads', 'refs/tags']))
        return { ref, sha, peeled, category: same ? 'same-ref' : matchingTag ? 'upstream-other-ref'
            : peeled !== sha ? 'fork-only-tag-object' : reachable ? 'upstream-reachable' : 'fork-only-or-unknown-object',
        peeledReachable: reachable }
    })
    json('fork-refs.json', { fork: advertised.openscad, upstream: upstreamRefs, classified: forkRefs })

    await check('T19', 'Fork mirror, bundle, public GitHub metadata and independent restoration match', async () => {
        requireEvidence(values['backup-dir'], '--backup-dir must name a user-selected persistent location')
        const path = outsideRepository(values['backup-dir'])
        requireEvidence(!/^\/(?:private\/)?(?:tmp|var\/folders)(?:\/|$)/.test(path), 'Temporary storage cannot be the persistent backup')
        requireEvidence(!apiErrors.length && api.openscad?.releases && api.openscad?.issues && api.openscad?.pulls,
            'Fork platform metadata is incomplete')
        const requestedBackup = values['existing-backup'] ??
            (values['owner-confirmation'] && parseFile(values['owner-confirmation']).backupPath)
        const parent = requestedBackup ? realpathSync(requestedBackup)
            : join(path, `openscad-fork-${new Date().toISOString().slice(0, 10)}-${process.pid}`)
        requireEvidence(dirname(parent) === path, 'Confirmed backup must be directly inside the selected backup directory')
        const mirrorPath = join(parent, 'openscad-fork.git')
        const bundle = join(parent, 'openscad-fork.bundle')
        const restored = join(scratch, 'restore.git')
        if (!requestedBackup) {
            mkdirSync(path, { recursive: true, mode: 0o700 })
            mkdirSync(parent, { mode: 0o700 })
            command('git', ['clone', '--mirror', '--no-local', fork, mirrorPath], { name: 'backup-mirror' })
            git(mirrorPath, ['remote', 'set-url', 'origin', remote('openscad')])
            command('git', ['bundle', 'create', bundle, '--all'], { cwd: mirrorPath, name: 'backup-bundle' })
        }
        command('git', ['fsck', '--full'], { cwd: mirrorPath, name: 'backup-fsck' })
        command('git', ['init', '--bare', restored], { name: 'restore-init' })
        command('git', ['bundle', 'verify', bundle], { cwd: restored, name: 'backup-verify' })
        command('git', ['fetch', '--no-tags', bundle, '+refs/*:refs/*'], { cwd: restored, name: 'restore-bundle' })
        command('git', ['fsck', '--full'], { cwd: restored, name: 'restore-fsck' })
        compareRefs(advertised.openscad.refs, storedRefs(restored))
        compareRefs(advertised.openscad.refs, storedRefs(mirrorPath))
        const metadataPath = join(parent, 'github-inventory.json')
        if (!requestedBackup) {
            copyFileSync(join(report, 'github-inventory.json'), metadataPath)
            copyFileSync(join(report, 'fork-refs.json'), join(parent, 'fork-refs.json'))
        }
        const archived = parseFile(metadataPath).api.openscad
        requireEvidence(JSON.stringify(archived) === JSON.stringify(api.openscad), 'Fork platform metadata changed since backup')
        const restoredRefs = Object.keys(storedRefs(restored))
        answer.backup = { path: parent, mirror: mirrorPath, bundle, sha256: await fileHash(bundle),
            metadataSha256: await fileHash(metadataPath),
            restoredRefCount: restoredRefs.filter(ref => !ref.endsWith('^{}')).length,
            peeledTagCount: restoredRefs.filter(ref => ref.endsWith('^{}')).length }
        if (requestedBackup) {
            const recorded = parseFile(join(parent, 'backup-verification.json'))
            requireEvidence(answer.backup.sha256 === recorded.sha256 && answer.backup.metadataSha256 === recorded.metadataSha256,
                'Existing backup checksum differs from its original manifest')
        }
        requireEvidence(api.openscad.releases.every(item => !item.assets.length) && !api.openscad.pulls.length &&
            !api.openscad.issues.length, 'Visible Fork release assets or discussion content require independent preservation')
        const wiki = command('git', ['ls-remote', `https://github.com/${owner}/openscad.wiki.git`],
            { allowed: [0, 128], name: 'fork-wiki' })
        const web = command('/usr/bin/curl', ['--fail', '--silent', '--show-error', '--max-time', '30',
            '--output', '/dev/null', '--write-out', '%{http_code} %{redirect_url}',
            `https://github.com/${owner}/openscad/wiki`], { name: 'fork-wiki-web' })
        requireEvidence(wiki.status === 128 &&
            web.stdout.trim() === `302 https://github.com/${owner}/openscad`,
            'Wiki contents or availability require review')
        const lfsPointers = git(fork, ['log', '--all', '--format=%H', '-G', 'version https://git-lfs.github.com/spec/v1', '--']).trim()
        requireEvidence(!lfsPointers, 'Fork LFS object preservation requires review')
        const verified = { ...answer.backup, wiki: 'Git endpoint unavailable and GitHub Wiki page redirects to repository', lfsPointers: [] }
        if (!requestedBackup) {
            writeFileSync(join(parent, 'backup-verification.json'), JSON.stringify(verified, null, 2) + '\n',
                { flag: 'wx', mode: 0o600 })
            writeFileSync(join(parent, 'SHA256SUMS'), `${answer.backup.sha256}  openscad-fork.bundle\n${answer.backup.metadataSha256}  github-inventory.json\n`,
                { flag: 'wx', mode: 0o600 })
        }
        return [json('backup-verification.json', verified), 'fork-refs.json']
    }, 'BLOCKED')

    await check('T17', 'CLI Builder selected the pinned official source and completed read-only discovery', () => {
        const copy = join(scratch, 'builder')
        const pinned = treeLinks(git, mirror[builder], 'HEAD')[openscadPath]
        command('git', ['clone', '--no-local', mirror[builder], copy], { name: 'builder-clone' })
        command('git', ['submodule', 'update', '--init', '--', openscadPath], { cwd: copy, name: 'builder-official-checkout' })
        requireEvidence(gc(join(copy, openscadPath), ['rev-parse', 'HEAD']) === pinned, 'CLI Builder checkout did not obtain its gitlink')
        const tag = 'openscad-2026.11-RC1'
        const commit = gc(join(copy, openscadPath), ['rev-parse', `refs/tags/${tag}^{commit}`])
        command('git', ['checkout', '--detach', commit], { cwd: join(copy, openscadPath), name: 'builder-audited-tag' })
        const builderEnv = { ...env, OPENSCAD_TAG: tag, OPENSCAD_COMMIT: commit,
            GITHUB_REPOSITORY: `${owner}/${builder}`, GITHUB_REF_NAME: 'main' }
        command('python3', ['-m', 'unittest', 'discover', '-s', 'scripts/openscad-ci', '-p', 'test_*.py'],
            { cwd: copy, env: builderEnv, name: 'builder-tests', timeout: 300_000 })
        command('python3', [join(candidate, 'scripts/fork-retirement/builder-discovery.py'), copy],
            { cwd: copy, env: builderEnv, name: 'builder-read-only-discovery', timeout: 300_000 })
    })

    await check('T10', 'Fork URL and alternate transports are blocked by isolated build network policy', async () => {
        policy = await startPolicy({ scratch, root: candidate, env, report, command })
        return ['logs/network-proxy.jsonl', 'logs/git-trace.jsonl']
    }, 'BLOCKED')
    if (policy) {
        await verifyBuilds({ candidate, expectedBranch, representatives, hostTarget,
            vscode: restrictedVSCode(scratch, vscode), historyEvidence })
    }

    await check('T20 T21', 'Retirement failures emit BLOCKED and all actual remote operations are read-only', () => {
        const mainScript = fileURLToPath(import.meta.url)
        const output = command(process.execPath, [mainScript], { name: 'invalid-arguments', allowed: [2] })
        requireEvidence(/FORK_RETIREMENT_BLOCKED/.test(output.stderr), 'Invalid invocation did not emit BLOCKED')
        const failurePath = join(scratch, 'invalid-report')
        const base = [mainScript, '--workspace', workspace, '--report-dir', failurePath, '--vscode-executable', vscode]
        function rejected(args, name, exit, reason, testEnv = env) {
            const failure = command(process.execPath, args, { name, allowed: [exit], env: testEnv })
            const location = failure.stderr.match(/^Evidence: (.+)$/m)?.[1]
            requireEvidence(location && failure.stderr.includes(reason), `Missing failure diagnosis: ${name}`)
            const diagnostics = parseFile(join(location, 'acceptance.json'))
            requireEvidence(diagnostics.status === 'FORK_RETIREMENT_BLOCKED' && diagnostics.deletionPerformed === false,
                `Invalid failure report: ${name}`)
        }
        rejected([...base, '--backup-dir', scratch], 'temporary-backup-rejected', 2,
            'Temporary storage cannot be the persistent backup')
        rejected(base, 'missing-tool-rejected', 2, 'ENOENT', { ...env, PATH: join(scratch, 'missing-tools') })
        const noNetwork = join(scratch, 'broken-network')
        mkdirSync(noNetwork)
        writeFileSync(join(noNetwork, 'git'), '#!/bin/sh\nif [ "$1" = ls-remote ]; then exit 75; fi\nexec /usr/bin/git "$@"\n',
            { mode: 0o700 })
        rejected(base, 'network-failure-rejected', 1, 'git failed (75)', { ...env, PATH: `${noNetwork}:${env.PATH}` })
        let unresolved
        try {
            verifyReferenceReport([{ category: 'UNRESOLVED' }])
        } catch (error) {
            unresolved = error.message
        }
        requireEvidence(unresolved?.startsWith('References need individual review'), 'Unclassified reference was accepted')
        return [json('negative-test-verification.json', { unresolved, destructiveRemoteActions: [] })]
    })

    const snapshots = { ...advertised, upstream: upstreamRefs }
    const refreshed = []
    let refreshedMetadata
    const protectedRefs = new Set([advertised[ide].defaultRef, ...Object.keys(branchRefs),
        ...Object.keys(advertised[ide].refs).filter(ref => advertised[ide].refs[ref] === expectedBranch)])
    for (const [name, url] of Object.entries({ ...urls, upstream: official })) {
        for (let attempt = 0; ; attempt++) {
            const final = refSnapshot(url)
            if (JSON.stringify(snapshots[name]) === JSON.stringify(final)) break
            requireEvidence(name === ide && attempt < 3, `Remote ref snapshot changed: ${name}`)
            const delta = auditUpdatedIdeRefs(snapshots[name], final, mirror[name], url, protectedRefs)
            refreshed.push(...delta)
            if (delta.some(item => item.references.some(row => row.category === 'UNRESOLVED'))) {
                json('ide-ref-changes.json', refreshed)
                throw new Error('Updated IDE refs contain unclassified references. See ide-ref-changes.json')
            }
            const releases = metadata(`repos/${owner}/${ide}/releases?per_page=100`)
            requireEvidence(api[ide].releases && JSON.stringify(releases) === JSON.stringify(api[ide].releases),
                'IDE release metadata changed during acceptance')
            refreshedMetadata = {
                releases,
                pulls: metadata(`repos/${owner}/${ide}/pulls?state=all&per_page=100`),
                issues: metadata(`repos/${owner}/${ide}/issues?state=all&per_page=100`),
            }
            snapshots[name] = final
        }
    }
    const finalRefs = json('repository-final-refs.json', snapshots)
    if (status.T18.status === 'PASS') status.T18.evidence.push(finalRefs)
    if (refreshed.length) {
        const changes = json('ide-ref-changes.json', refreshed)
        const metadataPath = json('ide-final-metadata.json', refreshedMetadata)
        if (status.T18.status === 'PASS') status.T18.evidence.push(changes, metadataPath)
    }
    requireEvidence(gc(root, ['rev-parse', 'HEAD']) === expectedBranch, 'Candidate HEAD changed during the run')
    answer.technicalStatus = Object.values(status).every(item => ['PASS', 'NOT_APPLICABLE'].includes(item.status)) ? 'PASS' : 'BLOCKED'
    const snapshotSha256 = sha256(JSON.stringify(snapshots))
    const checked = forkRefs.filter(item => item.category.startsWith('fork-only')).map(({ ref, sha }) => ({ ref, sha }))
    json('owner-confirmation-request.json', {
        candidate: expectedBranch, snapshotSha256, exclusiveRefs: checked, backupSha256: answer.backup?.sha256 ?? null,
        backupPath: answer.backup?.path ?? null,
        localUnpushedAndRetainedPlansReviewed: false, externalConsumersReviewed: false,
        exclusiveAssetsResolved: false, backupLocationAndRecoveryConfirmed: false,
    })
    if (!values['owner-confirmation']) {
        answer.blockers.push('G6 owner confirmation is missing')
    } else {
        const confirmation = parseFile(values['owner-confirmation'])
        if (confirmation.candidate !== expectedBranch || confirmation.snapshotSha256 !== snapshotSha256 ||
            !answer.backup?.sha256 || confirmation.backupSha256 !== answer.backup.sha256 ||
            confirmation.backupPath !== answer.backup.path ||
            JSON.stringify(confirmation.exclusiveRefs) !== JSON.stringify(checked) ||
            ['localUnpushedAndRetainedPlansReviewed', 'externalConsumersReviewed', 'exclusiveAssetsResolved',
                'backupLocationAndRecoveryConfirmed'].some(key => confirmation[key] !== true)) {
            answer.blockers.push('G6 owner confirmation does not match the exact candidate, refs and restored backup')
        }
    }
}

async function verifyBuilds({ candidate, expectedBranch, representatives, hostTarget, vscode, historyEvidence }) {
    const run = policy.run
    const offline = join(scratch, 'offline.json')
    writeFileSync(offline, JSON.stringify({ gitTags: [], vscode: [], openvsx: [] }))
    const npm = (script, args, extra) => run('npm', [...(args ? ['run', '--silent', script, '--', ...args] : ['run', script])],
        { cwd: candidate, name: script.replaceAll(':', '-'), timeout: 600_000, ...extra })

    await check('T16', 'Candidate installed the frozen npm lockfile in the restricted network', () => {
        run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: candidate, name: 'npm-ci', timeout: 300_000 })
    })
    await check('T03 T04', 'Current and historical stages initialized with their original snapshot and gitlinks', () => {
        const evidence = []
        for (const [label, commit] of [['current', expectedBranch], ...representatives.map(sha => [sha.slice(0, 12), sha])]) {
            const begin = policy.events().length
            run(process.execPath, [join(candidate, 'scripts/fork-retirement/build-check.mjs'), label,
                candidate, join(scratch, `stage-${label}`), commit], { name: `stage-${label}` })
            const proof = parseFile(join(scratch, `${label}.stage.json`))
            if (Object.hasOwn(proof.identities, openscadPath)) {
                requireEvidence(policy.events().slice(begin).some(event =>
                    event.event === 'git-read' && event.repository === 'openscad/openscad'),
                'Historical stage did not fetch OpenSCAD through the official network origin')
            }
            evidence.push(proof)
            rmSync(join(scratch, `stage-${label}`), { recursive: true, force: true })
        }
        const officialLayouts = representatives.filter(commit => /url\s*=\s*https:\/\/github\.com\/openscad\/openscad\.git/.test(
            blob(candidate, `${commit}:.gitmodules`).toString()))
        if (!officialLayouts.length) result('T05', 'NOT_APPLICABLE', 'No supported IDE source uses the official frozen URL', [historyEvidence])
        return [json('stage-verification.json', evidence)]
    })

    await check('T08 T09', 'An unavailable upstream gitlink stops initialization despite the historical Fork declaration', () => {
        const fixture = join(scratch, 'negative')
        run('git', ['clone', '--no-local', '--no-checkout', candidate, fixture], { name: 'negative-clone' })
        run('git', ['checkout', '--detach', historical], { cwd: fixture, name: 'negative-checkout' })
        const begin = policy.events().length
        run(process.execPath, [join(candidate, 'scripts/fork-retirement/build-check.mjs'), 'missing',
            fixture, join(scratch, 'stage-missing'), historical], { name: 'missing-upstream-commit', timeout: 180_000 })
        requireEvidence(policy.events().slice(begin).some(event =>
            event.event === 'git-read' && event.repository === 'openscad/openscad'),
        'Missing-object check did not reach upstream')
    })
    if (status.T16.status === 'PASS') await check('T16', 'IDE npm install, package, tests and frozen LSP compilation and tests passed', () => {
        const installEvidence = status.T16.evidence
        run('git', ['submodule', 'update', '--init', '--', lspPath], { cwd: candidate, name: 'current-LSP' })
        npm('package')
        npm('test')
        npm('build:lsp')
        run('cargo', ['test', '--locked'], { cwd: join(candidate, lspPath), name: 'lsp-tests', timeout: 600_000 })
        return installEvidence
    })
    await check('T06 T07', 'Release unit tests verified strict frozen path and URL policies', () => { npm('test:release') })

    const artifacts = []
    for (const [id, label, commit] of [['T15', 'current', expectedBranch], ...representatives.map(sha => ['T22', sha.slice(0, 12), sha])]) {
        if (status[id].reason !== 'Check has not run' && status[id].status !== 'PASS') break
        await check(id, `Frozen ${label} macOS release build, VSIX integrity, LSP and activation passed`, async () => {
            const path = join(report, 'artifacts', label)
            mkdirSync(path)
            const plan = join(path, 'release-plan.draft.json')
            npm('release:version:plan', ['--offline', offline, '--publisher', 'scad-acceptance-fixture', '--channel', 'preview',
                '--change', 'fix', '--target', hostTarget, '--commit', commit, '--out', plan])
            npm('release:version:verify', ['--offline', offline, '--plan', plan])
            const build = npm('release:build', ['--plan', plan, '--allow-unreserved', '--out', path],
                { allowed: [0, 5], timeout: 900_000 })
            const manifest = join(path, 'release-artifacts.json')
            requireEvidence(build.status === 0 && existsSync(manifest), `Release build failed for ${commit}`)
            let smoke
            let verified = false
            for (const attempt of [1, 2]) {
                smoke = join(path, `host-smoke-${attempt}.json`)
                const result = npm('release:verify', ['--plan', plan, '--artifacts', manifest, '--vscode-executable', vscode, '--smoke-out', smoke],
                    { name: `release-verify-attempt-${attempt}`, allowed: [0, 5], timeout: 180_000 })
                if (result.status === 0 && existsSync(smoke)) {
                    const smokeCheck = parseFile(smoke).targets[0]
                    verified = ['compile', 'binary-header', 'cli-smoke', 'lsp-stdio', 'vsix-install']
                        .every(key => smokeCheck[key] === 'pass')
                    if (verified) break
                }
            }
            requireEvidence(verified, `Incomplete host smoke for ${commit}`)
            const [entry] = parseFile(manifest).artifacts
            const vsix = join(path, entry.file)
            const copying = run('/usr/bin/unzip', ['-p', vsix, 'extension/licenses/openscad/COPYING'],
                { name: 'vsix-copying', binary: true }).stdout
            const vsixSha256 = await fileHash(vsix)
            requireEvidence(vsixSha256 === entry.sha256 && sha256(copying) === copyingHash,
                `Packaged license or VSIX hash mismatch for ${commit}`)
            artifacts.push({ label, commit, file: relative(report, vsix), vsixSha256, copyingSha256: sha256(copying) })
            return [relative(report, manifest), relative(report, smoke), relative(report, vsix)]
        })
    }
    await check('T12', 'Official COPYING, tracked COPYING and both macOS VSIX licenses match', () => {
        const evidence = json('artifact-license-verification.json', artifacts)
        requireEvidence(status.T13.status === 'PASS' && artifacts.length === representatives.length + 1,
            'The required VSIX license evidence is incomplete')
        return [evidence, 'provenance-verification.json']
    }, 'BLOCKED')
    await check('T11', 'Build-time network audit shows no attempt to access the target Fork', () => {
        const normal = policy.events().slice(policy.negatives.length)
        // VS Code probes its built-in asset CDN during activation. Keep the probe blocked.
        const vscodeCdn = event => event.event === 'connect-denied' && event.host === 'main.vscode-cdn.net'
        const expectedDenials = normal.filter(vscodeCdn)
        const unexpected = normal.filter(event => /denied$|error$/.test(event.event) && !vscodeCdn(event))
        const complete = !unexpected.length && [status.T03, status.T04, status.T15, status.T22].every(item => item.status === 'PASS')
        answer.forkNetworkAttemptsDuringBuild = normal.filter(event => event.event === 'fork-denied').length
        const evidence = json('network-audit.json', { negativeControls: policy.negatives, actual: normal, expectedDenials,
            unexpected, forkNetworkAttemptsDuringBuild: answer.forkNetworkAttemptsDuringBuild, complete })
        requireEvidence(complete, `Network audit reported denied/unverified traffic or required builds are incomplete. See ${evidence}`)
        return [evidence, 'logs/network-proxy.jsonl', 'logs/git-trace.jsonl']
    }, 'BLOCKED')
}

function finalize() {
    for (const [id, check] of Object.entries(status)) {
        if (!['PASS', 'NOT_APPLICABLE'].includes(check.status)) answer.blockers.push(`${id} ${check.reason}`)
        for (const path of check.evidence) requireEvidence(existsSync(join(report, path)), `Missing evidence for ${id}: ${path}`)
    }
    if (!answer.blockers.length && answer.technicalStatus === 'PASS') {
        answer.status = 'FORK_RETIREMENT_READY'
        code = 0
    }
    requireEvidence(Object.keys(status).length === 24 && Object.entries(status).every(([id, check]) =>
        check.status !== 'NOT_APPLICABLE' || (id === 'T05' && check.evidence.length)), 'Invalid acceptance matrix')
    if (report) {
        json('acceptance.json', answer)
        const rows = Object.entries(status).map(([id, check]) =>
            `| ${id} | ${check.status} | ${check.reason.replaceAll('|', '\\|')} | ${check.evidence.map(path =>
                `[${path}](${path})`).join(', ')} |`)
        writeFileSync(join(report, 'acceptance.md'), [
            `# ${answer.status}`, '', `SPEC ${answer.specId}`, '', `Candidate ${answer.candidate ?? 'unknown'}`,
            '', '| Check | Result | Detail | Evidence |', '| --- | --- | --- | --- |', ...rows, '',
            '## Blockers', '', ...answer.blockers.map(reason => `- ${reason}`), '',
            '## Limits', '', ...answer.limitations.map(reason => `- ${reason}`), '',
            'The owner confirmation is bound to the recorded refs, candidate and verified bundle. Repository deletion requires separate authorization.', '',
        ].join('\n'), { flag: 'wx', mode: 0o600 })
    }
}

try {
    await run()
} catch (error) {
    answer.blockers.push(error.message)
    console.error(error.message)
    code ||= 1
} finally {
    policy?.stop()
    try {
        finalize()
    } catch (error) {
        answer.status = 'FORK_RETIREMENT_BLOCKED'
        code = 2
        console.error(`Cannot finalize the report: ${error.message}`)
    }
    if (scratch) rmSync(scratch, { recursive: true, force: true })
    console.error(answer.status)
    process.exitCode = code
}
