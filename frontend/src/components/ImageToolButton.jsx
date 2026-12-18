import { useContext, useRef } from "react";
import { ScanSearch, Wrench } from "lucide-react";
import { ImageToolboxContext } from "../lib/imageToolboxContext";
import { REFERENCE_FILE_ACCEPT } from "../lib/referenceImage";

export function ReversePromptButton({ files }) {
  const open = useContext(ImageToolboxContext);
  if (!open) return null;
  return <button type="button" className="inline-flex min-h-10 items-center gap-1.5 text-xs font-medium text-accent hover:underline"
    onClick={() => open({ analysis: "reverse", files })}>
    <ScanSearch size={15} aria-hidden="true"/>提示词反推
  </button>;
}

export default function ImageToolButton({ source, className = "", label = "工具箱" }) {
  const open = useContext(ImageToolboxContext);
  const picker = useRef(null);
  if (!open) return null;
  return <>
    <button type="button" onClick={() => source ? open(source) : picker.current.click()}
      title={source ? "打开图片创作工具箱" : "选择本机图片打开工具箱"}
      className={`inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border-default bg-bg-secondary px-2.5 text-xs font-medium text-accent transition hover:border-accent/60 hover:bg-bg-elevated ${className}`}>
      <Wrench aria-hidden="true" size={14} />{label}
    </button>
    {!source && <input type="file" hidden ref={picker} accept={REFERENCE_FILE_ACCEPT} aria-label="选择工具箱图片"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) open({ file });
      }}/>}
  </>;
}
