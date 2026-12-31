const ORIGIN = process.env.ORIGIN ?? "http://localhost:5173";
const BASE = `${ORIGIN}/picster/api`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) {
    console.error("FAIL:", m);
    process.exit(1);
  } else console.log("ok -", m);
};

async function client(name) {
  const res = await fetch(`${BASE}/session`, { method: "POST", headers: { Origin: ORIGIN } });
  const cookie = res.headers.get("set-cookie").split(";")[0];
  const c = { name, cookie, view: null, errors: [] };
  c.req = (path, init = {}) =>
    fetch(`${BASE}${path}`, { ...init, headers: { Cookie: cookie, Origin: ORIGIN, ...(init.headers || {}) } });
  c.connect = (code) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${ORIGIN.replace("http", "ws")}/picster/api/rooms/${code}/ws`, {
        headers: { Cookie: cookie, Origin: ORIGIN },
      });
      c.ws = ws;
      ws.onmessage = (e) => {
        if (e.data === "pong") return;
        const m = JSON.parse(e.data);
        if (m.type === "state") c.view = m.view;
        else if (m.type === "error") c.errors.push(m.message);
        else c.gone = m.reason;
      };
      ws.onopen = () => resolve();
      const heartbeat = setInterval(() => ws.send("ping"), 20000);
      ws.onclose = () => clearInterval(heartbeat);
      ws.onerror = (e) => reject(new Error("ws error " + name));
    });
  c.send = (msg) => c.ws.send(JSON.stringify({ ...msg, step: c.view.step }));
  return c;
}
const until = async (fn, label, ms = 15000) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) assert(false, "timeout: " + label);
    await sleep(50);
  }
};
const jpeg = (n) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(200 + n).fill(7)]);
const THUMB_SIZE = 50;
const upload = (n) => new Uint8Array([...jpeg(n).slice(0, THUMB_SIZE), ...jpeg(n)]);

const host = await client("host");
const code = (await (await host.req("/rooms", { method: "POST" })).json()).code;
assert(/^[A-HJ-NP-Z]{6}$/.test(code), "room code " + code);

const players = await Promise.all(["Ann", "Bob", "Cy"].map(client));
for (const p of players)
  assert(
    (
      await p.req(`/rooms/${code}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: p.name }),
      })
    ).ok,
    "join " + p.name,
  );
const dup = await client("dup");
assert(
  (await dup.req(`/rooms/${code}/join`, { method: "POST", body: JSON.stringify({ name: "ann" }) })).status === 409,
  "duplicate name rejected",
);
const outsider = await client("out");
assert((await outsider.req(`/rooms/${code}/me`)).status === 404, "non-member /me is 404");
const bad = await fetch(`${BASE}/rooms`, {
  method: "POST",
  headers: { Cookie: host.cookie, Origin: "https://evil.example" },
});
assert(bad.status === 403, "cross-origin POST blocked");

await host.connect(code);
for (const p of players) await p.connect(code);
await until(() => host.view?.players.every((p) => p.connected), "all connected");
assert(host.view.vipId === players[0].view.you.id, "first player is VIP");

players[1].send({ type: "continue" });
await until(() => players[1].errors.length === 1, "non-VIP can't start");
players[0].send({ type: "continue" });
await until(() => host.view.phase === "upload", "upload phase");
assert(host.view.perPlayer === 4, "3 players -> 4 photos each");
assert(
  (await dup.req(`/rooms/${code}/join`, { method: "POST", body: JSON.stringify({ name: "Late" }) })).status === 403,
  "room locked after start",
);

const photoIds = {};
for (const [i, p] of players.entries())
  for (let k = 0; k < 4; k++) {
    const r = await p.req(`/rooms/${code}/photos?y=${2012 + i * 3 + k}&m=${k + 1}&thumb=${THUMB_SIZE}`, {
      method: "POST",
      body: upload(k),
      headers: { "Content-Type": "image/jpeg" },
    });
    assert(r.ok, `upload ${p.name} #${k}`);
    (photoIds[p.name] ??= []).push((await r.json()).id);
  }
assert(
  (await players[1].req(`/rooms/${code}/photos/${photoIds.Ann[0]}`)).status === 404,
  "can't see others' photos during upload",
);
assert(
  (await players[1].req(`/rooms/${code}/photos/${photoIds.Ann[0]}?thumb`)).status === 404,
  "can't see others' thumbnails during upload",
);
const ownThumb = await players[0].req(`/rooms/${code}/photos/${photoIds.Ann[0]}?thumb`);
assert((await ownThumb.arrayBuffer()).byteLength === THUMB_SIZE, "thumbnail split from photo");
assert((await players[0].req(`/rooms/${code}/photos/${photoIds.Ann[0]}`)).status === 200, "can see own photo");
await until(() => host.view.phase === "intro", "auto intro after all uploads");
const upcoming = host.view.preload.replace("/picster/api", "");
assert((await host.req(upcoming)).status === 200, "host can preload the next photo");
assert(
  players.every((p) => p.view.preload === null),
  "players aren't told the next photo",
);
const uploader = players.find((p) => photoIds[p.name].includes(upcoming.split("/").pop()));
assert(
  (await players.find((p) => p !== uploader).req(upcoming)).status === 404,
  "players can't fetch the next photo early",
);
await until(() => host.view.phase === "turn", "first turn after intro", 15000);

let turns = 0;
while (["show", "turn"].includes(host.view.phase)) {
  await until(() => host.view.phase === "turn", "placement after preview", 7000);
  assert(host.view.duration === 14000 + Math.round((host.view.turn.index * 2500) / 3), "turn timer scales");
  const index = host.view.turn.index;
  assert(host.view.timeline.length === Math.max(1, index), "start card only on the first turn");
  const url = host.view.turn.photo;
  assert(
    (await players[0].req(url.replace("/picster/api", ""))).status === 200,
    `turn ${index}: current photo visible`,
  );
  for (const p of players) {
    await until(() => p.view.phase === "turn" && p.view.turn.index === index, "phone synced");
    if (p.view.turn.mine) p.send({ type: "gift", playerId: players.find((o) => o !== p).view.you.id });
    else {
      p.send({ type: "answer", gap: Math.floor(Math.random() * (p.view.timeline.length + 1)) });
      p.send({ type: "guess", playerId: players.find((o) => o !== p).view.you.id });
    }
  }
  await until(() => host.view.phase === "reveal", "reveal after everyone answered");
  const owners = host.view.players.filter((p) => !host.view.reveal.results[p.id]);
  assert(
    owners.length === 1 && owners[0].id === host.view.reveal.card.owner,
    `turn ${index}: owner excluded from results`,
  );
  turns++;
  host.send({ type: "continue" });
  await until(() => host.view.phase !== "reveal", "next after reveal");
}
assert(turns === 12, "played 12 turns");
assert(host.view.phase === "leaderboard", "leaderboard");
const dates = host.view.timeline.map((c) => c.date.y * 12 + (c.date.m ?? 0));
assert(
  dates.every((d, i) => i === 0 || dates[i - 1] <= d),
  "timeline sorted",
);
const total = host.view.players.reduce((s, p) => s + p.score, 0);
console.log("scores", host.view.players.map((p) => `${p.name}:${p.score}`).join(" "));
assert(total > 0, "points awarded");

host.send({ type: "continue" });
await until(() => host.view.phase === "final-questions", "final questions");
players[0].send({ type: "final-answer", question: 0, date: null });
players[1].send({ type: "final-answer", question: 0, date: { y: 2015 } });
players[2].send({ type: "final-answer", question: 0, date: { y: 2018, m: 3 } });
await sleep(200);
assert(host.view.phase === "final-questions", "q0 skipped by someone, still asking");
players[1].send({ type: "final-answer", question: 1, date: { y: 2020, m: 1 } });
players[2].send({ type: "final-answer", question: 1, date: { y: 2010 } });
await sleep(100);
assert(host.view.phase === "final-questions", "waiting for Ann on q1");
players[0].send({ type: "final-answer", question: 1, date: { y: 2016, m: 6 } });
await until(() => host.view.phase === "final-order", "final order");
assert(host.view.final.chosen.players.length === 3, "q1 chosen with all 3 players");
const [ann, bob, cy] = players.map((p) => p.view.you.id);
players[0].send({ type: "order", order: [cy, ann, bob], lock: true });
players[1].send({ type: "order", order: [bob, ann, cy], lock: true });
players[2].send({ type: "order", order: [cy, ann], lock: true });
await until(() => host.view.phase === "final-reveal", "final reveal");
const fs = host.view.final.reveal.scores;
assert(fs[ann] === 500 && fs[bob] === 0 && fs[cy] === 167, `final scores ${JSON.stringify(fs)}`);

host.send({ type: "continue" });
await until(() => host.view.phase === "podium", "podium");
assert(host.view.timeline.filter((c) => c.photo).length === 12, "credits list photos");
players[0].send({ type: "quit" });
await until(() => players[0].gone === "left", "VIP can leave");
await until(() => host.view.vipId === players[1].view.you.id, "next player becomes VIP");
assert(!host.gone && host.view.players.length === 3, "room stays up and podium keeps the player who left");
players[1].send({ type: "play-again" });
await until(() => host.view.phase === "lobby", "play again -> lobby");
assert(
  host.view.players.every((p) => p.score === 0 && p.uploaded === 0),
  "scores and photos reset",
);
assert((await players[0].req(`/rooms/${code}/photos/${photoIds.Ann[0]}`)).status === 404, "old photos deleted");

assert(host.view.players.length === 2, "player who left is dropped on play again");
assert(
  (await players[0].req(`/rooms/${code}/join`, { method: "POST", body: JSON.stringify({ name: "Ann" }) })).ok,
  "player who left can rejoin",
);
await players[0].connect(code);
await until(() => host.view.players.length === 3, "rejoined");

// reconnect: drop Bob's socket and reconnect
players[1].ws.close();
await until(() => !host.view.players.find((p) => p.name === "Bob").connected, "Bob shown disconnected");
await players[1].connect(code);
await until(() => host.view.players.find((p) => p.name === "Bob").connected, "Bob reconnected");

// quit flow
host.send({ type: "continue" });
await until(() => host.view.phase === "upload", "upload again");
for (const p of players)
  for (let k = 0; k < 4; k++)
    await p.req(`/rooms/${code}/photos?y=2015&m=${k + 1}&thumb=${THUMB_SIZE}`, {
      method: "POST",
      body: upload(k),
      headers: { "Content-Type": "image/jpeg" },
    });
await until(() => host.view.phase === "turn", "turn again", 15000);
host.send({ type: "quit" });
await sleep(200);
assert(host.errors.at(-1) === "Not now", "quit only allowed at podium");

players[2].ws.onclose = (e) => (players[2].closeCode = e.code);
for (let i = 0; i < 100; i++) players[2].ws.send("{}");
await until(() => players[2].closeCode === 1008, "message flood disconnected");
await until(() => !host.gone && host.view, "host unaffected by flood");

// rate limiting with wrong codes
const attacker = await client("attacker");
let limited = false;
for (let i = 0; i < 40; i++) {
  const r = await attacker.req(
    `/rooms/ZZZZ${"ABCDEFGHJKLMNPQRSTUVWXYZ"[i % 24]}${"ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(i / 24)]}/join`,
    { method: "POST", body: JSON.stringify({ name: "x" }) },
  );
  if (r.status === 429) {
    limited = true;
    break;
  }
}
assert(limited, "join attempts rate limited");
const statuses = [];
for (let i = 0; i < 14; i++)
  statuses.push(
    ...(await Promise.all(
      Array.from({ length: 50 }, () =>
        attacker.req("/rooms/ZZZZZZ/me", { headers: { "CF-Connecting-IP": "203.0.113.1" } }).then((r) => r.status),
      ),
    )),
  );
assert(statuses.includes(429), "overall API requests rate limited");
console.log("ALL PASSED");
process.exit(0);
