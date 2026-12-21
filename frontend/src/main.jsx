import React from "react";
import ReactDOM from "react-dom/client";
import { Analytics } from "@vercel/analytics/react";
import App from "./App";
import GenerationQueue from "./components/GenerationQueue";
import PwaInstallDialog from "./components/PwaInstallDialog";
import UsageNoticeGate from "./components/UsageNoticeGate";
import { registerOfflineLibrary } from "./lib/offlineLibrary.js";
import "./index.css";

class WorkspaceBoundary extends React.Component {
  state = {failed: false};

  static getDerivedStateFromError() {
    return {failed: true};
  }

  componentDidCatch(error) {
    window.dispatchEvent(new CustomEvent("posterflow:render-failed", {detail: error}));
  }

  componentDidMount() {
    if (!this.state.failed) window.dispatchEvent(new Event("posterflow:mounted"));
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

void registerOfflineLibrary();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <WorkspaceBoundary>
      <UsageNoticeGate><App /></UsageNoticeGate>
      <GenerationQueue />
      <PwaInstallDialog />
      {!["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname) && <Analytics />}
    </WorkspaceBoundary>
  </React.StrictMode>
);
