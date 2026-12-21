import { chooseCanvasImage } from "../lib/creationCanvasProject";

export default function CanvasImageChoices({ node, onEdit }) {
  const { run } = node;
  if (node.type !== "image" || run?.status !== "completed" || !run.outputs?.length) return null;
  return <div className="cc-image-choices" role="group" aria-label="选择后续创作使用的图片">
    {run.outputs.map((output, index) => <button type="button" key={output.assetId}
      aria-label={`选用图 ${index + 1}`} title={`用图 ${index + 1} 继续创作`} aria-pressed={run.outputIndex === index}
      onClick={() => onEdit(project => chooseCanvasImage(project, node.id, run.requestId, index))}>
      {index + 1}
    </button>)}
  </div>;
}
