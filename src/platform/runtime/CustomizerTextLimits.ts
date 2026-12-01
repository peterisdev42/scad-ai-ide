import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { LaunchCommand } from '../../core/runtime/types'

const run = promisify(execFile)

/** Distinguish runtime behavior without depending on release names or on workspace files. */
export async function probeCustomizerTextLimits(command: LaunchCommand, signal?: AbortSignal): Promise<'declared' | 'widened'> {
    const directory = await mkdtemp(join(tmpdir(), 'scad-customizer-text-'))
    try {
        const source = join(directory, 'probe.scad')
        const output = join(directory, 'probe.param')
        await writeFile(source, 'label = "abcdef"; // 3\n', { signal })
        await run(command.executable, [...command.argsPrefix, '-o', output, source], {
            cwd: directory, signal, windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024,
        })
        const parameters = JSON.parse(await readFile(output, { encoding: 'utf8', signal })).parameters
        const limit = Array.isArray(parameters) ? parameters.find(parameter => parameter?.name === 'label')?.maxLength : undefined
        if (limit === 3) return 'declared'
        if (limit === 6) return 'widened'
        throw new Error('Unexpected OpenSCAD Customizer text limit')
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
}
