import { motion } from "motion/react";
import { useEffect, useState, type FormEvent } from "react";
import { CODE_PATTERN, MAX_NAME_LENGTH, PLAYER_COLORS } from "../shared/game";
import { createRoom, joinRoom, lastRoom, navigate, toJpeg, uploadAvatar, whoami } from "./api";
import { Avatar, Button, Screen, Toast, Wordmark, useBackground } from "./ui";

export function Landing() {
  useBackground("home");
  const [code, setCode] = useState(() => new URLSearchParams(location.search).get("code")?.toUpperCase() ?? "");
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resume, setResume] = useState<ReturnType<typeof lastRoom>>(null);

  useEffect(() => {
    const last = lastRoom();
    if (last)
      whoami(last.code).then(
        () => setResume(last),
        () => {},
      );
  }, []);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 3500);
    return () => clearTimeout(timer);
  }, [error]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const join = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await joinRoom(code, name);
      if (avatar) await uploadAvatar(code, avatar.blob).catch(() => {});
      navigate(`/play/${code}`);
    });
  };

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return;
    try {
      const blob = await toJpeg(file, 256, true);
      setAvatar({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setError("Couldn't read that photo");
    }
  };

  const previewPlayer = {
    id: "preview",
    name: name || "?",
    color: PLAYER_COLORS[(name.codePointAt(0) ?? 0) % PLAYER_COLORS.length],
    avatar: avatar?.url ?? null,
    score: 0,
    connected: true,
    uploaded: 0,
  };

  return (
    <Screen className="landing">
      <motion.div
        style={{ alignSelf: "center" }}
        animate={{ rotate: [0, -2, 2, 0] }}
        transition={{ repeat: Infinity, duration: 6 }}
      >
        <Wordmark size={72} />
      </motion.div>
      <p className="big center" style={{ display: "block" }}>
        Snap. Guess. Timeline.
      </p>

      {resume && (
        <Button variant="mint" onClick={() => navigate(`/${resume.role === "host" ? "host" : "play"}/${resume.code}`)}>
          Rejoin {resume.code} →
        </Button>
      )}

      <form onSubmit={join}>
        <input
          className="field code-field"
          placeholder="CODE"
          value={code}
          maxLength={6}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
          aria-label="Room code"
        />
        <input
          className="field"
          placeholder="Your name"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          autoComplete="nickname"
          onChange={(e) => setName(e.target.value)}
          aria-label="Your name"
        />
        <label className="avatar-picker">
          <Avatar player={previewPlayer} size={56} />
          <span>{avatar ? "Looking good. Tap to change" : "Add a profile pic (optional)"}</span>
          <input type="file" accept="image/*" onChange={(e) => pickAvatar(e.target.files?.[0])} />
        </label>
        <Button type="submit" disabled={busy || !CODE_PATTERN.test(code) || !name.trim()}>
          Join game
        </Button>
      </form>

      <div className="divider">or</div>
      <Button variant="ghost" className="host-link" disabled={busy} onClick={() => run(async () => navigate(`/host/${await createRoom()}`))}>
        Host on this screen
      </Button>
      <Toast message={error} />
    </Screen>
  );
}
