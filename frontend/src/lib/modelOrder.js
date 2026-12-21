import { MODEL_BADGE_GROUPS } from "./modelBadgeCatalog.js";

const defaults = Object.fromEntries(MODEL_BADGE_GROUPS.map(group =>
  [group.value, group.options.map(item => item.value)]));
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

// Persist only overrides. Older clients ignore unknown models and append new ones.
export function parseModelOrder(raw) {
  const order = {};
  for (const [group, ids] of Object.entries(defaults)) {
    const custom = raw?.[group];
    if (!Array.isArray(custom)) continue;
    const known = new Set(custom.filter(id => ids.includes(id)));
    const complete = [...known, ...ids.filter(id => !known.has(id))];
    if (!same(complete, ids)) order[group] = complete;
  }
  return order;
}

export function moveModel(order, group, id, to) {
  const list = [...(order[group] || defaults[group] || [])];
  const from = list.indexOf(id);
  if (from < 0 || !Number.isInteger(to) || to < 0 || to >= list.length || to === from) return order;
  list.splice(from, 1);
  list.splice(to, 0, id);
  return parseModelOrder({ ...order, [group]: list });
}

function key(model) {
  const id = model.value ?? model.id;
  return id === "nano-banana-2.1" ? "gemini-nano-banana-2.1" : id;
}

// Refill each category's slots in place. Other categories, custom entries and
// unavailable items retain their positions, even in a filtered catalog.
export function orderModels(options, order) {
  if (!order || !Object.keys(order).length) return options;
  const result = options.slice();
  for (const ids of Object.values(order)) {
    const rank = new Map(ids.map((id, i) => [id, i]));
    const positions = [];
    const items = [];
    options.forEach((item, i) => {
      if (rank.has(key(item))) { positions.push(i); items.push(item); }
    });
    items.sort((a,b) => rank.get(key(a)) - rank.get(key(b)));
    positions.forEach((position, i) => { result[position] = items[i]; });
  }
  return result;
}
