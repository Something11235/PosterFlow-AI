import React from "react";

// Interpolate matching cubic curves once. Their uneven spacing gives the
// shell its volume without blur, raster art or an animation loop.
function filaments(first, last, count, width) {
  return Array.from({length:count}, (_, i) => {
    const t=i/(count-1);
    const points=first.map((v,j)=>Math.round((v*(1-t)+last[j]*t)*100)/100);
    const d="M"+points.slice(0,2).join(" ")+" C"+points.slice(2).join(" ");
    return <path key={i} d={d} strokeWidth={i===0 || i===count-1 ? .5 : width}
      opacity={.78+.12*Math.cos(t*Math.PI*2)}/>;
  });
}

const crown=filaments(
  [12,52, 12,26,31,14,54,15, 77,16,89,29,88,51],
  [16,52, 17,32,28,31,44,33, 70,35,70,43,68,55],24,.34);
const chin=filaments(
  [88,51, 88,76,69,85,46,85, 23,85,12,74,12,52],
  [68,55, 66,71,54,75,39,73, 21,72,14,67,16,52],16,.3);
const nearWing=filaments([70,67,70,52,89,50,98,40], [70,67,89,66,98,53,98,40],19,.31);
const fringe=filaments([77,66,82,63,90,59,95,55], [77,66,86,67,93,62,95,55],7,.25);
const farWing=filaments([14,62,6,58,3,51,3,41],[14,62,16,51,9,45,3,41],12,.3);

export default function AgentCompanion({paint}) {
  return <g className="studio-agent-mark">
    <g transform="translate(-109.5 -109.5) scale(2.19)" stroke={paint} strokeLinejoin="round">
      <g className="studio-agent-wing is-far">{farWing}</g>
      <path d="M12 52C12 26 31 14 54 15C77 16 89 29 88 51C88 76 69 85 46 85C23 85 12 74 12 52Z"
        strokeWidth=".36" fill="var(--agent-shell)"/>
      {crown}
      {chin}
      <path d="M16 52C17 33 24 32 44 34C63 36 68 39 66 54C64 71 55 73 39 72C21 71 14 67 16 52Z"
        strokeWidth=".58" fill="#101b31"/>
      <path d="M23 40Q37 31 58 40" strokeWidth=".45" opacity=".45"/>
      <g transform="rotate(6 40 53)" fill="#abf7ff" stroke="none">
        <g className="studio-agent-eyes">
          <rect x="26.5" y="46.3" width="5.8" height="14" rx="2.9"/>
          <rect x="46" y="47.3" width="5.8" height="13" rx="2.9"/>
        </g>
      </g>
      <g className="studio-agent-wing is-near">
        <path d="M70 67Q70 54 89 47Q95 44 98 40Q98 63 70 67Z" strokeWidth=".25" fill="var(--agent-shell)"/>
        {nearWing}
        {fringe}
      </g>
    </g>
  </g>;
}
