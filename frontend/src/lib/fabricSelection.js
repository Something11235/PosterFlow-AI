import { ActiveSelection, Canvas } from "fabric";

// Fabric constructs ActiveSelection internally for Ctrl/Shift clicks. Its
// default layer order would make the oldest import the redraw target.
ActiveSelection.ownDefaults.multiSelectionStacking = "selection-order";

export class WorkspaceCanvas extends Canvas {
  constructor(element, options) {
    super(element, { ...options, selectionKey: ["ctrlKey", "shiftKey", "metaKey"] });
    // Fabric toggles group members but keeps a lone image selected. Allow
    // clearing the last image on click or tap, without interrupting drags.
    let lastImage = null;
    this.on("mouse:down:before", ({ e, target }) => {
      lastImage = this.multiSelect && (e.button === 0 || e.type === "touchstart") && !e.altKey &&
        target?.posterflowType === "image" && target === this.getActiveObject() ? target : null;
    });
    this.on("mouse:up", ({ isClick }) => {
      if (isClick && lastImage && lastImage === this.getActiveObject()) {
        this.discardActiveObject();
        this.requestRenderAll();
      }
      lastImage = null;
    });
  }

  // Use Fabric's own grouping, hit testing and drag handling for both modes.
  _isSelectionKeyPressed(event) {
    return this.multiSelect || super._isSelectionKeyPressed(event);
  }

  setPrimaryImage(image) {
    const active = this.getActiveObjects();
    if (active.length < 2 || !active.includes(image)) return;
    const ordered = [image, ...active.filter((object) => object !== image)];
    this.discardActiveObject();
    this.setActiveObject(new ActiveSelection(ordered, { canvas: this }));
    this.requestRenderAll();
  }
}
