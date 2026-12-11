import React from "react";
import { AudioLines, ArrowRight, ArrowUpRight, Clapperboard, Image, Music2, PenLine } from "lucide-react";
import PromptAssistButton from "../PromptAssistButton";
import { STUDIO_AREAS } from "../../lib/studioCatalog";
import "./home-workbench.css";

const media = {
  audio: { icon: AudioLines, placeholder: "写一段台词，或描述你想听到的对白、音效和配乐。" },
  image: { icon: Image, placeholder: "描绘你想看到的画面，例如雨后的街角、橱窗里的暖光和倒映在路面的霓虹。" },
  music: { icon: Music2, placeholder: "描述你想听到的声音，例如慢拍爵士鼓、温暖的电钢琴，适合深夜阅读。" },
  video: { icon: Clapperboard, placeholder: "写下一个镜头，例如从海边车窗缓缓推近，远处灯塔的光扫过薄雾。" },
};

export default function HomeWorkbench({ idea, setIdea, ideaArea, setIdeaArea, onStart, onNavigate }) {
  return <div className="home-workbench">
    <div className="home-workbench-layout">
      <section id="home-idea" className="home-composer" aria-labelledby="studio-idea-heading">
        <header className="home-composer-head">
          <h2 id="studio-idea-heading"><PenLine size={22} strokeWidth={1.6} aria-hidden="true" /><label htmlFor="studio-idea-text">从一个想法开始</label></h2>
          <PromptAssistButton value={idea} onApply={setIdea} purpose={ideaArea === "audio" ? "text" : ideaArea} fieldLabel="创作灵感" />
        </header>
        <div role="group" aria-label="创作类型" className="home-composer-modes">
          {STUDIO_AREAS.map(({ id, short }) => {
            const Icon = media[id].icon;
            return <button type="button" key={id} aria-pressed={id === ideaArea} onClick={() => setIdeaArea(id)}>
              <Icon size={16} aria-hidden="true" />{short}
            </button>;
          })}
        </div>
        <textarea id="studio-idea-text" aria-label="你的创作灵感" placeholder={media[ideaArea].placeholder}
          value={idea} onChange={event => setIdea(event.target.value)} rows={3} />
        <div className="home-composer-foot">
          <button type="button" className="home-composer-start" onClick={() => onStart(ideaArea, idea)}>
            进入创作 <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
      </section>

      <nav className="home-workbench-links" aria-label="创作资源">
        <button type="button" className="home-resource" onClick={() => onNavigate("materials")}>
          <span className="home-resource-art home-print-stack" aria-hidden="true">
            <img src="/style-prompts/style-13.webp" width="1280" height="635" alt="" loading="lazy" decoding="async" />
            <img src="/style-prompts/style-01.webp" width="720" height="1280" alt="" loading="lazy" decoding="async" />
          </span>
          <span className="home-resource-copy"><strong>常用创作素材</strong><small>角色参考图、风格提示词与个人预设</small></span>
          <ArrowUpRight className="home-resource-arrow" size={20} aria-hidden="true" />
        </button>
        <button type="button" className="home-resource" onClick={() => onNavigate("models")}>
          <span className="home-resource-art home-model-stack" aria-hidden="true"><i /><i /><i /></span>
          <span className="home-resource-copy"><strong>模型一览</strong><small>查看各类模型的能力与积分价格</small></span>
          <ArrowUpRight className="home-resource-arrow" size={20} aria-hidden="true" />
        </button>
      </nav>
    </div>
  </div>;
}
