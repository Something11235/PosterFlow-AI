import { useEffect, useState } from "react";
import { FileImage } from "lucide-react";

export default function ReferenceThumbnail({ file, number }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const nextUrl = URL.createObjectURL(file);
    setUrl(nextUrl); setFailed(false);
    return () => URL.revokeObjectURL(nextUrl);
  }, [file]);
  return url && !failed
    ? <img src={url} alt={`参考图${number}预览`} className="h-20 w-full rounded object-cover" onError={() => setFailed(true)} />
    : <div className="flex h-20 items-center justify-center rounded bg-bg-tertiary text-text-muted"><FileImage size={23} /><span className="sr-only">参考图预览暂不可用</span></div>;
}
