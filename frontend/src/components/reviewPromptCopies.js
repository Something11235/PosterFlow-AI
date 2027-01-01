import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { reviewFields } from "../lib/promptDelivery.js";
import PromptDelivery from "./PromptDelivery.jsx";

let pending = false;
// Callers must still validate the effective request and recheck the original
// project / account before submission. Never reuse approval for a later run.
export function reviewPromptCopies(input) {
  const fields = reviewFields(input);
  if (!fields.length) return Promise.resolve({});
  if (pending) return Promise.resolve(null);
  pending = true;
  return new Promise(resolve => {
    const container = document.createElement("div");
    const previous = document.activeElement;
    document.body.appendChild(container);
    const root = createRoot(container);
    let done = false;
    function finish(result) {
      if (done) return;
      done = true;
      root.unmount();
      container.remove();
      pending = false;
      if (previous?.isConnected) previous.focus?.({preventScroll:true});
      resolve(result);
    }
    root.render(createElement(PromptDelivery, {fields, finish}));
  });
}
