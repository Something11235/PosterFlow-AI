export const PROMPT_CHARACTER_LIMIT = 6000;

// Examples are additive. Editing the draft invalidates undo, so it can never replace later input.
export function exampleDraft(prompt, idea) {
  const next = prompt.trim() ? prompt + "\n" + idea : idea;
  const filled = prompt.trimEnd().endsWith(idea);
  const exceeds = !filled && Array.from(next.trim()).length > PROMPT_CHARACTER_LIMIT;
  return {filled, exceeds, next};
}
