# Margin API

The small Cloudflare Worker behind **Sign in with Discord** in Margin.
It keeps the Discord client secret out of the open-source app and signs Margin sessions.
Signing in is optional: the app works fully without it.

What it stores: nothing yet. A session is a signed token kept on your computer,
holding your Discord id, username, display name and avatar.

## Endpoints

| Route | What it does |
|---|---|
| `GET /auth/start?port&nonce` | Sends the browser to Discord's consent page |
| `GET /auth/callback` | Exchanges Discord's code, then hands a session back to the app on `127.0.0.1` |
| `GET /me` | Returns the profile of the session in `Authorization: Bearer …` |

## Deploy

```sh
cd server
npm install
npx wrangler login
npx wrangler secret put DISCORD_CLIENT_SECRET   # from the Discord developer portal
npx wrangler secret put SESSION_SECRET          # any long random string
npx wrangler deploy
```

In the Discord developer portal, add this OAuth2 redirect:
`https://api.marginplayer.com/auth/callback`

## Local development

Create `server/.dev.vars`:

```
DISCORD_CLIENT_SECRET=...
SESSION_SECRET=dev-secret-change-me
PUBLIC_URL=http://127.0.0.1:8787
```

Then `npm run dev`, and start the app with `MARGIN_API_URL=http://127.0.0.1:8787`.
