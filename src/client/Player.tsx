import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  GIFT_POINTS,
  GUESS_POINTS,
  MIN_PHOTOS,
  MIN_PLAYERS,
  formatYM,
  isValidYM,
  randomToken,
  type PlayerView,
  type YM,
} from "../shared/game";
import { deletePhoto, readPhotoDate, thumbUrl, toJpeg, uploadAvatar, uploadPhoto } from "./api";
import {
  Avatar,
  Button,
  Confetti,
  DatePicker,
  Leaderboard,
  PhotoCard,
  Screen,
  TimerBar,
  finalRevealDelay,
  playerById,
  rankPlayers,
  rotationFor,
  spring,
  useSteps,
} from "./ui";
import type { Room } from "./useRoom";

type Props = { room: Room; me: PlayerView };

export function PlayerScreens({ room }: { room: Room }) {
  const { view } = room;
  const me = view.you.kind === "player" ? playerById(view, view.you.id) : undefined;
  if (!me) return null;
  const props = { room, me };
  const turn = view.turn;
  const locked = !!(turn?.myAnswer || turn?.myGift);

  return (
    <AnimatePresence mode="wait">
      <Fragment key={`${view.phase}-${turn?.index}-${locked}`}>
        {view.phase === "lobby" && <PhoneLobby {...props} />}
        {view.phase === "upload" && <PhoneUpload {...props} />}
        {view.phase === "intro" && <LookUp me={me} text="Eyes on the big screen!" />}
        {view.phase === "show" && <LookUp me={me} text={turn?.mine ? "Your photo is up!" : "Eyes up!"} />}
        {view.phase === "turn" && (locked ? <LockedIn {...props} /> : <Place {...props} />)}
        {view.phase === "reveal" && <PhoneResult {...props} />}
        {view.phase === "leaderboard" && <PhoneStandings {...props} />}
        {view.phase === "final-questions" && <FinalQuestion {...props} />}
        {view.phase === "final-order" && <OrderPlayers {...props} />}
        {view.phase === "final-reveal" && <FinalResult {...props} />}
        {view.phase === "podium" && <PhonePodium {...props} />}
      </Fragment>
    </AnimatePresence>
  );
}

const isVip = (room: Room) => room.view.you.kind === "player" && room.view.vipId === room.view.you.id;

function VipButton({ room, children, disabled }: { room: Room; children: ReactNode; disabled?: boolean }) {
  if (!isVip(room)) return null;
  return (
    <Button className="btn-block" disabled={disabled} onClick={() => room.send({ type: "continue" })}>
      {children}
    </Button>
  );
}

function LookUp({ me, text, children }: { me: PlayerView; text: string; children?: ReactNode }) {
  return (
    <Screen className="phone center">
      <div className="bounce">
        <Avatar player={me} size={140} />
      </div>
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
          <Avatar player={me} size={160} dim={busy} badge={isVip(room) && "vip"} />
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
          <p className="muted">You're the VIP ♛ Start when everyone's here.</p>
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
  thumb: Blob;
  url: string;
  fullUrl: string;
  date: Partial<YM>;
  found: boolean;
}

function UploadPhoto({
  thumb,
  full,
  expanded,
  onToggle,
}: {
  thumb: string;
  full: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const toggle = async () => {
    if (!expanded) {
      const image = new Image();
      image.src = full;
      await image.decode().catch(() => {});
    }
    onToggle();
  };
  return (
    <button
      className={`upload-photo ${expanded ? "expanded" : ""}`}
      aria-label={expanded ? "Shrink photo" : "Enlarge photo"}
      aria-expanded={expanded}
      onClick={toggle}
    >
      <motion.img layout src={expanded ? full : thumb} alt="" style={{ borderRadius: 12 }} transition={spring} />
    </button>
  );
}

function ConfirmRemove({
  question,
  disabled,
  onConfirm,
  onCancel,
}: {
  question: string;
  disabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <motion.div
      className="confirm-remove"
      role="alertdialog"
      aria-label={question}
      initial={{ scale: 0.7, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={spring}
    >
      <b>{question}</b>
      <div>
        <Button variant="ghost" onClick={onCancel}>
          Keep
        </Button>
        <Button disabled={disabled} style={{ background: "var(--tomato)" }} onClick={onConfirm}>
          Remove
        </Button>
      </div>
    </motion.div>
  );
}

function PhoneUpload({ room, me }: Props) {
  const { view, setError } = room;
  const [pending, setPending] = useState<Pending[]>([]);
  const [processing, setProcessing] = useState(0);
  const [sending, setSending] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const toggleExpanded = (key: string) => setExpanded((current) => (current === key ? null : key));
  const photoCount = view.myPhotos.length + pending.length;
  const remaining = view.perPlayer - view.myPhotos.length - pending.length - processing;
  const waitingOn = view.players.filter((p) => p.uploaded < view.perPlayer && p.id !== me.id).length;

  const pick = async (files: FileList | null) => {
    const chosen = [...(files ?? [])].slice(0, Math.max(0, remaining));
    setProcessing((n) => n + chosen.length);
    for (const file of chosen) {
      try {
        const [date, blob] = await Promise.all([readPhotoDate(file), toJpeg(file, 1200)]);
        const thumb = await toJpeg(blob, 256, true);
        setPending((list) => [
          ...list,
          {
            key: randomToken(8),
            blob,
            thumb,
            url: URL.createObjectURL(thumb),
            fullUrl: URL.createObjectURL(blob),
            date: date ?? {},
            found: !!date,
          },
        ]);
      } catch {
        setError("Couldn't read one of those photos");
      } finally {
        setProcessing((n) => n - 1);
      }
    }
  };

  const sendAll = async () => {
    setSending(true);
    for (const item of pending) {
      try {
        await uploadPhoto(view.code, item.blob, item.thumb, item.date as Required<YM>);
        setPending((list) => list.filter((p) => p.key !== item.key));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Upload failed");
        break;
      }
    }
    setSending(false);
  };

  const clearAll = async () => {
    setConfirming(null);
    setPending([]);
    try {
      await Promise.all(view.myPhotos.map((photo) => deletePhoto(view.code, photo.id)));
    } catch {
      setError("Couldn't remove all of them");
    }
  };

  const allDated = pending.every((p) => isValidYM(p.date, true));
  const done = view.myPhotos.length >= view.perPlayer;

  return (
    <Screen className="phone">
      {done ? (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <h2>All set!</h2>
          <span className="muted">
            {waitingOn ? `Waiting on ${waitingOn} other${waitingOn > 1 ? "s" : ""}…` : "Starting…"}
          </span>
        </div>
      ) : (
        <>
          <h2>{`Pick ${view.perPlayer} photo${view.perPlayer > 1 ? "s" : ""}`}</h2>
          <p className="muted">Be sure to scroll back to grab some old ones!</p>
        </>
      )}

      <AnimatePresence mode="popLayout">
        {view.myPhotos.map((photo) => (
          <motion.div
            key={photo.id}
            layout
            className="upload-card"
            style={{ borderRadius: 18 }}
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ x: 400, opacity: 0 }}
            transition={spring}
          >
            <UploadPhoto
              thumb={thumbUrl(photo.url)}
              full={photo.url}
              expanded={expanded === photo.id}
              onToggle={() => toggleExpanded(photo.id)}
            />
            <motion.div layout="position" transition={spring}>
              <b style={{ display: "block", fontSize: 22 }}>{formatYM(photo.date)}</b>
              <span className="muted">Sent ✓</span>
            </motion.div>
            <motion.button
              layout="position"
              transition={spring}
              className="icon-btn"
              aria-label="Remove"
              onClick={() => setConfirming(photo.id)}
            >
              ✕
            </motion.button>
            {confirming === photo.id && (
              <ConfirmRemove
                question="Remove this photo?"
                onCancel={() => setConfirming(null)}
                onConfirm={() => {
                  setConfirming(null);
                  deletePhoto(view.code, photo.id).catch(() => setError("Couldn't remove it"));
                }}
              />
            )}
          </motion.div>
        ))}
        {pending.map((item) => (
          <motion.div
            key={item.key}
            layout
            className="upload-card"
            style={{ borderRadius: 18 }}
            initial={{ y: 60, opacity: 0, rotate: rotationFor(item.key, 6) }}
            animate={{ y: 0, opacity: 1, rotate: 0 }}
            exit={{ x: 400, opacity: 0, rotate: 10 }}
            transition={spring}
          >
            <UploadPhoto
              thumb={item.url}
              full={item.fullUrl}
              expanded={expanded === item.key}
              onToggle={() => toggleExpanded(item.key)}
            />
            <motion.span layout="position" transition={spring} className="muted" style={{ flex: 1, paddingRight: 36 }}>
              {item.found ? "Date from the photo. Fix it if wrong" : "No date found. When was it taken?"}
            </motion.span>
            <motion.div layout="position" transition={spring} className="body">
              <DatePicker
                value={item.date}
                monthOptional={false}
                onChange={(date) => setPending((list) => list.map((p) => (p.key === item.key ? { ...p, date } : p)))}
              />
            </motion.div>
            <motion.button
              layout="position"
              transition={spring}
              className="icon-btn"
              aria-label="Remove"
              onClick={() => setPending((list) => list.filter((p) => p !== item))}
            >
              ✕
            </motion.button>
          </motion.div>
        ))}
      </AnimatePresence>
      {photoCount > 1 &&
        (confirming === "all" ? (
          <ConfirmRemove
            question={`Remove all ${photoCount} photos?`}
            disabled={sending || processing > 0}
            onCancel={() => setConfirming(null)}
            onConfirm={clearAll}
          />
        ) : (
          <button className="clear-all" disabled={sending || processing > 0} onClick={() => setConfirming("all")}>
            Clear all
          </button>
        ))}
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
            {photoCount ? `Pick ${remaining} more` : view.perPlayer === 1 ? "Choose a photo" : "Choose photos"}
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
          <VipButton room={room} disabled={view.players.reduce((n, p) => n + p.uploaded, 0) < MIN_PHOTOS}>
            Start without them
          </VipButton>
        )}
      </div>
    </Screen>
  );
}

const LOCKED_LINES = ["Locked in. Poker face.", "Bold choice.", "Sealed. No take-backs.", "Locked in. Act natural."];

function PlayerChips({ players, onPick }: { players: PlayerView[]; onPick: (id: string) => void }) {
  return (
    <div className="chips">
      {players.map((p) => (
        <button key={p.id} className="chip" onClick={() => onPick(p.id)}>
          <Avatar player={p} size={56} />
          <span>{p.name}</span>
        </button>
      ))}
    </div>
  );
}

function LockedIn({ room, me }: Props) {
  const { view, send } = room;
  const turn = view.turn!;
  const guessing = turn.myAnswer && turn.myAnswer.guess === undefined;
  const guess = playerById(view, turn.myAnswer?.guess ?? null);
  const gift = playerById(view, turn.myGift);
  const gap = turn.myAnswer?.gap;
  const before = gap === undefined ? undefined : view.timeline[gap - 1];
  const after = gap === undefined ? undefined : view.timeline[gap];
  const where =
    before && after
      ? `Between ${formatYM(before.date)} and ${formatYM(after.date)}`
      : before
        ? `After ${formatYM(before.date)}`
        : after
          ? `Before ${formatYM(after.date)}`
          : null;
  return (
    <LookUp me={me} text={guessing ? "Who took it?" : LOCKED_LINES[turn.index % LOCKED_LINES.length]}>
      {where && <p className="big">{where}</p>}
      {guessing ? (
        <>
          <p className="muted">{GUESS_POINTS} bonus points if you're right</p>
          <PlayerChips
            players={view.players.filter((p) => p.id !== me.id)}
            onPick={(playerId) => send({ type: "guess", playerId })}
          />
          <Button variant="ghost" onClick={() => send({ type: "guess", playerId: null })}>
            No idea
          </Button>
        </>
      ) : (
        <>
          <p className="muted">
            {gift
              ? `${gift.name} gets your ${GIFT_POINTS} points`
              : guess
                ? `You think ${guess.name} took it`
                : "No uploader guess this time"}
          </p>
          <p className="muted">
            {turn.answered.length}/{view.players.length} locked in
          </p>
        </>
      )}
      <TimerBar room={room} />
    </LookUp>
  );
}

function Place({ room, me }: Props) {
  const { view, send } = room;
  const turn = view.turn!;
  const cards = view.timeline;
  const thumb = thumbUrl(turn.photo);
  const [zoomed, setZoomed] = useState(false);
  const middle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const box = middle.current?.getBoundingClientRect();
    if (box) window.scrollTo({ top: box.top + scrollY - innerHeight / 2, behavior: "instant" });
  }, []);

  return (
    <Screen className="phone" style={{ gap: 10 }}>
      <div className="sticky-top">
        <div className="place-header">
          <PhotoCard
            card={{ key: turn.photo, photo: thumb, date: { y: 0 } }}
            showDate={false}
            onClick={() => setZoomed(true)}
            initial={{ x: -200, rotate: -30 }}
            animate={{ x: 0, rotate: -4 }}
            transition={spring}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <b className="place-title">{turn.mine ? "It's your photo!" : "Where does it go?"}</b>
            <span className="muted">
              Photo {turn.index + 1} of {turn.total} · tap to zoom
            </span>
          </div>
        </div>
        <TimerBar room={room} />
      </div>

      <div className="timeline-end">↑ Earlier</div>
      <div className="phone-timeline">
        {Array.from({ length: cards.length + 1 }, (_, g) => (
          <Fragment key={`${g}-${cards[g]?.key ?? "end"}`}>
            {!turn.mine && (
              <button
                ref={g === Math.floor(cards.length / 2) ? middle : undefined}
                className="slot"
                onClick={() => send({ type: "answer", gap: g })}
                aria-label="Place it here"
              >
                <span className="slot-pin">+</span>
              </button>
            )}
            {cards[g] && (
              <div className="phone-card">
                {cards[g].photo ? (
                  <img src={thumbUrl(cards[g].photo!)} alt="" loading="lazy" decoding="async" />
                ) : (
                  <div className="thumb-start">start</div>
                )}
                <span className="phone-date">{formatYM(cards[g].date)}</span>
              </div>
            )}
          </Fragment>
        ))}
      </div>
      <div className="timeline-end">↓ Later</div>

      {turn.mine && (
        <div className="sticky-bottom">
          <b>
            Give {GIFT_POINTS} points to someone <span className="muted">Anyone you like</span>
          </b>
          <PlayerChips
            players={view.players.filter((p) => p.id !== me.id)}
            onPick={(playerId) => send({ type: "gift", playerId })}
          />
        </div>
      )}

      <AnimatePresence>
        {zoomed && (
          <motion.div
            className="zoom"
            onClick={() => setZoomed(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.img
              src={turn.photo}
              alt=""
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

function Stamp({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  return (
    <motion.div
      className="stamp"
      initial={{ scale: 2.6, opacity: 0, rotate: -20 }}
      animate={{ scale: 1, opacity: 1, rotate: -10 }}
      transition={{ type: "spring", stiffness: 500, damping: 18, delay }}
    >
      {children}
    </motion.div>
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
  const step = useSteps([2300, 3800]);
  if (!reveal) return null;
  if (step === 0) return <LookUp me={me} text="Eyes up!" />;
  const owner = playerById(view, reveal.card.owner);
  const fadeIn = { initial: { opacity: 0, y: 20 }, animate: { opacity: 1, y: 0 }, transition: spring };

  if (reveal.card.owner === me.id) {
    const correct = Object.values(reveal.results).filter((r) => r.correct).length;
    return (
      <ResultSplash color="var(--sky)">
        <Stamp>Your photo</Stamp>
        <p className="big">
          {correct} {correct === 1 ? "person" : "people"} placed it right
        </p>
        <motion.span className="points" {...fadeIn}>
          +{reveal.gained[me.id]}
        </motion.span>
      </ResultSplash>
    );
  }
  const result = reveal.results[me.id];
  const answered = result?.gap != null;
  return (
    <ResultSplash color={result?.correct ? "var(--mint)" : answered ? "var(--tomato)" : "var(--lilac)"}>
      <Stamp>{result?.correct ? "Nailed it" : answered ? "Nope" : "Too slow"}</Stamp>
      <p className="big">It's from {formatYM(reveal.card.date)}</p>
      {owner && step >= 2 && (
        <motion.p className="big" {...fadeIn}>
          {result?.guessCorrect ? `You spotted ${owner.name}!` : `Snapped by ${owner.name}`}
        </motion.p>
      )}
      {reveal.gift === me.id && owner && step >= 2 && (
        <motion.p className="big" {...fadeIn}>
          +{GIFT_POINTS} gift from {owner.name}
        </motion.p>
      )}
      {step >= 2 && (
        <motion.span className="points" {...fadeIn}>
          +{reveal.gained[me.id]}
        </motion.span>
      )}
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
        style={{ fontSize: 56 }}
      >
        You're #{rank}
      </motion.h2>
      <Leaderboard view={room.view} compact me={me.id} />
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
  const question = final.question;
  const [date, setDate] = useState<Partial<YM>>({});
  const isBackup = final.myAnswers.some((a) => a !== "skip");

  const answer = (value: YM | null) => {
    send({ type: "final-answer", question: index, date: value });
    setDate({});
  };

  if (!question)
    return (
      <LookUp me={me} text="Waiting for everyone…">
        <VipButton room={room}>Start round without waiting for others</VipButton>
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
          {isBackup ? (
            <>
              <div className="got-answer">Got your answer ✓</div>
              <hr />
              <b style={{ fontSize: 20, color: "var(--sun)" }}>Backup, in case someone skips</b>
            </>
          ) : (
            index > 0 && <span className="muted">No worries, try this one</span>
          )}
          <h2 style={{ fontSize: isBackup ? 30 : 40 }}>{question}</h2>
          <DatePicker value={date} onChange={setDate} monthOptional />
          <div className="sticky-bottom" style={{ marginTop: "auto" }}>
            <Button className="btn-block" disabled={!isValidYM(date, false)} onClick={() => answer(date as YM)}>
              That's my answer
            </Button>
            <Button className="btn-block" variant="ghost" onClick={() => answer(null)}>
              Never happened to me, skip
            </Button>
          </div>
        </motion.div>
      </AnimatePresence>
    </Screen>
  );
}

function OrderPlayers({ room, me }: Props) {
  const { view, send } = room;
  const final = view.final!;
  const chosen = final.chosen!;
  const [order, setOrder] = useState<string[]>(final.myOrder);
  const latest = useRef(order);
  const locked = final.locked.includes(me.id);
  const timer = <TimerBar room={room} />;

  const toggle = (id: string) => {
    const next = latest.current.includes(id) ? latest.current.filter((o) => o !== id) : [...latest.current, id];
    latest.current = next;
    setOrder(next);
    send({ type: "order", order: next, lock: false });
  };

  if (locked)
    return (
      <LookUp me={me} text="Locked in. Poker face.">
        {timer}
      </LookUp>
    );

  return (
    <Screen className="phone">
      <div className="sticky-top">
        <b className="place-title">{chosen.question}</b>
        {timer}
        <div className="order-strip">
          {order.map((id) => (
            <Avatar
              key={id}
              player={playerById(view, id)!}
              size={26}
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={spring}
            />
          ))}
          <span className="muted">
            {order.length}/{chosen.players.length}
          </span>
        </div>
      </div>
      <p className="muted">Tap everyone from earliest to latest. Tap again to undo.</p>
      <div className="order-grid">
        {chosen.players.map((id) => {
          const p = playerById(view, id)!;
          const rank = order.indexOf(id) + 1;
          return (
            <button key={id} className={`order-chip ${rank ? "placed" : ""}`} onClick={() => toggle(id)}>
              <Avatar player={p} size={64} />
              <AnimatePresence>
                {rank > 0 && (
                  <motion.span
                    key={rank}
                    className="rank-badge"
                    initial={{ scale: 2, opacity: 0, rotate: -30 }}
                    animate={{ scale: 1, opacity: 1, rotate: -8 }}
                    exit={{ scale: 0, opacity: 0 }}
                    transition={spring}
                  >
                    {rank}
                  </motion.span>
                )}
              </AnimatePresence>
              <span className="name">{p.id === me.id ? "You" : p.name}</span>
            </button>
          );
        })}
      </div>
      <div className="sticky-bottom" style={{ marginTop: "auto" }}>
        <Button
          className="btn-block"
          disabled={order.length < chosen.players.length}
          onClick={() => send({ type: "order", order, lock: true })}
        >
          Lock it in
        </Button>
      </div>
    </Screen>
  );
}

function FinalResult({ room, me }: Props) {
  const reveal = room.view.final?.reveal;
  const points = reveal?.scores[me.id] ?? 0;
  const delay = finalRevealDelay(Object.keys(reveal?.dates ?? {}).length);
  return (
    <Screen className="phone center">
      <p className="big muted">Look up for the real order!</p>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay }}>
        <Stamp delay={delay}>+{points}</Stamp>
      </motion.div>
      <motion.div
        style={{ width: "100%" }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: delay + 0.8 }}
      >
        <VipButton room={room}>Crown the winners ♛</VipButton>
      </motion.div>
    </Screen>
  );
}

function PhonePodium({ room, me }: Props) {
  const ranked = rankPlayers(room.view.players);
  const rank = ranked.findIndex((p) => p.id === me.id) + 1;
  const revealed = useSteps([4000]) > 0;
  return (
    <Screen className="phone center">
      {!revealed ? (
        <h2 className="drumroll">Drumroll…</h2>
      ) : (
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={spring}
          style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}
        >
          {rank <= 3 && <Confetti count={30} />}
          <Avatar player={me} size={140} badge={rank === 1 && "vip"} />
          <Stamp>#{rank}</Stamp>
          <p className="big">{me.score} points</p>
        </motion.div>
      )}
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
            Leave
          </Button>
        </motion.div>
      )}
    </Screen>
  );
}
