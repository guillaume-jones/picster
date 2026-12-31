import { DurableObject } from "cloudflare:workers";
import {
  API_BASE,
  FINAL_QUESTIONS,
  GIFT_POINTS,
  GUESS_POINTS,
  INTRO_MS,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MIN_ACTIVE_PLAYERS,
  MIN_PHOTOS,
  MIN_PLAYERS,
  PLACE_POINTS,
  PLAYER_COLORS,
  REVEAL_MS,
  SHOW_MS,
  compareYM,
  isCorrectGap,
  isValidYM,
  orderMs,
  orderScore,
  photosPerPlayer,
  randomToken,
  speedMultiplier,
  turnMs,
  type CardView,
  type ClientMessage,
  type Phase,
  type ServerMessage,
  type TurnResult,
  type View,
  type YM,
} from "../shared/game";

const IDLE_MS = 60 * 60 * 1000;
const EXPIRY_STEP_MS = 10 * 60 * 1000;
const STALE_MS = 60_000;
const MESSAGE_WINDOW_MS = 10_000;
const MESSAGES_PER_WINDOW = 60;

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
  step: number;
  players: Player[];
  vipId: string | null;
  perPlayer: number;
  photos: Photo[];
  order: string[];
  turnIndex: number;
  timeline: { date: YM; photoId: string | null }[];
  answers: Record<string, { gap: number; guess?: string | null; at: number }>;
  deadline: number | null;
  duration: number;
  paused: boolean;
  gift: string | null;
  reveal: { insertedAt: number; results: Record<string, TurnResult>; gained: Record<string, number> } | null;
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
  left: string[];
  expiresAt: number;
  alarmAt: number;
}

type Viewer = "host" | string;
type Attachment = { viewer: Viewer; at: number };
type Failure = { error: string; status: number };

const initialState = (code: string, hostSecret: string): State => ({
  code,
  hostSecret,
  phase: "lobby",
  step: 0,
  players: [],
  vipId: null,
  perPlayer: 0,
  photos: [],
  order: [],
  turnIndex: 0,
  timeline: [],
  answers: {},
  deadline: null,
  duration: 0,
  paused: false,
  gift: null,
  reveal: null,
  previousScores: {},
  final: null,
  kicked: [],
  left: [],
  expiresAt: 0,
  alarmAt: 0,
});

const fileKey = (id: string) => `file:${id}`;
const thumbId = (photoId: string) => `${photoId}/thumb`;
const viewerOf = (ws: WebSocket) => (ws.deserializeAttachment() as Attachment).viewer;
const notFound: Failure = { error: "Room not found", status: 404 };

export class Room extends DurableObject<Env> {
  state: State | null;
  closing: WebSocket | null = null;
  traffic = new WeakMap<WebSocket, { count: number; resetAt: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.state = ctx.storage.kv.get<State>("state") ?? null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  create(code: string, hostSecret: string) {
    if (this.state) return false;
    this.state = initialState(code, hostSecret);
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
    if (!name || [...name].length > MAX_NAME_LENGTH)
      return { error: `Pick a name up to ${MAX_NAME_LENGTH} characters`, status: 400 };
    if (s.players.some((p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
      return { error: "Someone already took that name", status: 409 };
    const usedColors = new Set(s.players.map((p) => p.color));
    s.players.push({
      id: randomToken(12),
      secret,
      name,
      color: PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[0],
      avatarVersion: 0,
      score: 0,
    });
    this.commit();
    return { ok: true };
  }

  setAvatar(secret: string, bytes: ArrayBuffer): { ok: true } | Failure {
    const player = this.state?.players.find((p) => p.secret === secret);
    if (!player) return notFound;
    this.ctx.storage.kv.put(fileKey(player.id), bytes);
    player.avatarVersion++;
    this.commit();
    return { ok: true };
  }

  addPhoto(secret: string, bytes: ArrayBuffer, thumb: ArrayBuffer, date: YM): { id: string } | Failure {
    const s = this.state;
    const player = s?.players.find((p) => p.secret === secret);
    if (!s || !player) return notFound;
    if (s.phase !== "upload") return { error: "Uploads are closed", status: 403 };
    if (!isValidYM(date, true)) return { error: "Invalid date", status: 400 };
    if (this.uploadedBy(player.id) >= s.perPlayer) return { error: "You've uploaded enough photos", status: 403 };
    const id = randomToken(12);
    this.ctx.storage.kv.put(fileKey(id), bytes);
    this.ctx.storage.kv.put(fileKey(thumbId(id)), thumb);
    s.photos.push({ id, owner: player.id, date });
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

  getPhoto(secret: string, photoId: string, thumb: boolean) {
    const s = this.state;
    const viewer = this.viewerFor(secret);
    const photo = s?.photos.find((p) => p.id === photoId);
    if (!s || !viewer || !photo) return null;
    const visible =
      photo.owner === viewer ||
      (viewer === "host" && this.upcomingPhotoId() === photoId) ||
      s.phase === "podium" ||
      s.timeline.some((c) => c.photoId === photoId) ||
      ((s.phase === "show" || s.phase === "turn") && s.order[s.turnIndex] === photoId);
    return visible ? this.file(thumb ? thumbId(photoId) : photoId) : null;
  }

  getAvatar(secret: string, playerId: string) {
    return this.viewerFor(secret) && this.state!.players.some((p) => p.id === playerId) ? this.file(playerId) : null;
  }

  whoami(secret: string) {
    const viewer = this.viewerFor(secret);
    return viewer && (viewer === "host" ? "host" : "player");
  }

  async fetch(request: Request) {
    const viewer = this.viewerFor(request.headers.get("X-Picster-Secret") ?? "");
    if (!viewer) return Response.json({ error: "Room not found" }, { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    for (const old of this.ctx.getWebSockets(viewer).slice(0, -2)) old.close(4002, "too many tabs");
    this.ctx.acceptWebSocket(server, [viewer]);
    server.serializeAttachment({ viewer, at: Date.now() } satisfies Attachment);
    this.state!.left = this.state!.left.filter((id) => id !== viewer);
    if (viewer !== "host") this.resume();
    this.commit();
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const s = this.state;
    if (!s || ws.readyState !== WebSocket.OPEN) return;
    if (this.isFlooding(ws)) return ws.close(1008, "too many messages");
    if (typeof raw !== "string" || raw.length > 4096) return;
    let message: ClientMessage & { step?: number };
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== "object" || message.step !== s.step) return;
    const viewer = viewerOf(ws);
    const fail = this.handle(viewer, message);
    if (fail) return this.send(ws, { type: "error", message: fail });
    if (!this.state) return;
    const wasPaused = s.paused;
    if (viewer !== "host") this.resume();
    if (message.type === "order" && !message.lock && !wasPaused) this.save();
    else this.commit();
  }

  webSocketClose(ws: WebSocket) {
    this.disconnected(ws);
  }

  webSocketError(ws: WebSocket) {
    this.disconnected(ws);
  }

  async alarm() {
    const s = this.state;
    if (!s) return;
    s.alarmAt = 0;
    const now = Date.now();
    if (now >= s.expiresAt) return this.close();
    if (!s.deadline || now < s.deadline - 50) return this.save(false);
    if (!this.connectedPlayers().length) {
      s.paused = true;
      s.deadline = null;
      return this.save(false);
    }
    if (s.phase === "intro") this.startTurn();
    else if (s.phase === "show") this.setPhase("turn", turnMs(s.turnIndex));
    else if (s.phase === "turn") this.revealTurn();
    else if (s.phase === "reveal") this.nextTurn();
    else if (s.phase === "final-order") this.revealFinal();
    this.commit();
  }

  private isFlooding(ws: WebSocket) {
    const now = Date.now();
    let traffic = this.traffic.get(ws);
    if (!traffic || now >= traffic.resetAt) {
      traffic = { count: 0, resetAt: now + MESSAGE_WINDOW_MS };
      this.traffic.set(ws, traffic);
    }
    return ++traffic.count > MESSAGES_PER_WINDOW;
  }

  private handle(viewer: Viewer, message: ClientMessage): string | null {
    const s = this.state!;
    const isController = viewer === "host" || viewer === s.vipId;
    const player = s.players.find((p) => p.id === viewer);

    switch (message.type) {
      case "continue": {
        if (!isController) return "Only the host or VIP can do that";
        if (s.phase === "lobby") {
          if (s.players.length < MIN_PLAYERS) return `Need at least ${MIN_PLAYERS} players`;
          s.perPlayer = photosPerPlayer(s.players.length);
          this.setPhase("upload");
        } else if (s.phase === "upload") {
          if (s.photos.length < MIN_PHOTOS) return `Need at least ${MIN_PHOTOS} photos to play`;
          this.startGame();
        } else if (s.phase === "intro") this.startTurn();
        else if (s.phase === "reveal") this.nextTurn();
        else if (s.phase === "leaderboard") {
          s.final = { answers: {}, chosen: null, dates: {}, orders: {}, locked: [], scores: null };
          this.setPhase("final-questions");
        } else if (s.phase === "final-questions") this.resolveFinal(true, this.connectedPlayers());
        else if (s.phase === "final-order") this.revealFinal();
        else if (s.phase === "final-reveal") this.setPhase("podium");
        else return "Nothing to continue";
        return null;
      }

      case "kick": {
        if (!isController) return "Only the host or VIP can do that";
        if (s.phase !== "lobby" && s.phase !== "upload") return "Can't kick during the game";
        const target = s.players.find((p) => p.id === message.playerId);
        if (!target) return "Player not found";
        if (s.phase === "upload" && s.players.length <= MIN_ACTIVE_PLAYERS)
          return `Need at least ${MIN_ACTIVE_PLAYERS} players`;
        s.players = s.players.filter((p) => p !== target);
        s.kicked.push(target.secret);
        if (s.vipId === target.id) s.vipId = null;
        this.removePhotos((p) => p.owner === target.id);
        this.ctx.storage.kv.delete(fileKey(target.id));
        for (const ws of this.ctx.getWebSockets(target.id)) {
          this.send(ws, { type: "gone", reason: "kicked" });
          ws.close(4001, "kicked");
        }
        return null;
      }

      case "answer": {
        const photo = this.currentPhoto();
        if (s.phase !== "turn" || !player || !photo) return "That turn is over";
        if (photo.owner === player.id) return "That's your own photo";
        if (s.answers[player.id]) return null;
        const { gap } = message;
        if (!Number.isInteger(gap) || gap < 0 || gap > s.timeline.length) return "Invalid spot";
        s.answers[player.id] = { gap, at: Date.now() };
        return null;
      }

      case "guess": {
        const answer = player && s.answers[player.id];
        if (s.phase !== "turn" || !answer) return "That turn is over";
        if (answer.guess !== undefined) return null;
        const guess = message.playerId;
        if (guess !== null && (guess === player.id || !s.players.some((p) => p.id === guess))) return "Invalid guess";
        answer.guess = guess;
        return null;
      }

      case "gift": {
        if (s.phase !== "turn" || !player) return "That turn is over";
        if (this.currentPhoto()?.owner !== player.id) return "Not your photo";
        if (s.gift) return null;
        if (message.playerId === player.id || !s.players.some((p) => p.id === message.playerId))
          return "Invalid player";
        s.gift = message.playerId;
        return null;
      }

      case "final-answer": {
        const final = s.final;
        if (s.phase !== "final-questions" || !final || !player) return "Not now";
        const mine = (final.answers[player.id] ??= []);
        if (message.question !== mine.length || message.question >= FINAL_QUESTIONS.length) return "Out of order";
        if (message.date !== null && !isValidYM(message.date, false)) return "Invalid date";
        mine.push(message.date ? { y: message.date.y, m: message.date.m } : "skip");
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
        return null;
      }

      case "play-again": {
        if (!isController || s.phase !== "podium") return "Not now";
        this.removePhotos(() => true);
        for (const id of s.left) this.ctx.storage.kv.delete(fileKey(id));
        this.state = {
          ...initialState(s.code, s.hostSecret),
          step: s.step + 1,
          players: s.players.filter((p) => !s.left.includes(p.id)).map((p) => ({ ...p, score: 0 })),
          vipId: s.vipId,
          kicked: s.kicked,
          alarmAt: s.alarmAt,
        };
        return null;
      }

      case "quit": {
        if (!isController || s.phase !== "podium") return "Not now";
        if (viewer === "host") {
          this.close();
          return null;
        }
        s.left.push(viewer);
        for (const socket of this.ctx.getWebSockets(viewer)) {
          this.send(socket, { type: "gone", reason: "left" });
          socket.close(4003, "left");
        }
        return null;
      }
    }
    return "Unknown message";
  }

  private advance() {
    const s = this.state!;
    const connected = this.connectedPlayers();
    const open = new Set(this.openSockets().map(viewerOf));
    s.vipId = s.players.find((p) => open.has(p.id))?.id ?? s.vipId;
    const owner = this.currentPhoto()?.owner;
    if (s.phase === "upload" && s.players.length && s.players.every((p) => this.uploadedBy(p.id) >= s.perPlayer))
      this.startGame();
    else if (
      s.phase === "turn" &&
      connected.length &&
      connected.every((p) => (p.id === owner ? s.gift : s.answers[p.id]?.guess !== undefined))
    )
      this.revealTurn();
    else if (s.phase === "final-questions") this.resolveFinal(false, connected);
    else if (s.phase === "final-order" && connected.length && connected.every((p) => s.final!.locked.includes(p.id)))
      this.revealFinal();
  }

  private setPhase(phase: Phase, duration = 0) {
    const s = this.state!;
    s.phase = phase;
    s.step++;
    s.duration = duration;
    s.deadline = duration ? Date.now() + duration : null;
    s.paused = false;
  }

  private resume() {
    const s = this.state!;
    if (!s.paused) return;
    s.paused = false;
    s.deadline = Date.now() + s.duration;
  }

  private startGame() {
    const s = this.state!;
    const sorted = s.photos.map((p) => p.date).sort(compareYM);
    s.order = s.photos
      .map((p) => ({ id: p.id, sort: Math.random() }))
      .sort((a, b) => a.sort - b.sort)
      .map((p) => p.id);
    s.timeline = [{ date: sorted[Math.floor(sorted.length / 2)], photoId: null }];
    s.turnIndex = 0;
    this.setPhase("intro", INTRO_MS);
  }

  private startTurn() {
    const s = this.state!;
    s.answers = {};
    s.gift = null;
    s.reveal = null;
    this.setPhase("show", SHOW_MS);
  }

  private revealTurn() {
    const s = this.state!;
    const photo = this.currentPhoto()!;
    const dates = s.timeline.map((c) => c.date);
    const results: Record<string, TurnResult> = {};
    for (const p of s.players) {
      if (p.id === photo.owner) continue;
      const answer = s.answers[p.id];
      const correct = !!answer && isCorrectGap(dates, answer.gap, photo.date);
      const guessCorrect = answer?.guess === photo.owner;
      const base = (correct ? PLACE_POINTS : 0) + (guessCorrect ? GUESS_POINTS : 0);
      const points = answer ? Math.round(base * speedMultiplier(s.deadline! - answer.at, s.duration)) : 0;
      results[p.id] = { gap: answer?.gap ?? null, guess: answer?.guess ?? null, correct, guessCorrect, points };
    }
    const uploaderPoints =
      Object.values(results).filter((r) => r.correct).length * Math.round(PLACE_POINTS / s.players.length);
    const gained = Object.fromEntries(
      s.players.map((p) => [
        p.id,
        (p.id === photo.owner ? uploaderPoints : results[p.id].points) + (p.id === s.gift ? GIFT_POINTS : 0),
      ]),
    );
    this.applyScores(gained);
    const insertedAt = dates.findIndex((_, i) => isCorrectGap(dates, i, photo.date));
    const index = insertedAt === -1 ? dates.length : insertedAt;
    s.timeline.splice(index, 0, { date: photo.date, photoId: photo.id });
    s.reveal = { insertedAt: index, results, gained };
    this.setPhase("reveal", REVEAL_MS);
  }

  private nextTurn() {
    const s = this.state!;
    s.turnIndex++;
    s.timeline = s.timeline.filter((c) => c.photoId);
    if (s.turnIndex < s.order.length) return this.startTurn();
    s.reveal = null;
    this.setPhase("leaderboard");
  }

  private resolveFinal(force: boolean, participants: Player[]) {
    const s = this.state!;
    const final = s.final!;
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
      if (best < 2) return this.setPhase("podium");
      chosen = counts.indexOf(best);
    }
    if (chosen === null) return;
    final.chosen = chosen;
    final.dates = Object.fromEntries(answeredBy(chosen).map((p) => [p.id, final.answers[p.id][chosen] as YM]));
    this.setPhase("final-order", orderMs(Object.keys(final.dates).length));
  }

  private revealFinal() {
    const s = this.state!;
    const final = s.final!;
    final.scores = Object.fromEntries(s.players.map((p) => [p.id, orderScore(final.orders[p.id] ?? [], final.dates)]));
    this.applyScores(final.scores);
    this.setPhase("final-reveal");
  }

  private applyScores(gained: Record<string, number>) {
    const s = this.state!;
    s.previousScores = Object.fromEntries(s.players.map((p) => [p.id, p.score]));
    for (const p of s.players) p.score += gained[p.id] ?? 0;
  }

  private currentPhoto() {
    const s = this.state!;
    return s.photos.find((p) => p.id === s.order[s.turnIndex]);
  }

  private upcomingPhotoId() {
    const { phase, order, turnIndex } = this.state!;
    if (phase === "intro") return order[turnIndex];
    if (phase === "reveal") return order[turnIndex + 1];
  }

  private uploadedBy(playerId: string) {
    return this.state!.photos.filter((p) => p.owner === playerId).length;
  }

  private file(id: string) {
    return this.ctx.storage.kv.get<ArrayBuffer>(fileKey(id));
  }

  private disconnected(ws: WebSocket) {
    if (!this.state) return;
    this.closing = ws;
    this.commit();
    this.closing = null;
  }

  private openSockets() {
    return this.ctx.getWebSockets().filter((ws) => ws !== this.closing && ws.readyState === WebSocket.OPEN);
  }

  private connectedViewers() {
    const now = Date.now();
    const alive = (ws: WebSocket) => {
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      return now - Math.max(pinged, (ws.deserializeAttachment() as Attachment).at) < STALE_MS;
    };
    return new Set(this.openSockets().filter(alive).map(viewerOf));
  }

  private connectedPlayers() {
    const connected = this.connectedViewers();
    return this.state!.players.filter((p) => connected.has(p.id));
  }

  private viewerFor(secret: string): Viewer | null {
    const s = this.state;
    if (!s || !secret) return null;
    if (secret === s.hostSecret) return "host";
    return s.players.find((p) => p.secret === secret)?.id ?? null;
  }

  private removePhotos(predicate: (p: Photo) => boolean) {
    const s = this.state!;
    for (const p of s.photos.filter(predicate)) {
      this.ctx.storage.kv.delete(fileKey(p.id));
      this.ctx.storage.kv.delete(fileKey(thumbId(p.id)));
    }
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
    if (touch) s.expiresAt = Math.ceil((Date.now() + IDLE_MS) / EXPIRY_STEP_MS) * EXPIRY_STEP_MS;
    this.scheduleAlarm();
    this.ctx.storage.kv.put("state", s);
  }

  private scheduleAlarm() {
    const s = this.state!;
    const at = Math.min(s.deadline ?? Infinity, s.expiresAt);
    if (at === s.alarmAt) return;
    s.alarmAt = at;
    void this.ctx.storage.setAlarm(at);
  }

  private commit() {
    if (!this.state) return;
    this.advance();
    this.save();
    this.broadcast();
  }

  private send(ws: WebSocket, message: ServerMessage) {
    try {
      ws.send(JSON.stringify(message));
    } catch {}
  }

  private broadcast() {
    const s = this.state!;
    const connected = this.connectedViewers();
    const base = `${API_BASE}/rooms/${s.code}`;
    const photoUrl = (id: string) => `${base}/photos/${id}`;
    const owners = new Map(s.photos.map((p) => [p.id, p.owner]));
    const card = (c: State["timeline"][number]): CardView => ({
      key: c.photoId ?? "start",
      date: c.date,
      photo: c.photoId && photoUrl(c.photoId),
      owner: c.photoId && (owners.get(c.photoId) ?? null),
    });
    const current = this.currentPhoto();
    const upcoming = this.upcomingPhotoId();
    const final = s.final;
    const shared = {
      code: s.code,
      phase: s.phase,
      step: s.step,
      vipId: s.vipId,
      players: s.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        avatar: p.avatarVersion ? `${base}/avatars/${p.id}?v=${p.avatarVersion}` : null,
        score: p.score,
        connected: connected.has(p.id),
        uploaded: s.phase === "upload" ? this.uploadedBy(p.id) : 0,
      })),
      perPlayer: s.perPlayer,
      now: Date.now(),
      deadline: s.deadline,
      duration: s.duration,
      previousScores: s.previousScores,
      timeline: s.timeline.map(card),
      reveal:
        s.phase === "reveal" && s.reveal
          ? { ...s.reveal, card: card(s.timeline[s.reveal.insertedAt]), gift: s.gift }
          : null,
    };
    const guessed = Object.keys(s.answers).filter((id) => s.answers[id].guess !== undefined);
    const answered = current ? [...guessed, ...(s.gift ? [current.owner] : [])].sort() : [];
    const progress = final && Object.fromEntries(s.players.map((p) => [p.id, final.answers[p.id]?.length ?? 0]));
    const chosen =
      final?.chosen != null ? { question: FINAL_QUESTIONS[final.chosen], players: Object.keys(final.dates) } : null;

    for (const ws of this.openSockets()) {
      const viewer = viewerOf(ws);
      const view: View = {
        ...shared,
        preload: viewer === "host" && upcoming ? photoUrl(upcoming) : null,
        you: viewer === "host" ? { kind: "host" } : { kind: "player", id: viewer },
        myPhotos: s.photos
          .filter((p) => p.owner === viewer)
          .map((p) => ({ id: p.id, url: photoUrl(p.id), date: p.date })),
        turn:
          ["show", "turn", "reveal"].includes(s.phase) && current
            ? {
                index: s.turnIndex,
                total: s.order.length,
                photo: photoUrl(current.id),
                mine: current.owner === viewer,
                answered,
                myAnswer: s.answers[viewer] ? { gap: s.answers[viewer].gap, guess: s.answers[viewer].guess } : null,
                myGift: current.owner === viewer ? s.gift : null,
              }
            : null,
        final: final && {
          question: FINAL_QUESTIONS[final.answers[viewer]?.length ?? 0] ?? null,
          myAnswers: final.answers[viewer] ?? [],
          progress: progress!,
          chosen,
          myOrder: final.orders[viewer] ?? [],
          locked: final.locked,
          reveal: final.scores ? { dates: final.dates, scores: final.scores } : null,
        },
      };
      this.send(ws, { type: "state", view });
    }
  }
}
