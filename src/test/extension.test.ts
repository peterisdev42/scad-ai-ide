import * as assert from 'node:assert/strict'
import { mkdtemp, writeFile, chmod, rm, realpath } from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import * as vscode from 'vscode'
import type { activate } from '../extension'
import { QuickAccessTreeProvider, quickAccess } from '../features/sidebar/QuickAccessTreeProvider'
import { CustomizerViewProvider } from '../features/sidebar/CustomizerViewProvider'
import { CustomizerService } from '../core/customizer/CustomizerService'

suite('SCAD AI IDE integration', () => {
    async function api() {
        const extension = vscode.extensions.all.find((item) => item.packageJSON.name === 'scad-ai-ide')
        assert.ok(extension)
        return (await extension.activate()) as Awaited<ReturnType<typeof activate>>
    }

    test('registers native Quick Access and an HTML Customizer with four plain navigation items', async () => {
        await api()
        const manifest = vscode.extensions.all.find((item) => item.packageJSON.name === 'scad-ai-ide')!.packageJSON
        assert.deepEqual(
            manifest.contributes.views['scad-ai-ide'].map((view: { name: string }) => view.name),
            ['Quick Access', 'Customizer'],
        )
        assert.equal(manifest.contributes.views['scad-ai-ide'][1].type, 'webview')
        await vscode.commands.executeCommand('scad-ai.quickAccess.focus')
        const tree = new QuickAccessTreeProvider()
        const items = tree.getChildren()
        assert.deepEqual(
            items.map((item) => item.label),
            ['AI', 'Libraries', 'Runtime', 'More'],
        )
        assert.deepEqual(
            items.map((item) => item.command?.command),
            quickAccess.map((page) => page.command),
        )
        for (const item of items) {
            assert.equal(item.iconPath, undefined)
            assert.equal(item.description, undefined)
            assert.deepEqual(tree.getChildren(item), [])
        }
    })

    test('panel navigation reuses tabs without creating editor groups', async () => {
        const extension = await api()
        const groupCount = vscode.window.tabGroups.all.length
        try {
            for (const page of quickAccess) {
                await vscode.commands.executeCommand(page.command)
                const panel = extension.panels.getPanel(page.id)
                assert.ok(panel)
                assert.match(panel.webview.html, /Content-Security-Policy/)
                assert.match(panel.webview.html, /script-src 'nonce-/)
                assert.ok(!panel.webview.html.includes('{{'))
                assert.equal(panel.title, page.title)
                await vscode.commands.executeCommand(page.command)
                assert.equal(extension.panels.getPanel(page.id), panel)
                assert.equal(vscode.window.tabGroups.all.length, groupCount)
            }
            const panel = extension.panels.getPanel('ai')!
            panel.dispose()
            await vscode.commands.executeCommand('scad-ai.ai.open')
            assert.notEqual(extension.panels.getPanel('ai'), panel)
        } finally {
            for (const page of quickAccess) {
                extension.panels.getPanel(page.id)?.dispose()
            }
        }
    })

    test('customizer follows SCAD files, retains target after focus changes and toggles overrides without editing source', async () => {
        const extension = await api()
        assert.equal(extension.customizer.target, undefined)
        const first = await vscode.workspace.openTextDocument({ language: 'openscad', content: '/* [Geometry] */\nwidth = 40; // [10:100]\nhollow = true;\n' })
        await vscode.window.showTextDocument(first)
        assert.equal(extension.customizer.target, first.uri.toString())
        extension.customizer.set('hollow', false)
        assert.deepEqual(extension.getRenderArguments(), ['-D', 'hollow=false'])
        assert.equal(first.getText().includes('hollow = true'), true)
        const second = await vscode.workspace.openTextDocument({ language: 'openscad', content: 'height = 20;\n' })
        await vscode.window.showTextDocument(second)
        assert.equal(extension.customizer.target, second.uri.toString())
        assert.deepEqual(extension.getRenderArguments(), [])
        await vscode.window.showTextDocument(first)
        assert.deepEqual(extension.getRenderArguments(), ['-D', 'hollow=false'])
        await vscode.commands.executeCommand('scad-ai.runtime.open')
        assert.equal(extension.customizer.target, first.uri.toString())
        extension.panels.getPanel('runtime')?.dispose()
    })

    test('HTML Customizer validates messages and rejects edits from a stale document', async () => {
        const service = new CustomizerService()
        const provider = new CustomizerViewProvider(service, vscode.extensions.all.find((item) => item.packageJSON.name === 'scad-ai-ide')!.extensionUri)
        const messages: any[] = []
        let receive!: (message: unknown) => void
        const disposable = { dispose() {} }
        const webview = {
            options: {} as vscode.WebviewOptions,
            html: '',
            cspSource: 'vscode-webview:',
            asWebviewUri: (uri: vscode.Uri) => uri,
            postMessage: (message: unknown) => {
                messages.push(message)
                return Promise.resolve(true)
            },
            onDidReceiveMessage: (handler: typeof receive) => {
                receive = handler
                return disposable
            },
        }
        try {
            provider.resolveWebviewView({ webview, onDidChangeVisibility: () => disposable, onDidDispose: () => disposable } as unknown as vscode.WebviewView)
            assert.match(webview.html, /Content-Security-Policy/)
            assert.match(webview.html, /script-src 'nonce-/)
            assert.match(webview.html, /role="tree"/)
            assert.match(webview.html, /role="tooltip"/)
            assert.match(webview.html, /dist\/customizer\.js/)
            assert.match(webview.html, /dist\/customizer\.css/)
            assert.match(webview.html, /id="scroll-host"/)
            assert.equal(webview.options.localResourceRoots?.length, 2)
            const firstDocument = await vscode.workspace.openTextDocument({ language: 'openscad', content: 'size = [1, 2]; // [0:10]' })
            await vscode.window.showTextDocument(firstDocument)
            receive({ type: 'ready' })
            const first = messages.at(-1)
            receive({ type: 'set', target: first.target, revision: first.revision - 1, name: 'size', value: [7, 8] })
            assert.deepEqual(service.getOverrides(firstDocument.uri.toString()), {})
            receive({ type: 'set', target: first.target, revision: first.revision, name: 'size', value: [3, 4] })
            assert.deepEqual(service.getOverrides(firstDocument.uri.toString()), { size: [3, 4] })
            receive({ type: 'set', target: first.target, revision: messages.at(-1).revision, name: 'size', value: [3, 'unsafe'] })
            assert.equal(messages.at(-1).type, 'error')
            const secondDocument = await vscode.workspace.openTextDocument({ language: 'openscad', content: 'size = [1, 2];' })
            await vscode.window.showTextDocument(secondDocument)
            receive({ type: 'set', target: first.target, revision: first.revision, name: 'size', value: [7, 8] })
            assert.deepEqual(service.getOverrides(secondDocument.uri.toString()), {})
            const second = messages.at(-1)
            receive({ type: 'set', target: second.target, revision: second.revision, name: 'size', value: [5, 6] })
            receive({ type: 'reset', target: second.target, revision: messages.at(-1).revision })
            assert.deepEqual(service.getOverrides(secondDocument.uri.toString()), {})
        } finally {
            provider.dispose()
        }
    })

    test('configuration selects a validated runtime and rejects invalid overrides', async function () {
        if (process.platform === 'win32') {
            this.skip()
        }
        const runtimeApi = await api()
        const directory = await mkdtemp(path.join(os.tmpdir(), 'scad-integration-'))
        const file = path.join(directory, 'test openscad')
        const configuration = vscode.workspace.getConfiguration('scad-ai-ide')
        const previousPath = configuration.inspect<string>('openscadPath')?.globalValue
        const previousCommand = configuration.inspect('runtimeCommand')?.globalValue
        try {
            await writeFile(file, '#!/bin/sh\necho "OpenSCAD version 2026.10.TEST" >&2\n')
            await chmod(file, 0o755)
            await configuration.update('openscadPath', '', vscode.ConfigurationTarget.Global)
            await configuration.update('runtimeCommand', { executable: file, argsPrefix: [] }, vscode.ConfigurationTarget.Global)
            await runtimeApi.refresh()
            assert.equal(runtimeApi.getActiveRuntime()?.version, '2026.10.TEST')
            const readRuntime = async () => {
                const result = await vscode.lm.invokeTool('scad_ai_ide_runtime_state', { input: { limit: 1 }, toolInvocationToken: undefined })
                const output = JSON.parse((result.content[0] as vscode.LanguageModelTextPart).value)
                assert.equal(output.ok, true)
                return output.data.state
            }
            const selected = await readRuntime()
            assert.equal(selected.activeRuntime.version, '2026.10.TEST')
            assert.equal(selected.activeRuntime.command.executable, await realpath(file))
            assert.equal(selected.discovery.status, 'ready')
            assert.ok(selected.runtimes.total >= 1)
            await configuration.update('openscadPath', path.join(directory, 'missing'), vscode.ConfigurationTarget.Global)
            await vscode.commands.executeCommand('scad-ai-ide.refreshRuntimes')
            assert.equal(runtimeApi.getActiveRuntime(), undefined)
            const invalid = await readRuntime()
            assert.equal(invalid.activeRuntime, null)
            assert.equal(invalid.discovery.status, 'error')
            assert.ok(invalid.discovery.configuredError)
        } finally {
            await configuration.update('openscadPath', previousPath, vscode.ConfigurationTarget.Global)
            await configuration.update('runtimeCommand', previousCommand, vscode.ConfigurationTarget.Global)
            await rm(directory, { recursive: true, force: true })
        }
    })

    test('Customizer applies lossless presets with the selected native runtime text limit', async function () {
        const legacy = process.env.SCAD_CUSTOMIZER_LEGACY
        const widened = process.env.SCAD_CUSTOMIZER_WIDENED
        if (!legacy || !widened) {
            this.skip()
            return
        }
        const runtimeApi = await api()
        const workspace = vscode.workspace.workspaceFolders?.[0]
        assert.ok(workspace && vscode.workspace.isTrusted)
        const directory = await mkdtemp(path.join(workspace.uri.fsPath, 'customizer-runtime-'))
        const source = vscode.Uri.file(path.join(directory, 'model.scad'))
        const preset = vscode.Uri.file(path.join(directory, 'model.json'))
        const original = 'label="Ω😀"; // 1\necho(label);\n'
        const contents = JSON.stringify({ fileFormatVersion: '1', parameterSets: { Fits: { label: '😀' }, Splits: { label: 'aaaaa😀' } } })
        const configuration = vscode.workspace.getConfiguration('scad-ai-ide')
        const previousPath = configuration.inspect<string>('openscadPath')?.globalValue
        const previousCommand = configuration.inspect('runtimeCommand')?.globalValue
        const select = async (executable: string, expected: number) => {
            await configuration.update('runtimeCommand', { executable, argsPrefix: [] }, vscode.ConfigurationTarget.Global)
            await runtimeApi.refresh()
            assert.equal(runtimeApi.getActiveRuntime()?.command.executable, await realpath(executable))
            const deadline = Date.now() + 5000
            while (runtimeApi.customizer.parameters.find(parameter => parameter.name === 'label')?.maxLength !== expected) {
                assert.ok(Date.now() < deadline, 'Customizer did not refresh after selecting the runtime')
                await new Promise(resolve => setTimeout(resolve, 25))
            }
        }
        const invoke = async (action: string, input: object) => {
            const current = await runtimeApi.capabilities.invoke('customizer.state', {}, { actor: 'gui' })
            assert.ok(current.ok)
            const { target, revision } = current.data as { target: string; revision: number }
            return runtimeApi.capabilities.invoke(action, { target, revision, ...input }, { actor: 'gui' })
        }
        try {
            await writeFile(source.fsPath, original)
            await writeFile(preset.fsPath, contents)
            const document = await vscode.workspace.openTextDocument(source)
            await vscode.window.showTextDocument(document)
            await configuration.update('openscadPath', '', vscode.ConfigurationTarget.Global)
            await select(legacy, 1)
            assert.ok((await invoke('customizer.importPresets', { uri: preset.toString() })).ok)
            const tooLongForLegacy = await invoke('customizer.applyPreset', { name: 'Fits' })
            assert.ok(!tooLongForLegacy.ok && tooLongForLegacy.error.code === 'PRESET_INVALID_VALUE')
            await select(widened, 6)
            assert.ok((await invoke('customizer.applyPreset', { name: 'Fits' })).ok)
            assert.deepEqual(runtimeApi.getRenderArguments(), ['-D', 'label="😀"'])
            const wouldSplit = await invoke('customizer.applyPreset', { name: 'Splits' })
            assert.ok(!wouldSplit.ok && wouldSplit.error.code === 'PRESET_INVALID_VALUE')
            assert.deepEqual(runtimeApi.getRenderArguments(), ['-D', 'label="😀"'])
            assert.equal(Buffer.from(await vscode.workspace.fs.readFile(preset)).toString('utf8'), contents)
            assert.equal(document.getText(), original)
            assert.equal(document.isDirty, false)
            await select(legacy, 1)
            assert.deepEqual(runtimeApi.getRenderArguments(), [])
        } finally {
            await configuration.update('openscadPath', previousPath, vscode.ConfigurationTarget.Global)
            await configuration.update('runtimeCommand', previousCommand, vscode.ConfigurationTarget.Global)
            await vscode.commands.executeCommand('workbench.action.closeAllEditors')
            await rm(directory, { recursive: true, force: true })
        }
    })
})
