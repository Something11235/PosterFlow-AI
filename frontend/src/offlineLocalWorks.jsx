import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import LocalWorksPanel from "./components/LocalWorksPanel";
import { offlineLocalWorksOwner, onOfflineOwnerChange } from "./lib/localWorksCapture.js";
import "./index.css";
import "./lib/theme";

export default function OfflineLibrary() {
  const [owner, setOwner] = useState(offlineLocalWorksOwner);
  useEffect(() => onOfflineOwnerChange(setOwner), []);
  return <main className="mx-auto flex h-dvh max-w-4xl flex-col bg-bg-primary text-text-primary">
    <header className="flex shrink-0 items-center justify-between min-h-[54px] border-b border-border-default px-5 py-1">
      <h1 className="text-xl font-bold">本机作品库</h1>
      <a className="text-sm text-blue-300" href="/">返回工作台</a>
    </header>
    <LocalWorksPanel owner={owner} key={owner} />
  </main>;
}

createRoot(document.getElementById("root")).render(<OfflineLibrary />);
