export const BASE = "/picster";
export const API_BASE = `${BASE}/api`;
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_LENGTH = 6;
export const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 16;
export const MIN_ACTIVE_PLAYERS = 2;
export const MIN_PHOTOS = 2;
export const MAX_NAME_LENGTH = 16;
export const MAX_PHOTO_BYTES = 1_500_000;
export const MAX_AVATAR_BYTES = 200_000;
export const MAX_THUMB_BYTES = 60_000;

export const SHOW_MS = 5_000;
export const turnMs = (index: number) => 14_000 + Math.round((index * 2_500) / 3);
export const REVEAL_MS = 9_000;
export const INTRO_MS = 6_500;
export const PLACE_POINTS = 100;
export const GUESS_POINTS = 50;
export const GIFT_POINTS = 5;
export const FINAL_POINTS = 500;
export const SPEED_BONUS = 0.1;

export const randomToken = (bytes: number) =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const photosPerPlayer = (players: number) => (players === 3 ? 4 : Math.max(1, Math.floor(18 / players)));
export const orderMs = (players: number) => Math.max(60, 30 + 5 * players) * 1000;
export const speedMultiplier = (remainingMs: number, durationMs: number) =>
  1 + SPEED_BONUS * Math.min(1, Math.max(0, remainingMs / durationMs));

export const PLAYER_COLORS = [
  "#ff5b3a",
  "#ffc83d",
  "#2bd9a0",
  "#47a8ff",
  "#ff7ac6",
  "#a98bff",
  "#b8f04a",
  "#ff9636",
  "#3de0e0",
  "#ff4f7b",
  "#7c6cff",
  "#f7e04b",
  "#5ee67a",
  "#ff8a5c",
  "#c77dff",
  "#4cc9f0",
];

export const FINAL_QUESTIONS = [
  "When did you last get stitches?",
  "When did you last get a parking or speeding ticket?",
  "When did you last cry at a movie in the cinema?",
  "When did you last sing karaoke?",
  "When did you get your first tattoo or piercing?",
  "When did you last pull an all-nighter?",
  "When did you go to your first concert?",
  "When did you go on your first trip abroad?",
  "When did you get your driver's licence?",
  "When did you last move home?",
  "When did you start your current job or school?",
  "When did you get your current phone?",
  "When did you first meet someone else in this room?",
];

export interface YM {
  y: number;
  m?: number;
}

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const formatYM = (d: YM) => (d.m ? `${MONTHS[d.m - 1]} ${d.y}` : `${d.y}`);

export const isValidYM = (d: unknown, monthRequired: boolean): d is YM => {
  if (!d || typeof d !== "object") return false;
  const { y, m } = d as YM;
  const thisYear = new Date(Date.now() + 14 * 3600_000).getUTCFullYear();
  if (!Number.isInteger(y) || y < 1900 || y > thisYear) return false;
  if (m === undefined) return !monthRequired;
  return Number.isInteger(m) && m >= 1 && m <= 12;
};

export const compareYM = (a: YM, b: YM) => {
  if (a.y !== b.y) return a.y - b.y;
  if (!a.m || !b.m) return 0;
  return a.m - b.m;
};

export const isCorrectGap = (timeline: YM[], gap: number, date: YM) => {
  const left = timeline[gap - 1];
  const right = timeline[gap];
  return (!left || compareYM(left, date) <= 0) && (!right || compareYM(date, right) <= 0);
};

export const orderScore = (order: string[], dates: Record<string, YM>) => {
  const ids = Object.keys(dates);
  const totalPairs = (ids.length * (ids.length - 1)) / 2;
  if (!totalPairs) return 0;
  const placed = order.filter((id) => Object.hasOwn(dates, id));
  let correct = 0;
  for (let i = 0; i < placed.length; i++)
    for (let j = i + 1; j < placed.length; j++) if (compareYM(dates[placed[i]], dates[placed[j]]) <= 0) correct++;
  return Math.round((FINAL_POINTS * correct) / totalPairs);
};

export type Phase =
  | "lobby"
  | "upload"
  | "intro"
  | "show"
  | "turn"
  | "reveal"
  | "leaderboard"
  | "final-questions"
  | "final-order"
  | "final-reveal"
  | "podium";

export interface PlayerView {
  id: string;
  name: string;
  color: string;
  avatar: string | null;
  score: number;
  connected: boolean;
  uploaded: number;
}

export interface CardView {
  key: string;
  date: YM;
  photo: string | null;
  owner: string | null;
}

export interface TurnResult {
  gap: number | null;
  guess: string | null;
  correct: boolean;
  guessCorrect: boolean;
  points: number;
}

export interface View {
  code: string;
  phase: Phase;
  step: number;
  you: { kind: "host" } | { kind: "player"; id: string };
  vipId: string | null;
  players: PlayerView[];
  perPlayer: number;
  now: number;
  deadline: number | null;
  duration: number;
  previousScores: Record<string, number>;
  timeline: CardView[];
  preload: string | null;
  myPhotos: { id: string; url: string; date: YM }[];
  turn: {
    index: number;
    total: number;
    photo: string;
    mine: boolean;
    answered: string[];
    myAnswer: { gap: number; guess?: string | null } | null;
    myGift: string | null;
  } | null;
  reveal: {
    card: CardView;
    insertedAt: number;
    results: Record<string, TurnResult>;
    gained: Record<string, number>;
    gift: string | null;
  } | null;
  final: {
    question: string | null;
    myAnswers: (YM | "skip")[];
    progress: Record<string, number>;
    chosen: { question: string; players: string[] } | null;
    myOrder: string[];
    locked: string[];
    reveal: {
      dates: Record<string, YM>;
      scores: Record<string, number>;
    } | null;
  } | null;
}

export type ClientMessage =
  | { type: "continue" }
  | { type: "kick"; playerId: string }
  | { type: "answer"; gap: number }
  | { type: "guess"; playerId: string | null }
  | { type: "gift"; playerId: string }
  | { type: "final-answer"; question: number; date: YM | null }
  | { type: "order"; order: string[]; lock: boolean }
  | { type: "play-again" }
  | { type: "quit" };

export type ServerMessage =
  { type: "state"; view: View } | { type: "error"; message: string } | { type: "gone"; reason: "kicked" | "closed" | "left" };
