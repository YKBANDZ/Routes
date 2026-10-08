# Branching & Release Workflow

`main` only ever contains complete, verified code. Nothing is committed to `main` directly.

```
main      ──●────────────────────────●──────   release-ready only (tagged)
             \                      /
develop   ────●────●────●────●────●───────    integration branch, always builds
               \        /    \   /
feature/*       ●──●──●        ●─●            one branch per checklist item
```

## Branches

| Branch | Purpose | Merges from | Rules |
|---|---|---|---|
| `main` | Production-quality, verified code. | `develop` via PR | Protected. Required: build + lint + typecheck green, PR review. Tag releases (`v0.1.0`). |
| `develop` | Integration branch; always builds. | `feature/*`, `fix/*` via PR | Protected. Required: build + lint + typecheck green. Squash-merge features. |
| `feature/<name>` | One Phase checklist item. | branched from `develop` | Short-lived. Delete after merge. |
| `fix/<name>` | Bug fix against `develop`. | branched from `develop` | Same as feature. |
| `hotfix/<name>` | Urgent fix to production. | branched from `main` | Merge to `main` **and** back-merge to `develop`. |

## Day-to-day

```bash
# start a feature
git checkout develop && git pull
git checkout -b feature/mapbox-shell

# ... commit as you go ...

# open a PR into develop (never into main)
git push -u origin feature/mapbox-shell
```

When `develop` has a coherent, tested increment (for example the end of a Phase), open a PR
`develop → main`, run the full verification (`npm run verify`), merge, and tag.

## Verification before anything reaches `main`

```bash
npm run verify     # tsc --noEmit && eslint && next build
```

Protect both long-lived branches on GitHub: Settings → Branches → Add rule for `main` and
`develop` with "Require a pull request before merging" and "Require status checks to pass".
