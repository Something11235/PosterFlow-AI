import { promptMeasure } from "./promptDelivery.js";

// Examples are additive. Editing the draft invalidates undo, so it can never replace later input.
export function exampleDraft(prompt, idea) {
  const next = prompt.trim() ? prompt + "\n" + idea : idea;
  const filled = prompt.trimEnd().endsWith(idea);
  const exceeds = !filled && promptMeasure(next).extra > 0;
  return {filled, exceeds, next};
}
