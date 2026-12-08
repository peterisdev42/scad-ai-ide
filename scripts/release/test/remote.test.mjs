import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateFreeze, validateInputs, dispatchRecords } from '../publish/remote.mjs'
import { canonical } from '../common/io.mjs'
import { githubClient, requestStatus } from '../publish/github-draft.mjs'

const hash = 'a'.repeat(64)
const freeze = { schemaVersion: 1, releaseId: 'scad-ai-ide-v0.1.0', releaseDatabaseId: 42,
    repository: 'peterisdev42/scad-ai-ide', planSha256: hash, artifactsSha256: hash, tagObject: 'b'.repeat(40),
    files: ['release-plan.json', 'release-artifacts.json', 'x.vsix'].map((name, i) => ({ name, id: i+1, size: 10, sha256: hash })) }
const inputs = { release_id: freeze.releaseId, release_database_id: '42', freeze_asset_id: '88',
    freeze_sha256: hash, request_id: '12345678-1234-1234-1234-123456789abc', workflow_sha: 'a'.repeat(40),
    plan_sha256: hash, artifacts_sha256: hash, market: 'vscode' }

test('freeze rejects path traversal, duplicate ids, scope and unknown fields', () => {
    assert.equal(validateFreeze(freeze), freeze)
    for (const name of ['../x.vsix', 'a/b', 'a..b']) {
        const bad = structuredClone(freeze); bad.files[2].name = name
        assert.throws(() => validateFreeze(bad))
    }
    const bad = structuredClone(freeze); bad.files[2].id = 1
    assert.throws(() => validateFreeze(bad))
    assert.throws(() => validateFreeze({ ...freeze, url: 'https://example.invalid' }))
})
test('dispatch strictly validates IDs, hashes, market and unknown fields', () => {
    assert.equal(validateInputs(inputs), inputs)
    for (const edit of [{ market: 'all' }, { freeze_asset_id: '1e3' }, { request_id: 'bad' },
        { workflow_sha: 'main' }, { arbitrary: true }]) assert.throws(() => validateInputs({ ...inputs, ...edit }))
})
test('GitHub client never forwards OIDC or Marketplace credentials and refuses foreign URLs', () => {
    const calls = []
    const client = githubClient({ environment: { PATH: '/bin', GH_TOKEN: 'fake-gh',
        VSCE_PAT: 'fake-pat', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fake-oidc', NODE_OPTIONS: '--invalid' },
        invoke: (...args) => { calls.push(args); return { status: 0, stdout: Buffer.from('{"ok":true}') } } })
    assert.deepEqual(client.api('repos/peterisdev42/scad-ai-ide/branches/main'), { ok: true })
    assert.equal(calls[0][2].env.GH_TOKEN, 'fake-gh')
    for (const key of ['VSCE_PAT', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN', 'NODE_OPTIONS']) assert.equal(calls[0][2].env[key], undefined)
    assert.throws(() => client.api('https://example.invalid/'), /Unexpected/)
})

test('dispatch records are immutable, contiguous and bound to the same release', () => {
    const item = Buffer.from(canonical({ schemaVersion: 1, inputs }))
    const assets = new Map([['marketplace-dispatch-000001.json', item]])
    const backend = { list: () => [...assets.keys()].map(name => ({ name })), read: name => assets.get(name) }
    assert.deepEqual(dispatchRecords(backend, { release_id: inputs.release_id }), [inputs])
    assert.throws(() => dispatchRecords(backend, { release_id: 'scad-ai-ide-v0.1.1' }), /binding/)
    assets.set('marketplace-dispatch-000003.json', item)
    assert.throws(() => dispatchRecords(backend, {}), /sequence/)
    assets.delete('marketplace-dispatch-000003.json')
    assets.set('marketplace-dispatch-000002.json', item)
    assert.throws(() => dispatchRecords(backend, {}), /binding/)
})

test('skipped publishing jobs never count as a successful publication', () => {
    let published = false
    const client = { api: endpoint => endpoint.includes('/jobs?') ?
        { total_count: 2, jobs: [{ name: 'validate', conclusion: 'success' },
            { name: 'publish', conclusion: published ? 'success' : 'skipped' }] } :
        { workflow_runs: [{ display_title: 'Marketplace ' + inputs.release_id + ' ' + inputs.request_id,
            head_branch: 'main', id: 42, status: 'completed', conclusion: 'success' }] } }
    assert.equal(requestStatus(client, inputs.release_id, inputs.request_id).code, 6)
    published = true
    assert.equal(requestStatus(client, inputs.release_id, inputs.request_id).code, 0)
})
