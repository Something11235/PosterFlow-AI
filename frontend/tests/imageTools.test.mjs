import test from "node:test";
import assert from "node:assert/strict";
import { IMAGE_RECIPES, recipePlan } from "../src/lib/imageTools.js";
import { IMAGE_MODEL_OPTIONS, IMAGE_RATIOS, imageSelectedPricingLabel } from "../src/lib/provider.js";

const platform = {billingMode: "platform"};
const first = IMAGE_RECIPES[0];

test("image recipes use supported ratios and one-reference PNG quotes", () => {
  assert.equal(new Set(IMAGE_RECIPES.map(r => r.id)).size, 10);
  for (const recipe of IMAGE_RECIPES) {
    assert.ok(recipe.prompt.trim() && recipe.prompt.length <= 6000);
    if (recipe.ratio) assert.ok(IMAGE_RATIOS[recipe.ratio]);
    for (const spec of IMAGE_MODEL_OPTIONS) {
      const tier = spec.resolutions.at(-1);
      const plan = recipePlan(recipe, spec.value, spec.value, tier, platform, 256);
      if (!spec.maxReferences) {
        assert.match(plan.reason, /文生图/);
        assert.equal(plan.price, "");
      } else {
        assert.equal(plan.reason, "");
        assert.equal(plan.ratio, recipe.ratio);
        assert.equal(plan.price, imageSelectedPricingLabel(spec.value, 1, tier, "png"));
      }
    }
  }
});

test("reference price follows the selected model, its default resolution and billing mode", () => {
  const model = "grok-imagine-image-2.0";
  assert.equal(recipePlan(first, model, "seedream-5-5", "2K", platform, 123).price, "1K · 2 积分 / 张");
  assert.equal(recipePlan(first, model, model, "2K", platform, 123).price, "2K · 2.5 积分 / 张");
  assert.match(recipePlan(first, "custom", "custom", "", {billingMode:"own_key"}, 123).price, /不扣网站积分/);
  assert.match(recipePlan(first, model, model, "1K", platform, 32*1024*1024).reason, /上限/);
  assert.match(recipePlan(first, "seedream-5-0-lite", "", "", platform, 123).reason, /请选择/);
  assert.match(recipePlan(first, "custom", "", "", platform, 123).reason, /请选择/);
});
