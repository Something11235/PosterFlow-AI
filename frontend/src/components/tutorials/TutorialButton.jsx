import {useState} from "react";
import {CirclePlay, LoaderCircle} from "lucide-react";
import "./tutorialButton.css";

// Import the player and the chapter list only after an explicit click.
export default function TutorialButton({lesson, title}) {
  const [Player, setPlayer] = useState(null);
  const [status, setStatus] = useState("idle");
  async function open() {
    if (status === "loading") return;
    setStatus("loading");
    try {
      const module = await import("./TutorialDialog.jsx");
      setPlayer(() => module.default);
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }
  const Icon = status === "loading" ? LoaderCircle : CirclePlay;
  const label = status === "error" ? "演示加载失败，点此重试" : title + "视频演示";
  return <>
    <button type="button" className="pf-watch" data-tutorial={lesson} title={label}
      aria-label={label} aria-haspopup="dialog" aria-expanded={!!Player}
      aria-busy={status === "loading"} onClick={open}>
      <Icon aria-hidden="true" size={17}/><span>{status === "error" ? "重试" : "看演示"}</span>
    </button>
    {Player && <Player initial={lesson} onDismiss={() => setPlayer(null)}/>}
  </>;
}
