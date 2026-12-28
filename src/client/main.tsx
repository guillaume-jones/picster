import "@fontsource-variable/bricolage-grotesque/standard.css";
import "./styles.css";
import { MotionConfig, preloadFeatures } from "motion/react";
import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BASE, CODE_PATTERN } from "../shared/game";
import { Landing } from "./Landing";
import { PlayerScreens } from "./Player";
import { Gone, Toast, useBackground } from "./ui";
import { useRoom, type Room } from "./useRoom";

const HostScreens = lazy(() => import("./Host").then((m) => ({ default: m.HostScreens })));

function RoomPage({ code }: { code: string }) {
  const room = useRoom(code);
  const { view, gone, connected, error, setError } = room;
  useBackground(view?.phase ?? "home");
  useEffect(() => void preloadFeatures(), []);
  if (gone) return <Gone reason={gone} />;
  if (!view) return null;
  return (
    <Suspense>
      {view.you.kind === "host" ? <HostScreens room={room as Room} /> : <PlayerScreens room={room as Room} />}
      {!connected && <div className="offline">Reconnecting…</div>}
      <Toast message={error} onDone={() => setError(null)} />
    </Suspense>
  );
}

function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    addEventListener("popstate", update);
    return () => removeEventListener("popstate", update);
  }, []);
  const code = path.slice(BASE.length + 1);
  return CODE_PATTERN.test(code) ? <RoomPage key={code} code={code} /> : <Landing />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);
