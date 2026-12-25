# Margin API

The small Cloudflare Worker behind **Sign in with Discord** in Margin.
It keeps the Discord client secret out of the open-source app and signs Margin sessions.
Signing in is optional: the app works fully without it.

What it stores: one row per signed-in user with their library (liked songs,
playlists, history, play counts), deleted with **Delete account** in the app.
A session is a signed token kept on your computer,
holding your Discord id, username, display name and avatar.

## Endpoints

| Route | What it does |
|---|---|
| `GET /auth/start?port&nonce` | Sends the browser to Discord's consent page |
| `GET /auth/callback` | Exchanges Discord's code, then hands a session back to the app on `127.0.0.1` |
| `GET /me` | Returns the profile of the session in `Authorization: Bearer …` |
| `GET /library` | The signed-in user's library and its version |
| `PUT /library` | Saves the library if `version` is still current, else `409` |
| `DELETE /account` | Deletes the user's library |

## Deploy

```sh
cd server
npm install
npx wrangler login
npx wrangler secret put DISCORD_CLIENT_SECRET   # from the Discord developer portal
npx wrangler secret put SESSION_SECRET          # any long random string
npx wrangler d1 migrations apply margin --remote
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

Then `npx wrangler d1 migrations apply margin --local`, `npm run dev`, and start the app with `MARGIN_API_URL=http://127.0.0.1:8787`.
