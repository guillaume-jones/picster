import "@fontsource-variable/bricolage-grotesque/standard.css";
import "./styles.css";
import { MotionConfig } from "motion/react";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Host } from "./Host";
import { Landing } from "./Landing";
import { Player } from "./Player";

function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    addEventListener("popstate", update);
    return () => removeEventListener("popstate", update);
  }, []);
  const [, role, code] = path.replace(/^\/picster/, "").split("/");
  if (role === "host" && code) return <Host key={code} code={code} />;
  if (role === "play" && code) return <Player key={code} code={code} />;
  return <Landing />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);
