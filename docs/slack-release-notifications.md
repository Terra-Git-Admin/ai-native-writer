# Slack release notifications

AI Native Writer release notifications are sent to the Slack `#release-notes` channel after a production deployment is healthy.

## Slack app setup

1. Create or reuse a Slack app with the bot scope `chat:write`.
2. Install the app to the workspace.
3. Invite the bot to `#release-notes`.
4. Find the channel ID from Slack's channel details.
5. Store these values in the production VM's protected deployment environment, never in Git:

   - `SLACK_BOT_TOKEN`
   - `SLACK_RELEASE_CHANNEL_ID`

## Deployment hook

The production deployment wrapper must capture the checkout SHA before pulling and call the notifier only after PM2 and the public health check succeed:

```bash
previous_sha="$(git rev-parse HEAD)"

# Existing pull, install, build, migration/startup, PM2 restart, and health checks.

deployed_sha="$(git rev-parse HEAD)"
if [[ -n "${SLACK_BOT_TOKEN:-}" && -n "${SLACK_RELEASE_CHANNEL_ID:-}" ]]; then
  if ! node scripts/notify-slack-release.mjs \
    --from "$previous_sha" \
    --to "$deployed_sha" \
    --environment Production \
    --deployed-by "${RELEASE_DEPLOYED_BY:-GitHub webhook}"; then
    echo "WARNING: deployment succeeded, but the Slack release notification failed" >&2
  fi
else
  echo "Slack release notification skipped: bot token or channel ID is not configured"
fi
```

The notifier turns conventional non-merge commit subjects into user-facing notes: it removes test/chore/build noise, groups related changes by product area, translates known Writer changes into plain language, and suppresses unfamiliar implementation jargon such as provider keys, hashes, schemas, and migrations. It falls back to a maintenance note when a range contains only internal work. `RELEASE_NOTES` can still override the generated notes with newline-separated text for an intentionally curated release.

Slack notification failure is non-fatal to the application deployment. The deployment log retains the warning for operational follow-up.

## Local verification

Preview the exact Slack payload without a token or network request:

```bash
node scripts/notify-slack-release.mjs \
  --dry-run \
  --channel C_TEST \
  --from HEAD~1 \
  --to HEAD
```

Run the regression suite:

```bash
npm run test:release-notes
```

