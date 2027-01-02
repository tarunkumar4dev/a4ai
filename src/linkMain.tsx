// src/linkMain.tsx — entry of s.html: the student upload link (/s/:token) on its own, without the app shell
// (no router, auth providers, analytics, payment script or web fonts), so it starts fast on a cheap phone over
// slow 4G. Hosting rewrites /s/<token> to /s.html (vercel.json; vite.config.ts for dev / preview).
import React from "react";
import ReactDOM from "react-dom/client";
import AssignmentLinkPage from "./pages/AssignmentLinkPage";
import NetworkBanner from "./components/NetworkBanner";
import { installChunkReload } from "./lib/chunkReload";
import "./styles/tokens.css"; // variables only (no font files): Tailwind token classes resolve here too
import "./index.css";
import { installLiteMode } from "./lib/liteMode";

installLiteMode(); // Play Store app only
installChunkReload();

const token = decodeURIComponent(window.location.pathname.replace(/^\/s\//, "").replace(/\/.*$/, ""));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AssignmentLinkPage token={token} />
    <NetworkBanner />
  </React.StrictMode>,
);
