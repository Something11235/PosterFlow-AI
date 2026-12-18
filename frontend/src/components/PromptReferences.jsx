import { PROMPT_GROUPS } from "../lib/promptResources";
import React from "react";
import { BookOpen, ChevronDown, ExternalLink } from "lucide-react";

export default function PromptReferences() {
  return <details className="studio-prompt-library">
    <summary><BookOpen size={18} aria-hidden="true" /><span>创作灵感</span><ChevronDown size={14} className="studio-prompt-chevron" aria-hidden="true" /></summary>
    <div>{PROMPT_GROUPS.map(group => <section key={group.label} aria-label={group.label}>
      <h3>{group.label}</h3>
      {group.links.map(link => <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer"><span>{link.label}</span><ExternalLink size={14} aria-hidden="true" /></a>)}
    </section>)}</div>
  </details>;
}
