import { useEffect, useReducer, useRef } from "react";
import type { Phase, View } from "../shared/game";
import {
  isAudible,
  onAudioStateChange,
  playCountdown,
  playEffect,
  playLounge,
  playPodium,
  setMuted,
  unlockAudio,
} from "./sound";
import type { Room } from "./useRoom";

const TRACKS: Partial<Record<Phase, "lounge" | "countdown" | "podium">> = {
  lobby: "lounge",
  upload: "lounge",
  leaderboard: "lounge",
  "final-questions": "lounge",
  turn: "countdown",
  "final-order": "countdown",
  podium: "podium",
};
const ROUND_STARTS: Phase[] = ["intro", "leaderboard", "final-questions", "final-order"];
const STAGGER_S = 0.07;

const sum = (values: number[]) => values.reduce((total, n) => total + n, 0);

function playChanges(before: View, view: View) {
  const playNew = (name: "join" | "upload" | "answer" | "place", from: number, to: number) => {
    for (let i = from; i < to; i++) playEffect(name, i, (i - from) * STAGGER_S);
  };
  if (before.phase !== view.phase) {
    if (ROUND_STARTS.includes(view.phase)) playEffect("round");
    if (view.phase === "show") playEffect("photo");
    return;
  }
  const uploads = (v: View) => sum(v.players.map((p) => p.uploaded));
  const answers = (v: View) => sum(Object.values(v.final?.progress ?? {}));
  if (view.phase === "lobby") playNew("join", before.players.length, view.players.length);
  if (view.phase === "upload") playNew("upload", uploads(before), uploads(view));
  if (view.phase === "turn") playNew("place", before.turn!.answered.length, view.turn!.answered.length);
  if (view.phase === "final-questions") playNew("answer", answers(before), answers(view));
  if (view.phase === "final-order") playNew("place", before.final!.locked.length, view.final!.locked.length);
}

export function HostSound({ room, crownAt }: { room: Room; crownAt: number }) {
  const { view, serverNow } = room;
  const { deadline, duration } = view;
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const previous = useRef(view);
  const track = TRACKS[view.phase];

  useEffect(() => {
    unlockAudio();
    addEventListener("pointerdown", unlockAudio);
    addEventListener("keydown", unlockAudio);
    const unsubscribe = onAudioStateChange(refresh);
    return () => {
      removeEventListener("pointerdown", unlockAudio);
      removeEventListener("keydown", unlockAudio);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    playChanges(previous.current, view);
    previous.current = view;
  }, [view]);

  useEffect(() => {
    if (track === "lounge") return playLounge();
    if (track === "podium") return playPodium(crownAt);
    if (track === "countdown" && deadline) return playCountdown(() => deadline - serverNow(), duration);
  }, [track, deadline]);

  const audible = isAudible();
  return (
    <button
      className="btn sound-toggle"
      aria-label={audible ? "Mute sound" : "Turn sound on"}
      title={audible ? "Mute sound" : "Turn sound on"}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        setMuted(audible);
        unlockAudio();
        refresh();
      }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
        <path d="M3 9.5v5h3.5L11.5 19V5L6.5 9.5Z" fill="currentColor" strokeLinejoin="round" />
        <path d={audible ? "M16.5 7.5a6.5 6.5 0 0 1 0 9" : "m16.5 9.5 5 5m0-5-5 5"} />
      </svg>
    </button>
  );
}
