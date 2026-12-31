import { AnimatePresence, animate, motion, type HTMLMotionProps } from "motion/react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { navigate } from "./api";
import type { Gone as GoneReason, Room } from "./useRoom";
import { formatYM, MONTHS, type CardView, type Phase, type PlayerView, type View, type YM } from "../shared/game";

export const spring = { type: "spring", stiffness: 380, damping: 26 } as const;
export const softSpring = { type: "spring", stiffness: 200, damping: 22 } as const;

const PHASE_COLORS: Record<Phase | "home", string> = {
  home: "#3a1d8f",
  lobby: "#3a1d8f",
  upload: "#0d6e63",
  intro: "#d9361b",
  show: "#1d3fb8",
  turn: "#1d3fb8",
  reveal: "#1d3fb8",
  leaderboard: "#3a1d8f",
  "final-questions": "#7a2a52",
  "final-order": "#7a2a52",
  "final-reveal": "#7a2a52",
  podium: "#3a1d8f",
};

export function useBackground(phase: Phase | "home") {
  useEffect(() => {
    document.documentElement.style.setProperty("--bg", PHASE_COLORS[phase]);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PHASE_COLORS[phase]);
  }, [phase]);
}

export const ACCENTS = [
  "var(--tomato)",
  "var(--sun)",
  "var(--mint)",
  "var(--sky)",
  "var(--pink)",
  "var(--lilac)",
  "var(--lime)",
];

export function useSteps(times: number[], key?: unknown) {
  const [current, setCurrent] = useState({ key, step: 0 });
  useEffect(() => {
    const timers = times.map((ms, i) => setTimeout(() => setCurrent({ key, step: i + 1 }), ms));
    return () => timers.forEach(clearTimeout);
  }, [key]);
  return current.key === key ? current.step : 0;
}

export const finalRevealDelay = (count: number) => 0.6 + count * 0.45;

export const rotationFor = (key: string, range = 4) => {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return ((Math.abs(hash) % 1000) / 1000 - 0.5) * 2 * range;
};

export const playerById = (view: View, id: string | null) => view.players.find((p) => p.id === id);

const AVATAR_SHAPES = ["50%", "32%", "58% 42% 55% 45% / 48% 55% 45% 52%", "50% 50% 50% 14%"];

type Badge = "vip" | "done" | "wrong" | "spotted" | "uploader";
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
}: { variant?: "sun" | "mint" | "ghost" } & HTMLMotionProps<"button">) {
  return (
    <motion.button
      whileTap={{ scale: 0.94 }}
      transition={spring}
      className={`btn btn-${variant} ${className}`}
      {...props}
    />
  );
}

export function TimerBar({ room, big = false }: { room: Room; big?: boolean }) {
  const { deadline, duration } = room.view;
  const remainingNow = () => (deadline ? Math.max(0, deadline - room.serverNow()) : 0);
  const [, tick] = useState(0);
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      const remaining = remainingNow();
      if (!remaining) return;
      timer = window.setTimeout(() => (tick((n) => n + 1), schedule()), (remaining % 1000) + 10);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [deadline]);
  const drainDelay = useMemo(() => remainingNow() - duration, [deadline, duration]);
  const seconds = Math.ceil(remainingNow() / 1000);
  const hurry = seconds > 0 && seconds <= 5;
  return (
    <div className={`timer ${big ? "timer-big" : ""} ${hurry ? "timer-hurry" : ""}`}>
      {deadline && (
        <div
          key={deadline}
          className="timer-fill"
          style={{
            background: seconds * 1000 < duration * 0.25 ? "var(--tomato)" : "var(--sun)",
            animationDuration: `${duration}ms`,
            animationDelay: `${drainDelay}ms`,
          }}
        />
      )}
      <span className="timer-label">
        {seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : seconds}
      </span>
    </div>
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
      <select value={value.y ?? ""} onChange={(e) => onChange({ ...value, y: Number(e.target.value) })}>
        {!value.y && (
          <option value="" disabled>
            Year *
          </option>
        )}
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
        {(monthOptional || !value.m) && (
          <option value="" disabled={!monthOptional}>
            {monthOptional ? "Month?" : "Month *"}
          </option>
        )}
        {MONTHS.map((m, i) => (
          <option key={m} value={i + 1}>
            {m}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(onDone, 3500);
    return () => clearTimeout(timer);
  }, [message]);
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
  return (
    <h1 className="wordmark" style={{ fontSize: size }} aria-label="Picster">
      {[..."PICSTER"].map((letter, i) => (
        <motion.span
          key={i}
          style={{ color: ACCENTS[i], display: "inline-block" }}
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

export function CountUp({ from, to, delay = 0 }: { from: number; to: number; delay?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const controls = animate(from, to, {
      duration: 1.2,
      delay,
      ease: "easeOut",
      onUpdate: (v) => ref.current && (ref.current.textContent = String(Math.round(v))),
    });
    return () => controls.stop();
  }, [from, to, delay]);
  return <span ref={ref}>{from}</span>;
}

export function Leaderboard({ view, compact = false, me }: { view: View; compact?: boolean; me?: string }) {
  const settled = useSteps([900]) > 0;
  const previous = view.previousScores;
  const ranked = settled ? rankPlayers(view.players) : rankPlayers(view.players, previous);
  const sizes = compact ? [52, 44, 40, 36] : [72, 60, 52, 40];
  const columnWidths = `${sizes[0] * 0.6}px ${sizes[0]}px minmax(0, 1fr) auto`;
  const columns = !compact && view.players.length > 8 ? "two-col" : "";
  return (
    <ol className={`leaderboard ${compact ? "compact" : ""} ${columns}`}>
      {ranked.map((p, i) => {
        const size = sizes[Math.min(i, 3)];
        return (
          <motion.li
            key={p.id}
            layout
            className={p.id === me ? "me" : ""}
            style={{ fontSize: size / 2, gridTemplateColumns: columnWidths }}
            transition={{ ...softSpring, delay: settled ? 0 : (ranked.length - i) * 0.05 }}
            initial={{ x: -200, opacity: 0 }}
            animate={{ x: 0, opacity: 1, rotate: rotationFor(p.id, compact ? 0.6 : 1.2) }}
          >
            <span className="rank">{i + 1}</span>
            <Avatar player={p} size={size} />
            <span className="name">{p.name}</span>
            <span className="score">
              <CountUp from={previous[p.id] ?? 0} to={p.score} delay={0.3} />
            </span>
          </motion.li>
        );
      })}
    </ol>
  );
}

export function Gone({ reason }: { reason: GoneReason }) {
  useBackground("home");
  const message = {
    kicked: "You were removed from the room",
    closed: "That's a wrap! The room is closed",
    left: "Thanks for playing!",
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

export function Confetti({ delay = 0, count = 60 }: { delay?: number; count?: number }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        left: Math.random() * 100,
        color: ACCENTS[i % ACCENTS.length],
        duration: 2.5 + Math.random() * 2.5,
        delay: delay + Math.random() * 1.5,
        spin: (Math.random() - 0.5) * 1440,
      })),
    [count, delay],
  );
  return (
    <>
      {pieces.map((p, i) => (
        <div
          key={i}
          className="confetti"
          style={
            {
              left: `${p.left}%`,
              background: p.color,
              animationDuration: `${p.duration}s`,
              animationDelay: `${p.delay}s`,
              "--spin": `${p.spin}deg`,
            } as CSSProperties
          }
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
              <PhotoCard
                key={card.key}
                card={card}
                frame={owner?.color}
                width="min(16vw, 220px)"
                caption={owner?.name}
                className="tape"
                style={{ rotate: rotationFor(card.key, 6) }}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
