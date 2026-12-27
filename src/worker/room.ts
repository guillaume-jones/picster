import { DurableObject } from "cloudflare:workers";
import {
  FINAL_QUESTIONS,
  GIFT_POINTS,
  GUESS_POINTS,
  INTRO_MS,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLACE_POINTS,
  PLAYER_COLORS,
  REVEAL_MS,
  TURN_MS,
  compareYM,
  isCorrectGap,
  isValidYM,
  orderMs,
  orderScore,
  photosPerPlayer,
  speedMultiplier,
  type CardView,
  type ClientMessage,
  type Phase,
  type ServerMessage,
  type TurnResult,
  type View,
  type YM,
} from "../shared/game";

const IDLE_MS = 60 * 60 * 1000;
const STALE_MS = 40_000;

interface Player {
  id: string;
  secret: string;
  name: string;
  color: string;
  avatarVersion: number;
  score: number;
}

interface Photo {
  id: string;
  owner: string;
  date: YM;
}

interface State {
  code: string;
  hostSecret: string;
  phase: Phase;
  players: Player[];
  vipId: string | null;
  perPlayer: number;
  photos: Photo[];
  order: string[];
  turnIndex: number;
  timeline: { key: string; date: YM; photoId: string | null }[];
  answers: Record<string, { gap: number; guess: string | null; at: number }>;
  deadline: number | null;
  gift: string | null;
  reveal: {
    photoId: string;
    insertedAt: number;
    results: Record<string, TurnResult>;
    uploaderPoints: number;
    gift: string | null;
  } | null;
  previousScores: Record<string, number>;
  final: {
    answers: Record<string, (YM | "skip")[]>;
    chosen: number | null;
    dates: Record<string, YM>;
    orders: Record<string, string[]>;
    locked: string[];
    scores: Record<string, number> | null;
  } | null;
  kicked: string[];
  paused: boolean;
  expiresAt: number;
}

type Viewer = "host" | string;
type Attachment = { viewer: Viewer; at: number };
type Failure = { error: string; status: number };

const randomId = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

const viewerOf = (ws: WebSocket) => (ws.deserializeAttachment() as Attachment).viewer;

const notFound: Failure = { error: "Room not found", status: 404 };

export class Room extends DurableObject<Env> {
  state: State | null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.state = ctx.storage.kv.get<State>("state") ?? null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  create(code: string, hostSecret: string) {
    if (this.state) return false;
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, data BLOB NOT NULL)");
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS avatars (id TEXT PRIMARY KEY, data BLOB NOT NULL)");
    this.state = {
      code,
      hostSecret,
      phase: "lobby",
      players: [],
      vipId: null,
      perPlayer: 0,
      photos: [],
      order: [],
      turnIndex: 0,
      timeline: [],
      answers: {},
      deadline: null,
      gift: null,
      reveal: null,
      previousScores: {},
      final: null,
      kicked: [],
      paused: false,
      expiresAt: 0,
    };
    this.save();
    return true;
  }

  join(secret: string, rawName: string): { ok: true } | Failure {
    const s = this.state;
    if (!s) return notFound;
    if (s.players.some((p) => p.secret === secret)) return { ok: true };
    if (secret === s.hostSecret) return { error: "This device is the host screen", status: 409 };
    if (s.kicked.includes(secret)) return { error: "You were removed from this room", status: 403 };
    if (s.phase !== "lobby") return { error: "This game has already started", status: 403 };
    if (s.players.length >= MAX_PLAYERS) return { error: "This room is full", status: 403 };
    const name = rawName
      .replace(/[\p{C}]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!name || [...name].length > MAX_NAME_LENGTH) return { error: "Pick a name up to 16 characters", status: 400 };
    if (s.players.some((p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
      return { error: "Someone already took that name", status: 409 };
    const usedColors = new Set(s.players.map((p) => p.color));
    const id = randomId();
    s.players.push({
      id,
      secret,
      name,
      color: PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[0],
      avatarVersion: 0,
      score: 0,
    });
    s.vipId ??= id;
    this.commit();
    return { ok: true };
  }

  setAvatar(secret: string, bytes: ArrayBuffer): { ok: true } | Failure {
    const player = this.state?.players.find((p) => p.secret === secret);
    if (!player) return notFound;
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO avatars (id, data) VALUES (?, ?)", player.id, bytes);
    player.avatarVersion++;
    this.commit();
    return { ok: true };
  }

  addPhoto(secret: string, bytes: ArrayBuffer, date: YM): { id: string } | Failure {
    const s = this.state;
    const player = s?.players.find((p) => p.secret === secret);
    if (!s || !player) return notFound;
    if (s.phase !== "upload") return { error: "Uploads are closed", status: 403 };
    if (!isValidYM(date, true)) return { error: "Invalid date", status: 400 };
    if (s.photos.filter((p) => p.owner === player.id).length >= s.perPlayer)
      return { error: "You've uploaded enough photos", status: 403 };
    const id = randomId();
    this.ctx.storage.sql.exec("INSERT INTO photos (id, data) VALUES (?, ?)", id, bytes);
    s.photos.push({ id, owner: player.id, date: { y: date.y, m: date.m } });
    this.startIfAllUploaded();
    this.commit();
    return { id };
  }

  deletePhoto(secret: string, photoId: string): { ok: true } | Failure {
    const s = this.state;
    const player = s?.players.find((p) => p.secret === secret);
    if (!s || !player) return notFound;
    if (s.phase !== "upload") return { error: "Uploads are closed", status: 403 };
    if (!s.photos.some((p) => p.id === photoId && p.owner === player.id)) return notFound;
    this.removePhotos((p) => p.id === photoId);
    this.commit();
    return { ok: true };
  }

  getPhoto(secret: string, photoId: string) {
    const s = this.state;
    const viewer = this.viewerFor(secret);
    const photo = s?.photos.find((p) => p.id === photoId);
    if (!s || !viewer || !photo) return null;
    const visible =
      photo.owner === viewer ||
      s.phase === "podium" ||
      s.timeline.some((c) => c.photoId === photoId) ||
      (s.phase === "turn" && s.order[s.turnIndex] === photoId);
    if (!visible) return null;
    return this.ctx.storage.sql
      .exec<{ data: ArrayBuffer }>("SELECT data FROM photos WHERE id = ?", photoId)
      .toArray()[0]?.data;
  }

  whoami(secret: string) {
    const viewer = this.viewerFor(secret);
    return viewer && (viewer === "host" ? "host" : "player");
  }

  getAvatar(secret: string, playerId: string) {
    if (!this.viewerFor(secret)) return null;
    return this.ctx.storage.sql
      .exec<{ data: ArrayBuffer }>("SELECT data FROM avatars WHERE id = ?", playerId)
      .toArray()[0]?.data;
  }

  async fetch(request: Request) {
    const viewer = this.viewerFor(request.headers.get("X-Picster-Secret") ?? "");
    if (!viewer) return Response.json({ error: "Room not found" }, { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [viewer]);
    server.serializeAttachment({ viewer, at: Date.now() } satisfies Attachment);
    if (viewer !== "host") this.resume();
    this.commit();
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const s = this.state;
    if (!s || typeof raw !== "string" || raw.length > 4096) return;
    let message: ClientMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    const viewer = viewerOf(ws);
    if (viewer !== "host") this.resume();
    const fail = this.handle(viewer, message);
    if (fail) this.send(ws, { type: "error", message: fail });
    else this.commit();
  }

  webSocketClose(ws: WebSocket) {
    this.afterDisconnect(ws);
  }

  webSocketError(ws: WebSocket) {
    this.afterDisconnect(ws);
  }

  async alarm() {
    const s = this.state;
    if (!s) return;
    const now = Date.now();
    if (now >= s.expiresAt) return this.close();
    if (s.deadline && now >= s.deadline - 50) {
      if (!this.connectedPlayers().length) {
        s.paused = true;
        s.deadline = null;
        return this.save(false);
      }
      if (s.phase === "intro") this.startTurn();
      else if (s.phase === "turn") this.revealTurn();
      else if (s.phase === "reveal") this.nextTurn();
      else if (s.phase === "final-order") this.revealFinal();
      this.commit();
    } else this.scheduleAlarm();
  }

  private handle(viewer: Viewer, message: ClientMessage): string | null {
    const s = this.state!;
    const isController = viewer === "host" || viewer === s.vipId;
    const player = s.players.find((p) => p.id === viewer);

    switch (message.type) {
      case "continue": {
        if (!isController) return "Only the host or VIP can do that";
        if (message.phase !== s.phase) return null;
        if (s.phase === "lobby") {
          if (s.players.length < MIN_PLAYERS) return `Need at least ${MIN_PLAYERS} players`;
          s.perPlayer = photosPerPlayer(s.players.length);
          s.phase = "upload";
        } else if (s.phase === "upload") {
          if (s.photos.length < 2) return "Need at least 2 photos to play";
          this.startGame();
        } else if (s.phase === "intro") this.startTurn();
        else if (s.phase === "reveal") this.nextTurn();
        else if (s.phase === "leaderboard") {
          s.final = { answers: {}, chosen: null, dates: {}, orders: {}, locked: [], scores: null };
          s.phase = "final-questions";
        } else if (s.phase === "final-questions") this.resolveFinal(true);
        else if (s.phase === "final-order") this.revealFinal();
        else if (s.phase === "final-reveal") {
          s.phase = "podium";
          s.deadline = null;
        } else return "Nothing to continue";
        return null;
      }

      case "kick": {
        if (!isController) return "Only the host or VIP can do that";
        if (s.phase !== "lobby" && s.phase !== "upload") return "Can't kick during the game";
        const target = s.players.find((p) => p.id === message.playerId);
        if (!target) return "Player not found";
        if (s.phase === "upload" && s.players.length <= 2) return "Need at least 2 players";
        s.players = s.players.filter((p) => p !== target);
        s.kicked.push(target.secret);
        this.removePhotos((p) => p.owner === target.id);
        this.ctx.storage.sql.exec("DELETE FROM avatars WHERE id = ?", target.id);
        for (const ws of this.ctx.getWebSockets(target.id)) {
          this.send(ws, { type: "gone", reason: "kicked" });
          ws.close(4001, "kicked");
        }
        if (s.vipId === target.id) s.vipId = s.players[0]?.id ?? null;
        this.startIfAllUploaded();
        return null;
      }

      case "answer": {
        const photo = this.currentPhoto();
        if (s.phase !== "turn" || !player || !photo || message.turn !== s.turnIndex) return "That turn is over";
        if (photo.owner === player.id) return "That's your own photo";
        if (s.answers[player.id]) return "Already locked in";
        const { gap, guess } = message;
        if (!Number.isInteger(gap) || gap < 0 || gap > s.timeline.length) return "Invalid spot";
        if (guess !== null && (guess === player.id || !s.players.some((p) => p.id === guess))) return "Invalid guess";
        s.answers[player.id] = { gap, guess, at: Date.now() };
        if (this.turnComplete()) this.revealTurn();
        return null;
      }

      case "gift": {
        const photo = this.currentPhoto();
        if (s.phase !== "turn" || !player || message.turn !== s.turnIndex) return "That turn is over";
        if (photo?.owner !== player.id) return "Not your photo";
        if (s.gift) return "Already gifted";
        if (message.playerId === player.id || !s.players.some((p) => p.id === message.playerId)) return "Invalid player";
        s.gift = message.playerId;
        if (this.turnComplete()) this.revealTurn();
        return null;
      }

      case "final-answer": {
        const final = s.final;
        if (s.phase !== "final-questions" || !final || !player) return "Not now";
        const mine = (final.answers[player.id] ??= []);
        if (message.question !== mine.length || message.question >= FINAL_QUESTIONS.length) return "Out of order";
        if (message.date !== null && !isValidYM(message.date, false)) return "Invalid date";
        mine.push(message.date === null ? "skip" : message.date.m ? { y: message.date.y, m: message.date.m } : { y: message.date.y });
        this.resolveFinal(false);
        return null;
      }

      case "order": {
        const final = s.final;
        if (s.phase !== "final-order" || !final || !player) return "Not now";
        if (final.locked.includes(player.id)) return "Already locked in";
        const order = message.order;
        const valid =
          Array.isArray(order) &&
          new Set(order).size === order.length &&
          order.every((id) => typeof id === "string" && Object.hasOwn(final.dates, id));
        if (!valid) return "Invalid order";
        final.orders[player.id] = order;
        if (message.lock) final.locked.push(player.id);
        if (this.allLocked()) this.revealFinal();
        return null;
      }

      case "play-again": {
        if (!isController || s.phase !== "podium") return "Not now";
        this.removePhotos(() => true);
        Object.assign(s, {
          phase: "lobby",
          perPlayer: 0,
          order: [],
          turnIndex: 0,
          timeline: [],
          answers: {},
          deadline: null,
          reveal: null,
          previousScores: {},
          final: null,
        } satisfies Partial<State>);
        for (const p of s.players) p.score = 0;
        return null;
      }

      case "quit": {
        if (!isController || s.phase !== "podium") return "Not now";
        this.close();
        return null;
      }
    }
    return "Unknown message";
  }

  private startGame() {
    const s = this.state!;
    const remaining = [...s.photos];
    const order: Photo[] = [];
    while (remaining.length) {
      const last = order.at(-1)?.owner;
      const others = remaining.filter((p) => p.owner !== last);
      const pool = others.length ? others : remaining;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      order.push(pick);
      remaining.splice(remaining.indexOf(pick), 1);
    }
    const sorted = s.photos.map((p) => p.date).sort(compareYM);
    s.order = order.map((p) => p.id);
    s.timeline = [{ key: "start", date: sorted[Math.floor(sorted.length / 2)], photoId: null }];
    s.turnIndex = 0;
    s.phase = "intro";
    s.deadline = Date.now() + INTRO_MS;
  }

  private startTurn() {
    const s = this.state!;
    s.phase = "turn";
    s.answers = {};
    s.reveal = null;
    s.deadline = Date.now() + TURN_MS;
    s.gift = null;
  }

  private revealTurn() {
    const s = this.state!;
    const photo = this.currentPhoto()!;
    const dates = s.timeline.map((c) => c.date);
    const results: Record<string, TurnResult> = {};
    let correctCount = 0;
    for (const p of s.players) {
      if (p.id === photo.owner) continue;
      const answer = s.answers[p.id];
      const correct = !!answer && isCorrectGap(dates, answer.gap, photo.date);
      const guessCorrect = answer?.guess === photo.owner;
      const base = (correct ? PLACE_POINTS : 0) + (guessCorrect ? GUESS_POINTS : 0);
      const points = answer ? Math.round(base * speedMultiplier(s.deadline! - answer.at)) : 0;
      if (correct) correctCount++;
      results[p.id] = { gap: answer?.gap ?? null, guess: answer?.guess ?? null, correct, guessCorrect, points };
    }
    const uploaderPoints = correctCount * Math.round(PLACE_POINTS / s.players.length);
    s.previousScores = Object.fromEntries(s.players.map((p) => [p.id, p.score]));
    for (const p of s.players)
      p.score +=
        (p.id === photo.owner ? uploaderPoints : (results[p.id]?.points ?? 0)) + (p.id === s.gift ? GIFT_POINTS : 0);
    const insertedAt = dates.findIndex((_, i) => isCorrectGap(dates, i, photo.date));
    const index = insertedAt === -1 ? dates.length : insertedAt;
    s.timeline.splice(index, 0, { key: photo.id, date: photo.date, photoId: photo.id });
    s.reveal = { photoId: photo.id, insertedAt: index, results, uploaderPoints, gift: s.gift };
    s.phase = "reveal";
    s.deadline = Date.now() + REVEAL_MS;
  }

  private nextTurn() {
    const s = this.state!;
    s.turnIndex++;
    if (s.turnIndex < s.order.length) return this.startTurn();
    s.phase = "leaderboard";
    s.reveal = null;
    s.deadline = null;
  }

  private resolveFinal(force: boolean, exclude?: WebSocket) {
    const s = this.state!;
    const final = s.final!;
    const participants = this.connectedPlayers(exclude);
    if (!participants.length) return;
    const answeredBy = (q: number) => s.players.filter((p) => typeof final.answers[p.id]?.[q] === "object");
    let chosen: number | null = null;
    let undecided = false;
    for (let q = 0; q < FINAL_QUESTIONS.length; q++) {
      const responses = participants.map((p) => final.answers[p.id]?.[q]);
      if (responses.every((r) => typeof r === "object") && answeredBy(q).length >= 2) {
        chosen = q;
        break;
      }
      if (!responses.includes("skip")) {
        undecided = true;
        break;
      }
    }
    if (chosen === null && (force || !undecided)) {
      const counts = FINAL_QUESTIONS.map((_, q) => answeredBy(q).length);
      const best = Math.max(...counts);
      chosen = best >= 2 ? counts.indexOf(best) : null;
      if (chosen === null) {
        s.phase = "podium";
        return;
      }
    }
    if (chosen === null) return;
    final.chosen = chosen;
    final.dates = Object.fromEntries(answeredBy(chosen).map((p) => [p.id, final.answers[p.id][chosen] as YM]));
    s.phase = "final-order";
    s.deadline = Date.now() + orderMs(Object.keys(final.dates).length);
  }

  private revealFinal() {
    const s = this.state!;
    const final = s.final!;
    final.scores = Object.fromEntries(s.players.map((p) => [p.id, orderScore(final.orders[p.id] ?? [], final.dates)]));
    s.previousScores = Object.fromEntries(s.players.map((p) => [p.id, p.score]));
    for (const p of s.players) p.score += final.scores[p.id];
    s.phase = "final-reveal";
    s.deadline = null;
  }

  private currentPhoto() {
    const s = this.state!;
    return s.photos.find((p) => p.id === s.order[s.turnIndex]);
  }

  private turnComplete(exclude?: WebSocket) {
    const s = this.state!;
    const owner = this.currentPhoto()?.owner;
    const waitingOn = this.connectedPlayers(exclude);
    return waitingOn.length > 0 && waitingOn.every((p) => (p.id === owner ? s.gift : s.answers[p.id]));
  }

  private afterDisconnect(closed: WebSocket) {
    const s = this.state;
    if (!s) return;
    if (s.phase === "turn" && this.turnComplete(closed)) this.revealTurn();
    if (s.phase === "final-questions") this.resolveFinal(false, closed);
    if (s.phase === "final-order" && this.allLocked(closed)) this.revealFinal();
    const connected = this.connectedPlayers(closed);
    if (!connected.some((p) => p.id === s.vipId) && connected.length) s.vipId = connected[0].id;
    this.commit(closed);
  }

  private openSockets(exclude?: WebSocket) {
    return this.ctx.getWebSockets().filter((ws) => ws !== exclude && ws.readyState === WebSocket.OPEN);
  }

  private connectedViewers(exclude?: WebSocket) {
    const now = Date.now();
    const alive = (ws: WebSocket) => {
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      return now - Math.max(pinged, (ws.deserializeAttachment() as Attachment).at) < STALE_MS;
    };
    return new Set(this.openSockets(exclude).filter(alive).map(viewerOf));
  }

  private connectedPlayers(exclude?: WebSocket) {
    const connected = this.connectedViewers(exclude);
    return this.state!.players.filter((p) => connected.has(p.id));
  }

  private allLocked(exclude?: WebSocket) {
    const connected = this.connectedPlayers(exclude);
    return connected.length > 0 && connected.every((p) => this.state!.final!.locked.includes(p.id));
  }

  private startIfAllUploaded() {
    const s = this.state!;
    const done = s.players.every((p) => s.photos.filter((photo) => photo.owner === p.id).length >= s.perPlayer);
    if (s.phase === "upload" && s.players.length && done) this.startGame();
  }

  private resume() {
    const s = this.state!;
    if (!s.paused) return;
    s.paused = false;
    const duration =
      s.phase === "intro"
        ? INTRO_MS
        : s.phase === "reveal"
          ? REVEAL_MS
          : s.phase === "final-order"
            ? orderMs(Object.keys(s.final!.dates).length)
            : TURN_MS;
    s.deadline = Date.now() + duration;
  }

  private viewerFor(secret: string): Viewer | null {
    const s = this.state;
    if (!s || !secret) return null;
    if (secret === s.hostSecret) return "host";
    return s.players.find((p) => p.secret === secret)?.id ?? null;
  }

  private removePhotos(predicate: (p: Photo) => boolean) {
    const s = this.state!;
    for (const p of s.photos.filter(predicate)) this.ctx.storage.sql.exec("DELETE FROM photos WHERE id = ?", p.id);
    s.photos = s.photos.filter((p) => !predicate(p));
  }

  private close() {
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, { type: "gone", reason: "closed" });
      ws.close(4000, "closed");
    }
    this.state = null;
    void this.ctx.storage.deleteAlarm();
    void this.ctx.storage.deleteAll();
  }

  private save(touch = true) {
    const s = this.state;
    if (!s) return;
    if (touch) s.expiresAt = Date.now() + IDLE_MS;
    this.ctx.storage.kv.put("state", s);
    this.scheduleAlarm();
  }

  private scheduleAlarm() {
    const s = this.state!;
    void this.ctx.storage.setAlarm(Math.min(s.deadline ?? Infinity, s.expiresAt));
  }

  private commit(exclude?: WebSocket) {
    this.save();
    this.broadcast(exclude);
  }

  private send(ws: WebSocket, message: ServerMessage) {
    try {
      ws.send(JSON.stringify(message));
    } catch {}
  }

  private broadcast(exclude?: WebSocket) {
    if (!this.state) return;
    const connected = this.connectedViewers(exclude);
    for (const ws of this.openSockets(exclude)) this.send(ws, { type: "state", view: this.view(viewerOf(ws), connected) });
  }

  private view(viewer: Viewer, connected: Set<Viewer>): View {
    const s = this.state!;
    const base = `/picster/api/rooms/${s.code}`;
    const photoUrl = (id: string) => `${base}/photos/${id}`;
    const ownerOf = (id: string) => s.photos.find((p) => p.id === id)?.owner ?? null;
    const card = (c: State["timeline"][number]): CardView => ({
      key: c.key,
      date: c.date,
      photo: c.photoId && photoUrl(c.photoId),
      owner: c.photoId && ownerOf(c.photoId),
    });
    const current = this.currentPhoto();
    const final = s.final;
    const myAnswers = final?.answers[viewer] ?? [];
    return {
      code: s.code,
      phase: s.phase,
      you: viewer === "host" ? { kind: "host" } : { kind: "player", id: viewer, vip: viewer === s.vipId },
      vipId: s.vipId,
      players: s.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        avatar: p.avatarVersion ? `${base}/avatars/${p.id}?v=${p.avatarVersion}` : null,
        score: p.score,
        connected: connected.has(p.id),
        uploaded: s.photos.filter((photo) => photo.owner === p.id).length,
      })),
      perPlayer: s.perPlayer,
      now: Date.now(),
      deadline: s.deadline,
      previousScores: s.previousScores,
      timeline: s.timeline.map(card),
      myPhotos: s.photos
        .filter((p) => p.owner === viewer)
        .map((p) => ({ id: p.id, url: photoUrl(p.id), date: p.date })),
      turn:
        (s.phase === "turn" || s.phase === "reveal") && current
          ? {
              index: s.turnIndex,
              total: s.order.length,
              photo: photoUrl(current.id),
              mine: current.owner === viewer,
              answered: [...Object.keys(s.answers), ...(s.gift ? [current.owner] : [])].sort(),
              myAnswer: s.answers[viewer] ? { gap: s.answers[viewer].gap, guess: s.answers[viewer].guess } : null,
              myGift: current.owner === viewer ? s.gift : null,
            }
          : null,
      reveal:
        s.phase === "reveal" && s.reveal
          ? {
              card: card(s.timeline[s.reveal.insertedAt]),
              insertedAt: s.reveal.insertedAt,
              results: s.reveal.results,
              uploaderPoints: s.reveal.uploaderPoints,
              gift: s.reveal.gift,
            }
          : null,
      final: final && {
        questions: FINAL_QUESTIONS.slice(0, Math.min(FINAL_QUESTIONS.length, myAnswers.length + 1)),
        myAnswers,
        progress: Object.fromEntries(s.players.map((p) => [p.id, final.answers[p.id]?.length ?? 0])),
        chosen:
          final.chosen === null ? null : { question: FINAL_QUESTIONS[final.chosen], players: Object.keys(final.dates) },
        myOrder: final.orders[viewer] ?? [],
        locked: final.locked,
        reveal: final.scores ? { dates: final.dates, scores: final.scores } : null,
      },
      credits: s.phase === "podium" ? s.timeline.filter((c) => c.photoId).map(card) : [],
    };
  }
}
