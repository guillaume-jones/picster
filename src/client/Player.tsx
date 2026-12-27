import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { GIFT_POINTS, MIN_PLAYERS, TURN_MS, formatYM, isValidYM, orderMs, type PlayerView, type YM } from "../shared/game";
import { deletePhoto, navigate, readPhotoDate, toJpeg, uploadAvatar, uploadPhoto } from "./api";
import {
  Avatar,
  Button,
  Confetti,
  DatePicker,
  Gone,
  Leaderboard,
  PhotoCard,
  Screen,
  TimerBar,
  Toast,
  playerById,
  rankPlayers,
  rotationFor,
  spring,
  useBackground,
} from "./ui";
import { useRoom, type Room } from "./useRoom";

type Props = { room: Room; me: PlayerView };

export function Player({ code }: { code: string }) {
  const room = useRoom(code);
  const { view, gone, connected, error } = room;
  useBackground(view?.phase ?? "home");

  useEffect(() => {
    if (view?.you.kind === "host") navigate(`/host/${code}`, true);
  }, [view?.you.kind, code]);

  if (gone) return <Gone reason={gone} />;
  if (!view || view.you.kind !== "player") return null;
  const me = playerById(view, view.you.id);
  if (!me) return null;
  const props = { room: room as Room, me };
  const turn = view.turn;
  const screen =
    view.phase === "turn" && turn
      ? turn.myAnswer || turn.myGift
        ? "locked"
        : `place-${turn.index}`
      : view.phase === "reveal"
        ? `reveal-${turn?.index}`
        : view.phase;

  return (
    <>
      <AnimatePresence mode="wait">
        <Fragment key={screen}>
          {view.phase === "lobby" && <PhoneLobby {...props} />}
          {view.phase === "upload" && <PhoneUpload {...props} />}
          {view.phase === "intro" && <LookUp me={me} text="Eyes on the big screen!" />}
          {screen === "locked" && <LockedIn {...props} />}
          {screen.startsWith("place-") && <Place {...props} />}
          {view.phase === "reveal" && <PhoneResult {...props} />}
          {view.phase === "leaderboard" && <PhoneStandings {...props} />}
          {view.phase === "final-questions" && <FinalQuestion {...props} />}
          {view.phase === "final-order" && <OrderPlayers {...props} />}
          {view.phase === "final-reveal" && <FinalResult {...props} />}
          {view.phase === "podium" && <PhonePodium {...props} />}
        </Fragment>
      </AnimatePresence>
      {!connected && <div className="offline">Reconnecting…</div>}
      <Toast message={error} />
    </>
  );
}

const isVip = (room: Room) => room.view.you.kind === "player" && room.view.you.vip;

function VipButton({ room, children, disabled }: { room: Room; children: ReactNode; disabled?: boolean }) {
  if (!isVip(room)) return null;
  return (
    <Button className="btn-block" disabled={disabled} onClick={() => room.send({ type: "continue", phase: room.view.phase })}>
      {children}
    </Button>
  );
}

function LookUp({ me, text, children }: { me: PlayerView; text: string; children?: ReactNode }) {
  return (
    <Screen className="phone center">
      <motion.div animate={{ y: [0, -24, 0], rotate: [0, -6, 6, 0] }} transition={{ repeat: Infinity, duration: 1.6 }}>
        <Avatar player={me} size={140} />
      </motion.div>
      <h2>{text}</h2>
      {children}
    </Screen>
  );
}

function PhoneLobby({ room, me }: Props) {
  const { view, setError } = room;
  const [busy, setBusy] = useState(false);
  const changeAvatar = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await uploadAvatar(view.code, await toJpeg(file, 256, true));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen className="phone center">
      <label style={{ cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
        <motion.div initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={spring}>
          <Avatar player={me} size={160} dim={busy} badge={isVip(room) ? "👑" : undefined} />
        </motion.div>
        <span className="muted">Tap to change your pic</span>
        <input type="file" accept="image/*" hidden onChange={(e) => changeAvatar(e.target.files?.[0])} />
      </label>
      <h2>You're in, {me.name}!</h2>
      <p className="big muted">
        {view.players.length} player{view.players.length === 1 ? "" : "s"} so far
      </p>
      {isVip(room) && (
        <>
          <p className="muted">You're the VIP 👑 Start when everyone's here.</p>
          <VipButton room={room} disabled={view.players.length < MIN_PLAYERS}>
            {view.players.length < MIN_PLAYERS ? `Need ${MIN_PLAYERS}+ players` : "Everybody's in →"}
          </VipButton>
        </>
      )}
    </Screen>
  );
}

interface Pending {
  key: string;
  blob: Blob;
  url: string;
  date: Partial<YM>;
  found: boolean;
}

function PhoneUpload({ room, me }: Props) {
  const { view, setError } = room;
  const [pending, setPending] = useState<Pending[]>([]);
  const [processing, setProcessing] = useState(0);
  const [sending, setSending] = useState(false);
  const remaining = view.perPlayer - view.myPhotos.length - pending.length - processing;
  const waitingOn = view.players.filter((p) => p.uploaded < view.perPlayer && p.id !== me.id).length;

  const pick = async (files: FileList | null) => {
    const chosen = [...(files ?? [])].slice(0, Math.max(0, remaining));
    setProcessing((n) => n + chosen.length);
    await Promise.all(
      chosen.map(async (file) => {
        try {
          const [date, blob] = await Promise.all([readPhotoDate(file), toJpeg(file, 1600)]);
          setPending((list) => [
            ...list,
            { key: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), date: date ?? {}, found: !!date },
          ]);
        } catch {
          setError("Couldn't read one of those photos");
        } finally {
          setProcessing((n) => n - 1);
        }
      }),
    );
  };

  const sendAll = async () => {
    setSending(true);
    for (const item of pending) {
      try {
        await uploadPhoto(view.code, item.blob, item.date as Required<YM>);
        setPending((list) => list.filter((p) => p.key !== item.key));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Upload failed");
        break;
      }
    }
    setSending(false);
  };

  const allDated = pending.every((p) => isValidYM(p.date, true));
  const done = view.myPhotos.length >= view.perPlayer;

  return (
    <Screen className="phone">
      <h2>{done ? "All set!" : `Pick ${view.perPlayer} photo${view.perPlayer > 1 ? "s" : ""}`}</h2>
      <p className="muted">
        {done
          ? waitingOn
            ? `Waiting on ${waitingOn} more…`
            : "Starting…"
          : "Scroll back through your camera roll. Funny, weird and old is best. Check the date's right."}
      </p>

      <AnimatePresence mode="popLayout">
        {view.myPhotos.map((photo) => (
          <motion.div
            key={photo.id}
            layout
            className="upload-card"
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ x: 400, opacity: 0 }}
            transition={spring}
          >
            <img src={photo.url} alt="" />
            <div className="body">
              <b style={{ fontSize: 22 }}>{formatYM(photo.date)}</b>
              <span className="muted">Sent ✓</span>
            </div>
            <button
              className="icon-btn"
              aria-label="Remove"
              onClick={() => deletePhoto(view.code, photo.id).catch(() => setError("Couldn't remove it"))}
            >
              ✕
            </button>
          </motion.div>
        ))}
        {pending.map((item) => (
          <motion.div
            key={item.key}
            layout
            className="upload-card"
            initial={{ y: 60, opacity: 0, rotate: rotationFor(item.key, 6) }}
            animate={{ y: 0, opacity: 1, rotate: 0 }}
            exit={{ y: -400, opacity: 0, rotate: -20 }}
            transition={spring}
          >
            <img src={item.url} alt="" />
            <div className="body">
              <span className="muted" style={{ fontSize: 14 }}>
                {item.found ? "Date from the photo. Fix it if wrong" : "No date found. When was it taken?"}
              </span>
              <DatePicker
                value={item.date}
                monthOptional={false}
                onChange={(date) => setPending((list) => list.map((p) => (p.key === item.key ? { ...p, date } : p)))}
              />
            </div>
            <button
              className="icon-btn"
              aria-label="Remove"
              onClick={() => setPending((list) => list.filter((p) => p !== item))}
            >
              ✕
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
      {processing > 0 && (
        <p className="muted center">
          Shrinking {processing} photo{processing > 1 ? "s" : ""}…
        </p>
      )}

      <div className="sticky-bottom" style={{ marginTop: "auto" }}>
        {remaining > 0 && (
          <label
            className={`btn ${pending.length ? "btn-ghost" : "btn-sun"} btn-block`}
            style={{ textAlign: "center" }}
          >
            {view.myPhotos.length + pending.length ? `Pick ${remaining} more` : "Choose photos"}
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => (pick(e.target.files), (e.target.value = ""))}
            />
          </label>
        )}
        {pending.length > 0 && (
          <Button className="btn-block" variant="mint" disabled={!allDated || sending} onClick={sendAll}>
            {sending ? "Sending…" : `Send ${pending.length} photo${pending.length > 1 ? "s" : ""}`}
          </Button>
        )}
        {done && waitingOn > 0 && (
          <VipButton room={room} disabled={view.players.reduce((n, p) => n + p.uploaded, 0) < 2}>
            Start without them
          </VipButton>
        )}
      </div>
    </Screen>
  );
}

function LockedIn({ room, me }: Props) {
  const { view, serverNow } = room;
  const turn = view.turn!;
  const guess = playerById(view, turn.myAnswer?.guess ?? null);
  const gift = playerById(view, turn.myGift);
  return (
    <LookUp me={me} text="Locked in 🔒">
      <p className="big muted">{gift
          ? `${gift.name} gets your 5 points. Poker face!`
          : guess
            ? `You think ${guess.name} took it`
            : "No uploader guess this time"}</p>
      <TimerBar deadline={view.deadline} total={TURN_MS} serverNow={serverNow} />
    </LookUp>
  );
}

function Place({ room, me }: Props) {
  const { view, send, serverNow } = room;
  const turn = view.turn!;
  const cards = view.timeline;
  const [gap, setGap] = useState<number | null>(null);
  const [guess, setGuess] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const middle = useRef<HTMLButtonElement>(null);
  const others = view.players.filter((p) => p.id !== me.id);

  useEffect(() => {
    middle.current?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <Screen className="phone" style={{ gap: 12 }}>
      <div className="sticky-top">
        <div className="place-header">
          <PhotoCard
            card={{ key: turn.photo, photo: turn.photo, date: { y: 0 } }}
            showDate={false}
            onClick={() => setZoomed(true)}
            initial={{ x: -200, rotate: -30 }}
            animate={{ x: 0, rotate: -4 }}
            transition={spring}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <b style={{ fontSize: 24 }}>Where does it go?</b>
            <span className="muted">
              {turn.mine ? "It's yours 🤫 Pretend to place it" : `Photo ${turn.index + 1} of ${turn.total} · tap to zoom`}
            </span>
          </div>
        </div>
        <TimerBar deadline={view.deadline} total={TURN_MS} serverNow={serverNow} />
      </div>

      <div className="timeline-end">↑ Earlier</div>
      <div className="phone-timeline">
        {Array.from({ length: cards.length + 1 }, (_, g) => (
          <Fragment key={`${g}-${cards[g]?.key ?? "end"}`}>
            <motion.button
              ref={g === Math.floor(cards.length / 2) ? middle : undefined}
              layout
              transition={spring}
              className={`slot ${gap === g ? "selected" : ""}`}
              onClick={() => setGap(g)}
            >
              {gap === g ? (
                <>
                  <motion.img layoutId="placing" src={turn.photo} alt="" transition={spring} />
                  Here!
                </>
              ) : (
                "Here?"
              )}
            </motion.button>
            {cards[g] && (
              <motion.div layout transition={spring} className="phone-card">
                {cards[g].photo ? <img src={cards[g].photo!} alt="" /> : <div className="thumb-start" />}
                {formatYM(cards[g].date)}
              </motion.div>
            )}
          </Fragment>
        ))}
      </div>
      <div className="timeline-end">↓ Later</div>

      <div className="sticky-bottom">
        <b>
          {turn.mine ? "Give 5 points to someone" : "Who took it?"}{" "}
          <span className="muted">{turn.mine ? "Anyone you like" : "Bonus, optional"}</span>
        </b>
        <div className="chips">
          {others.map((p) => (
            <button
              key={p.id}
              className={`chip ${guess === p.id ? "selected" : ""}`}
              onClick={() => setGuess(guess === p.id ? null : p.id)}
            >
              <Avatar player={p} size={48} />
              <span>{p.name}</span>
            </button>
          ))}
        </div>
        {turn.mine ? (
          <Button className="btn-block" disabled={!guess} onClick={() => guess && send({ type: "gift", turn: turn.index, playerId: guess })}>
            {guess ? "Lock it in" : "Pick someone first"}
          </Button>
        ) : (
          <Button
            className="btn-block"
            disabled={gap === null}
            onClick={() => gap !== null && send({ type: "answer", turn: turn.index, gap, guess })}
          >
            {gap === null ? "Tap a spot first" : "Lock it in"}
          </Button>
        )}
      </div>

      <AnimatePresence>
        {zoomed && (
          <motion.div
            onClick={() => setZoomed(false)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 20,
              background: "var(--bg)",
              display: "grid",
              placeItems: "center",
              padding: 20,
            }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.img
              src={turn.photo}
              alt=""
              style={{ maxWidth: "100%", maxHeight: "85dvh", borderRadius: 16, border: "4px solid var(--ink)" }}
              initial={{ scale: 0.5, rotate: -8 }}
              animate={{ scale: 1, rotate: 0 }}
              exit={{ scale: 0.5 }}
              transition={spring}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </Screen>
  );
}

function ResultSplash({ color, children }: { color: string; children: ReactNode }) {
  return (
    <motion.div
      className="result"
      style={{ background: color }}
      initial={{ clipPath: "circle(0% at 50% 50%)" }}
      animate={{ clipPath: "circle(150% at 50% 50%)" }}
      exit={{ opacity: 0, y: 100 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

function PhoneResult({ room, me }: Props) {
  const { view } = room;
  const reveal = view.reveal;
  if (!reveal) return null;
  const owner = playerById(view, reveal.card.owner);
  const pop = {
    initial: { scale: 0, rotate: -20 },
    animate: { scale: 1, rotate: -3 },
    transition: { ...spring, delay: 0.3 },
  };

  if (reveal.card.owner === me.id) {
    const correct = Object.values(reveal.results).filter((r) => r.correct).length;
    return (
      <ResultSplash color="var(--sky)">
        <motion.h2 {...pop}>Your photo!</motion.h2>
        <p className="big">
          {correct} {correct === 1 ? "person" : "people"} placed it right
        </p>
        <motion.span className="points" {...pop}>
          +{reveal.uploaderPoints}
        </motion.span>
      </ResultSplash>
    );
  }
  const result = reveal.results[me.id];
  const answered = result?.gap !== null && result?.gap !== undefined;
  return (
    <ResultSplash color={result?.correct ? "var(--mint)" : answered ? "var(--tomato)" : "var(--lilac)"}>
      <motion.h2 {...pop}>{result?.correct ? "Nailed it!" : answered ? "Nope!" : "Too slow 🐢"}</motion.h2>
      <p className="big">It's from {formatYM(reveal.card.date)}</p>
      {owner && (
        <p className="big">{result?.guessCorrect ? `👀 You spotted ${owner.name}!` : `Snapped by ${owner.name}`}</p>
      )}
      {reveal.gift === me.id && owner && <p className="big">🎁 +5 from {owner.name}</p>}
      <motion.span className="points" {...pop}>
        +{(result?.points ?? 0) + (reveal.gift === me.id ? GIFT_POINTS : 0)}
      </motion.span>
    </ResultSplash>
  );
}

function PhoneStandings({ room, me }: Props) {
  const rank = rankPlayers(room.view.players).findIndex((p) => p.id === me.id) + 1;
  return (
    <Screen className="phone">
      <motion.h2
        initial={{ scale: 2, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={spring}
        style={{ fontSize: 48 }}
      >
        You're #{rank}
      </motion.h2>
      <Leaderboard view={room.view} compact />
      <div className="sticky-bottom" style={{ marginTop: "auto" }}>
        <VipButton room={room}>On to the final round →</VipButton>
      </div>
    </Screen>
  );
}

function FinalQuestion({ room, me }: Props) {
  const { view, send } = room;
  const final = view.final!;
  const index = final.myAnswers.length;
  const question = final.questions[index];
  const [date, setDate] = useState<Partial<YM>>({});
  const previous = final.myAnswers[index - 1];

  const answer = (value: YM | null) => {
    send({ type: "final-answer", question: index, date: value });
    setDate({});
  };

  if (!question)
    return (
      <LookUp me={me} text="Waiting for everyone…">
        <VipButton room={room}>Stop waiting, pick a question</VipButton>
      </LookUp>
    );
  return (
    <Screen className="phone">
      <AnimatePresence mode="wait">
        <motion.div
          key={index}
          style={{ display: "flex", flexDirection: "column", gap: 18, flex: 1 }}
          initial={{ x: 300, opacity: 0, rotate: 6 }}
          animate={{ x: 0, opacity: 1, rotate: 0 }}
          exit={{ x: -300, opacity: 0, rotate: -6 }}
          transition={spring}
        >
          <span className="muted">
            {index === 0
              ? "Final round · everyone answers"
              : previous === "skip"
                ? "No worries, try this one"
                : "Got it! Here's a backup in case someone skips"}
          </span>
          <h2 style={{ fontSize: 38 }}>{question}</h2>
          <DatePicker value={date} onChange={setDate} monthOptional />
          <div className="sticky-bottom" style={{ marginTop: "auto" }}>
            <Button className="btn-block" disabled={!isValidYM(date, false)} onClick={() => answer(date as YM)}>
              That's my answer
            </Button>
            <Button className="btn-block" variant="ghost" onClick={() => answer(null)}>
              Never happened, skip
            </Button>
          </div>
        </motion.div>
      </AnimatePresence>
    </Screen>
  );
}

function OrderPlayers({ room, me }: Props) {
  const { view, send, serverNow } = room;
  const final = view.final!;
  const chosen = final.chosen!;
  const [order, setOrder] = useState<string[]>(final.myOrder);
  const locked = final.locked.includes(me.id);
  const pool = chosen.players.filter((id) => !order.includes(id));

  const update = (next: string[]) => {
    setOrder(next);
    send({ type: "order", order: next, lock: false });
  };

  if (locked)
    return (
      <LookUp me={me} text="Locked in 🔒">
        <TimerBar deadline={view.deadline} total={orderMs(chosen.players.length)} serverNow={serverNow} />
      </LookUp>
    );

  return (
    <Screen className="phone">
      <div className="sticky-top">
        <b style={{ fontSize: 24 }}>{chosen.question}</b>
        <TimerBar deadline={view.deadline} total={orderMs(chosen.players.length)} serverNow={serverNow} />
      </div>
      <p className="muted">Tap everyone from earliest to latest. Tap again to undo.</p>
      <div className="order-list">
        <AnimatePresence mode="popLayout">
          {order.map((id, i) => {
            const p = playerById(view, id)!;
            return (
              <motion.div
                key={id}
                layout
                layoutId={`order-${id}`}
                className="order-item"
                transition={spring}
                onClick={() => update(order.filter((o) => o !== id))}
              >
                <Avatar player={p} size={44} />
                {p.id === me.id ? "You" : p.name}
                <span className="num">#{i + 1}</span>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      <div className="order-pool">
        <AnimatePresence mode="popLayout">
          {pool.map((id) => {
            const p = playerById(view, id)!;
            return (
              <motion.button
                key={id}
                layout
                layoutId={`order-${id}`}
                className="chip"
                transition={spring}
                onClick={() => update([...order, id])}
              >
                <Avatar player={p} size={64} />
                <span>{p.id === me.id ? "You" : p.name}</span>
              </motion.button>
            );
          })}
        </AnimatePresence>
      </div>
      <div className="sticky-bottom" style={{ marginTop: "auto" }}>
        <Button
          className="btn-block"
          disabled={pool.length > 0}
          onClick={() => send({ type: "order", order, lock: true })}
        >
          Lock it in
        </Button>
      </div>
    </Screen>
  );
}

function FinalResult({ room, me }: Props) {
  const points = room.view.final?.reveal?.scores[me.id] ?? 0;
  return (
    <Screen className="phone center">
      <h2>Final round</h2>
      <motion.span
        style={{ fontSize: 80, fontWeight: 800 }}
        initial={{ scale: 0, rotate: -30 }}
        animate={{ scale: 1, rotate: -3 }}
        transition={{ ...spring, delay: 0.4 }}
      >
        +{points}
      </motion.span>
      <p className="big muted">Look up for the real order!</p>
      <VipButton room={room}>Crown the winners 👑</VipButton>
    </Screen>
  );
}

function PhonePodium({ room, me }: Props) {
  const ranked = rankPlayers(room.view.players);
  const rank = ranked.findIndex((p) => p.id === me.id) + 1;
  const medal = ["🏆", "🥈", "🥉"][rank - 1];
  return (
    <Screen className="phone center">
      {rank <= 3 && <Confetti delay={4} count={30} />}
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ ...spring, delay: 4 }}
        style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}
      >
        <Avatar player={me} size={140} badge={medal} />
        <h2 style={{ fontSize: 64 }}>#{rank}</h2>
        <p className="big">{me.score} points</p>
      </motion.div>
      {isVip(room) && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 5 }}
          style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%" }}
        >
          <Button className="btn-block" variant="mint" onClick={() => room.send({ type: "play-again" })}>
            Play again
          </Button>
          <Button className="btn-block" variant="ghost" onClick={() => room.send({ type: "quit" })}>
            Quit
          </Button>
        </motion.div>
      )}
    </Screen>
  );
}
