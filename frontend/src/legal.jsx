import React from "react";
import { createRoot } from "react-dom/client";
import { UsageNoticePage } from "./components/UsageNotice";
import "./index.css";
import "./lib/theme";

createRoot(document.getElementById("root")).render(<UsageNoticePage />);
