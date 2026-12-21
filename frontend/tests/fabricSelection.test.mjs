import assert from "node:assert/strict";
import test from "node:test";
import { Rect, setEnv } from "fabric";
import { getEnv } from "fabric/node";
import { WorkspaceCanvas } from "../src/lib/fabricSelection.js";

const env = getEnv();
setEnv(env);

function setup(t) {
  const canvas = new WorkspaceCanvas(undefined, { width: 400, height: 200, preserveObjectStacking: true });
  t.after(() => canvas.dispose());
  const images = [60, 220, 320].map(left => new Rect({
    left, top: 50, width: 60, height: 50, posterflowType: "image",
  }));
  canvas.add(...images);
  const order = () => canvas.getActiveObjects().map(image => images.indexOf(image));
  function click(index, modifiers = {}) {
    const { x, y } = images[index].getCenterPoint();
    const init = { clientX: x, clientY: y, bubbles: true, ...modifiers };
    canvas.upperCanvasEl.dispatchEvent(new env.window.MouseEvent("mousedown", init));
    env.document.dispatchEvent(new env.window.MouseEvent("mouseup", init));
  }
  return { canvas, images, click, order };
}

test("redraw reference numbers follow click order without changing the layer stack", t => {
  const { canvas, images, click, order } = setup(t);
  click(1);
  click(0, { ctrlKey: true });
  click(2, { shiftKey: true });
  assert.deepEqual(order(), [1, 0, 2]);
  canvas.setPrimaryImage(images[2]);
  assert.deepEqual(order(), [2, 1, 0]);
  click(1, { metaKey: true });
  assert.deepEqual(order(), [2, 0]);
  assert.deepEqual(canvas.getObjects().map(image => images.indexOf(image)), [0, 1, 2]);
});

test("multi-select toggles images through the last tap and ordinary clicks replace the selection", t => {
  const { canvas, images, click, order } = setup(t);
  click(0);
  click(1);
  assert.deepEqual(order(), [1]);
  canvas.multiSelect = true;
  click(0);
  assert.deepEqual(order(), [1, 0]);
  click(1);
  assert.deepEqual(order(), [0]);
  for (const isClick of [false, true]) {
    canvas.fire("mouse:down:before", { e: { type: "touchstart" }, target: images[0] });
    canvas.fire("mouse:up", { isClick });
    assert.deepEqual(order(), isClick ? [] : [0]);
  }
  canvas.multiSelect = false;
  click(1);
  click(2);
  assert.deepEqual(order(), [2]);
});
