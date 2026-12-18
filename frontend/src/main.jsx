import React, { useLayoutEffect } from "react";
import ReactDOM from "react-dom/client";
import { Analytics } from "@vercel/analytics/react";
import App from "./App";
import PwaInstallDialog from "./components/PwaInstallDialog";
import UsageNoticeGate from "./components/UsageNoticeGate";
import { registerOfflineLibrary } from "./lib/offlineLibrary.js";
import "./index.css";

function StartupComplete() {
  useLayoutEffect(() => { window.dispatchEvent(new Event("posterflow:mounted")); }, []);
  return null;
}

void registerOfflineLibrary();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <StartupComplete />
    <UsageNoticeGate><App /></UsageNoticeGate>
    <PwaInstallDialog />
    <Analytics />
  </React.StrictMode>
);
