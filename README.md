# Picster

A party game: everyone uploads photos from their camera roll, then places each one on a shared timeline. Hosted at `guillaumejones.com/picster`.

One laptop hosts the room on the big screen; players join from their phones with a 6-letter code.

## Stack

- Vite + React + Motion frontend, served as static assets under `/picster`.
- One Cloudflare Worker (`src/worker/index.ts`) for the API and identity cookie.
- One Durable Object per room (`src/worker/room.ts`) holding game state, WebSockets (hibernation API) and photos in its key-value storage. Everything is deleted when the room closes or after about an hour idle.
- Game rules and the client/server protocol live in `src/shared/game.ts`.

## Development

```sh
npm install
npm run dev          # http://localhost:5173/picster/
npm run dev:phone    # same, reachable by phones on your Wi-Fi via the lobby QR code
node scripts/e2e.mjs # full game against the dev server (set ORIGIN if not on :5173)
npm run deploy
```
