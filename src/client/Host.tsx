import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { renderSVG } from "uqr";
import {
  GIFT_POINTS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  TURN_MS,
  formatYM,
  compareYM,
  orderMs,
  type CardView,
  type PlayerView,
  type View,
} from "../shared/game";
import { navigate } from "./api";
import {
  Avatar,
  Button,
  CountUp,
  Gone,
  Leaderboard,
  PhotoCard,
  Screen,
  TimerBar,
  Toast,
  Wordmark,
  Confetti,
  Credits,
  playerById,
  rankPlayers,
  rotationFor,
  softSpring,
  spring,
  useBackground,
} from "./ui";
import { useRoom, type Room } from "./useRoom";

export function Host({ code }: { code: string }) {
  const room = useRoom(code);
  const { view, gone, connected, error } = room;
  useBackground(view?.phase ?? "home");

  useEffect(() => {
    if (view?.you.kind === "player") navigate(`/play/${code}`, true);
  }, [view?.you.kind, code]);

  if (gone) return <Gone reason={gone} />;
  if (!view) return null;
  const r = room as Room;
  const stage =
    view.phase === "reveal"
      ? "turn"
      : view.phase.startsWith("final-") && view.phase !== "final-reveal"
        ? "final"
        : view.phase;

  return (
    <>
      <AnimatePresence mode="wait">
        {stage === "lobby" && <HostLobby key="lobby" room={r} />}
        {stage === "upload" && <HostUpload key="upload" room={r} />}
        {stage === "intro" && <HostIntro key="intro" view={view} />}
        {stage === "turn" && <HostTurn key="turn" room={r} />}
        {stage === "leaderboard" && <HostLeaderboard key="leaderboard" room={r} />}
        {stage === "final" && <HostFinal key="final" room={r} />}
        {stage === "final-reveal" && <HostFinalReveal key="final-reveal" room={r} />}
        {stage === "podium" && <HostPodium key="podium" room={r} />}
      </AnimatePresence>
      {!connected && <div className="offline">Reconnecting…</div>}
      <Toast message={error} />
    </>
  );
}

function Header({ view, left }: { view: View; left?: React.ReactNode }) {
  return (
    <header className="host-header">
      <span>{left}</span>
      <span>
        guillaumejones.com/picster <span className="host-code">{view.code}</span>
      </span>
    </header>
  );
}

function CodeTiles({ code }: { code: string }) {
  const colors = ["var(--tomato)", "var(--sun)", "var(--mint)", "var(--sky)", "var(--pink)", "var(--lime)"];
  return (
    <div className="code-tiles" style={{ fontSize: "clamp(56px, 10vh, 110px)" }}>
      {[...code].map((letter, i) => (
        <motion.span
          key={i}
          style={{ background: colors[i] }}
          initial={{ y: 80, opacity: 0, rotate: 0 }}
          animate={{ y: 0, opacity: 1, rotate: rotationFor(code + i, 6) }}
          transition={{ ...spring, delay: 0.2 + i * 0.07 }}
        >
          {letter}
        </motion.span>
      ))}
    </div>
  );
}

function HostLobby({ room }: { room: Room }) {
  const { view, send } = room;
  const joinUrl = `${location.origin}/picster/?code=${view.code}`;
  const qr = useMemo(() => renderSVG(joinUrl, { border: 1, blackColor: "#1b1036", whiteColor: "#fff4dc" }), [joinUrl]);
  const enough = view.players.length >= MIN_PLAYERS;
  const size = view.players.length > 10 ? 72 : 96;
  return (
    <Screen className="host">
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: 56, flex: 1, minHeight: 0 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 26, justifyContent: "center" }}>
          <Wordmark size={96} />
          <p className="big">
            Join at <b>guillaumejones.com/picster</b>
          </p>
          <CodeTiles code={view.code} />
          <div style={{ display: "flex", gap: 24, alignItems: "center" }}>
            <motion.div
              className="qr tape"
              dangerouslySetInnerHTML={{ __html: qr }}
              initial={{ scale: 0, rotate: -20 }}
              animate={{ scale: 1, rotate: -3 }}
              transition={{ ...spring, delay: 0.7 }}
            />
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <Button disabled={!enough} onClick={() => send({ type: "continue", phase: view.phase })} style={{ fontSize: 28 }}>
                Everybody's in →
              </Button>
              <span className="muted">
                {enough ? "The VIP ♛ can start from their phone too" : `Need at least ${MIN_PLAYERS} players`}
              </span>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 28, paddingTop: 30, minHeight: 0 }}>
          <h2 style={{ textAlign: "center" }}>
            {view.players.length
              ? `${view.players.length} player${view.players.length > 1 ? "s" : ""}${view.players.length >= MAX_PLAYERS ? " · full" : ""}`
              : "Grab your phones"}
          </h2>
          <div className="lobby-grid">
            <AnimatePresence mode="popLayout">
              {view.players.map((p) => (
                <motion.div
                  key={p.id}
                  className="lobby-player"
                  layout
                  initial={{ scale: 0, rotate: -40, y: -60 }}
                  animate={{ scale: 1, rotate: rotationFor(p.id, 6), y: 0 }}
                  exit={{ scale: 0, rotate: 40, y: 200, opacity: 0 }}
                  transition={spring}
                >
                  <Avatar player={p} size={size} dim={!p.connected} badge={p.id === view.vipId && "vip"} />
                  <span className="name">{p.name}</span>
                  <button
                    className="kick"
                    title={`Remove ${p.name}`}
                    onClick={() => send({ type: "kick", playerId: p.id })}
                  >
                    ✕
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </Screen>
  );
}

function HostUpload({ room }: { room: Room }) {
  const { view, send } = room;
  const total = view.players.reduce((sum, p) => sum + p.uploaded, 0);
  return (
    <Screen className="host">
      <Header view={view} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 18, textAlign: "center" }}>
        <motion.h2 initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={spring} style={{ fontSize: 64 }}>
          Pick {view.perPlayer} photo{view.perPlayer > 1 ? "s" : ""} from your camera roll
        </motion.h2>
        <p className="big muted">The older and weirder, the better. Don't let anyone see!</p>
      </div>
      <div className="lobby-grid" style={{ flex: 1, alignContent: "center" }}>
        {view.players.map((p, i) => {
          const done = p.uploaded >= view.perPlayer;
          return (
            <motion.div
              key={p.id}
              className="lobby-player"
              initial={{ y: 100, opacity: 0 }}
              animate={done ? { y: [0, -30, 0], opacity: 1, scale: 1.08 } : { y: 0, opacity: 1, scale: 1 }}
              transition={{ ...spring, delay: done ? 0 : i * 0.05 }}
            >
              <Avatar
                player={p}
                size={view.players.length > 10 ? 72 : 96}
                dim={!p.connected}
                badge={done && "done"}
              />
              <span className="name">{p.name}</span>
              <div className="pips">
                {Array.from({ length: view.perPlayer }, (_, j) => (
                  <span key={j} className={j < p.uploaded ? "on" : ""} />
                ))}
              </div>
            </motion.div>
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "center" }}>
        <Button variant="ghost" disabled={total < 2} onClick={() => send({ type: "continue", phase: view.phase })}>
          Start with the photos we have
        </Button>
      </div>
    </Screen>
  );
}

function HostIntro({ view }: { view: View }) {
  const radius = Math.min(innerWidth, innerHeight) * 0.36;
  return (
    <motion.div className="intro" exit={{ scale: 1.6, opacity: 0 }} transition={{ duration: 0.5 }}>
      <motion.div
        style={{ position: "absolute", inset: 0 }}
        animate={{ rotate: 90 }}
        transition={{ duration: 6.5, ease: "easeInOut" }}
      >
        {view.players.map((p, i) => {
          const angle = (i / view.players.length) * Math.PI * 2 - Math.PI / 2;
          const from = rotationFor(p.id, 1) > 0 ? 1 : -1;
          return (
            <motion.div
              key={p.id}
              className="intro-avatar"
              style={{ marginLeft: -50, marginTop: -50 }}
              initial={{ x: from * innerWidth, y: rotationFor(p.name, innerHeight), scale: 0.3, rotate: -360 }}
              animate={{ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, scale: 1, rotate: 0 }}
              transition={{ ...softSpring, delay: 0.15 + i * 0.12 }}
            >
              <Avatar player={p} size={100} />
            </motion.div>
          );
        })}
      </motion.div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 20, zIndex: 1 }}>
        <Wordmark size={Math.min(150, radius * 0.5)} delay={0.4 + view.players.length * 0.12} />
        <motion.p
          className="big"
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...spring, delay: 1.6 + view.players.length * 0.12 }}
        >
          Put every photo in the right spot on the timeline
        </motion.p>
      </div>
    </motion.div>
  );
}

function HostTurn({ room }: { room: Room }) {
  const { view, serverNow } = room;
  const turn = view.turn!;
  const reveal = view.reveal;
  const [step, setStep] = useState(0);

  useEffect(() => {
    setStep(0);
    if (!reveal) return;
    const timers = [900, 2300, 3800, 5200].map((ms, i) => setTimeout(() => setStep(i + 1), ms));
    return () => timers.forEach(clearTimeout);
  }, [reveal?.card.key]);

  const owner = reveal ? playerById(view, reveal.card.owner) : undefined;
  const cards = reveal ? view.timeline.filter((_, i) => i !== reveal.insertedAt) : view.timeline;

  return (
    <Screen className="host host-turn">
      <Header
        view={view}
        left={
          <>
            Photo {turn.index + 1} / {turn.total}
          </>
        }
      />
      <div className="stage">
        <div className="stage-photo">
          <AnimatePresence>
            {(!reveal || step < 1) && (
              <PhotoCard
                key={turn.photo}
                className="tape"
                layoutId={turn.photo}
                card={{ key: turn.photo, photo: turn.photo, date: { y: 0 } }}
                showDate={false}
                initial={{ x: "-110vw", rotate: -40 }}
                animate={{ x: 0, rotate: rotationFor(turn.photo, 5) }}
                transition={softSpring}
              />
            )}
          </AnimatePresence>
          <AnimatePresence>
            {reveal && step >= 3 && owner && (
              <motion.div
                className="uploader-reveal"
                initial={{ scale: 0, rotate: -15 }}
                animate={{ scale: 1, rotate: -2 }}
                exit={{ scale: 0 }}
                transition={spring}
              >
                <motion.div initial={{ rotateY: 180 }} animate={{ rotateY: 0 }} transition={{ ...spring, delay: 0.2 }}>
                  <Avatar player={owner} size={110} />
                </motion.div>
                <span>
                  <small>Snapped by</small>
                  {owner.name}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
          {!reveal && (
            <div style={{ width: "60%" }}>
              <TimerBar deadline={view.deadline} total={TURN_MS} serverNow={serverNow} big />
            </div>
          )}
        </div>
        <SidePanel view={view} step={step} />
      </div>
      <HostTimeline view={view} cards={cards} step={step} />
    </Screen>
  );
}

function SidePanel({ view, step }: { view: View; step: number }) {
  const reveal = view.reveal;
  const turn = view.turn!;
  const before = reveal && step < 4 ? view.previousScores : undefined;
  const ranked = rankPlayers(view.players, before);
  if (!reveal) ranked.sort((a, b) => Number(turn.answered.includes(a.id)) - Number(turn.answered.includes(b.id)));
  return (
    <div className={`side-panel ${view.players.length > 10 ? "compact" : ""}`}>
      {ranked.map((p) => {
        const result = reveal?.results[p.id];
        const isOwner = reveal?.card.owner === p.id;
        const gained = (isOwner ? reveal!.uploaderPoints : (result?.points ?? 0)) + (reveal?.gift === p.id ? GIFT_POINTS : 0);
        const answered = turn.answered.includes(p.id);
        return (
          <motion.div key={p.id} className="side-player" layout transition={softSpring}>
            <Avatar
              player={p}
              size={view.players.length > 10 ? 30 : 40}
              dim={!reveal && !answered}
              animate={answered && !reveal ? { scale: [1, 1.25, 1] } : { scale: 1 }}
              badge={
                !reveal && answered
                  ? "done"
                  : reveal && step >= 3 && result?.guessCorrect
                    ? "spotted"
                    : isOwner && step >= 3 && "uploader"
              }
            />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
            <span className="points">
              {reveal && step >= 4 ? (
                <CountUp from={view.previousScores[p.id] ?? 0} to={p.score} />
              ) : (
                (before?.[p.id] ?? p.score)
              )}
            </span>
            <AnimatePresence>
              {reveal && step >= 4 && gained > 0 && (
                <motion.span
                  className="float-points"
                  initial={{ y: 0, opacity: 1 }}
                  animate={{ y: -36, opacity: 0 }}
                  transition={{ duration: 1.6, ease: "easeOut" }}
                >
                  +{gained}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.div>
        );
      })}
    </div>
  );
}

function HostTimeline({ view, cards, step }: { view: View; cards: CardView[]; step: number }) {
  const reveal = view.reveal;
  const insertedAt = reveal?.insertedAt ?? -1;
  const chips: Record<number, { player: PlayerView; correct: boolean }[]> = {};
  if (reveal)
    for (const [id, result] of Object.entries(reveal.results)) {
      const player = playerById(view, id);
      if (player && result.gap !== null) (chips[result.gap] ??= []).push({ player, correct: result.correct });
    }
  const count = cards.length + (reveal && step >= 1 ? 1 : 0);
  const zoom = reveal && step >= 1 && count > 7 ? Math.min(1.9, count / 6) : 1;
  const origin = reveal ? ((insertedAt + 0.5) / (cards.length + 1)) * 100 : 50;
  const width = `min(170px, calc((100vw - 80px) / ${count} - 16px))`;
  const frameFor = (card: CardView) => playerById(view, card.owner)?.color ?? "var(--sun)";

  return (
    <div className="timeline-host">
      <motion.div
        className="timeline-row"
        animate={{ scale: zoom }}
        style={{ transformOrigin: `${origin}% 100%` }}
        transition={softSpring}
      >
        {Array.from({ length: cards.length + 1 }, (_, gap) => {
          const hasCard = reveal && gap === insertedAt && step >= 1;
          return (
            <Fragment key={`gap-${gap}-${cards[gap]?.key ?? "end"}`}>
              <div className={`gap ${hasCard ? "has-card" : ""}`}>
                <div className="gap-chips">
                  {(chips[gap] ?? []).slice(0, 6).map(({ player, correct }, i) => (
                    <Avatar
                      key={player.id}
                      player={player}
                      size={40}
                      badge={step >= 2 && (correct ? "done" : "wrong")}
                      initial={{ y: -60, opacity: 0 }}
                      animate={
                        step >= 2
                          ? correct
                            ? { y: 0, opacity: 1, scale: 1.15 }
                            : { y: 8, opacity: 0.7, rotate: 20 }
                          : { y: 0, opacity: 1 }
                      }
                      transition={{ ...spring, delay: step >= 2 ? 0 : i * 0.08 }}
                    />
                  ))}
                  {(chips[gap]?.length ?? 0) > 6 && <span className="chip-more">+{chips[gap].length - 6}</span>}
                </div>
                {hasCard && (
                  <PhotoCard
                    layoutId={reveal.card.photo!}
                    className="card-new"
                    card={reveal.card}
                    frame={step >= 3 ? frameFor(reveal.card) : "var(--sun)"}
                    caption={step >= 3 ? playerById(view, reveal.card.owner)?.name : undefined}
                    showDate={step >= 2}
                    width={width}
                    animate={{ y: step < 4 ? -18 : 0, scale: step < 4 ? 1.12 : 1, rotate: rotationFor(reveal.card.key, 3) }}
                    transition={softSpring}
                  />
                )}
              </div>
              {cards[gap] && (
                <PhotoCard
                  layout
                  card={cards[gap]}
                  frame={frameFor(cards[gap])}
                  caption={playerById(view, cards[gap].owner)?.name}
                  width={width}
                  transition={softSpring}
                  style={{ rotate: rotationFor(cards[gap].key, 3), opacity: reveal && step >= 1 && step < 4 ? 0.6 : 1 }}
                />
              )}
            </Fragment>
          );
        })}
      </motion.div>
    </div>
  );
}

function HostLeaderboard({ room }: { room: Room }) {
  const { view, send } = room;
  return (
    <Screen className="host center">
      <motion.h2
        initial={{ scale: 3, rotate: -10, opacity: 0 }}
        animate={{ scale: 1, rotate: -2, opacity: 1 }}
        transition={spring}
        style={{ fontSize: "clamp(40px, 7vh, 72px)" }}
      >
        Halftime standings
      </motion.h2>
      <Leaderboard view={view} />
      <Button onClick={() => send({ type: "continue", phase: view.phase })} style={{ fontSize: 26 }}>
        On to the final round →
      </Button>
    </Screen>
  );
}

function HostFinal({ room }: { room: Room }) {
  const { view, send, serverNow } = room;
  const final = view.final!;
  const ordering = view.phase === "final-order" && final.chosen;
  return (
    <Screen className="host center">
      <Header view={view} left="Final round" />
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          gap: 36,
        }}
      >
        <AnimatePresence mode="wait">
          {ordering ? (
            <motion.div
              key="order"
              style={{ display: "flex", flexDirection: "column", gap: 30, alignItems: "center", width: "100%" }}
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={spring}
            >
              <h2 style={{ fontSize: "clamp(40px, 8vh, 68px)", maxWidth: 1100 }}>{final.chosen!.question}</h2>
              <p className="big muted">
                Order everyone on your phone, earliest first · {final.locked.length}/{final.chosen!.players.length}{" "}
                locked
              </p>
              <div className="lobby-grid">
                {final.chosen!.players.map((id, i) => {
                  const p = playerById(view, id)!;
                  return (
                    <motion.div
                      key={id}
                      className="lobby-player"
                      initial={{ y: 80, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      transition={{ ...spring, delay: i * 0.06 }}
                    >
                      <Avatar
                        player={p}
                        size={final.chosen!.players.length > 10 ? 64 : 84}
                        badge={final.locked.includes(id) && "done"}
                      />
                      <span className="name">{p.name}</span>
                    </motion.div>
                  );
                })}
              </div>
              <div style={{ width: "50%" }}>
                <TimerBar
                  deadline={view.deadline}
                  total={orderMs(final.chosen!.players.length)}
                  serverNow={serverNow}
                />
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="questions"
              style={{ display: "flex", flexDirection: "column", gap: 30, alignItems: "center" }}
              exit={{ scale: 0.5, opacity: 0 }}
            >
              <motion.h2
                initial={{ scale: 3, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={spring}
                style={{ fontSize: 80 }}
              >
                Who did it first?
              </motion.h2>
              <p className="big muted" style={{ maxWidth: 900 }}>
                Answer the question on your phone. Never happened to you? Skip it and we'll try another.
              </p>
              <div className="lobby-grid">
                {view.players.map((p) => (
                  <motion.div
                    key={p.id}
                    className="lobby-player"
                    animate={{ y: [0, -8, 0] }}
                    transition={{ repeat: Infinity, duration: 1.4, delay: rotationFor(p.id, 0.5) + 0.5 }}
                  >
                    <Avatar
                      player={p}
                      size={view.players.length > 10 ? 64 : 84}
                      dim={!p.connected}
                      badge={!!final.progress[p.id] && "done"}
                    />
                    <span className="name">{p.name}</span>
                  </motion.div>
                ))}
              </div>
              <Button variant="ghost" onClick={() => send({ type: "continue", phase: view.phase })}>
                Stop waiting, pick a question
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Screen>
  );
}

function HostFinalReveal({ room }: { room: Room }) {
  const { view, send } = room;
  const final = view.final!;
  const reveal = final.reveal!;
  const ordered = Object.entries(reveal.dates).sort(([, a], [, b]) => compareYM(a, b));
  const scored = rankPlayers(view.players, reveal.scores);
  const scoresDelay = 0.6 + ordered.length * 0.45;
  const crowded = ordered.length > 8;
  return (
    <Screen className="host center">
      <h2 style={{ fontSize: "clamp(32px, 6vh, 52px)" }}>{final.chosen?.question}</h2>
      <div style={{ display: "flex", gap: 18, justifyContent: "center", flexWrap: "wrap", alignItems: "flex-start" }}>
        {ordered.map(([id, date], i) => {
          const p = playerById(view, id)!;
          return (
            <motion.div
              key={id}
              className="lobby-player"
              initial={{ y: -300, rotate: -30, opacity: 0 }}
              animate={{ y: 0, rotate: rotationFor(id, 5), opacity: 1 }}
              transition={{ ...spring, delay: 0.6 + i * 0.45 }}
            >
              <Avatar player={p} size={crowded ? 56 : 90} />
              <span className="name">{p.name}</span>
              <span style={{ background: "var(--sun)", color: "var(--ink)", borderRadius: 10, padding: "2px 10px" }}>
                {formatYM(date)}
              </span>
            </motion.div>
          );
        })}
      </div>
      <motion.div
        style={{ display: "flex", gap: 14, flexWrap: "wrap", justifyContent: "center", maxWidth: 1100 }}
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...spring, delay: scoresDelay }}
      >
        {scored.map((p) => (
          <div
            key={p.id}
            className="side-player"
            style={{ background: "rgb(27 16 54 / 0.35)", borderRadius: 999, padding: "4px 14px 4px 4px" }}
          >
            <Avatar player={p} size={crowded ? 30 : 40} />
            {p.name}
            <span style={{ color: "var(--mint)" }}>+{reveal.scores[p.id] ?? 0}</span>
          </div>
        ))}
      </motion.div>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: scoresDelay + 0.8 }}>
        <Button onClick={() => send({ type: "continue", phase: view.phase })} style={{ fontSize: 28 }}>
          Crown the winners ♛
        </Button>
      </motion.div>
    </Screen>
  );
}

function HostPodium({ room }: { room: Room }) {
  const { view, send } = room;
  const ranked = rankPlayers(view.players);
  const podium = [ranked[1], ranked[0], ranked[2]];
  const heights = ["20vh", "30vh", "13vh"];
  const delays = [2.2, 3.8, 0.6];
  const colors = ["var(--sky)", "var(--sun)", "var(--pink)"];
  const avatarSize = Math.min(140, innerHeight * 0.15);
  const [crowned, setCrowned] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setCrowned(true), (delays[1] + 0.6) * 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Screen className="host" style={{ position: "relative" }}>
      <Credits cards={view.credits} players={view.players} delay={6} />
      <Confetti delay={4} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, zIndex: 2 }}>
        <motion.h2
          initial={{ y: -100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={spring}
          key={String(crowned)}
          style={{ fontSize: "clamp(40px, 8vh, 72px)" }}
        >
          {crowned && ranked[0] ? `${ranked[0].name} wins!` : "And the winner is…"}
        </motion.h2>
      </div>
      <div className="podium" style={{ zIndex: 2 }}>
        {podium.map((p, i) =>
          p ? (
            <motion.div
              key={p.id}
              className="podium-step"
              initial={{ y: 600 }}
              animate={{ y: 0 }}
              transition={{ ...softSpring, delay: delays[i] }}
            >
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: i === 1 ? [0, 1.4, 1.1] : 1 }}
                transition={{ ...spring, delay: delays[i] + 0.4 }}
              >
                <Avatar player={p} size={i === 1 ? avatarSize : avatarSize * 0.75} badge={i === 1 && "vip"} />
              </motion.div>
              <span>{p.name}</span>
              <span style={{ color: "var(--sun)" }}>{p.score}</span>
              <div className="podium-block" style={{ height: heights[i], background: colors[i] }}>
                {[2, 1, 3][i]}
              </div>
            </motion.div>
          ) : (
            <div key={i} className="podium-step" />
          ),
        )}
      </div>
      {ranked.length > 3 && (
        <motion.div
          className="also-ran"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: delays[1] + 1 }}
        >
          {ranked.slice(3).map((p, i) => (
            <span key={p.id}>
              <b>{i + 4}</b> {p.name}
            </span>
          ))}
        </motion.div>
      )}
      <motion.div
        style={{ display: "flex", gap: 16, justifyContent: "center", zIndex: 2 }}
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...spring, delay: 5 }}
      >
        <Button variant="mint" onClick={() => send({ type: "play-again" })}>
          Play again
        </Button>
        <Button variant="ghost" onClick={() => send({ type: "quit" })}>
          Quit
        </Button>
      </motion.div>
    </Screen>
  );
}
