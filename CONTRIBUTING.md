# SCAD AI IDE contributor licensing

## Contributor licensing

Read the [CLA v1.0 in Chinese](CLA.md) ([English reference](CLA.en.md)) and the [privacy notice v1.0](CLA-PRIVACY.md) ([English reference](CLA-PRIVACY.en.md)) before submitting a copyrightable contribution. The Chinese agreement controls. Before opening a PR or signing, contact **peterisdev@proton.me** privately if identity disclosure, additional authorization or separate privacy consent is needed, and complete any applicable prior requirements. Do not submit a signing declaration until the Project Owner has opened signing for the exact version and all applicable preconditions have been met. A passing automated check alone does not authorize a merge. Bug reports, suggestions, ordinary discussion, use and forks under the public license do not require CLA acceptance.

The signing tool is the unmodified, pinned StepSecurity Contributor Assistant Action. Once signing is opened, use the exact declaration naming SCAD AI IDE and the full commit SHA of the approved agreement. The acceptance comment remains public. The Action stores signature metadata in the `scad-ai-ide` branch of a private records repository under `signatures/<approved SHA>/cla.json`, accessible to authorized people only. A maintainer verifies identity, rights and complete authorization before merging.

### Maintainer activation and review

1. Privately document the Project Owner's identity and GitHub ID association. Review the agreement, patent terms, privacy notice, public disclosure, cross-border processing, and retention. Approve the legal and privacy documents explicitly. If prior separate consent is required and cannot be assured before any automatic recording, keep the Action disabled and arrange a lawful private manual acceptance instead.
2. Commit the approved Chinese texts and English references together on the isolated `cla` branch. Preserve every effective version by its immutable commit SHA; do not rewrite accepted versions. Before setting `CLA_DOCUMENT_SHA` to that full commit SHA, verify ordinary writes to the correct private branch using this project’s scoped `CLA_STORAGE_TOKEN` and confirm the agreed protection, access and backup controls. Keep prior versions and evidence. Remove or replace any obsolete CLA_DOCUMENT_SHA; do not accept signatures against previously published non-signable texts. Announce the exact approved SHA and opening date before inviting signatures. Let the Action create the JSON file.
3. Test with a genuine, voluntary external fork PR: unsigned check, signing, record persistence, recheck, and new commits. Require the actual observed check on main only after validating that it covers the current PR head. Keep other checks; do not treat a skipped check as a signature.
4. Before merging, review the latest PR commits and all actual rights holders, including co-authors, bots, unlinked authors, and PR openers who contributed. The upstream Action reads at most the first 100 commits and does not establish full author coverage; review larger or ambiguous PRs independently or hold them. Verify each applicable signature record, original comment, account ID, approved document SHA, privacy requirements and current successful run. Review source, third-party and corporate rights. If anything is missing or disputed, do not merge.
5. Back up authorization evidence and approved agreement versions securely. Do not edit signature JSON by hand. Administrator bypass of the repository Ruleset is intentionally permitted; using that GitHub control does not create a CLA signature record or prove contributor acceptance. Handle changes, withdrawal, correction and deletion requests under applicable law.

No custom CLA validation code or modified upstream Action is deployed. The privileged workflow never checks out or executes external PR code.


For development instructions, see [main CONTRIBUTING.md](https://github.com/peterisdev42/scad-ai-ide/blob/main/CONTRIBUTING.md).
