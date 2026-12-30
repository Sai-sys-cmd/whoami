# whoami

[![CI](https://github.com/Sai-sys-cmd/whoami/actions/workflows/ci.yml/badge.svg)](https://github.com/Sai-sys-cmd/whoami/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=flat&logo=react&logoColor=61DAFB)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?style=flat&logo=cloudflareworkers&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-07405E?style=flat&logo=sqlite&logoColor=white)

```
$ whoami
nobody
```

Encrypted chat rooms with no accounts. Make a room, send someone the link, start talking. The server can't read what you say, and everything deletes itself after an hour, a day, a week or a month.

**Try it: [whoami.sai-sys-cmd.workers.dev](https://whoami.sai-sys-cmd.workers.dev)**

![The front page, with nobody written in big green pixels and a row of glowing eyes along the bottom](screenshots/landing.png)

## What it does

**Private rooms**
- One click to make a room, one link to get in, or a QR code if they're sitting next to you
- Messages, pictures, names and the room's title are encrypted in your browser before they're sent
- Messages vanish on a timer you pick
- Whoever made the room can remove people, lock the door or delete the whole thing

**Talking**
- Replies, reactions with any emoji, editing and deleting
- Pictures by button, paste or drag and drop. They get shrunk and lose their hidden data, like where they were taken
- Polls
- **Bold**, *italic*, ~~strikethrough~~, `code`, code blocks and `||spoilers||`
- Search, which runs in your browser because the server can't read anything to search it

**Knowing who's around**
- Everyone gets a random name and a daemon, a little pixel creature with glowing eyes. You can change both
- Daemons sit along the top of the message box. Eyes open means they're here, shut means they're looking at something else, and when someone types they pop up and look down at the keyboard
- Seen by, unread counts for every room, a line where you left off, sounds and notifications

**The lobby**
- One public room for whoever's around. It's text only and it isn't encrypted, since everyone can read it anyway

## Screenshots

**A room**
![Four people planning a movie night, one of them typing and one looking away](screenshots/room.png)

<table>
  <tr>
    <td><b>On a phone</b></td>
    <td><b>Picking a daemon</b></td>
  </tr>
  <tr>
    <td valign="top"><img src="screenshots/phone.png" width="300" alt="The same room on a phone, with a poll about what to watch"></td>
    <td valign="top"><img src="screenshots/daemon.png" width="400" alt="Choosing a name, color, shape and eyes"></td>
  </tr>
</table>

## Running it locally

You need Node 22.19+. No accounts, keys or databases to set up.

```bash
npm install
npm run dev
```

Open the address it prints. To see both sides of a chat, open the room's link in a private window too. This runs the real backend on your machine, storage included.

**Tests**:

```bash
npm test
npm run typecheck
```

The backend tests run inside Cloudflare's actual runtime with real WebSockets and a real database, nothing is mocked. They also run on GitHub for every pull request.

## How it works

```
shared/protocol.ts     every message the browser and server can send each other
worker/
  index.ts             routes, rate limits and picture uploads
  room.ts              one chat room: messages, people, cleanup
src/lib/
  crypto.ts            locking and unlocking messages
  room-client.ts       the connection, and everything on screen in a room
  content.ts           checks what other people send before it's shown
  format.ts            bold, links, code and the rest
  hub.ts               keeps your recent rooms connected for unread counts
src/components/        everything you see
test/                  backend and library tests
```

**Rooms.** Each room is its own [Durable Object](https://developers.cloudflare.com/durable-objects/), a tiny server with its own SQLite database that only exists while someone needs it. Everyone in a room is connected to the same one, so there's nothing to keep in sync. When a room goes quiet it falls asleep without dropping anyone's connection.

**Encryption.** A new room's key is made in your browser and put in the link after the `#`. Browsers never send that part to a server. Everything is locked with AES-GCM before it leaves, so what gets stored looks like this:

```
{"seq":4,"uid":"q0Zk3v9RmXeT","kind":"text","body":"mJ4xw0u1b9Y2k6pQ..."}
```

**Being nobody.** Your browser makes up a secret the first time you visit. The server hashes it together with the room's ID, and only that hash is ever shown. You stay the same person when you come back to a room, but nobody can tell you're the same person in two different ones.

**Vanishing.** Old messages are hidden the second they expire and deleted from the database within about a minute. A room nobody writes in for a month gets deleted too.

**Bad connections.** If you go offline, what you write waits and sends when you're back. Every message carries a random tag, so one that got sent twice only shows up once.

## What the server can still see

Encrypted doesn't mean invisible, so here's what isn't hidden:

- When messages are sent, roughly how long they are, and which ones are replies
- Emoji reactions, and which option number you picked in a poll, but not what the poll says
- Your IP address, like any website. The app only uses it to limit spam and never stores it

And what this doesn't protect you from:

- Anyone who gets the link can read whatever hasn't vanished yet
- People can take screenshots
- Everyone in a room shares one key, so it keeps outsiders out but doesn't prove who wrote what
- Nobody has audited this. Use Signal for anything serious

## API

| Method | Route | What it does |
|---|---|---|
| POST | `/api/rooms` | Make a room. Takes an encrypted `name`, a `ttl` in seconds and your `secret` |
| GET | `/api/lobby` | How many people are in the lobby |
| GET | `/api/rooms/<id>/socket` | The WebSocket everything else goes through |
| POST | `/api/rooms/<id>/images` | Upload an encrypted picture, up to 1 MB |
| GET | `/api/rooms/<id>/images/<image>` | Download one, still encrypted |

What goes over the WebSocket is all in [`shared/protocol.ts`](shared/protocol.ts).

## Deploying it

It's one Cloudflare Worker that serves the site and the backend, and it fits in the free plan.

```bash
npx wrangler login
npm run deploy
```

The first time, it asks you to pick a `workers.dev` name, which becomes part of the address. A new name can take a few minutes to start working. Put your own address in `index.html` too, so shared links get a preview picture.

To moderate the lobby, set a long random admin key:

```bash
npx wrangler secret put ADMIN_KEY
```

Then type `/admin your-key` in the message box, and you can delete messages and remove people.

## Where it started

This was my first chat app, from March 2025. It only ran on my laptop, pictures only showed up for whoever sent them, it needed a Google account to be "anonymous", and I committed 7,755 files of `node_modules`. The to-do list at the bottom of that README was replies, reactions and actually putting it online.

![The old version, plain dark bubbles with a red sign out button](screenshots/before.png)

## Built with

React, Vite, TypeScript, Cloudflare Workers and SQLite, set in Departure Mono and JetBrains Mono.

Built with help from [Claude Code](https://claude.com/claude-code).
