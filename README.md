# shared-gh-actions-workflows

Repository of shared GitHub Actions workflows intended for reuse across multiple repositories.

## Overview

This repository contains reusable GitHub Actions workflow templates and composite actions that teams can reference from their own repositories to keep CI/CD logic consistent and DRY.

## Usage

To consume a workflow from this repository, reference it in your repository's `.github/workflows/` YAML and use the `uses:` syntax with the repository and path. Example:

```yaml
name: CI
on: [push, pull_request]
jobs:
  reuse-workflow:
	uses: niallmclaughlin/shared-gh-actions-workflows/.github/workflows/your-workflow.yml@main
	with:
	  some_input: value
```

Replace `your-workflow.yml` and `main` with the workflow filename and the desired ref (branch, tag, or SHA).

## Contributing

1. Open a PR against this repository with your new workflow or improvements.
2. Add or update the README section describing the workflow's inputs/outputs and intended usage.
3. Ensure workflows are well-documented and include example usage.

## License

This repository does not contain a license file. Add one if you intend to reuse these workflows across organizations or open source them.
