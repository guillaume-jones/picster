# Picster

A party game: everyone uploads photos from their camera roll, then places each one on a shared timeline. You win by placing correctly and guessing who uploaded each pic!

![A round of Picster: a photo waiting to be placed on the timeline while the timer runs](docs/gameplay.jpg)

One laptop shows the room on a big screen, then players join from their phones.

## Hosted Version

Available at guillaumejones.com/picster.

Auto-deploys from main here using `npm run deploy` command.

## Development

```sh
npm install
npm run dev          # http://localhost:5173/picster/
npm run dev:phone    # same, reachable by phone via Wi-Fi
```

### General Stack

- Vite + React + Motion frontend, served as static assets under `/picster`.
- Entirely on Cloudflare:
  - One Cloudflare Worker (`src/worker/index.ts`) for the API and identity cookie.
  - One Durable Object per room (`src/worker/room.ts`) holding game state, WebSockets and photos in its key-value storage. Everything is deleted after the game.
