// Stage original license and notice files for source imports bundled into the VSIX.
const { readdirSync, readFileSync, mkdirSync, rmSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const provenance = require('../resources/legal/source-provenance.json')

const root = path.resolve(__dirname, '..')
const sources = [
    ...provenance.map(({ name, targetPath, sha256 }) => ({ name, directory: path.dirname(targetPath), required: path.basename(targetPath), sha256 })),
    { name: 'openscad-LSP', directory: 'sources/openscad-LSP', required: 'LICENSE-APACHE' },
]
const legalFile = /^(?:licen[cs]e|copying|notice|third[-_]?party(?:[-_]?notices)?)(?:[._-].*)?$/i
const licenseFile = /^(?:licen[cs]e|copying)(?:[._-].*)?$/i

try {
    // Read every source before replacing previously staged files.
    const bundles = sources.map(({ name, directory, required, sha256 }) => {
        const source = path.join(root, directory)
        let entries
        try {
            entries = readdirSync(source, { withFileTypes: true })
        } catch (error) {
            if (error.code === 'ENOENT' && name === 'openscad-LSP') {
                throw new Error('Missing sources/openscad-LSP. Run git submodule update --init -- sources/openscad-LSP first.')
            }
            throw error
        }
        const files = entries
            .filter((entry) => entry.isFile() && legalFile.test(entry.name))
            .map((entry) => entry.name)
            .sort()
        if (!files.some((file) => licenseFile.test(file)) || !files.includes(required)) {
            throw new Error(`Missing required license: ${directory}/${required}`)
        }
        const contents = files.map((file) => ({ name: file, contents: readFileSync(path.join(source, file)) }))
        const license = contents.find((file) => file.name === required).contents
        if (!license.length || (sha256 && createHash('sha256').update(license).digest('hex') !== sha256)) {
            throw new Error(`Invalid required license: ${directory}/${required}`)
        }
        return { name, files: contents }
    })
    // Only the scrollbar import graph is bundled; preserve its upstream notices too.
    const monacoSource = path.join(root, 'node_modules', 'monaco-editor')
    bundles.push({
        name: 'monaco-editor',
        files: ['LICENSE', 'ThirdPartyNotices.txt'].map((name) => ({ name, contents: readFileSync(path.join(monacoSource, name)) })),
    })
    for (const name of ['vscode-textmate', 'vscode-oniguruma', 'jsonc-parser', 'manifold-3d', 'three', 'linkedom', 'pngjs', 'fflate']) {
        const source = path.join(root, 'node_modules', name)
        bundles.push({
            name,
            files: readdirSync(source)
                .filter((file) => legalFile.test(file) || /^notices?(?:\.|$)/i.test(file))
                .map((file) => ({ name: file, contents: readFileSync(path.join(source, file)) })),
        })
    }
    for (const directory of JSON.parse(readFileSync(path.join(root, 'dist/bundled-packages.json'), 'utf8'))) {
        const source = path.join(root, directory),
            metadata = JSON.parse(readFileSync(path.join(source, 'package.json'), 'utf8'))
        let name = metadata.name
        const previous = bundles.find((bundle) => bundle.name === name)
        if (previous) {
            if (!previous.sourceVersion) {
                previous.sourceVersion = metadata.version
                continue
            }
            if (previous.sourceVersion === metadata.version) continue
            name += '@' + metadata.version
            if (bundles.some((bundle) => bundle.name === name)) continue
        }
        const files = readdirSync(source).filter((file) => legalFile.test(file) || /^notices?(?:\.|$)/i.test(file))
        bundles.push({ name, sourceVersion: metadata.version, files: files.map((name) => ({ name, contents: readFileSync(path.join(source, name)) })) })
    }
    const saxes = bundles.find(bundle => bundle.name === 'saxes')
    if (saxes && !saxes.files.length) saxes.files.push({name:'LICENSE',contents:readFileSync(path.join(root,'resources/legal/saxes/LICENSE'))})
    for (const obsolete of ['openscad-csg-source', 'harfbuzzjs', '@zkl2333/freetype-wasm', 'straight-skeleton', 'dxf-parser']) rmSync(path.join(root, 'licenses', obsolete), { recursive: true, force: true })
    for (const bundle of bundles) {
        const destination = path.join(root, 'licenses', bundle.name)
        rmSync(destination, { recursive: true, force: true })
        mkdirSync(destination, { recursive: true })
        for (const file of bundle.files) {
            writeFileSync(path.join(destination, file.name), file.contents)
        }
        console.log(`Staged ${bundle.files.length} license/notice file(s) in licenses/${bundle.name}/`)
    }
} catch (error) {
    console.error(error.message)
    process.exitCode = 1
}
