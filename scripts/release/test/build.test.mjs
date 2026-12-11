import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { platform, tmpdir } from 'node:os'
import { test } from 'node:test'
import { strToU8, strFromU8 } from 'fflate'
import { cargoBuildArgs, frozenSubmodules, initializeStage } from '../build/build.mjs'
import { migratedLegalAssets, releaseAssets } from '../build/assets.mjs'
import { verifyVsix } from '../build/verify.mjs'
import { withVsixSmokeRoot } from '../build/smoke.mjs'
import { attempt, git, GitCommandError, sha256, writeJson } from '../common/io.mjs'
import { digest } from '../common/schema.mjs'
import { hostTarget, lspPath, targetNames, targets } from '../common/target-matrix.mjs'
import { prepublish } from '../prepublish.mjs'
import { binaryFixture, fixturePlan, zipFixture } from './fixtures.mjs'

function temp(t) {
    const root = mkdtempSync(join(tmpdir(), 'scad-release-build-test-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    return root
}

test('macOS activation uses a short unique profile even for deeply nested builds and cleans it up', { skip: platform() !== 'darwin' }, () => {
    const deep = join(tmpdir(), 'long-checkout-'.repeat(15), 'profile')
    let first, second
    withVsixSmokeRoot(deep, root => {
        first = root
        assert.ok(Buffer.byteLength(join(root, 'profile', '1.14-main.sock')) <= 103)
        assert.ok(existsSync(root))
        writeFileSync(join(root, 'activated'), 'activated')
        withVsixSmokeRoot(deep, other => {
            second = other
            assert.notEqual(other, root)
            assert.ok(existsSync(other))
        })
        assert.equal(existsSync(second), false)
        assert.equal(readFileSync(join(root, 'activated'), 'utf8'), 'activated')
    })
    assert.equal(existsSync(first), false)
    let failed
    assert.throws(() => withVsixSmokeRoot(deep, root => {
        failed = root
        throw new Error('activation failed')
    }), /activation failed/)
    assert.equal(existsSync(failed), false)
})

test('other hosts preserve the existing smoke workspace', () => {
    for (const host of ['linux', 'win32']) {
        assert.equal(withVsixSmokeRoot('original-workspace', root => root, host), 'original-workspace')
    }
})

test('each target has a distinct Cargo triple and VSIX layout', async () => {
    const plan = fixturePlan()
    for (const target of targetNames) {
        const args = cargoBuildArgs(target, 'source', 'output')
        assert.equal(args[args.indexOf('--target') + 1], targets[target].triple)
        assert.deepEqual(args.slice(0, args.indexOf('--locked')), hostTarget === target ? ['build'] : targets[target].cross)
        const { bytes } = zipFixture(plan, target)
        assert.equal((await verifyVsix(bytes, plan, target)).sha256, sha256(bytes))
        await assert.rejects(verifyVsix(bytes, plan, targetNames.find(item => item !== target)), /target mismatch/)
    }
})

test('staging verifies the receipt, does not invoke build commands, and preserves the development hook', t => {
    const root = temp(t)
    const plan = fixturePlan()
    const target = 'win32-x64'
    const lsp = binaryFixture(target)
    const stage = (asset, data) => {
        const path = join(root, asset)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, data)
    }
    for (const asset of releaseAssets) stage(asset, 'fixture')
    stage(lspPath(target), lsp)
    stage('package.json', JSON.stringify({ ...plan.extension, version: plan.version }))
    mkdirSync(join(root, '.release-work'))
    const path = join(root, '.release-work', 'staging.json')
    writeJson(path, { root: realpathSync(root), plan, planSha256: digest(plan), target, lspSha256: sha256(lsp) })
    const env = { SCAD_RELEASE_STAGING: '1', SCAD_RELEASE_RECEIPT: path }
    prepublish(root, env, () => assert.fail('staging called a build command'))
    stage('server/linux-x64/openscad-lsp', 'wrong target')
    assert.throws(() => prepublish(root, env, () => assert.fail('staging called a build command')), /one target/)
    const calls = []
    prepublish(root, {}, args => calls.push(args))
    assert.deepEqual(calls, [['run', 'build:lsp'], ['run', 'package']])
})

test('release CLI parses and exposes only supported commands', () => {
    const syntax = spawnSync(process.execPath, ['--check', 'scripts/release/cli.mjs'], { encoding: 'utf8' })
    assert.equal(syntax.status, 0, syntax.stderr)
    const result = spawnSync(process.execPath, ['scripts/release/cli.mjs', '--help'], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const { commands } = JSON.parse(result.stdout)
    assert.ok(commands.includes('build') && commands.includes('verify') && commands.includes('reconcile'))
    assert.ok(!commands.some(command => /^(publish|deploy|resume|version reserve)(:|$)/.test(command)))
})

test('invalid targets are rejected before opening any plan or spawning a tool', async () => {
    for (const target of ['win32-arm64', 'win32-x64; id', '../linux-x64']) {
        const result = await attempt(process.execPath, ['scripts/release/cli.mjs', 'build', '--target', target, '--json'])
        assert.equal(result.pass, false)
        assert.ok(result.stdout.trim(), 'Release CLI returned no structured error; check CLI startup and syntax')
        assert.equal(JSON.parse(result.stdout).code, 2)
        assert.match(JSON.parse(result.stdout).error, /target/)
    }
})

test('VSIX integrity rejects unsafe paths, symlinks, excess sizes and corrupted metadata', async () => {
    const plan = fixturePlan({ version: '0.4.0' })
    const target = 'linux-x64'
    assert.equal((await verifyVsix(zipFixture(plan, target).bytes, plan, target)).verified, true)
    const failures = [
        [files => { files['../escape'] = strToU8('x') }, /ZIP/],
        [files => { files['extension/.env'] = strToU8('x') }, /sensitive/],
        [files => { files['extension/docs/cad/evidence/file'] = strToU8('x') }, /sensitive/],
        [files => { files['extension/site/index.html'] = strToU8('x') }, /sensitive/],
        [files => { files['extension/src/private.ts'] = strToU8('x') }, /sensitive/],
        [files => { files['extension/target/cache'] = strToU8('x') }, /sensitive/],
        [files => { files['extension/escape'] = [strToU8('/outside'), { attrs: (0o120777 << 16) >>> 0, os: 3 }] }, /file type/],
        [files => { files['extension/LICENSE'] = strToU8('a'); files['extension/license'] = strToU8('b') }, /Duplicate/],
        [files => { files['extension/dist/onig.wasm'] = new Uint8Array(64 * 1024 * 1024 + 1) }, /size/],
        [files => { delete files['extension/dist/onig.wasm'] }, /onig.wasm/],
        [files => { delete files['extension/dist/mesh-verification-worker.mjs'] }, /mesh-verification/],
        [files => { delete files['extension/licenses/saxes/LICENSE'] }, /saxes/],
        [files => { delete files[Object.keys(files).find(file => file.startsWith('extension/skills/openscad-'))] }, /packaged asset/],
        [files => { files['extension/' + lspPath(target)] = [binaryFixture(target), { attrs: (0o100644 << 16) >>> 0, os: 3 }] }, /execute/],
        [files => { files['extension/' + lspPath(target)] = binaryFixture('darwin-arm64') }, /header/],
        [files => { files['extension/' + lspPath('darwin-arm64')] = binaryFixture('darwin-arm64') }, /exactly one/],
        [files => { files['extension.vsixmanifest'] = strToU8(strFromU8(files['extension.vsixmanifest'])
            .replace('</Properties>', '<Property Id="Microsoft.VisualStudio.Code.PreRelease" Value="true" /></Properties>')) }, /pre-release/],
        [files => { files['extension/package.json'] = strToU8(strFromU8(files['extension/package.json'])
            .replace('"version":"0.4.0"', '"version":"0.4.1"')) }, /manifest mismatch/],
    ]
    for (const [alter, message] of failures) {
        await assert.rejects(verifyVsix(zipFixture(plan, target, alter).bytes, plan, target), message)
    }
})

function stagingFixture(t) {
    const root = temp(t)
    function createRepo(name) {
        const dir = join(root, name)
        git(root, ['init', '--quiet', name])
        git(dir, ['config', 'user.name', 'Release Test'])
        git(dir, ['config', 'user.email', 'test@example.invalid'])
        return dir
    }
    const snapshot = createRepo('worktree with spaces')
    const dependencies = createRepo('dependency')
    const marker = 'marker.txt'
    for (const repo of [snapshot, dependencies]) {
        writeFileSync(join(repo, marker), 'original')
        git(repo, ['add', marker])
        git(repo, ['commit', '--quiet', '-m', 'initial'])
    }
    const relative = ['openscad', 'openscad-LSP', 'vscode-openscad-preview'].map(name => 'sources/' + name)
    const dependencyUrl = git(dependencies, ['rev-parse', '--show-toplevel'])
    for (const path of relative) {
        git(snapshot, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', '--', dependencyUrl, path])
        git(snapshot, ['config', '-f', '.gitmodules', `submodule.${path}.url`,
            `https://github.com/peterisdev42/${path.slice('sources/'.length)}.git`])
    }
    return { root, snapshot, relative, marker, dependencyUrl }
}

test('detached staging uses initialized local submodules and freezes the recorded gitlinks', t => {
    const { root, snapshot, relative, marker } = stagingFixture(t)
    const [openscad, lsp, preview] = relative
    const untracked = 'untracked.txt'
    git(snapshot, ['add', '.gitmodules'])
    git(snapshot, ['rm', '--force', '--', openscad, preview])
    git(snapshot, ['commit', '--quiet', '-m', 'freeze LSP'])
    const frozen = git(snapshot, ['rev-parse', 'HEAD'])
    const submodule = git(join(snapshot, lsp), ['rev-parse', 'HEAD'])
    for (const path of [lsp]) {
        const checkout = join(snapshot, path)
        writeFileSync(join(checkout, marker), 'newer dependency')
        git(checkout, ['-c', 'user.name=Release Test', '-c', 'user.email=test@example.invalid',
            'commit', '--quiet', '-am', 'advance dependency'])
        writeFileSync(join(checkout, marker), 'uncommitted dependency')
        writeFileSync(join(checkout, untracked), 'untracked dependency file')
    }
    writeFileSync(join(snapshot, marker), 'newer')
    git(snapshot, ['commit', '--quiet', '-am', 'advance'])
    writeFileSync(join(snapshot, marker), 'unsaved workspace changes')
    writeFileSync(join(snapshot, untracked), 'untracked workspace file')
    const stage = join(root, 'stage')
    mkdirSync(stage)
    assert.deepEqual(initializeStage(snapshot, stage, fixturePlan({ sourceCommit: frozen })),
        { [lsp]: submodule })
    assert.equal(readFileSync(join(stage, marker), 'utf8'), 'original')
    assert.equal(existsSync(join(stage, untracked)), false)
    assert.equal(readFileSync(join(snapshot, marker), 'utf8'), 'unsaved workspace changes')
    assert.notEqual(git(snapshot, ['rev-parse', 'HEAD']), frozen)
    for (const path of [lsp]) {
        const source = join(snapshot, path)
        const destination = join(stage, path)
        assert.equal(git(stage, ['config', '--local', `submodule.${path}.url`]), git(source, ['rev-parse', '--show-toplevel']))
        assert.equal(git(destination, ['rev-parse', 'HEAD']), submodule)
        assert.equal(readFileSync(join(destination, marker), 'utf8'), 'original')
        assert.equal(existsSync(join(destination, untracked)), false)
        assert.equal(readFileSync(join(source, marker), 'utf8'), 'uncommitted dependency')
    }
})

test('cleaned layout uses only the frozen LSP and rejects invalid frozen layouts', t => {
    const { root, snapshot, relative } = stagingFixture(t)
    const [openscad, lsp, preview] = relative
    git(snapshot, ['add', '.gitmodules'])
    git(snapshot, ['commit', '--quiet', '-m', 'legacy layout'])
    git(snapshot, ['rm', '--', openscad, preview])
    git(snapshot, ['commit', '--quiet', '-m', 'LSP-only layout'])
    const good = git(snapshot, ['rev-parse', 'HEAD'])
    const expected = git(snapshot, ['rev-parse', `HEAD:${lsp}`])

    const stage = join(root, 'cleaned-stage')
    mkdirSync(stage)
    assert.deepEqual(initializeStage(snapshot, stage, fixturePlan({ sourceCommit: good })), { [lsp]: expected })
    assert.equal(existsSync(join(stage, openscad)), false)
    assert.equal(existsSync(join(stage, preview)), false)

    const invalid = [
        [['update-index', '--force-remove', '--', lsp], /Missing frozen gitlink/],
        [['update-index', '--add', '--cacheinfo', `160000,${expected},sources/unknown`], /Unknown frozen submodule layout/],
        [['config', '-f', '.gitmodules', `submodule.${lsp}.url`, 'https://example.invalid/wrong.git'], /Frozen .gitmodules differs/],
        [['config', '-f', '.gitmodules', '--add', `submodule.${lsp}.url`, 'https://github.com/peterisdev42/openscad-LSP.git'], /Frozen .gitmodules differs/],
        [['config', '-f', '.gitmodules', `submodule.${lsp}.update`, 'none'], /Frozen .gitmodules differs/],
    ]
    for (const [args, error] of invalid) {
        git(snapshot, ['checkout', '--quiet', '--detach', good])
        git(snapshot, args)
        git(snapshot, ['add', '.gitmodules'])
        git(snapshot, ['commit', '--quiet', '-m', 'invalid layout'])
        const destination = mkdtempSync(join(root, 'invalid-stage-'))
        assert.throws(() => initializeStage(snapshot, destination, fixturePlan({ sourceCommit: git(snapshot, ['rev-parse', 'HEAD']) })), error)
    }
})

test('historical staging selects upstream even with a local OpenSCAD checkout, and rejects rewrites', t => {
    const { root, snapshot, relative, dependencyUrl } = stagingFixture(t)
    const [openscad] = relative
    const original = 'https://github.com/peterisdev42/openscad.git'
    const upstream = 'https://github.com/openscad/openscad.git'
    git(snapshot, ['add', '.gitmodules'])
    git(snapshot, ['commit', '--quiet', '-m', 'freeze submodules'])
    const frozen = git(snapshot, ['rev-parse', 'HEAD'])
    const expected = git(snapshot, ['rev-parse', `HEAD:${openscad}`])
    assert.deepEqual(frozenSubmodules(snapshot, frozen)[0], {
        path: openscad, commit: expected, declaredUrl: original, effectiveUrl: upstream,
    })
    const previous = { ...process.env }
    t.after(() => {
        for (const key of ['GIT_ALLOW_PROTOCOL', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) {
            if (Object.hasOwn(previous, key)) process.env[key] = previous[key]
            else delete process.env[key]
        }
    })
    process.env.GIT_ALLOW_PROTOCOL = 'file'
    for (const commit of [expected, '1'.repeat(40)]) {
        git(snapshot, ['update-index', '--add', '--cacheinfo', `160000,${commit},${openscad}`])
        git(snapshot, ['commit', '--quiet', '--allow-empty', '-m', 'freeze dependency'])
        const destination = mkdtempSync(join(root, 'unavailable-'))
        assert.throws(() => initializeStage(snapshot, destination, fixturePlan({ sourceCommit: git(snapshot, ['rev-parse', 'HEAD']) })),
            error => {
                assert.ok(error instanceof GitCommandError)
                assert.equal(error.code, 5)
                assert.match(error.message, /^Cannot initialize frozen submodule sources\/openscad:/)
                assert.match(error.git.stderr, /transport 'https' not allowed/)
                return true
            })
        assert.equal(git(destination, ['config', '--local', `submodule.${openscad}.url`]), upstream)
        assert.equal(git(destination, ['config', '-f', '.gitmodules', `submodule.${openscad}.url`]), original)
    }
    Object.assign(process.env, {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: `url.${dependencyUrl}.insteadOf`,
        GIT_CONFIG_VALUE_0: upstream,
    })
    const stage = mkdtempSync(join(root, 'rewrite-'))
    assert.throws(() => initializeStage(snapshot, stage, fixturePlan({ sourceCommit: frozen })),
        /Staging submodule URL overridden: sources\/openscad/)
})

test('new packages require their original license bytes and notices while historical packages remain verifiable', async () => {
    const plan = fixturePlan()
    const target = 'darwin-arm64'
    const legacy = zipFixture(plan, target).bytes
    assert.equal((await verifyVsix(legacy, plan, target)).verified, true)
    await assert.rejects(verifyVsix(legacy, plan, target, { requireMigratedLegal: true }), /source-provenance/)
    const additions = files => {
        for (const [asset, digest] of Object.entries(migratedLegalAssets)) {
            const source = asset.replace(/^licenses\//, 'resources/legal/')
            files['extension/' + asset] = digest ? readFileSync(new URL(`../../../${source}`, import.meta.url)) : strToU8('fixture')
        }
    }
    assert.equal((await verifyVsix(zipFixture(plan, target, additions).bytes, plan, target)).verified, true)
    for (const [asset, digest] of Object.entries(migratedLegalAssets)) {
        const bytes = zipFixture(plan, target, files => {
            additions(files)
            if (digest) files['extension/' + asset] = strToU8('corrupt')
            else delete files['extension/' + asset]
        }).bytes
        await assert.rejects(verifyVsix(bytes, plan, target, { requireMigratedLegal: true }),
            digest ? /Invalid packaged license/ : /Missing packaged asset/)
    }
})

test('Git failure details keep actionable stderr without emitting credentials or remote text', () => {
    const url = 'https://fixture-user:fixture-token@fixture.invalid/private?key=fixture-key'
    const error = new GitCommandError(5, { status: 128, signal: null, stderr: [
        `fatal: Authentication failed for '${url}'`,
        `remote: fixture-token ${url}`,
        "fatal: transport 'file' not allowed",
        "fatal: clone of 'D:/private project' into submodule path 'D:/private staging' failed",
    ].join('\r\n') })
    assert.deepEqual(error.git, { exitCode: 128, signal: null, spawnError: null, stderr: [
        'fatal: authentication failed', '<redacted Git stderr>', "fatal: transport 'file' not allowed",
        'fatal: clone into submodule path failed',
    ].join('\n') })
    assert.doesNotMatch(`${error.message}\n${JSON.stringify(error.git)}`, /fixture-|private project|private staging/)
})
