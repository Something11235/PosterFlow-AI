import React, {useId} from 'react';
import {communityCoverScene} from '../../lib/community.js';

const skies = {
  mist: ['#123e53', '#286974', '#a3dcc3'],
  orbit: ['#302959', '#634d80', '#f5af98'],
  summit: ['#132c59', '#375d98', '#d3e9ff'],
  city: ['#362657', '#703d72', '#ffa48c'],
  coast: ['#13395d', '#25628c', '#97e4e6'],
  desert: ['#542842', '#a45154', '#ffcb83'],
};

const stars = <path fill="#fff8e4" opacity=".8" d="M336 39l1 5 5 1-5 1-1 5-1-5-5-1 5-1ZM85 217l1 3 3 1-3 1-1 3-1-3-3-1 3-1ZM23 90h2v2h-2ZM230 46h2v2h-2ZM361 135h2v2h-2ZM164 239h2v2h-2ZM133 64h2v2h-2ZM47 178h2v2h-2ZM382 222h2v2h-2ZM205 12h2v2h-2ZM302 98h2v2h-2ZM71 273h2v2h-2Z"/>;

const scenes = {
  mist: <>
    <circle cx="307" cy="282" r="42" fill="#fff2bf"/>
    <path fill="#fffdec" opacity=".52" d="M0 265q65-6 205 0ZM0 270q42-3 126 0ZM260 279q90-5 140-3v3Z"/>
    <path fill="#75b4aa" d="M0 284l63 20 37-7 38-18 30 5 40-18 36-4 32 12 15-3 68 28 41 8v93H0Z"/>
    <path fill="#3f8e90" d="M0 337l92-23 37 2 54-28 25 7 44 22 64-20 47 18 37-12v97H0Z"/>
    <path fill="#245f71" d="M0 332l39-10 15 5 20-7 81 30 57-9 77-25 18 4 49-18 44-4v102H0Z"/>
    <path fill="#164359" d="M0 338l42 8 56-6 22 7 45-2 79 27 64-5 56-22 36-3v58H0Z"/>
    {[[72,263,.75],[104,241,1],[142,257,.55],[174,233,.42]].map(([x,y,k]) =>
      <path key={x} fill="#effffb" transform={`translate(${x} ${y}) scale(${k}) rotate(-8)`} d="M-9 0Q-2-1 0 4Q4 0 11-2Q3 2 0 7Q-5 1-9 0Z"/>)}
  </>,
  orbit: <>
    {stars}
    <circle cx="284" cy="286" r="68" fill="#ffe3b4"/>
    <g stroke="#fff3ca" strokeWidth=".8" opacity=".72" fill="none" transform="rotate(-26 284 286)">
      {[0,1,2].map(i => <ellipse key={i} cx="284" cy="286" rx={100+i*27} ry={38+i*12}/>)}
    </g>
    <path fill="#c68491" d="M0 284Q109 333 216 277T400 260V400H0Z"/>
    <path fill="#8d6288" d="M0 310Q110 248 218 312T400 328V400H0Z"/>
    <path fill="#5e4777" d="M0 327Q69 379 204 334T400 311V400H0Z"/>
    <path fill="#342e5d" d="M0 365Q139 306 253 365T400 369V400H0Z"/>
  </>,
  summit: <>
    {stars}
    <path fill="#fff5db" d="M338 168a32 32 0 1 1-42-42 37 37 0 0 0 42 42"/>
    <path fill="#87add8" d="M0 283l72-38 81 63 84-48 64 29 99-56v167H0Z"/>
    <path fill="#456da5" d="M0 332l91-48 30 10 76-73 26 28 14 3 83 80 80-17v85H0Z"/>
    <path fill="#e4f4ff" d="M142 274l55-53 26 28 14 3 37 36-52-23 4 13-31-36-17 31 1-14Z"/>
    <path fill="#274674" d="M0 296l150 53 130-43 40 7 80-41v128H0Z"/>
    <path fill="#152e54" d="M0 320l255 59 145-51v72H0Z"/>
  </>,
  coast: <>
    <circle cx="98" cy="282" r="42" fill="#fff5ca"/>
    <path fill="#389dad" d="M0 291h400v109H0Z"/>
    <path fill="#fff3bf" d="M36 295h130l-44 3H66ZM54 302h80l-65 3ZM61 310h74l-42 4ZM88 319h32l-17 3Z"/>
    <path fill="#23597a" d="M0 332Q98 303 222 344T400 321v79H0Z"/>
    <path fill="#fff" d="M285 219v90h-64Z"/>
    <path fill="#d9f4ee" d="M291 246v63h40Z"/>
    <path fill="#16324e" d="M212 315h130l-27 19h-80Z"/>
    <path fill="#123758" d="M0 341Q122 388 254 345T400 340V400H0Z"/>
    <path fill="none" stroke="#8ed5e7" d="M0 352Q106 387 241 360T400 351M95 382q58 6 133-6"/>
  </>,
  city: <>
    {stars}
    <circle cx="285" cy="272" r="56" fill="#ffd198"/>
    <path fill="#a95979" d="M0 295h75v-31h31v18h50v19h56v-50h26v45h32v-22h12v15h118v111H0Z"/>
    <path fill="#663d6b" d="M0 248h37v56h49v-18h48v44h106v-20h59v-64h10v-20h9v-36h3v36h10v20h11v40h58v114H0Z"/>
    <path fill="#322850" d="M0 310h49v-40h34v46h71v36h107v-24h81v-66h34v53h24v85H0Z"/>
    <path stroke="#ffcf99" strokeDasharray="4 5" strokeWidth="6" d="M54 282h23M54 294h15M308 257h27M310 266h9M350 277h22M350 287h12M95 328h38M280 340h49M15 353h28"/>
  </>,
  desert: <>
    <circle cx="272" cy="268" r="66" fill="#ffe499"/>
    <path fill="#e28a59" d="M0 270Q70 257 201 302Q320 345 400 243V400H0Z"/>
    <path fill="#b54e45" d="M0 312Q91 358 219 301T400 275V400H0Z"/>
    <path fill="#f19660" d="M77 331Q151 332 219 301Q168 338 222 351Z"/>
    <path fill="#793749" d="M0 351Q82 311 220 345T400 312V400H0Z"/>
    <path fill="#462841" d="M0 342Q148 413 301 358T400 350V400H0Z"/>
  </>,
};

export function CommunityArtwork({id}) {
  const scene = communityCoverScene(id);
  const gradient = useId();
  const [top, middle, horizon] = skies[scene];
  return <svg className="community-cover-art" data-scene={scene} aria-hidden="true" viewBox="0 0 400 400" preserveAspectRatio="xMidYMax slice">
    <defs>
      <linearGradient id={gradient} x1=".3" y1="0" x2=".45" y2="1">
        <stop stopColor={top}/><stop offset=".46" stopColor={middle}/><stop offset=".8" stopColor={horizon}/>
      </linearGradient>
    </defs>
    <rect width="400" height="400" fill={`url(#${gradient})`}/>
    {scenes[scene]}
  </svg>;
}
