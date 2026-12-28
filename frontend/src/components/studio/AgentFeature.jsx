import {useId} from "react";
import {ArrowUpRight, FileText, Image, Presentation, Video} from "lucide-react";
import AgentCompanion from "./AgentCompanion";
import "./agentFeature.css";

const tools=[
  {Icon:FileText,angle:220,color:"#79e3ea",tilt:-9},
  {Icon:Image,angle:148,color:"#86bdff",tilt:7},
  {Icon:Video,angle:314,color:"#c2afff",tilt:8},
  {Icon:Presentation,angle:38,color:"#ffc5a6",tilt:-8},
];
function orbitPoint(degrees,rx=184,ry=70) {
  const a=degrees*Math.PI/180;
  return (Math.cos(a)*rx).toFixed(2)+" "+(Math.sin(a)*ry).toFixed(2);
}

function AgentEmblem() {
  const id=useId();
  const paint=name=>"url(#"+id+"-"+name+")";
  return <svg className="studio-agent-emblem" viewBox="-222 -120 444 240" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={id+"-ink"} gradientUnits="userSpaceOnUse" x1="-100" y1="29" x2="96" y2="-34">
        <stop stopColor="#69efe4"/><stop offset=".28" stopColor="#74c4ff"/>
        <stop offset=".5" stopColor="#9aaaff"/><stop offset=".77" stopColor="#d6adf8"/><stop offset="1" stopColor="#ffc096"/>
      </linearGradient>
      <linearGradient id={id+"-shell"} gradientUnits="userSpaceOnUse" x1="4" y1="67" x2="91" y2="34" href={"#"+id+"-ink"}/>
      <pattern id={id+"-grid"} width="15" height="15" patternUnits="userSpaceOnUse">
        <circle r=".86" cx="1" cy="1" fill="#8299be"/>
      </pattern>
      <radialGradient id={id+"-fade"}><stop offset=".42" stopColor="white"/><stop offset="1" stopColor="black"/></radialGradient>
      <mask id={id+"-dots"}><ellipse rx="222" ry="120" fill={paint("fade")}/></mask>
    </defs>
    <rect x="-222" y="-120" width="444" height="240" opacity=".37" fill={paint("grid")} mask={paint("dots")}/>
    <g transform="rotate(-7)">
      <g className="studio-agent-orbit" stroke={paint("ink")} strokeWidth=".95">
        <ellipse rx="184" ry="70" opacity=".42"/>
        <ellipse rx="209" ry="88" opacity=".34" strokeDasharray="2 7" strokeLinecap="round"/>
      </g>
      {[-8,69,176,245].map((a,i)=><circle key={a} transform={"translate("+orbitPoint(a)+")"} r="2.35" fill={tools[i].color}/>)}
      {tools.map(({Icon,color,angle,tilt},i)=><g key={angle} transform={"translate("+orbitPoint(angle)+") rotate("+(7+tilt)+")"}>
        <g className="studio-agent-tool" style={{"--lift":i%2?"-5px":"5px","--tool-color":color}}>
          <rect x="-21" y="-21" width="42" height="42" rx="10" fill="var(--agent-tile)" stroke="currentColor" strokeOpacity=".72"/>
          <rect x="-20" y="-20" width="40" height="40" rx="9" fill="currentColor" opacity=".08"/>
          <Icon x="-12" y="-12" width="24" height="24" strokeWidth="1.45"/>
        </g>
      </g>)}
    </g>
    <AgentCompanion paint={paint("shell")}/>
  </svg>;
}

export default function AgentFeature({onOpen}) {
  return <section className="studio-agent-feature" aria-labelledby="agent-feature-title">
    <AgentEmblem/>
    <div className="studio-agent-copy">
      <h2 id="agent-feature-title"><button type="button" className="studio-agent-open" onClick={onOpen}>Agent</button></h2>
      <p>和你一起理清思路，<br/>调用全站创作工具，<span>让想法落地。</span></p>
    </div>
    <span className="studio-card-arrow" aria-hidden="true"><ArrowUpRight size={18}/></span>
  </section>;
}
