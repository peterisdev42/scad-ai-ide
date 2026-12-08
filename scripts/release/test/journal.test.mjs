import assert from 'node:assert/strict'
import { test } from 'node:test'
import { journal, journalNames } from '../publish/journal.mjs'
import { fixturePlan } from './fixtures.mjs'

function fixture() {
    const assets = new Map(), refs = new Map()
    const backend = {
        read: async name => assets.get(name) ?? null,
        create: async (name, bytes) => { assert(!assets.has(name)); assets.set(name, bytes) },
        anchor: async ref => refs.get(ref) ?? null,
        createAnchor: async (ref, sha) => { assert(!refs.has(ref)); refs.set(ref, sha) },
    }
    const plan = fixturePlan()
    const artifact = { target: 'darwin-arm64', sha256: 'b'.repeat(64) }
    const make = () => journal(backend, plan, artifact, 'c'.repeat(64), 'request')
    return { assets, refs, backend, make, names: journalNames(plan, artifact.target) }
}

test('journal persists attempt across separate processes and prevents replay', async () => {
    const { make } = fixture()
    await make().claim()
    await assert.rejects(make().claim(), /already attempted/)
    await make().acknowledge()
    await make().verify()
    await make().verify()
    assert((await make().inspect()).verified)
})
test('journal fails closed on missing assets, corrupted binding and unconfirmed anchor', async () => {
    const { make, assets, names } = fixture()
    await make().claim()
    assets.delete(names.intent)
    await assert.rejects(make().inspect(), /inconsistent/)
    const second = fixture()
    second.backend.createAnchor = async () => { throw new Error('simulated write failure') }
    await assert.rejects(second.make().claim(), /write failure/)
    await assert.rejects(second.make().claim(), /inconsistent/)
})
