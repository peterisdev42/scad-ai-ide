import { activateFeatures } from './ai/runtime/FeatureHostRuntime'
import {registerReviewCommands} from './features/cad-review/registerReviewCommands'
import { registerCadVerification } from './features/cad-verification/registerCadVerification'
import { registerCustomizerPresetDiagnostics } from './features/language/CustomizerPresetDiagnostics'
import { CustomizerSourceDomainService } from './features/sidebar/CustomizerSourceDomainService'
import { DeveloperCacheController } from './features/development/DeveloperCacheController'
import { registerLibraries } from './features/libraries/registerLibraries'
import { registerOwnedMarkdownPreview } from './features/markdown/OwnedMarkdownPreview'
import { notifications } from './platform/notifications'
import { registerGitHub } from './features/github/registerGitHub'
import * as vscode from 'vscode'
import { registerPreview } from './features/preview/registerPreview'
import { createPreviewLinks, previewLinkPath } from './features/preview/PreviewLinks'
import { RuntimeManager } from './core/runtime/RuntimeManager'
import { CustomizerService } from './core/customizer/CustomizerService'
import { discover } from './platform/runtime/discovery'
import { registerRuntime } from './features/runtime/registerRuntime'
import { CustomizerViewProvider } from './features/sidebar/CustomizerViewProvider'
import { registerCustomizerTextLimits } from './features/sidebar/registerCustomizerTextLimits'
import { QuickAccessTreeProvider, quickAccess } from './features/sidebar/QuickAccessTreeProvider'
import { PanelManager } from './features/panels/PanelManager'
import { registerLanguage } from './features/language/registerLanguage'
import { registerMarkdown } from './features/markdown/registerMarkdown'

let language: ReturnType<typeof registerLanguage> | undefined

export async function activate(context: vscode.ExtensionContext) {
    notifications.reset()
    context.subscriptions.push(notifications)
    const libraries = registerLibraries(context)
    language = registerLanguage(context)
    const github = registerGitHub(context)
    const runtime = registerRuntime(context, new RuntimeManager(discover), github.request)
    const customizer = new CustomizerService()
    const customizerView = new CustomizerViewProvider(customizer, context.extensionUri)
    registerCustomizerPresetDiagnostics(context, customizerView.domain)
    const cad = registerCadVerification(context, runtime, customizer)
    const preview = registerPreview(context, runtime, customizer, customizerView.domain, cad.problems)
    registerCustomizerTextLimits(context, runtime, customizerView.domain, () => preview.refreshCustomizer())
    registerOwnedMarkdownPreview(context, runtime)
    const { ready: markdownReady, handleModeUri, ...markdown } = registerMarkdown(context, runtime)
    const previewLinks = createPreviewLinks(context.extension.id)
    context.subscriptions.push(vscode.window.registerUriHandler({
        handleUri: (uri) => uri.path.startsWith(`${previewLinkPath}/`) ? previewLinks.open(uri) : handleModeUri(uri),
    }))
    const development = new DeveloperCacheController(context, async (key) => {
        if (key.startsWith('runtime.catalog.') || /runtime-catalog-.*\.json$/.test(key)) await runtime.clearCatalogCache()
        if (key.startsWith('libraries.registry.') || key.replaceAll('\\', '/').startsWith('libraries/v1/cache/')) await libraries.clearRegistryCache()
    })
    const customizerSource = new CustomizerSourceDomainService()
    context.subscriptions.push(customizerSource)
    const features = activateFeatures(context, { runtime: runtime.service, libraries, customizer: customizerView.domain, customizerSource, github, development, cad, previewLinks })
    context.subscriptions.push(development)
    const capabilities = features.dispatcher
    registerReviewCommands(context,cad.review!,capabilities)
    context.subscriptions.push(vscode.commands.registerCommand('scad-ai-ide.model.checkAssembly', async (uri?: vscode.Uri) => {
        const target = uri ?? vscode.window.activeTextEditor?.document.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri
        if (!target) throw new Error('Choose a workspace assembly Manifest.')
        const result = await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Check static CAD assembly',cancellable:true},async (_,token)=>{
            const abort = new AbortController(), sub = token.onCancellationRequested(()=>abort.abort())
            try { return await capabilities.invoke('cad.checkAssembly',{uri:target.toString()},{actor:'command',signal:abort.signal}) }
            finally {sub.dispose()}
        })
        if(result.ok&&result.data&&typeof result.data==='object'&&'reportId' in result.data&&typeof result.data.reportId==='string')await vscode.commands.executeCommand('scad-ai-ide.model.openReport',result.data.reportId)
        return result
    }))
    const panels = new PanelManager(context.extensionUri, runtime, github, libraries, development, features.state)
    context.subscriptions.push(
        customizerView,
        ...(['resetAll', 'collapseAll', 'expandAll'] as const).map((action) => vscode.commands.registerCommand(`scad-ai-ide.customizer.${action}`, () => customizerView.runAction(action))),
        panels,
        vscode.commands.registerCommand('scad-ai-ide.connectGitHub', async () => {
            await github.connect()
            await runtime.loadBuilds(true)
        }),
        vscode.window.registerWebviewViewProvider('scad-ai.customizer', customizerView),
        vscode.window.createTreeView('scad-ai.quickAccess', { treeDataProvider: new QuickAccessTreeProvider() }),
        ...quickAccess.map((page) => vscode.commands.registerCommand(page.command, (tab?: unknown) => panels.open(page.id, tab === 'available' ? 'available' : undefined))),
    )
    // Markdown's plugin hook is synchronous. Make its grammar ready before VS Code
    // obtains the hook, instead of relying on a refresh racing the first webview load.
    await markdownReady
    return { ...markdown, cad, preview, language, libraries, capabilities, aiState: features.state, customizerSource, getActiveRuntime: runtime.getActiveRuntime, refresh: runtime.refresh, customizer, panels, getRenderArguments: () => customizer.getArguments() }
}

export async function deactivate() {
    await language?.stop()
    language = undefined
}
