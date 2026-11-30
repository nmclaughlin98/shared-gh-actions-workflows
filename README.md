# shared-gh-actions-workflows

Reusable GitHub Actions workflows for common release and pull request tasks.

## Available workflows

| Workflow | Purpose |
| --- | --- |
| `check-version-bump.yml` | Checks that the `package.json` version is greater than the latest matching Git tag. |
| `draft-release-on-merge.yml` | Publishes a GitHub release and creates a `v{version}` tag when a pull request is merged into `main`. |
| `update-pr-description.yml` | Updates generated sections in a pull request description with its date, commits, summary, and (when run after a build) selected CI results. |

## Usage

Call reusable workflows from workflows in your repository. Replace `main` with a stable tag or commit SHA when you need to pin the shared workflow version.

### Check the package version

```yaml
name: Check version

on:
  pull_request:

jobs:
  check-version:
    uses: nmclaughlin98/shared-gh-actions-workflows/.github/workflows/check-version-bump.yml@main
    with:
      package-path: path/to/package.json
      tag-prefix: v
```

Both inputs are optional. `package-path` defaults to `package.json`, and `tag-prefix` defaults to `v`. The workflow passes if no matching tags exist; otherwise, the package version must be greater than the latest matching tag.

### Create a release on merge

`draft-release-on-merge.yml` runs when a pull request targeting `main` is closed, and proceeds only when it was merged. It reads the root `package.json` version, creates a tag and release named `v{version}` (for example, `v1.0.0`) at the merge commit, generates release notes, and publishes the release immediately. The workflow requires `contents: write`.

### Update pull request details

```yaml
name: Update pull request details

on:
  pull_request:
  workflow_run:
    workflows: ["Build"]
    types: [completed]

jobs:
  update-description:
    uses: nmclaughlin98/shared-gh-actions-workflows/.github/workflows/update-pr-description.yml@main
    permissions:
      actions: read
      contents: read
      pull-requests: write
```

The pull request body must contain the following unique markers, with the Date heading before the date marker:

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

The workflow fills the date, commit list, and summary from the pull request. On `workflow_run`, it also updates testing results for recognized build steps. Its optional `script-path` input defaults to `.github/scripts/update-pr-body.cjs`.

## Contributing

Open a pull request with workflow changes. Update this README when adding or changing a reusable workflow, including its inputs, required permissions, and an example caller.
