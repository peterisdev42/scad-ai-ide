import test from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, assembleManifest, publicChecksums } from '../github-release.mjs'
import { digest, artifactFilename } from '../common/schema.mjs'
import { targetNames, targets } from '../common/target-matrix.mjs'
const input = { manifest: { name: 'scad-ai-ide' }, version: '0.1.0', publisher: 'example',
    sourceCommit: 'a'.repeat(40), targets: targetNames }
test('GitHub plan uses explicit identity and existing channel convention', () => {
    const plan = makePlan(input)
    assert.equal(plan.preRelease, true)
    assert.equal(plan.status, 'draft-unreserved')
    assert.equal(makePlan({ ...input, version: '0.2.0' }).preRelease, false)
    assert.throws(() => makePlan({ ...input, version: '0.01.0' }))
    assert.throws(() => makePlan({ ...input, publisher: '' }))
    assert.throws(() => makePlan({ ...input, manifest: { ...input.manifest, publisher: 'different' } }))
})
test('assembly requires every native target, matching plan and successful runtime tests', () => {
    const plan = makePlan(input)
    const receipts = Object.fromEntries(targetNames.map(target => [target, {
        status: 'partial', planSha256: digest(plan), artifacts: [{
            target, file: artifactFilename(plan, target), lspTriple: targets[target].triple,
            sha256: 'a'.repeat(64), lspSha256: 'b'.repeat(64), sizeBytes: 1, verified: true,
            validation: { compile: 'pass', 'binary-header': 'pass', 'cli-smoke': 'pass', 'lsp-stdio': 'pass',
                'vsix-install': 'pass', machine: 'test', reason: '' },
        }],
    }]))
    const manifest = assembleManifest(plan, receipts)
    assert.equal(manifest.artifacts.length, 4)
    const lines = publicChecksums(plan, manifest).trimEnd().split('\n')
    assert.equal(lines.length, 4)
    assert.deepEqual(lines.map(line => line.split('  ')[1]).sort(), targetNames.map(target => artifactFilename(plan, target)).sort())
    assert.ok(lines.every(line => /^[a-f0-9]{64}  .+\.vsix$/.test(line)))
    const target = targetNames[0]
    assert.throws(() => assembleManifest(plan, { ...receipts, [target]: undefined }))
    assert.throws(() => assembleManifest(plan, { ...receipts, [target]: { ...receipts[target], planSha256: 'b'.repeat(64) } }))
    receipts[target].artifacts[0].validation['vsix-install'] = 'not-run'
    assert.throws(() => assembleManifest(plan, receipts))
})

test('package-only assembly records skipped runtime checks but rejects failures and missing build evidence', () => {
    const plan = makePlan(input)
    const receipts = Object.fromEntries(targetNames.map(target => [target, {
        status: 'partial', planSha256: digest(plan), artifacts: [{
            target, file: artifactFilename(plan, target), lspTriple: targets[target].triple,
            sha256: 'a'.repeat(64), lspSha256: 'b'.repeat(64), sizeBytes: 1, verified: true,
            validation: { compile: 'pass', 'binary-header': 'pass', 'cli-smoke': 'not-run', 'lsp-stdio': 'not-run',
                'vsix-install': 'not-run', machine: 'test', reason: 'Package-only release; runtime validation belongs to CI' },
        }],
    }]))
    assert.equal(assembleManifest(plan, receipts, { packageOnly: true }).artifacts.length, 4)
    assert.throws(() => assembleManifest(plan, receipts))
    const validation = receipts[targetNames[0]].artifacts[0].validation
    validation['vsix-install'] = 'fail'
    assert.throws(() => assembleManifest(plan, receipts, { packageOnly: true }))
    validation['vsix-install'] = 'not-run'
    validation.compile = 'fail'
    assert.throws(() => assembleManifest(plan, receipts, { packageOnly: true }))
})
