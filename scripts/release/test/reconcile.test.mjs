import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareMarket, queryMarket } from '../reconcile.mjs'
import { sha256 } from '../common/io.mjs'

const plan = { extension: { publisher: 'example', name: 'scad-ai-ide' }, version: '0.1.0',
    preRelease: true, targets: ['darwin-arm64'] }
const bytes = Buffer.from('vsix')
const artifact = { target: 'darwin-arm64', sha256: sha256(bytes), sizeBytes: bytes.length }
const versions = [{ version: plan.version, target: artifact.target, preRelease: true }]

test('read-only reconciliation distinguishes missing, conflicting and matching artifacts', async () => {
    const provider = { download: async () => bytes }
    assert.equal((await compareMarket(provider, plan, artifact, versions)).status, 'present-matching')
    assert.equal((await compareMarket(provider, plan, artifact, [])).status, 'missing')
    assert.equal((await compareMarket(provider, plan, artifact, null)).status, 'unknown')
    assert.equal((await compareMarket(provider, plan, artifact, [{ ...versions[0], preRelease: false }])).status, 'conflict')
    assert.equal((await compareMarket({ download: async () => Buffer.from('different') }, plan, artifact, versions)).status, 'conflict')
    assert.equal((await queryMarket({ query: async () => ({ complete: false }) }, plan)), null)
})
