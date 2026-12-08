import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateFreeze, validateInputs, dispatchRecords } from '../publish/remote.mjs'
import { canonical } from '../common/io.mjs'
import { githubClient, productionConfig, requestStatus } from '../publish/github-draft.mjs'
import { exceptionVariable, productionPolicy, workflowPath } from '../publish/production-policy.mjs'
import { trustedVscodeProvider } from '../publish/providers.mjs'
import { fixturePlan } from './fixtures.mjs'

const hash = 'a'.repeat(64)
const freeze = { schemaVersion: 1, releaseId: 'scad-ai-ide-v0.1.0', releaseDatabaseId: 42,
    repository: 'peterisdev42/scad-ai-ide', planSha256: hash, artifactsSha256: hash, tagObject: 'b'.repeat(40),
    files: ['release-plan.json', 'release-artifacts.json', 'x.vsix'].map((name, i) => ({ name, id: i+1, size: 10, sha256: hash })) }
const inputs = { release_id: freeze.releaseId, release_database_id: '42', freeze_asset_id: '88',
    freeze_sha256: hash, request_id: '12345678-1234-1234-1234-123456789abc', workflow_sha: 'a'.repeat(40),
    plan_sha256: hash, artifacts_sha256: hash, market: 'vscode' }

const preview = fixturePlan({ version: '0.1.0', schemaVersion: 2, plannedMarkets: ['vscode'], sourceCommit: 'b'.repeat(40) })
const exception = { schemaVersion: 1, repository: preview.repository, market: 'vscode', releaseId: preview.releaseId,
    version: preview.version, channel: preview.channel, sourceCommit: preview.sourceCommit, workflowCommit: inputs.workflow_sha,
    expiresAt: '2026-12-08T12:00:00Z' }
const now = Date.parse('2026-12-08T10:00:00Z')

test('production exception needs exact scope, real protection state and a bounded UTC expiry', () => {
    const rawException = JSON.stringify(exception)
    const policy = { rawException, protectedRef: false, plan: preview, workflowCommit: inputs.workflow_sha }
    assert.equal(productionPolicy(policy, now), 'exception')
    assert.equal(productionPolicy({ protectedRef: true }, now), 'protected')
    for (const value of [undefined, '', '{', 'null', rawException.replace('{', '{"market":"vscode",')]) {
        assert.throws(() => productionPolicy({ ...policy, rawException: value }, now), /exception/i)
    }
    for (const edit of [{ market: 'all' }, { market: 'openvsx' }, { repository: 'fork/scad-ai-ide' }, { version: '0.1.1' },
        { releaseId: 'scad-ai-ide-v0.1.1' }, { channel: 'stable' }, { workflowCommit: '*' }, { sourceCommit: 'a'.repeat(40) },
        { expiresAt: '2026-12-10T12:00:00Z' }, { expiresAt: '2026-12-08T09:59:59Z' },
        { expiresAt: '2026-12-08T12:00:00+00:00' }, { expiresAt: '2026-12-08T10:00:00Z' }, { unexpected: true }]) {
        assert.throws(() => productionPolicy({ ...policy, rawException: JSON.stringify({ ...exception, ...edit }) }, now), /exception/i)
    }
    for (const edit of [{ version: '0.1.1' }, { channel: 'stable' }, { plannedMarkets: ['vscode', 'openvsx'] },
        { sourceCommit: 'c'.repeat(40) }, { targets: ['darwin-arm64'] }, { offlineMock: true }, { schemaVersion: 1 }]) {
        assert.throws(() => productionPolicy({ ...policy, plan: { ...preview, ...edit } }, now), /does not match/)
    }
    assert.throws(() => productionPolicy({ ...policy, workflowCommit: 'c'.repeat(40) }, now), /does not match/)
    assert.throws(() => productionPolicy({ ...policy, protectedRef: undefined }, now), /exception/)
})

test('authenticated GitHub preflight retains Publisher, enablement and active workflow checks', () => {
    let protectedRef = false
    const settings = new Map([['SCAD_MARKETPLACE_ENABLE_VSCODE', 'true'], ['SCAD_MARKETPLACE_PUBLISHER', preview.extension.publisher]])
    let workflowState = 'active'
    const client = { api: endpoint => {
        const key = endpoint.split('/').at(-1)
        if (key === 'main') return { protected: protectedRef, commit: { sha: inputs.workflow_sha } }
        if (key === 'release-publish.yml') return { state: workflowState, path: workflowPath }
        return settings.has(key) ? { value: settings.get(key) } : null
    } }
    assert.throws(() => productionConfig(client, preview), /exception/)
    settings.set(exceptionVariable, JSON.stringify({ ...exception, expiresAt: new Date(Date.now() + 3600000).toISOString() }))
    assert.equal(productionConfig(client, preview).mode, 'exception')
    settings.set('SCAD_MARKETPLACE_ENABLE_VSCODE', 'false')
    assert.throws(() => productionConfig(client, preview), /enablement/)
    settings.set('SCAD_MARKETPLACE_ENABLE_VSCODE', 'true')
    assert.throws(() => productionConfig(client, { ...preview, extension: { publisher: 'wrong' } }), /Publisher/)
    workflowState = 'disabled_manually'
    assert.throws(() => productionConfig(client, preview), /not active/)
    workflowState = 'active'
    settings.delete(exceptionVariable)
    assert.throws(() => productionConfig(client, preview), /exception/)
    protectedRef = true
    assert.equal(productionConfig(client, preview).mode, 'protected')
})

test('OIDC provider rechecks workflow bindings and the exception before invoking VSCE', async () => {
    const environment = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: preview.repository, GITHUB_REF: 'refs/heads/main',
        GITHUB_REF_PROTECTED: 'false', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: inputs.workflow_sha,
        GITHUB_WORKFLOW_SHA: inputs.workflow_sha, GITHUB_WORKFLOW_REF: preview.repository + '/' + workflowPath + '@refs/heads/main',
        SCAD_MARKETPLACE_ENABLE_VSCODE: 'true', SCAD_MARKETPLACE_PUBLISHER: preview.extension.publisher,
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://example.invalid', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture',
        [exceptionVariable]: JSON.stringify({ ...exception, expiresAt: new Date(Date.now() + 3600000).toISOString() }) }
    let calls = 0
    const options = { plan: preview, workflowCommit: inputs.workflow_sha, environment, invoke: async () => { calls++; return { pass: true } } }
    for (const edit of [{ GITHUB_REF: 'refs/heads/preview' }, { GITHUB_REPOSITORY: 'fork/scad-ai-ide' },
        { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_WORKFLOW_REF: 'different.yml' }, { GITHUB_WORKFLOW_SHA: preview.sourceCommit },
        { GITHUB_SHA: preview.sourceCommit }, { SCAD_MARKETPLACE_ENABLE_VSCODE: 'false' }, { SCAD_MARKETPLACE_PUBLISHER: 'other' }]) {
        const provider = trustedVscodeProvider('/fixture', { ...options, environment: { ...environment, ...edit } })
        await assert.rejects(provider.authenticate(preview.extension.publisher), /context/)
    }
    const provider = trustedVscodeProvider('/fixture', options)
    await assert.rejects(trustedVscodeProvider('/fixture', { ...options, plan: { ...preview, status: 'draft-unreserved' } })
        .authenticate(preview.extension.publisher), /context/)
    await provider.authenticate(preview.extension.publisher)
    assert.equal(calls, 0)
    await assert.rejects(provider.upload('preview.vsix', false), /channel/)
    await provider.upload('preview.vsix', true)
    environment[exceptionVariable] = JSON.stringify({ ...exception, expiresAt: new Date(Date.now() - 1000).toISOString() })
    await assert.rejects(provider.upload('preview.vsix', true), /expired/)
    assert.equal(calls, 1)
})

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

test('remote validation transport permits only bodyless reads even with a draft-capable GitHub token', () => {
    let calls = 0
    const client = githubClient({ readOnly: true, invoke: () => {
        calls++
        return { status: 0, stdout: Buffer.from('{}') }
    } })
    const endpoint = 'repos/peterisdev42/scad-ai-ide/releases/42'
    assert.throws(() => client.api(endpoint, { method: 'DELETE' }), /read-only/)
    assert.throws(() => client.api(endpoint, { data: {} }), /read-only/)
    assert.equal(calls, 0)
    assert.deepEqual(client.api(endpoint), {})
    assert.equal(calls, 1)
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
