# Sharing server

Adds short share links, link previews with a picture, and full movie details for friends without a TMDB key.

## Setup (about 15-30 minutes, on a computer)

1. Create a free account at https://dash.cloudflare.com.
2. Workers & Pages → Create → Worker. Name it `cinema-night`, then Deploy.
3. Edit code: replace everything with the contents of `worker.js`, then Deploy.
4. Worker → Settings → Variables and Secrets → Add. Type: **Secret**, name `TMDB_KEY`, value: your TMDB key. Deploy.
5. Copy the worker address (`https://cinema-night.<your-name>.workers.dev`). It is not a secret.
6. Put it in `SERVER="..."` near the top of the script in `index.html`, without a trailing slash, and publish the app.

## Limits

Anyone who knows the address can look up movie details through it. Nothing else of TMDB is reachable, and the key is never sent out. The per-visitor limit is best effort.
