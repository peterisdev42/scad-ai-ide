import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const owner = 'peterisdev42'
export const official = 'https://github.com/openscad/openscad.git'
export const ide = 'scad-ai-ide'
export const builder = 'openscad-cli-builder'
export const historical = 'bfc67c0ca65e97cdd082e7c55cd21a4f905e1d37'
export const copyingCommit = 'bcf45a22caa954ca56ca287994cb6dbc368c67b2'
export const copyingBlob = '627c964a841a48896bf9c779e7b051dd3cbfd2d7'
export const copyingHash = '1805a29c3bccbc0428ce0048a1dfdeb9b1867677410e99c89c3c30932ae8c7d5'
export const lspPath = 'sources/openscad-LSP'
export const openscadPath = 'sources/openscad'
export const lsp = '4dad3079fb66dd17da2ef6d80ef46289e9f2d62d'
export const priorNames = ['openscad', 'vscode-openscad-preview', 'openscad/libraries/MCAD',
    ...['Clipper2', 'OpenCSG', 'manifold', 'mimalloc', 'sanitizers-cmake'].map(name => `openscad/submodules/${name}`)]
export const clipper = 'c7f820f6a03fa91f189b866d27bf40dfe47abaa6'
export const baseline = {
    [ide]: 'bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3',
    [builder]: 'b0e7474bb3ab5938ae6abe79e169fb3fb58e4ac3',
    'scad-registry': 'd6bab4f01d071479fb9b838e65ee9deb9f928dd3',
    WeMatrix: '44787fc0b40fb3a1cf05a8c1bb30f5f5ea062f58',
    'openscad-LSP': '0955859bcbbbb77eca0f9f4f1e6ef09dc0e3410a',
    'vscode-openscad-preview': '5429e7ef2e499e77a2fb8613e781e859326abf90',
    openscad: '77a103b912c69e86f6b1217bd68500d2926ed1b2',
}

export const remote = name => `https://github.com/${owner}/${name}.git`
export const sha256 = data => createHash('sha256').update(data).digest('hex')
export async function fileHash(path) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex')
}

export function requireEvidence(condition, message) {
    if (!condition) throw new Error(message)
}

export function readRefs(listing) {
    const rows = listing.trim().split('\n').filter(line => !line.startsWith('ref: '))
    return Object.fromEntries(rows.map(line => {
        const [sha, ref] = line.split(/\s+/)
        requireEvidence(/^[a-f0-9]{40}$/.test(sha) && ref, 'Malformed Git ref list')
        return [ref, sha]
    }))
}

export function compareRefs(advertised, stored) {
    for (const [ref, sha] of Object.entries(advertised)) {
        if (ref === 'HEAD') continue
        requireEvidence(stored[ref] === sha, `Missing or different ref ${ref}`)
    }
    for (const ref of Object.keys(stored)) requireEvidence(advertised[ref] === stored[ref], `Unexpected ref ${ref}`)
}

export function treeLinks(git, cwd, commit) {
    return Object.fromEntries(git(cwd, ['ls-tree', '-rz', commit]).split('\0').filter(line => line.startsWith('160000 '))
        .map(line => {
            const [, sha, path] = /^160000 commit ([a-f0-9]{40})\t([\s\S]+)$/.exec(line)
            return [path, sha]
        }))
}

const literal = 'peterisdev42[^[:alnum:]_-]+openscad([^[:alnum:]_-]|$)'
const ownerPattern = /peterisdev42/i
const repoToken = /(?:['"`]|^|[\s:=])openscad(?:\.git)?(?:['"`]|$|[\s,;}])/i
const code = /\.(?:[cm]?[jt]sx?|py|sh|ya?ml|json|toml|cmake|vue|ps1|rb|rs|go|html)$/
const historicalText = /^Submodule-Cleanup-Report\.md$/
const internalEvidence = /^scripts\/(?:verify-openscad-fork-retirement\.mjs|fork-retirement\/[^/]+\.(?:mjs|py))$/

function classify(repo, path, value, legacy, dynamic) {
    if (repo === ide) {
        if (path === 'resources/legal/source-provenance.json' && !dynamic && /"repository":/.test(value)) return 'PROVENANCE'
        if (path === 'scripts/release/test/build.test.mjs') return 'TEST_FIXTURE'
        if (internalEvidence.test(path)) return 'AUDIT_ONLY'
        if (historicalText.test(path) || path === 'docs/specs/openscad-fork-retirement.md'
            || path === 'docs/openscad-fork-retirement.md') return 'HISTORICAL_TEXT'
    }
    if (legacy && path === '.gitmodules') return 'LEGACY_NETWORK'
    if (legacy && repo === builder && path === '.github/workflows/openscad-cli.yml' &&
        (value.includes('${source_repo:-peterisdev42/openscad}') ||
            /^\s*repository:\s*peterisdev42\/openscad\s*$/.test(value))) return 'LEGACY_NETWORK'
    return 'UNRESOLVED'
}

export function scanReferences(git, repo, cwd, ref, { legacy = false } = {}) {
    const matches = git(cwd, ['grep', '-a', '-i', '-n', '-z', '-E', literal, ref, '--'], [0, 1])
    const locations = new Set()
    const rows = []
    function record(path, line, value, dynamic) {
        const key = `${path}:${line}`
        if (locations.has(key)) return
        locations.add(key)
        const category = classify(repo, path, value, legacy, dynamic)
        rows.push({ repo, ref, path, line: Number(line), value: value.slice(0, 4096), category,
            network: category === 'UNRESOLVED' ? null : ['LEGACY_NETWORK', 'AUDIT_ONLY'].includes(category),
            validation: category === 'LEGACY_NETWORK' ? (repo === ide ? 'T04, T22' : 'T02, T17, documented historical workflow restriction')
                : category === 'UNRESOLVED' ? 'T18 requires individual review' : 'T18 source inspection' })
    }
    // With -z Git delimits paths and line numbers with NUL, and matching lines with LF.
    const entries = /([^\0]+)\0(\d+)\0([^\n]*)\n/g
    let offset = 0
    for (const match of matches.matchAll(entries)) {
        requireEvidence(match.index === offset, 'Malformed git grep output')
        offset += match[0].length
        record(match[1].slice(ref.length + 1), match[2], match[3], false)
    }
    requireEvidence(offset === matches.length, 'Incomplete git grep output')
    const ownerFiles = git(cwd, ['grep', '-a', '-i', '-l', '-z', owner, ref, '--'], [0, 1])
    for (const item of ownerFiles.split('\0').filter(Boolean)) {
        const path = item.slice(ref.length + 1)
        if (!code.test(path) || /^(?:package-lock\.json|Cargo\.lock)$/.test(path)) continue
        const lines = git(cwd, ['show', `${ref}:${path}`]).split('\n')
        for (const [index, line] of lines.entries()) {
            if (ownerPattern.test(line) || !repoToken.test(line)) continue
            if (!lines.some(value => ownerPattern.test(value) && /['"`]peterisdev42['"`]/i.test(value))) continue
            record(path, index + 1, line, true)
        }
    }
    return rows
}

export function retainedPlans(directory, git, cwd) {
    if (!directory) return []
    return readdirSync(directory, { recursive: true }).filter(name => /(?:plan|release.*state).*\.json$/i.test(name))
        .flatMap(name => {
            const path = join(directory, name)
            const payload = JSON.parse(readFileSync(path, 'utf8'))
            const commit = payload.sourceCommit ?? payload.plan?.sourceCommit
            if (!commit) return []
            requireEvidence(/^[a-f0-9]{40}$/.test(commit) && git(cwd, ['cat-file', '-t', commit]).trim() === 'commit',
                `Cannot audit retained source commit for ${name}`)
            return [{ name, commit }]
        })
}

export function verifyPriorArchive(git, directory) {
    const verified = priorNames.map(name => {
        const path = join(directory, 'sources', name)
        const restored = join(path, 'restore.git')
        const bundle = join(path, 'repository.bundle')
        requireEvidence(existsSync(join(path, 'refs.txt')), `Missing archived refs for ${name}`)
        git(restored, ['bundle', 'verify', bundle])
        const refs = readRefs(git(restored, ['bundle', 'list-heads', bundle]))
        const archived = readRefs(readFileSync(join(path, 'refs.txt'), 'utf8'))
        for (const [ref, sha] of Object.entries(archived)) {
            requireEvidence(refs[ref] === sha, `Incomplete prior bundle ${name} ${ref}`)
        }
        for (const sha of new Set(Object.values(refs))) git(restored, ['cat-file', '-t', sha])
        git(restored, ['fsck', '--full', '--no-reflogs'])
        return { name, bundle, refs }
    })
    const worktree = join(directory, 'sources/openscad/submodules/Clipper2/worktree')
    requireEvidence(git(worktree, ['rev-parse', 'HEAD']).trim() === clipper &&
        !git(worktree, ['status', '--porcelain']).trim(), 'Clipper2 pinned recovery is missing or dirty')
    return { verified, clipper }
}
