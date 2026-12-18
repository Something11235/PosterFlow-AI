import { object3d as part, checkScene } from './scene.js';

function beacon() {
  return [
    part('sea','#168eae'),
    part('cliff','#82b980',[0,0,-0.32]),
    part('lighthouse','#ed503c',[-0.72,1.48,-0.72],1,18,'望潮灯塔'),
    part('cabin','#e66839',[1.02,1.48,0.24],0.86,12,'守塔人的家'),
    part('dock','#c68553',[0.26,0.22,3.08],0.8,0,'木栈桥'),
    part('sailboat','#f16441',[3.08,0.07,1.9],0.86,6,'归航'),
    ...[[-1.94,0.31,0.94],[-1.59,0.66,0.62],[-1.84,-0.39,0.71],[-1.74,-1.46,1.2],[0.32,-1.69,1.04],
        [1.45,-1.06,1.17],[1.98,-0.76,0.88],[2,0.4,0.62]].map(([x,z,s],i)=>
      part('pine',i%2?'#327462':'#35967a',[x,1.45,z],s,0,'海岸松 '+(i+1))),
    part('boulder','#636b79',[-2.42,0.01,2.1],[0.76,0.57,0.64],56),
    part('boulder','#758490',[-2.91,0.03,1.76],0.47,-24),
    part('boulder','#6f7d86',[3.33,0.05,-1],0.46),
    part('gull','#fffcf1',[1.69,4.26,-0.55],0.86,[0,-15,13]),
    part('gull','#fffcf1',[2.34,3.9,-0.18],0.53,[0,-10,-18]),
    part('gull','#fffcf1',[-2.16,3.71,0.98],0.57,[0,-32,15]),
  ];
}

function explorer() {
  return [
    part('pad','#536589',[0,0,0],0.98,0,'天文站'),
    part('robot','#ff962c',[0,0.36,0],1.3,12,'小小勘探员','gloss'),
    part('planet','#85d5fc',[-1.88,2.96,0.36],0.78,[12,-5,32],'冰环星'),
    part('sphere','#f9bc62',[1.66,2.4,-0.85],0.52,0,'卫星','gloss'),
    ...[[1.84,3.12,-0.9],[-2.24,2.08,0.8],[-1.92,2.19,1.34],[1.64,1.46,0.42]].map(p=>
      part('diamond','#fff192',p,[0.13,0.33,0.13],0,'星光','glow')),
  ];
}

function garden() {
  return [
    part('sea','#508696',[0,0,0],[1,1,1],0,'静水'),
    part('cliff','#9cbb6a',[0,0,-0.32],[1,0.73,1],0,'山庭'),
    part('gate','#dd493b',[0.3,1.08,-0.38],1.13,10),
    part('maple','#ff9dbe',[-1.58,1.04,0.1],1.14,35,'初樱'),
    part('maple','#ffadce',[1.57,1,-1.55],0.86,120,'晚樱'),
    part('lantern','#84859a',[1.45,1.06,0.53],1.05,25),
    part('lantern','#84859a',[-0.87,1.06,0.94],0.72,25),
    part('boulder','#736b77',[-2.82,0.04,1.73],0.8,32),
    part('boulder','#94919c',[2.91,0.02,0.56],0.76),
    ...[0,1,2,3,4].map(i=>part('cylinder','#cdc3ad',[0.25+Math.sin(i*3)*0.25,0.06,1.74+i*0.57],[0.67,0.17,0.47],i*11,'汀步')),
  ];
}

function orbital() {
  return [
    part('rocket','#e7563d',[0,0,0],1.2,[14,22,-22],'逐星号','gloss'),
    part('cloud','#bccedf',[-0.72,0.08,0.1],1.2),
    part('cloud','#e6e9fb',[0.12,0.04,0.52],0.74),
    part('cloud','#bacbef',[-1.46,-0.56,0.3],0.84),
    part('planet','#fbb452',[-1.9,3.45,0.1],1,[-8,-22,32],'环形星球'),
    part('sphere','#8ae6ff',[2.27,1.2,-0.84],0.65,0,'小蓝星'),
    ...[[-1.2,2.5,0.41],[1.6,2.5,-0.8],[-1.5,1,0.23],[1.52,0.32,0.2],[2.3,3.94,-0.18]].map(p=>
      part('diamond','#ffe383',p,[0.16,0.42,0.16],0,'星光','glow')),
  ];
}

export const SCENES = [
  {key:'beacon',title:'潮汐灯塔',world:'harbor',make:beacon},
  {key:'explorer',title:'星球勘探员',world:'studio',make:explorer},
  {key:'garden',title:'樱色山庭',world:'twilight',make:garden},
  {key:'orbital',title:'逐星计划',world:'midnight',make:orbital},
];
export function sampleScene(key) {
  const scene=SCENES.find(s=>s.key===key) || SCENES[0];
  return checkScene({version:1,world:scene.world,light:1,objects:scene.make()});
}
