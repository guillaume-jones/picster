import { AnimatePresence, motion, type HTMLMotionProps } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { navigate } from "./api";
import { formatYM, MONTHS, type CardView, type Phase, type PlayerView, type View, type YM } from "../shared/game";

export const spring = { type: "spring", stiffness: 380, damping: 26 } as const;
export const softSpring = { type: "spring", stiffness: 200, damping: 22 } as const;

const PHASE_COLORS: Record<Phase | "home", string> = {
  home: "#3a1d8f",
  lobby: "#3a1d8f",
  upload: "#0d6e63",
  intro: "#d9361b",
  turn: "#1d3fb8",
  reveal: "#1d3fb8",
  leaderboard: "#a3195b",
  "final-questions": "#0d6e63",
  "final-order": "#0d6e63",
  "final-reveal": "#a3195b",
  podium: "#3a1d8f",
};

export function useBackground(phase: Phase | "home") {
  useEffect(() => {
    document.documentElement.style.setProperty("--bg", PHASE_COLORS[phase]);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PHASE_COLORS[phase]);
  }, [phase]);
}

export function useNow(active = true, interval = 100) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [active, interval]);
  return now;
}

export const rotationFor = (key: string, range = 4) => {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return ((Math.abs(hash) % 1000) / 1000 - 0.5) * 2 * range;
};

export const playerById = (view: View, id: string | null) => view.players.find((p) => p.id === id);

const AVATAR_SHAPES = ["50%", "32%", "58% 42% 55% 45% / 48% 55% 45% 52%", "50% 50% 50% 14%"];

export type Badge = "vip" | "done" | "wrong" | "spotted" | "uploader";
const BADGES: Record<Badge, { glyph: string; color: string }> = {
  vip: { glyph: "♛", color: "var(--sun)" },
  done: { glyph: "✓", color: "var(--mint)" },
  wrong: { glyph: "✕", color: "var(--tomato)" },
  spotted: { glyph: "★", color: "var(--lilac)" },
  uploader: { glyph: "◉", color: "var(--pink)" },
};

export function Avatar({
  player,
  size = 56,
  dim = false,
  badge,
  style,
  ...props
}: { player: PlayerView; size?: number; dim?: boolean; badge?: Badge | false } & HTMLMotionProps<"div">) {
  const shape = AVATAR_SHAPES[Math.round(Math.abs(rotationFor(player.id, 100))) % AVATAR_SHAPES.length];
  const sticker = badge ? BADGES[badge] : null;
  return (
    <motion.div
      className="avatar"
      style={{
        width: size,
        height: size,
        background: player.color,
        fontSize: size * 0.48,
        opacity: dim ? 0.35 : 1,
        borderRadius: shape,
        ...style,
      }}
      title={player.name}
      {...props}
    >
      {player.avatar ? <img src={player.avatar} alt="" draggable={false} /> : [...player.name][0]?.toUpperCase()}
      {sticker && (
        <motion.span
          className="avatar-badge"
          style={{ background: sticker.color, fontSize: Math.max(12, size * 0.26) }}
          initial={{ scale: 0, rotate: -40 }}
          animate={{ scale: 1, rotate: -8 }}
          transition={spring}
        >
          {sticker.glyph}
        </motion.span>
      )}
    </motion.div>
  );
}

export function Button({
  variant = "sun",
  className = "",
  ...props
}: { variant?: string } & HTMLMotionProps<"button">) {
  return (
    <motion.button
      whileTap={{ scale: 0.94 }}
      transition={spring}
      className={`btn btn-${variant} ${className}`}
      {...props}
    />
  );
}

export function TimerBar({
  deadline,
  total,
  serverNow,
  big = false,
}: {
  deadline: number | null;
  total: number;
  serverNow: () => number;
  big?: boolean;
}) {
  useNow(!!deadline, 50);
  const remaining = deadline ? Math.max(0, deadline - serverNow()) : 0;
  const fraction = Math.min(1, remaining / total);
  const seconds = Math.ceil(remaining / 1000);
  const hurry = remaining > 0 && seconds <= 5;
  return (
    <motion.div
      className={`timer ${big ? "timer-big" : ""}`}
      animate={hurry ? { x: [0, -4, 4, -2, 0], rotate: [0, -1, 1, 0] } : { x: 0, rotate: 0 }}
      transition={hurry ? { repeat: Infinity, duration: 0.5 } : spring}
    >
      <div
        className="timer-fill"
        style={{ transform: `scaleX(${fraction})`, background: fraction < 0.25 ? "var(--tomato)" : "var(--sun)" }}
      />
      <span className="timer-label">
        {seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : seconds}
      </span>
    </motion.div>
  );
}

export function PhotoCard({
  card,
  frame = "var(--sun)",
  width,
  showDate = true,
  caption,
  className = "",
  style,
  ...props
}: {
  card: Pick<CardView, "photo" | "date" | "key">;
  frame?: string;
  width?: number | string;
  showDate?: boolean;
  caption?: string;
} & HTMLMotionProps<"div">) {
  return (
    <motion.div className={`card ${className}`} style={{ width, background: frame, ...style }} {...props}>
      <div className="card-photo">
        {card.photo ? <img src={card.photo} alt="" draggable={false} /> : <div className="card-start">start</div>}
        <AnimatePresence>
          {showDate && (
            <motion.span
              className="date-stamp"
              initial={{ opacity: 0, scale: 1.6 }}
              animate={{ opacity: [0, 1, 0.4, 1], scale: 1 }}
              transition={{ duration: 0.5 }}
            >
              {formatYM(card.date)}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <div className="card-label">{caption}</div>
    </motion.div>
  );
}

export function DatePicker({
  value,
  onChange,
  monthOptional,
}: {
  value: Partial<YM>;
  onChange: (value: Partial<YM>) => void;
  monthOptional: boolean;
}) {
  const thisYear = new Date().getFullYear();
  return (
    <div className="date-picker">
      <select
        value={value.y ?? ""}
        onChange={(e) => onChange({ ...value, y: e.target.value ? Number(e.target.value) : undefined })}
      >
        <option value="">Year</option>
        {Array.from({ length: thisYear - 1949 }, (_, i) => thisYear - i).map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      <select
        value={value.m ?? ""}
        onChange={(e) => onChange({ ...value, m: e.target.value ? Number(e.target.value) : undefined })}
      >
        <option value="">{monthOptional ? "Month?" : "Month"}</option>
        {MONTHS.map((m, i) => (
          <option key={m} value={i + 1}>
            {m}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Toast({ message }: { message: string | null }) {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          className="toast"
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 80, opacity: 0 }}
          transition={spring}
        >
          {message}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Wordmark({ size = 64, delay = 0 }: { size?: number; delay?: number }) {
  const colors = [
    "var(--tomato)",
    "var(--sun)",
    "var(--mint)",
    "var(--sky)",
    "var(--pink)",
    "var(--lilac)",
    "var(--lime)",
  ];
  return (
    <h1 className="wordmark" style={{ fontSize: size }} aria-label="Picster">
      {[..."PICSTER"].map((letter, i) => (
        <motion.span
          key={i}
          style={{ color: colors[i], display: "inline-block" }}
          initial={{ y: -size * 2, rotate: rotationFor(letter + i, 30), opacity: 0 }}
          animate={{ y: 0, rotate: rotationFor(letter + i, 8), opacity: 1 }}
          transition={{ ...spring, delay: delay + i * 0.06 }}
        >
          {letter}
        </motion.span>
      ))}
    </h1>
  );
}

export function Screen({ children, className = "", ...props }: HTMLMotionProps<"main">) {
  return (
    <motion.main
      className={`screen ${className}`}
      initial={{ opacity: 0, x: 60 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -60 }}
      transition={softSpring}
      {...props}
    >
      {children}
    </motion.main>
  );
}

export const rankPlayers = (players: PlayerView[], scores?: Record<string, number>) =>
  [...players].sort((a, b) => (scores?.[b.id] ?? b.score) - (scores?.[a.id] ?? a.score));

export function CountUp({
  from,
  to,
  duration = 1.2,
  delay = 0,
}: {
  from: number;
  to: number;
  duration?: number;
  delay?: number;
}) {
  const [value, setValue] = useState(from);
  useEffect(() => {
    let frame = 0;
    const start = performance.now() + delay * 1000;
    const tick = (t: number) => {
      const progress = Math.min(1, Math.max(0, (t - start) / (duration * 1000)));
      setValue(Math.round(from + (to - from) * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [from, to, duration, delay]);
  return <>{value}</>;
}

export function Leaderboard({ view, compact = false, me }: { view: View; compact?: boolean; me?: string }) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 900);
    return () => clearTimeout(timer);
  }, []);
  const previous = view.previousScores;
  const ranked = settled ? rankPlayers(view.players) : rankPlayers(view.players, previous);
  const top = Math.max(1, ...view.players.map((p) => p.score));
  const columns = !compact && view.players.length > 8 ? "two-col" : "";
  return (
    <ol className={`leaderboard ${compact ? "compact" : ""} ${columns}`}>
      {ranked.map((p, i) => (
        <motion.li
          key={p.id}
          layout
          className={p.id === me ? "me" : ""}
          transition={{ ...softSpring, delay: settled ? 0 : (ranked.length - i) * 0.05 }}
          initial={{ x: -200, opacity: 0 }}
          animate={{ x: 0, opacity: 1, rotate: rotationFor(p.id, compact ? 0.6 : 1.2) }}
        >
          <span className="rank">{i + 1}</span>
          <Avatar player={p} size={compact ? 36 : 48} />
          <span className="name">{p.name}</span>
          <div className="bar-track">
            <motion.div
              className="bar"
              style={{ background: p.color }}
              initial={{ width: `${((previous[p.id] ?? 0) / top) * 100}%` }}
              animate={{ width: `${(p.score / top) * 100}%` }}
              transition={{ ...softSpring, delay: 0.3 }}
            />
          </div>
          <span className="score">
            <CountUp from={previous[p.id] ?? 0} to={p.score} delay={0.3} />
          </span>
        </motion.li>
      ))}
    </ol>
  );
}

export function Gone({ reason }: { reason: "kicked" | "closed" | "missing" }) {
  useBackground("home");
  const message = {
    kicked: "You were removed from the room",
    closed: "That's a wrap! The room is closed",
    missing: "That room doesn't exist anymore",
  }[reason];
  return (
    <Screen className="center">
      <Wordmark size={64} />
      <p className="big">{message}</p>
      <Button onClick={() => navigate("/")}>Back to start</Button>
    </Screen>
  );
}

const CONFETTI_COLORS = ["var(--tomato)", "var(--sun)", "var(--mint)", "var(--sky)", "var(--pink)", "var(--lime)"];

export function Confetti({ delay = 0, count = 60 }: { delay?: number; count?: number }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        left: Math.random() * 100,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        duration: 2.5 + Math.random() * 2.5,
        delay: delay + Math.random() * 1.5,
        spin: (Math.random() - 0.5) * 1440,
      })),
    [count, delay],
  );
  return (
    <>
      {pieces.map((p, i) => (
        <motion.div
          key={i}
          className="confetti"
          style={{ left: `${p.left}%`, background: p.color }}
          initial={{ y: -40 }}
          animate={{ y: "110vh", rotate: p.spin, x: [0, 30, -30, 0] }}
          transition={{ duration: p.duration, delay: p.delay, ease: "easeIn" }}
        />
      ))}
    </>
  );
}

export function Credits({ cards, players, delay = 0 }: { cards: CardView[]; players: PlayerView[]; delay?: number }) {
  const columns = [cards.filter((_, i) => i % 2 === 0), cards.filter((_, i) => i % 2 === 1)];
  return (
    <div className="credits">
      {columns.map((column, c) => (
        <div
          key={c}
          className="credits-column"
          style={{
            [c === 0 ? "left" : "right"]: "3vw",
            animationDuration: `${Math.max(12, column.length * 4)}s`,
            animationDelay: `${delay + c * 2}s`,
          }}
        >
          {column.map((card) => {
            const owner = players.find((p) => p.id === card.owner);
            return (
              <div key={card.key} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, rotate: `${rotationFor(card.key, 6)}deg` }}>
                <PhotoCard card={card} frame={owner?.color} width="min(16vw, 220px)" caption={owner?.name} className="tape" />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
