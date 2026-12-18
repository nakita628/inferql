# Changesets

For a pull request with a user-visible change, run `pnpm changeset` and add the file it writes to
this directory: the packages it affects (`inferql` / `vscode-inferql`), the bump for each (patch /
minor / major) and a summary of the change.

At release time, `pnpm changeset:version` turns the files collected here into the new `version` in
each package's `package.json` and an entry in its `CHANGELOG.md`. See
[Changesets](https://github.com/changesets/changesets) for details.

On `main`, the Release workflow (`.github/workflows/release.yml`) does this for you. While
changesets are pending, it opens a "Version Packages" pull request and merges it at once, and the
run that merge starts publishes `inferql` to npm and `vscode-inferql` to the VS Code Marketplace,
both through OIDC trusted publishing. A pull request merged with a changeset is therefore released
without anyone approving it, and one merged without a changeset releases nothing.
