# Build Release and VSIX packaging

GitHub Releases are the distribution handoff. Marketplace uploads are manual; no Marketplace token, OIDC, publisher repository variable or publishing environment is required. Use the actual publisher ID you control so the VSIX identity remains consistent across releases. Do not use a placeholder for a distributable package.

## Local development and packaging

Install Node.js 24, Rust/Cargo and npm dependencies (`npm ci`). Commit the source before packaging: the Builder uses an isolated checkout of HEAD and the pinned LSP gitlink.

```sh
npm run package
npm run package:vsix -- --version 0.1.0 --publisher YOUR_PUBLISHER_ID
```

`package` remains the production bundle/asset/license command used by the existing VSCE hook. `package:vsix` creates a native host VSIX, Plan and Manifest under `releases/<version>/`; add `--out <directory>` or `--vscode-executable <path>` to test installation/activation. Native CLI and LSP stdio smoke checks are required; without the VS Code executable installation is not tested. Supported targets are darwin-arm64, darwin-x64, linux-x64 and win32-x64. Odd minor versions are Preview (VSCE pre-release flag); even minor versions are Stable. The version is explicit and injected into the frozen staging manifest and lockfile, not the development manifest.

## GitHub Actions

1. Open Actions → Build Release → Run workflow on main (workflow file: `.github/workflows/build-release.yml`). For an explicitly authorized release request committed to main, update `.github/release-request.json`; only that dedicated path triggers the workflow on push.
2. The approved first Preview is prefilled as version `0.1.1` and publisher `PeterIsDev`. Run the workflow with these values, or commit the explicit request file. Ordinary pushes do not publish. The request-file path waits for CI and Native CI to pass on that exact commit before building.
3. The workflow requires successful CI and Native CI runs for the exact main commit. Both run on main pushes and can be manually dispatched. Missing, failed or unfinished runs block publication; no old or unrelated commit can substitute. It creates the common frozen plan, invokes the reusable native build matrix in package-only mode, and verifies all four VSIX files and checksums. Runtime checks are explicitly recorded as not-run in release receipts; native LSP CLI/stdio and real VS Code installation/activation run in Native CI, automatically on main pushes and relevant pull requests or on manual dispatch. No duplicate test suite, VS Code download or extension-host launch is performed by Release.
4. Only the final job has contents: write. It creates a new tag at the workflow source commit and a draft GitHub Release, attaches only the four original platform VSIX packages and SHA256SUMS.txt, then publishes it. The public checksum file covers only the four VSIX files. The plan, manifest, receipts and their separate BUILD-EVIDENCE-SHA256SUMS.txt remain in Actions Artifacts, not Release Assets. Preview is marked prerelease; Stable is eligible for latest. No existing tag or release is overwritten.
5. Download the correct VSIX from GitHub Releases and manually upload it to Microsoft Marketplace and/or Open VSX as appropriate. Check both marketplaces for version availability before requesting a release; GitHub intentionally does not query their history.

If a run fails before publication, inspect the Actions logs and artifacts. If a tag or draft was already created, review the exact source and verified artifacts before manually completing the draft. Do not delete a published version or overwrite an existing asset to retry. Rerun a failed job only if its original artifact inputs are still available and no tag/release conflict exists.

Automatic Marketplace workflows, dispatch, trusted publishing, upload recovery and their dedicated npm entry points have been removed. Read-only version planning and post-upload reconciliation remain available; neither writes to a marketplace nor creates a GitHub Release. Use `npm run test:release` for release regression tests; general CI runs the full release test suite. See [historical release closeout](release-closeout-report.md) for previous evidence, not current release status.

## Workflow ownership

CI owns static checks, cross-platform contract tests, panel and Extension Host tests, and locked OpenSCAD CLI Customizer/library/CAD runtime tests (with optional live Registry checks). Native CI owns Rust tests, stdio, a separate RustSec audit, installed-package smoke tests and an opt-in pinned upstream Customizer differential job. Native CI and Build Release invoke the same read-only reusable native build workflow. Website builds and validates one artifact before its separately permissioned main-only deployment. CLA remains isolated. Historical standalone runtime, LSP, VSIX and pinned diagnostic workflow entry points are retired; their useful jobs are retained. After deleting Actions run history, manually dispatch CI and Native CI on main again before publishing.
