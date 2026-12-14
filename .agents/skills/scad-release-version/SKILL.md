---
name: scad-release-version
description: Package SCAD AI IDE and prepare GitHub Releases without automated Marketplace publishing.
---

Use the maintainer's explicit version and verified publisher ID. Odd minor means Preview, even minor means Stable. Check Git tags, GitHub Releases and relevant Marketplace availability before choosing a version. Never overwrite a tag or package. For a local native VSIX use `npm run package:vsix -- --version <version> --publisher <id>`. For a full release use the Build Release workflow (`.github/workflows/build-release.yml`) on main. Do not publish to Marketplace automatically. See [release guide](../../../docs/release-system.md).
