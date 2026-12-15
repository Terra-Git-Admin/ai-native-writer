# Local Readiness

Use the read-only readiness command before handing a localhost worktree to product QA:

```powershell
npm run local:check -- --port 3113
```

For configured-provider AI and Plot Lab work:

```powershell
npm run local:check -- --port 3113 --require-ai --require-model gemini-3.1-pro-preview --require-flag PLOT_LAB_PRIVATE_RELEASE_ENABLED --require-flag PLOT_LAB_V2_ENABLED --require-plot-lab
```

The command never writes configuration, saves provider keys, calls a mutation endpoint, or invokes an AI model. Its GET requests can trigger the app's normal lazy local SQLite initialization/migrations on first database access. It reports:

- exact worktree, branch, commit, and dirty state;
- loaded environment filenames without values;
- auth bypass and encryption-key validity;
- local database presence;
- `/docs`, visible documents, decryptable providers, and available models;
- requested feature flags and Plot Lab access for a visible document.

## Statuses

- `READY`: the server, documents, decryptable provider, and models are usable.
- `SAMPLE-ONLY`: ordinary/sample QA is usable but configured-provider AI is unavailable.
- `BLOCKED`: one or more required prerequisites failed.

`READY` confirms configuration only. It does not authorize paid AI generation.

## JSON Output

Use `--json` for automation:

```powershell
npm run local:check -- --port 3113 --json
```

The JSON intentionally excludes environment values and provider credentials.
