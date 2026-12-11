import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { git, readJson, requireRelease, sha256, writeJson } from './common/io.mjs'
import { digest, validateArtifacts, validatePlan, versionChannel } from './common/schema.mjs'
import { hostTarget, targetNames } from './common/target-matrix.mjs'
import { buildRelease, verifyRelease } from './build/build.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))

// No Marketplace query, reservation, token or upload is required for a GitHub package.
export function makePlan({ manifest, version, publisher, sourceCommit, targets }) {
    const channel = versionChannel(version)
    requireRelease(version !== '0.0.0', 'Choose a release version greater than 0.0.0')
    requireRelease(!manifest.publisher || manifest.publisher === publisher, 'Publisher differs from package.json')
    return validatePlan({
        schemaVersion: 2, plannedMarkets: ['vscode', 'openvsx'],
        repository: 'peterisdev42/scad-ai-ide',
        extension: { publisher, name: manifest.name }, version, channel,
        preRelease: channel === 'preview', sourceCommit, tag: 'v' + version,
        releaseId: manifest.name + '-v' + version, targets,
        changeAnalysis: { changeLevel: 'none', summary: 'Maintainer-selected GitHub package version',
            evidence: [], confidence: 1, needsReview: false },
        status: 'draft-unreserved',
    })
}

export function assembleManifest(plan, receipts, { packageOnly = false } = {}) {
    validatePlan(plan)
    const artifacts = plan.targets.map(target => {
        const result = receipts[target]
        requireRelease(result?.planSha256 === digest(plan) && result.status === 'partial' &&
            result.artifacts?.length === 1 && result.artifacts[0].target === target,
        'Missing or mismatched native build receipt: ' + target, 5)
        const item = result.artifacts[0]
        for (const key of ['compile', 'binary-header']) {
            requireRelease(item.validation?.[key] === 'pass', 'Native build not passed: ' + target + ' ' + key, 5)
        }
        for (const key of ['cli-smoke', 'lsp-stdio', 'vsix-install']) {
            const expected = packageOnly ? 'not-run' : 'pass'
            requireRelease(item.validation?.[key] === expected, 'Unexpected runtime validation: ' + target + ' ' + key, 5)
        }
        return item
    })
    return validateArtifacts({ schemaVersion: 1, releaseId: plan.releaseId, planSha256: digest(plan),
        version: plan.version, channel: plan.channel, sourceCommit: plan.sourceCommit, artifacts }, plan)
}

// Public checksums must be usable with only the files attached to GitHub Release.
export function publicChecksums(plan, manifest) {
    validateArtifacts(manifest, plan)
    return [...manifest.artifacts].sort((a, b) => a.file.localeCompare(b.file))
        .map(item => item.sha256 + '  ' + item.file).join('\n') + '\n'
}

async function main() {
    const [command, ...args] = process.argv.slice(2)
    const { values: options } = parseArgs({ args, options: {
        version: { type: 'string' }, publisher: { type: 'string' }, out: { type: 'string' },
        target: { type: 'string' }, plan: { type: 'string' }, 'vscode-executable': { type: 'string' },
        'package-only': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
    }, strict: true })
    if (options.help) {
        console.log('local --version X.Y.Z --publisher ID [--out DIR] [--vscode-executable PATH]\n' +
            'plan --version X.Y.Z --publisher ID --out DIR\n' +
            'build --plan FILE --target TARGET --out DIR (--vscode-executable PATH | --package-only)\n' +
            'assemble --plan FILE --out DIR [--package-only]')
        return
    }
    requireRelease(['local', 'plan', 'build', 'assemble'].includes(command), 'Unknown packaging command')
    const packageOnly = options['package-only'] === true
    requireRelease(!packageOnly || ['build', 'assemble'].includes(command), '--package-only is only for build and assemble')
    requireRelease(!packageOnly || !options['vscode-executable'], '--package-only cannot be combined with --vscode-executable')
    const sourceCommit = git(root, ['rev-parse', 'HEAD'])
    if (command === 'local' || command === 'plan') {
        requireRelease(options.version && options.publisher, '--version and --publisher are required')
        requireRelease(!git(root, ['status', '--porcelain', '--untracked-files=normal']), 'Commit or remove local changes before packaging')
        const plan = makePlan({ manifest: readJson(join(root, 'package.json')), version: options.version,
            publisher: options.publisher, sourceCommit, targets: command === 'local' ? [hostTarget] : targetNames })
        const out = resolve(options.out ?? join(root, 'releases', plan.version))
        mkdirSync(out, { recursive: true })
        const planPath = join(out, 'release-plan.json')
        writeJson(planPath, plan, { immutable: true })
        if (command === 'local') {
            const result = await buildRelease(root, plan, planPath, { out, allowUnreserved: true,
                vscodeExecutable: options['vscode-executable'] })
            requireRelease(result.code === 0, 'Local package smoke failed', 5)
            console.log(JSON.stringify(result, null, 2))
        } else console.log(planPath)
        return
    }
    requireRelease(options.plan && options.out, '--plan and --out are required')
    const plan = validatePlan(readJson(options.plan))
    requireRelease(plan.sourceCommit === sourceCommit && plan.targets.join() === targetNames.join(),
        'Expected the current source commit and complete native target matrix')
    const out = resolve(options.out)
    if (command === 'build') {
        requireRelease(options.target === hostTarget && (packageOnly || options['vscode-executable']), 'Native target and explicit validation mode are required')
        const result = await buildRelease(root, plan, options.plan, { out, allowUnreserved: true,
            target: [hostTarget], vscodeExecutable: options['vscode-executable'], packageOnly })
        requireRelease(result.code === 0 && result.artifacts[0].validation['vsix-install'] === (packageOnly ? 'not-run' : 'pass'), 'Native build or smoke failed', 5)
        writeJson(join(out, hostTarget + '.json'), { ...result, planSha256: digest(plan) }, { immutable: true })
        return
    }
    const receipts = Object.fromEntries(plan.targets.map(target => [target, readJson(join(out, target + '.json'))]))
    const manifest = assembleManifest(plan, receipts, { packageOnly })
    const manifestPath = join(out, 'release-artifacts.json')
    writeJson(manifestPath, manifest, { immutable: true })
    await verifyRelease(root, plan, manifest, manifestPath, {})
    writeFileSync(join(out, 'SHA256SUMS.txt'), publicChecksums(plan, manifest), { flag: 'wx' })
    const evidence = ['release-plan.json', 'release-artifacts.json', ...plan.targets.map(target => target + '.json')].sort()
    writeFileSync(join(out, 'BUILD-EVIDENCE-SHA256SUMS.txt'), evidence.map(name =>
        sha256(readFileSync(join(out, name))) + '  ' + name).join('\n') + '\n', { flag: 'wx' })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try { await main() } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
