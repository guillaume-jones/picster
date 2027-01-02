import crashUrl from "./sounds/crash.mp3";
import drumrollUrl from "./sounds/drumroll.mp3";
import photoUrl from "./sounds/photo.mp3";

const MUTED_KEY = "picster-muted";
const LOOKAHEAD_S = 1.5;
const FINAL_SECONDS = 5;
const SAMPLES = { crash: crashUrl, drumroll: drumrollUrl, photo: photoUrl };

type Step = { at: number; play: () => void };
type Steps = Generator<Step, void>;

let audio: { ctx: AudioContext; master: GainNode; music: GainNode; sfx: GainNode; noise: AudioBuffer } | undefined;
const samples: Partial<Record<keyof typeof SAMPLES, AudioBuffer>> = {};
let muted = localStorage.getItem(MUTED_KEY) === "1";

function getAudio() {
  if (audio) return audio;
  const ctx = new AudioContext();
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -10, ratio: 8, attack: 0.002, release: 0.15 });
  const master = new GainNode(ctx, { gain: muted ? 0 : 0.8 });
  const music = new GainNode(ctx, { gain: 0.5 });
  const sfx = new GainNode(ctx, { gain: 0.9 });
  music.connect(master);
  sfx.connect(master);
  master.connect(limiter).connect(ctx.destination);
  const noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
  const channel = noise.getChannelData(0);
  for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;
  for (const [name, url] of Object.entries(SAMPLES))
    fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => (samples[name as keyof typeof SAMPLES] = buffer))
      .catch(() => {});
  audio = { ctx, master, music, sfx, noise };
  return audio;
}

export const unlockAudio = () => void getAudio().ctx.resume();
export const isAudible = () => !muted && getAudio().ctx.state === "running";

export function setMuted(value: boolean) {
  muted = value;
  localStorage.setItem(MUTED_KEY, value ? "1" : "0");
  const { ctx, master } = getAudio();
  master.gain.setTargetAtTime(value ? 0 : 0.8, ctx.currentTime, 0.03);
}

export function onAudioStateChange(listener: () => void) {
  const { ctx } = getAudio();
  ctx.addEventListener("statechange", listener);
  return () => ctx.removeEventListener("statechange", listener);
}

/* Instruments */
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function envelope(out: AudioNode, at: number, length: number, gain: number, attack: number) {
  const node = new GainNode(getAudio().ctx, { gain: 0 });
  node.gain.setValueAtTime(0, at);
  node.gain.linearRampToValueAtTime(gain, at + attack);
  node.gain.exponentialRampToValueAtTime(0.0001, at + length);
  node.connect(out);
  return node;
}

interface ToneOptions {
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  to?: number;
  cutoff?: number;
}

function tone(
  out: AudioNode,
  at: number,
  frequency: number,
  length: number,
  { type = "sine", gain = 0.3, attack = 0.004, to, cutoff }: ToneOptions = {},
) {
  const { ctx } = getAudio();
  const oscillator = new OscillatorNode(ctx, { type, frequency });
  if (to) {
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length * 0.6);
  }
  const target = envelope(out, at, length, gain, attack);
  if (cutoff) oscillator.connect(new BiquadFilterNode(ctx, { type: "lowpass", frequency: cutoff })).connect(target);
  else oscillator.connect(target);
  oscillator.start(at);
  oscillator.stop(at + length);
}

interface HissOptions {
  filter?: BiquadFilterType;
  gain?: number;
  attack?: number;
  to?: number;
  q?: number;
}

function hiss(
  out: AudioNode,
  at: number,
  frequency: number,
  length: number,
  { filter = "highpass", gain = 0.2, attack = 0.002, to, q = 1 }: HissOptions = {},
) {
  const { ctx, noise } = getAudio();
  const source = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
  const shape = new BiquadFilterNode(ctx, { type: filter, frequency, Q: q });
  if (to) {
    shape.frequency.setValueAtTime(frequency, at);
    shape.frequency.exponentialRampToValueAtTime(to, at + length);
  }
  source.connect(shape).connect(envelope(out, at, length, gain, attack));
  source.start(at, Math.random() * 2);
  source.stop(at + length);
}

const kick = (out: AudioNode, at: number, gain = 0.6) => tone(out, at, 150, 0.22, { to: 45, gain });
const clap = (out: AudioNode, at: number, gain = 0.3) => hiss(out, at, 1700, 0.14, { filter: "bandpass", gain });
const hat = (out: AudioNode, at: number, gain = 0.07) => hiss(out, at, 8000, 0.05, { gain });
const bass = (out: AudioNode, at: number, note: number, length = 0.24) =>
  tone(out, at, hz(note), length, { type: "triangle", gain: 0.45, cutoff: 900 });
const mallet = (out: AudioNode, at: number, note: number, gain = 0.2) => {
  tone(out, at, hz(note), 0.4, { gain });
  tone(out, at, hz(note) * 4, 0.09, { gain: gain * 0.35 });
};
const block = (out: AudioNode, at: number, frequency: number, gain = 0.25) =>
  tone(out, at, frequency, 0.06, { type: "triangle", gain, to: frequency * 0.8 });
function sample(out: AudioNode, at: number, name: keyof typeof SAMPLES, gain = 1) {
  const { ctx } = getAudio();
  const source = new AudioBufferSourceNode(ctx, { buffer: samples[name] });
  const level = new GainNode(ctx, { gain });
  source.connect(level).connect(out);
  source.start(at);
  return { source, level };
}

/* Tracks */
const LOUNGE_STEP_S = 60 / 114 / 4;
const LOUNGE_CHORDS = [
  { root: 41, notes: [57, 60, 64] },
  { root: 40, notes: [55, 59, 62] },
  { root: 38, notes: [57, 60, 65] },
  { root: 43, notes: [55, 59, 65] },
];
const _ = 0;
const LOUNGE_MELODY = [
  [72, _, _, 76, _, _, 79, _, _, _, 76, _, 72, _, _, _],
  [71, _, _, 74, _, _, 79, _, _, _, _, _, 76, _, 74, _],
  [72, _, _, 74, _, _, 77, _, _, _, 74, _, 69, _, _, _],
  [71, _, 74, _, _, 79, _, _, 77, _, 74, _, _, _, _, _],
  [_, _, 81, _, 79, _, _, 76, _, _, 72, _, _, _, 74, _],
  [76, _, _, _, _, _, 74, _, 71, _, _, 67, _, _, _, _],
  [_, _, 77, _, 76, _, _, 74, _, _, 72, _, _, _, 69, _],
  [67, _, _, 71, _, _, 74, _, _, 77, _, _, 79, _, _, _],
  ...Array.from({ length: 4 }, () => [] as number[]),
];
const LOUNGE_BASS: Record<number, number> = { 0: 0, 3: 0, 6: 12, 8: 7, 11: 0, 14: 10 };

function* lounge(start: number, out: AudioNode): Steps {
  for (let i = 0; ; i++) {
    const step = i % 16;
    const bar = Math.floor(i / 16);
    const swing = step % 2 ? LOUNGE_STEP_S * 0.18 : 0;
    const at = start + i * LOUNGE_STEP_S + swing;
    const chord = LOUNGE_CHORDS[bar % 4];
    const note = LOUNGE_MELODY[bar % LOUNGE_MELODY.length][step];
    yield {
      at,
      play: () => {
        if (step % 8 === 0 || step === 11) kick(out, at, 0.5);
        if (step % 8 === 4) clap(out, at, 0.22);
        if (step % 2 === 0) hat(out, at, step % 4 === 2 ? 0.1 : 0.05);
        if (step in LOUNGE_BASS) bass(out, at, chord.root + LOUNGE_BASS[step]);
        if (step === 2 || step === 7 || step === 10)
          for (const n of chord.notes) tone(out, at, hz(n), 0.16, { type: "square", gain: 0.05, cutoff: 1600 });
        if (note) mallet(out, at, note);
      },
    };
  }
}

const COUNTDOWN_CHORDS = [
  { root: 33, arp: [69, 72, 76, 72] },
  { root: 40, arp: [67, 71, 76, 71] },
  { root: 38, arp: [69, 74, 77, 74] },
  { root: 41, arp: [69, 72, 77, 72] },
];

/* Steps are laid out backwards from the deadline, so the last downbeat lands on zero and each of the final seconds on a beat. */
function* countdown(start: number, out: AudioNode, remaining: number, duration: number): Steps {
  const secondsLeft: number[] = [];
  for (let left = 0; left <= duration;) {
    secondsLeft.push(left);
    left += 0.125 + 0.025 * Math.max(0, (left - FINAL_SECONDS) / Math.max(1, duration - FINAL_SECONDS));
  }
  for (let i = secondsLeft.length - 1; i >= 0; i--) {
    const left = secondsLeft[i];
    const at = start + remaining - left;
    const progress = 1 - left / duration;
    const step = (16 - (i % 16)) % 16;
    const chord = COUNTDOWN_CHORDS[Math.ceil(i / 16) % 4];
    yield {
      at,
      play: () => {
        if (i === 0) return mallet(out, at, 69, 0.25);
        if (step % 4 === 0) block(out, at, step % 8 ? 620 : 780, 0.14);
        if (step % 4 === 0) bass(out, at, chord.root + (step % 8 ? 12 : 0), 0.22);
        if (step % 8 === 0) kick(out, at, 0.3);
        if (progress > 0.2 && step % 2 === 0) mallet(out, at, chord.arp[(step / 2) % 4], 0.12);
        if (progress > 0.45 && step % 4 === 2) hat(out, at, 0.06);
        if (progress > 0.6 && step % 8 === 4) clap(out, at, 0.12);
        if (left <= FINAL_SECONDS && step % 8 === 0) mallet(out, at, chord.arp[0] + 24, 0.08);
      },
    };
  }
}

function* drumroll(start: number, out: AudioNode, length: number): Steps {
  const end = start + length;
  yield {
    at: start,
    play: () => {
      const { source, level } = sample(out, start, "drumroll");
      level.gain.setValueAtTime(0.25, start);
      level.gain.linearRampToValueAtTime(0.9, end);
      level.gain.linearRampToValueAtTime(0, end + 0.05);
      source.stop(end + 0.05);
    },
  };
  yield {
    at: end,
    play: () => {
      sample(out, end, "crash", 2);
      [60, 64, 67, 72, 76].forEach((note, i) => mallet(out, end + i * 0.05, note, 0.18));
    },
  };
}

function* podium(start: number, out: AudioNode, crownAt: number): Steps {
  yield* drumroll(start, out, crownAt);
  yield* lounge(start + crownAt + 1.8, out);
}

function startTrack(create: (start: number, out: AudioNode) => Steps) {
  const { ctx, music } = getAudio();
  const out = new GainNode(ctx);
  out.connect(music);
  let steps: Steps | undefined;
  let next: IteratorResult<Step, void> | undefined;
  const schedule = () => {
    if (ctx.state !== "running") return;
    steps ??= create(ctx.currentTime, out);
    next ??= steps.next();
    while (!next.done && next.value.at < ctx.currentTime + LOOKAHEAD_S) {
      if (next.value.at >= ctx.currentTime) next.value.play();
      next = steps.next();
    }
  };
  schedule();
  const timer = setInterval(schedule, 250);
  return () => {
    clearInterval(timer);
    out.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
    setTimeout(() => out.disconnect(), 600);
  };
}

export const playLounge = () => startTrack((start, out) => lounge(start + 1.2, out));
export const playPodium = (crownAt: number) => startTrack((start, out) => podium(start, out, crownAt));
export const playCountdown = (remainingMs: () => number, durationMs: number) =>
  startTrack((start, out) => countdown(start, out, remainingMs() / 1000, durationMs / 1000));

/* Effects */
const brass = (out: AudioNode, at: number, notes: number[], length: number) => {
  for (const note of notes)
    for (const detune of [0.997, 1.003])
      tone(out, at, hz(note) * detune, length, { type: "sawtooth", gain: 0.07, attack: 0.02, cutoff: 2400 });
};

const SCALE = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93];
const scaleNote = (i: number) => SCALE[i % SCALE.length];

const effects = {
  join: (out, at, i) => {
    tone(out, at, 260, 0.12, { to: 720, gain: 0.3 });
    mallet(out, at + 0.08, scaleNote(i), 0.25);
  },
  upload: (out, at, i) => {
    hiss(out, at, 3200, 0.03, { filter: "bandpass", gain: 0.45 });
    hiss(out, at + 0.07, 2100, 0.05, { filter: "bandpass", gain: 0.4 });
    mallet(out, at + 0.1, scaleNote(i), 0.1);
  },
  answer: (out, at, i) => {
    mallet(out, at, scaleNote(i), 0.2);
    mallet(out, at + 0.08, scaleNote(i) + 12, 0.14);
  },
  place: (out, at, i) => {
    block(out, at, 420, 0.5);
    mallet(out, at + 0.03, scaleNote(i), 0.22);
  },
  photo: (out, at) => {
    const muffle = new BiquadFilterNode(getAudio().ctx, { type: "lowpass", frequency: 1800 });
    muffle.connect(out);
    sample(muffle, at, "photo", 0.5);
    mallet(out, at + 0.31, 48, 0.3);
    mallet(out, at + 0.31, 60, 0.22);
    mallet(out, at + 0.37, 67, 0.14);
  },
  date: (out, at) => [65, 69, 72, 74].forEach((note, i) => mallet(out, at + i * 0.07, note, 0.2)),
  owner: (out, at) => {
    [67, 72, 76].forEach((note, i) => mallet(out, at + i * 0.07, note, 0.2));
    [72, 76, 79, 84].forEach((note) => mallet(out, at + 0.24, note, 0.16));
    bass(out, at + 0.24, 48, 0.5);
  },
  round: (out, at) => {
    brass(out, at, [55, 60], 0.18);
    brass(out, at + 0.16, [60, 64], 0.18);
    brass(out, at + 0.32, [60, 64, 67, 72], 0.9);
    kick(out, at + 0.32, 0.7);
    hiss(out, at + 0.32, 5000, 0.9, { gain: 0.15 });
  },
} satisfies Record<string, (out: AudioNode, at: number, index: number) => void>;

export function playEffect(name: keyof typeof effects, index = 0, delay = 0) {
  const { ctx, sfx } = getAudio();
  if (ctx.state === "running") effects[name](sfx, ctx.currentTime + delay, index);
}
