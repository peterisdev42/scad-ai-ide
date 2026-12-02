import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { initializeStage } from '../release/build/build.mjs'
import { copyingHash, historical, openscadPath, requireEvidence, sha256, treeLinks } from './audit.mjs'
import { git } from '../release/common/io.mjs'

const [mode, root, stage, commit] = process.argv.slice(2)
const before = git(root, ['rev-parse', `${commit}:.gitmodules`])
const links = treeLinks(git, root, commit)
mkdirSync(stage)
if (mode === 'missing') {
    const missing = '1'.repeat(40)
    const key = `submodule.${openscadPath}.url`
    git(root, ['update-index', '--add', '--cacheinfo', `160000,${missing},${openscadPath}`])
    git(root, ['-c', 'user.name=Retirement', '-c', 'user.email=retirement@example.invalid',
        'commit', '--quiet', '-m', 'Test unavailable upstream object'])
    let error
    try {
        initializeStage(root, stage, { sourceCommit: git(root, ['rev-parse', 'HEAD']) })
    } catch (failure) {
        error = failure
    }
    requireEvidence(error?.code === 5 && error.message.includes(`Cannot initialize frozen submodule ${openscadPath}`) &&
        /did not contain the requested revision/.test(error.message) &&
        git(stage, ['config', '--local', '--get', key]) === 'https://github.com/openscad/openscad.git',
    'Unavailable upstream commit did not fail at the official checkout')
    console.log(error.message)
} else {
    const identities = initializeStage(root, stage, { sourceCommit: commit })
    const clonePath = join(stage, '.git/modules', openscadPath)
    requireEvidence(before === git(stage, ['hash-object', '.gitmodules']) &&
        git(stage, ['rev-parse', 'HEAD']) === commit, 'Frozen stage identity changed')
    requireEvidence(git(stage, ['status', '--porcelain']) === '', 'Frozen stage changed tracked files')
    if (links[openscadPath]) {
        const license = readFileSync(join(stage, openscadPath, 'COPYING'))
        requireEvidence(sha256(license) === copyingHash || commit !== historical, 'Historical staged COPYING changed')
        requireEvidence(realpathSync(git(join(stage, openscadPath), ['rev-parse', '--absolute-git-dir'])) === realpathSync(clonePath) &&
            !existsSync(join(clonePath, 'objects/info/alternates')),
            'Historical OpenSCAD does not use its isolated stage Git directory')
    }
    writeFileSync(join(stage, '..', `${mode}.stage.json`), JSON.stringify({ commit, gitmodules: before, identities }))
}
