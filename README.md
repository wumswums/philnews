# Philnews

Personal weekday morning digest for Philipp. Static site, deployed via GitHub Pages.

## What's inside
- `index.html` — the whole dashboard in one file (Inter, plain CSS grid).
- `.github/workflows/deploy.yml` — publishes to GitHub Pages on every push to `main`.
- `.github/workflows/daily-refresh.yml` — 06:45 Vienna weekday job that calls `scripts/generate.js` and commits a fresh `index.html`.
- `scripts/generate.js` — asks Claude (with `web_search` enabled) for today's content as JSON, then renders the full HTML.
- `package.json` — uses `@anthropic-ai/sdk`.

## Deploy (first time)

1. Create an empty repo at https://github.com/new named `philnews` (public, no README).
2. From this folder:
   ```sh
   git remote add origin https://github.com/<your-username>/philnews.git
   git branch -M main
   git push -u origin main
   ```
3. In the repo, open **Settings → Pages** and set **Source = GitHub Actions**.
4. The `deploy.yml` workflow runs automatically and publishes the site. URL appears in the workflow summary, usually `https://<your-username>.github.io/philnews/`.

## Daily refresh

Two options:

**A) Keep the local Cowork scheduled task.** It regenerates `index.html` each weekday at 7 AM and runs `git push`. `deploy.yml` picks up every push and redeploys within a minute. Simplest, but only works when your Mac is awake.

**B) Let GitHub Actions do it.** Add an `ANTHROPIC_API_KEY` secret in **Settings → Secrets and variables → Actions** (get a key at https://console.anthropic.com/). The `daily-refresh.yml` workflow runs weekdays at 06:45 Vienna, calls `scripts/generate.js`, commits the new `index.html`, and `deploy.yml` redeploys the page within a minute.

To run it locally:
```sh
npm install
ANTHROPIC_API_KEY=sk-ant-... node scripts/generate.js
```

## Local preview
```bash
python3 -m http.server 8000
```
Then open http://localhost:8000
