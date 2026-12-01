import { defineConfig } from '@vscode/test-cli'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function createWorkspace() {
    const root = mkdtempSync(join(tmpdir(), 'scad-test-workspace-'))
    const workspace = join(root, 'Host.code-workspace')
    const folders = ['project-a', 'project-b'].map(path => {
        mkdirSync(join(root, path))
        return { path }
    })
    writeFileSync(workspace, JSON.stringify({ folders }))
    process.once('exit', () => rmSync(root, { recursive: true, force: true }))
    return workspace
}

const workspace = process.env.SCAD_TEST_WORKSPACE ?? createWorkspace()

export default defineConfig({
    version: process.env.SCAD_TEST_VSCODE_VERSION ?? '1.140.0',
    files: ['out/test/review.integration.test.js', 'out/test/assembly.integration.test.js', 'out/test/mesh.integration.test.js', 'out/test/cad.integration.test.js', 'out/test/capabilities.integration.test.js', 'out/test/extension.test.js', 'out/test/language.integration.test.js', 'out/test/markdown.integration.test.js', 'out/test/libraries.integration.test.js'],
    useInstallation: process.env.SCAD_VSCODE_EXECUTABLE ? { fromPath: process.env.SCAD_VSCODE_EXECUTABLE } : undefined,
    launchArgs: [workspace, ...(process.env.SCAD_TEST_TRUSTED_FIXTURE === '1' ? ['--disable-workspace-trust'] : []), ...(process.env.SCAD_TEST_USER_DATA ? ['--user-data-dir', process.env.SCAD_TEST_USER_DATA] : []), '--disable-extensions', '--skip-welcome', '--skip-release-notes'],
    mocha: { timeout: 30000 },
})
