// One-time native runner handoff for the Microsoft 0.1.0 release.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { downloadAndUnzipVSCode, runVSCodeCommand, SilentReporter } from '@vscode/test-electron'
import { readJson, requireRelease, run, sha256, writeJson } from './common/io.mjs'
import { digest, validateArtifacts, validatePlan } from './common/schema.mjs'
import { hostTarget, targets } from './common/target-matrix.mjs'
import { unpackLsp } from './build/verify.mjs'

const [command, ...args] = process.argv.slice(2)

if (command === 'seal' || command === 'open') {
    const [input, output] = args
    const rawKey = process.env.SCAD_RUNTIME_HANDOFF_KEY
    requireRelease(/^[0-9a-f]{64}$/.test(rawKey ?? ''), 'Missing one-time runtime handoff key')
    const key = Buffer.from(rawKey, 'hex')
    const bytes = readFileSync(input)
    if (command === 'seal') {
        const nonce = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', key, nonce)
        const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()])
        writeFileSync(output, Buffer.concat([nonce, cipher.getAuthTag(), encrypted]), { flag: 'wx' })
    } else {
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
        decipher.setAuthTag(bytes.subarray(12, 28))
        const archive = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()])
        writeFileSync(output, archive, { flag: 'wx' })
    }
} else if (command === 'code-path') {
    const [target, folder, evidence] = args
    requireRelease(hostTarget === target, 'Unexpected VS Code runner architecture')
    const options = { version: '1.149.0', reporter: new SilentReporter() }
    const executable = await downloadAndUnzipVSCode(options)
    const version = (await runVSCodeCommand(['--version'], options)).stdout.trim().split(/\r?\n/)
    requireRelease(version[0] === options.version && version[2] === process.arch, 'Unexpected VS Code version or architecture')
    const manifest = readJson(join(folder, 'release-artifacts.json'))
    const artifact = manifest.artifacts.find(item => item.target === target)
    const bytes = readFileSync(join(folder, artifact.file))
    requireRelease(sha256(bytes) === artifact.sha256, 'VSIX changed before runtime identity probe')
    const binary = await unpackLsp(bytes, target)
    requireRelease(sha256(binary) === artifact.lspSha256, 'LSP changed before runtime identity probe')
    const lsp = join(folder, targets[target].executable)
    writeFileSync(lsp, binary, { mode: 0o755, flag: 'wx' })
    const lspVersion = run(lsp, ['--version'], { timeout: 10000 }).trim()
    requireRelease(/^openscad-lsp [0-9][0-9.a-z+-]*$/i.test(lspVersion), 'Unexpected LSP version output')
    writeJson(evidence, { target, vscodeVersion: version[0], vscodeCommit: version[1], vscodeArch: version[2],
        lspVersion, lspSha256: artifact.lspSha256, vsixSha256: artifact.sha256, artifactsSha256: digest(manifest) })
    console.log(executable)
} else if (command === 'plan') {
    const [planPath] = args
    const plan = validatePlan(readJson(planPath))
    requireRelease(plan.schemaVersion === 2 && plan.plannedMarkets.join() === 'vscode' &&
        plan.repository === 'peterisdev42/scad-ai-ide' && plan.releaseId === 'scad-ai-ide-v0.1.0' &&
        plan.preRelease && plan.targets.length === 4 && !plan.status && !plan.offlineMock &&
        plan.sourceCommit === process.env.GITHUB_SHA && digest(plan) === process.env.EXPECTED_PLAN,
    'Runner requires the reserved four-target Microsoft 0.1.0 Preview Plan')
} else if (command === 'assemble') {
    const [folder, receiptFolder] = args
    const plan = validatePlan(readJson(join(folder, 'release-plan.json')))
    const artifacts = plan.targets.map(target => {
        const result = readJson(join(receiptFolder, `${target}.json`))
        const [artifact] = result.artifacts
        requireRelease(result.status === 'partial' && result.artifacts.length === 1 && artifact.target === target,
            'Build receipt did not produce exactly one expected target')
        const bytes = readFileSync(join(folder, artifact.file))
        requireRelease(sha256(bytes) === artifact.sha256 && bytes.length === artifact.sizeBytes,
            'Build receipt SHA-256 or size mismatch')
        return artifact
    })
    const manifest = validateArtifacts({ schemaVersion: 1, releaseId: plan.releaseId, planSha256: digest(plan),
        version: plan.version, channel: plan.channel, sourceCommit: plan.sourceCommit, artifacts }, plan)
    writeJson(join(folder, 'release-artifacts.json'), manifest, { immutable: true })
} else {
    requireRelease(false, 'Unknown native runtime handoff operation')
}
