# Server

Lets people use the app without a TMDB key, makes short share links with previews, and limits and counts use.

## Setup (on a computer)

1. https://dash.cloudflare.com: create a Worker named `cinema-night` (Start with Hello World).
2. Storage & databases > D1 SQL database > Create database, name `cinema-night`.
3. Worker > Bindings > Add binding > D1 database. Variable name `DB`, pick that database.
4. Worker > Settings > Variables and Secrets: add secrets `TMDB_KEY` (your TMDB key) and `ADMIN_KEY` (a long password you make up).
5. Worker > Edit code: replace everything with `worker.js`, Deploy.
6. Put the worker address in `SERVER="..."` in `index.html`.

The tables are created by the code itself. The same database holds the encrypted backups.

## Usage page

Open `<worker address>/admin`. Any user name, password = `ADMIN_KEY`. It lists lookups per user for 7 days, marks unusual use and can block a network.

## Limits

300 lookups per user per day, 900 per network, 90 per minute (change at the top of `worker.js`). A user is a device on a network, so someone determined can get around the per-user limit; the network limit still applies. Network addresses are stored only scrambled, for 30 days.

## Updates from GitHub

Worker > Settings > Builds > Connect this repository: branch `main`, root directory `server`, no build command, deploy command `npx wrangler deploy`, build watch path `server/*`. Settings for the deploy are in `wrangler.jsonc`.
