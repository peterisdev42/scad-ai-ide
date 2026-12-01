import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { PNG } from 'pngjs'
import { CadExecutionService } from '../../platform/openscad/CadExecutionService'

async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'scad-cad-中文 ')),
        script = join(root, 'fake.mjs'),
        source = join(root, 'model.scad')
    await writeFile(source, 'cube(1);')
    await writeFile(
        script,
        `import {readFileSync,writeFileSync} from 'node:fs';
const args=process.argv.slice(2); if(args.includes('--help')){console.log(' -o output\\n -d deps\\n --export-format format\\n --camera --imgsize --projection --render --viewall');process.exit(0)}
const get=flag=>args[args.indexOf(flag)+1];let text=args.at(-1)==='-'?readFileSync(0,'utf8'):readFileSync(args.at(-1),'utf8');
if(text==='absent')process.exit(0)
if(text==='unsupported-3mf'){console.error('Export to 3MF format was not enabled when building the application.');writeFileSync(get('-o'),'');process.exit(0)}
if(text==='empty-model'){console.error('Current top level object is empty.');process.exit(1)}
if(text==='empty-file'){writeFileSync(get('-o'),'');process.exit(0)}
if(text.startsWith('base64:')){writeFileSync(get('-o'),Buffer.from(text.slice(7),'base64'));process.exit(0)}
if(text==='sleep'){console.error('[started]');await new Promise(r=>setTimeout(r,30000))};
if(text==='zeroerror')console.error('ERROR: Assertion false failed in file -, line 2');
if(text==='zeroerror-stdout')console.log('ERROR: Assertion false failed in file <stdin>, line 2');
if(text==='flood'){process.stdout.write('x'.repeat(200000));console.error('ERROR: middle failure');process.stderr.write('x'.repeat(200000))}
writeFileSync(get('-o'),'cube(1);'); if(args.includes('-d'))writeFileSync(get('-d'),get('-o')+': '+${JSON.stringify(source)}.replaceAll(' ','\\\\ '));
`,
    )
    const service = new CadExecutionService(1, 1)
    const request = { command: { executable: process.execPath, argsPrefix: [script] }, path: source, source: 'cube(1);', env: process.env, parameters: {}, format: 'csg' as const }
    return {
        root,
        service,
        request,
        cleanup: async () => {
            service.dispose()
            await rm(root, { recursive: true, force: true })
        },
    }
}
test('CLI execution uses frozen stdin, literal argument arrays and Unicode working directories', async () => {
    const f = await fixture()
    try {
        const first = await f.service.execute(f.request)
        assert.equal(first.status, 'SUCCEEDED')
        assert.equal(first.dependenciesComplete, true)
        assert.equal(first.content.toString(), 'cube(1);')
        assert.equal(await readFile(f.request.path, 'utf8'), 'cube(1);')
        await assert.rejects(f.service.execute({ ...f.request, parameters: { 'x; touch injected': 1 } }), /Invalid OpenSCAD parameter/)
        for (const source of ['zeroerror', 'zeroerror-stdout']) {
            const error = await f.service.execute({ ...f.request, source })
            assert.equal(error.exitCode, 0)
            assert.equal(error.status, 'FAILED')
            assert.equal(error.diagnostics[0].code, 'SCAD_CLI_ASSERT_FAILED')
        }
    } finally {
        await f.cleanup()
    }
})
test('CLI exports require complete, parseable mesh and PNG artifacts even when OpenSCAD exits zero', async () => {
    const f = await fixture()
    try {
        const image = { camera: [0, 0, 0, 0, 0, 0, 1], projection: 'orthographic' as const, size: [2, 3] as [number, number], fit: false }
        const fixtures = [
            ['stl', await readFile(resolve('src/test/mesh/golden/box-ascii.stl'))],
            ['3mf', await readFile(resolve('src/test/mesh/golden/inch.3mf'))],
            ['png', PNG.sync.write(new PNG({ width: 2, height: 3 }))],
        ] as const
        const sourceFor = (bytes: Buffer) => 'base64:' + bytes.toString('base64')
        for (const [format, bytes] of fixtures) {
            const request = { ...f.request, format, image: format === 'png' ? image : undefined }
            for (const source of ['absent', 'empty-file', 'wrong-format', sourceFor(bytes.subarray(0, Math.floor(bytes.length / 2)))]) {
                const failed = await f.service.execute({ ...request, source })
                assert.equal(failed.exitCode, 0)
                assert.equal(failed.status, 'FAILED', `${format}: ${source.slice(0, 20)}`)
                assert.equal(failed.content.length, 0)
                assert.equal(failed.diagnostics.at(-1)?.code, 'SCAD_CLI_OUTPUT_INVALID')
            }
            const passed = await f.service.execute({ ...request, source: sourceFor(bytes) })
            assert.equal(passed.status, 'SUCCEEDED', JSON.stringify(passed.diagnostics))
            assert.deepEqual(passed.content, bytes)
        }
        const unsupported = await f.service.execute({ ...f.request, format: '3mf', source: 'unsupported-3mf' })
        assert.equal(unsupported.status, 'FAILED')
        assert.equal(unsupported.diagnostics.at(-1)?.code, 'SCAD_CLI_3MF_UNAVAILABLE')
        const emptyModel = await f.service.execute({ ...f.request, format: 'stl', source: 'empty-model' })
        assert.equal(emptyModel.empty, true)
        assert.equal(emptyModel.content.length, 0)
        assert.ok(!emptyModel.diagnostics.some(issue => issue.code === 'SCAD_CLI_OUTPUT_INVALID'))
    } finally {
        await f.cleanup()
    }
})
test('stdout/stderr floods remain bounded and preserve errors', async () => {
    const f = await fixture()
    try {
        const r = await f.service.execute({ ...f.request, source: 'flood' })
        assert.equal(r.status, 'FAILED')
        assert.equal(r.truncated, true)
        assert.ok(r.log.length <= 262144)
        assert.ok(r.diagnostics.some((d) => d.message.includes('middle failure')))
    } finally {
        await f.cleanup()
    }
})
test('timeout, cancellation and full queue release resources and permit recovery', async () => {
    const f = await fixture()
    try {
        await f.service.probe(f.request)
        const timeout = await f.service.execute({ ...f.request, source: 'sleep', timeoutMs: 50 })
        assert.equal(timeout.status, 'TIMED_OUT')
        const abort = new AbortController(),
            queuedAbort = new AbortController()
        let started!: () => void
        const running = new Promise<void>((resolve) => {
            started = resolve
        })
        const active = f.service.execute({
            ...f.request,
            source: 'sleep',
            signal: abort.signal,
            onStderr: (text) => {
                if (text.includes('[started]')) started()
            },
        })
        await running
        const queued = f.service.execute({ ...f.request, signal: queuedAbort.signal })
        await assert.rejects(f.service.execute(f.request), /CAD_QUEUE_FULL/)
        queuedAbort.abort()
        await assert.rejects(queued, /abort|cancel/i)
        abort.abort()
        const cancelled = await active
        assert.equal(cancelled.status, 'CANCELLED')
        assert.equal((await f.service.execute(f.request)).status, 'SUCCEEDED')
    } finally {
        await f.cleanup()
    }
})
