import React from "react";
import ReactDOM from "react-dom/client";
import { Analytics } from "@vercel/analytics/react";
import App from "./App";
import PwaInstallDialog from "./components/PwaInstallDialog";
import UsageNoticeGate from "./components/UsageNoticeGate";
import { registerOfflineLibrary } from "./lib/offlineLibrary.js";
import "./index.css";

void registerOfflineLibrary();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <UsageNoticeGate><App /></UsageNoticeGate>
    <PwaInstallDialog />
    <Analytics />
  </React.StrictMode>
);
