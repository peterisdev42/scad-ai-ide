export const releaseAssets = [
    'dist/extension.js', 'dist/preview.js', 'dist/markdown-preview.js', 'dist/markdown-owned.js',
    'dist/review-view.js', 'dist/customizer.js', 'dist/panel-scrollbar.js',
    'dist/mesh-topology-worker.mjs', 'dist/mesh-verification-worker.mjs',
    'dist/assembly-verification-worker.mjs', 'dist/review-geometry-worker.mjs',
    'dist/manifold.wasm', 'dist/onig.wasm', 'dist/codicons/codicon.css', 'dist/codicons/codicon.ttf',
    'licenses/saxes/LICENSE', 'licenses/robust-predicates/LICENSE', 'server/LICENSE-APACHE',
    'LICENSE',
]

export const releaseExcludes = [
    '.agents/**', 'site/**', 'releases/**', '.release-work/**', 'docs/release-system.md',
    'docs/specs/**', '**/.env', '**/.env.*', '**/.git', '**/.git/**', '**/.npmrc',
]

// Source-tree layouts that package the tracked provenance use these extra assets.
export const legalProvenanceAsset = 'resources/legal/source-provenance.json'
export const migratedLegalAssets = {
    [legalProvenanceAsset]: null,
    'licenses/openscad/COPYING': '1805a29c3bccbc0428ce0048a1dfdeb9b1867677410e99c89c3c30932ae8c7d5',
    'licenses/vscode-openscad-preview/LICENSE.md': '2821448a5414ece4451669e8660102ed1827e3f0e4fde01d6556735cf83a678b',
    'licenses/openscad-LSP/LICENSE-APACHE': null,
    'licenses/monaco-editor/ThirdPartyNotices.txt': null,
    'licenses/vscode-oniguruma/NOTICES.txt': null,
    'licenses/vscode-jsonrpc/thirdpartynotices.txt': null,
    'licenses/vscode-languageserver-protocol/thirdpartynotices.txt': null,
    'licenses/vscode-languageserver-types/thirdpartynotices.txt': null,
}
