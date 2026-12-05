# shared-gh-actions-workflows

Composite GitHub Actions for common package release and pull request tasks.

## Available actions

| Action | Purpose |
| --- | --- |
| [`check-version-bump`](actions/check-version-bump/action.yml) | Checks that `package.json` and `package-lock.json` versions match and that the package version is greater than the latest matching Git tag. |
| [`create-release-on-merge-to-main`](actions/create-release-on-merge-to-main/action.yml) | Creates a GitHub Release from the version in `package.json`, and outputs the version and tag name. |
| [`update-pr-description`](actions/update-pr-description/action.yml) | Updates marked pull request body sections with the PR date, commits, summary, and build results. |

## Usage

Reference an action by its directory path. Replace `main` with a version tag or commit SHA to pin the action in your repository.

### Check a package version

```yaml
name: Check version

on:
  pull_request:

jobs:
  check-version:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: nmclaughlin98/shared-gh-actions-workflows/actions/check-version-bump@main
        with:
          package-path: path/to/package.json
          tag-prefix: v
```

Both inputs are optional. `package-path` defaults to `package.json`; the corresponding `package-lock.json` must exist in the same directory. `tag-prefix` defaults to `v`. The action checks that the package and lockfile versions match, then compares the package version with the latest matching three-part numeric tag (for example, `v1.2.3`). If no matching tags exist, the tag check passes.

### Create a release

```yaml
name: Release

on:
  push:
    branches: [main]

permissions:
  contents: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - id: release
        uses: nmclaughlin98/shared-gh-actions-workflows/actions/create-release-on-merge-to-main@main
        with:
          package-path: path/to/package.json
          tag-prefix: v
          draft: 'false'
      - run: echo "Published ${{ steps.release.outputs.tag-name }}"
```

Inputs:

| Input | Default | Description |
| --- | --- | --- |
| `package-path` | `package.json` | Path to the package manifest, relative to the repository root. |
| `tag-prefix` | `v` | Prefix used for the release tag and name. |
| `release-body` | Empty | Optional release body text. |
| `draft` | `false` | Whether to create the release as a draft. |

The action publishes the release immediately by default and generates release notes. It requires the caller's `GITHUB_TOKEN` to have `contents: write`. Outputs are `version` (from `package.json`) and `tag-name` (the prefix followed by that version).

### Update pull request details

```yaml
name: Update pull request details

on:
  pull_request:
    types: [opened, synchronize, reopened]
  workflow_run:
    workflows: ["Build"]
    types: [completed]

permissions:
  actions: read
  contents: read
  models: read
  pull-requests: write

jobs:
  update-description:
    runs-on: ubuntu-latest
    steps:
      - uses: nmclaughlin98/shared-gh-actions-workflows/actions/update-pr-description@main
```

The pull request body can include any of these unique marker pairs; the action updates a section only when its markers are present:

```markdown
## Date
<!-- pr-date:start -->
<!-- pr-date:end -->

## Commits
<!-- pr-commits:start -->
<!-- pr-commits:end -->

## Summary
<!-- pr-summary:start -->
<!-- pr-summary:end -->

## Testing
<!-- pr-testing:start -->
<!-- pr-testing:end -->
```

The action uses `GITHUB_TOKEN` by default. To provide a different token, set the `github-token` input; it needs `pull-requests: write` and `models: read`. The action uses GitHub Models to generate the summary when available and falls back to a deterministic summary if that request fails. On `workflow_run`, it also updates testing results for recognized build steps; otherwise the testing section indicates that results will be updated when the build completes.

## Contributing

Open a pull request with action changes. Update this README when adding or changing an action, including its inputs, required permissions, and an example caller.
