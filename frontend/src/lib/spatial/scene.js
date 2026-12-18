// Portable scene v1. Only bounded numeric data and built-in assets travel
// between the generator, the local editor and a public remix. No scripts.
export const WORLDS = {
  harbor: ['深海', '#162945', '#304e73', '#ffe0af', '#aedaff'],
  mist: ['雾蓝', '#627e9e', '#b6d6e3', '#fff0d8', '#d8fbff'],
  twilight: ['暮光', '#372b58', '#af7885', '#ffc98e', '#fbadce'],
  moss: ['松柏', '#102e32', '#438280', '#ffe7c8', '#8fffdd'],
  midnight: ['夜幕', '#0a1024', '#2b3768', '#c0d0ff', '#71ccff'],
  studio: ['银灰', '#404755', '#89939d', '#fffaef', '#f4feff'],
};

export const MATERIALS = { matte:'哑光', gloss:'陶瓷', metal:'金属', glass:'玻璃', glow:'自发光' };
export const MOTIONS = {still:'静止', spin:'旋转', bob:'漂浮', swing:'摇摆'};
export const SHAPES = {
  box:'立方体', round:'圆角方块', sphere:'球体', cylinder:'圆柱', cone:'圆锥', torus:'圆环',
  capsule:'胶囊', crystal:'水晶', diamond:'八面体', pyramid:'四棱锥', tube:'曲线管', lathe:'旋转体', extrude:'拉伸面',
  sea:'海面', cliff:'岩岛', lighthouse:'灯塔', cabin:'木屋', sailboat:'帆船', pine:'松树', boulder:'山石',
  dock:'栈桥', gull:'海鸥', windmill:'风车', cloud:'云朵', maple:'花树', gate:'鸟居', lantern:'石灯笼',
  robot:'探险机器人', pad:'发射台', planet:'行星', rocket:'飞船',
};
export const SCULPT = {
  tube: [[-0.6,0,0],[-0.3,0.5,0],[0.3,-0.5,0],[0.6,0,0]],
  lathe: [[0,-0.5],[0.25,-0.5],[0.44,-0.18],[0.38,0.15],[0.14,0.38],[0.2,0.5]],
  extrude: [[-0.5,-0.3],[0,-0.5],[0.5,-0.3],[0.5,0.2],[0,0.5],[-0.5,0.2]],
};
const COST = {sea:9,cliff:12,lighthouse:12,cabin:6,sailboat:3,pine:2,dock:4,windmill:7,maple:5,gate:4,lantern:3,robot:12,pad:5,planet:4,rocket:8,tube:3,lathe:4,extrude:2};
export const MAX_PARTS = 120;
export const MAX_COMPLEXITY = 260;
export const complexity = objects => objects.reduce((n, o) => n + (COST[o.kind] || 1), 0);
export const xyz = (x, y, z) => [x, y, z].map(v => Math.round(v*1000)/1000);
export const object3d = (kind, color = '#7fc5f5', position = [0,0,0], scale = 1, angle = 0, name = SHAPES[kind], material = 'matte') =>
  ({kind, name, color, position, rotation: Array.isArray(angle) ? angle : [0,angle,0],
    scale: Array.isArray(scale) ? scale : [scale,scale,scale], material,
    ...(Object.hasOwn(SCULPT,kind) ? {points: SCULPT[kind].map(p=>p.slice())} : {})});

export const validName = (s, limit=36) => typeof s === 'string' && !!s.trim() && s.length <= limit &&
  ![...s].some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127) &&
  !/[<>]|https?:|data:|blob:|file:|base64,|\bsk-[a-z\d_-]{12,}/i.test(s);
export const bounded = (v,lo,hi) => typeof v==='number' && v>=lo && v<=hi;
const vector = (v,lo,hi,n=3) => Array.isArray(v) && v.length===n && v.every(x=>bounded(x,lo,hi));
export const plain = (v, keys) => v != null && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>keys.includes(k));
const partFields = ['kind','name','color','position','scale','rotation','material','hidden','points','motion'];
export function validPart(o) {
  if (!plain(o,partFields) || ('motion' in o && (typeof o.motion !== 'string' || !Object.hasOwn(MOTIONS,o.motion))) || !Object.hasOwn(SHAPES,o.kind) || typeof o.kind !== 'string' ||
      !Object.hasOwn(MATERIALS,o.material) || typeof o.material !== 'string' || !validName(o.name) ||
      typeof o.color !== 'string' || !/^#[\da-f]{6}$/i.test(o.color) ||
      !vector(o.position,-100,100) || !vector(o.scale,0.01,40) || !vector(o.rotation,-360,360) ||
      ('hidden' in o && typeof o.hidden !== 'boolean')) return false;
  if (!Object.hasOwn(SCULPT,o.kind)) return !('points' in o);
  const tube = o.kind==='tube';
  return Array.isArray(o.points) && o.points.length >= (tube?2:3) && o.points.length <= 32 &&
    o.points.every(p=>vector(p,-10,10,tube?3:2) && (o.kind!=='lathe' || p[0]>=0)) &&
    o.points.some(p=>p.some((x,i)=>x!==o.points[0][i])) &&
    (o.kind!=='lathe' || o.points.some(p=>p[0]>0)) &&
    (o.kind!=='extrude' || o.points.some(([x,y],i,list)=>{
      if (!i) return false;
      const [x0,y0]=list[0], [a,b]=list[i-1];
      return Math.abs((a-x0)*(y-y0)-(b-y0)*(x-x0))>1e-8;
    }));
}
export function checkScene(scene, allowEmpty=false) {
  if (!plain(scene,['version','world','light','objects']) || scene.version!==1 ||
      typeof scene.world !== 'string' || !Object.hasOwn(WORLDS,scene.world) || !bounded(scene.light,0.25,2) ||
      !Array.isArray(scene.objects) || scene.objects.length>MAX_PARTS || !scene.objects.every(validPart))
    throw new Error('无法读取场景，请选择有效的 PosterFlow 3D 工程。');
  if (!allowEmpty && !scene.objects.some(o=>!o.hidden)) throw new Error('请至少保留一个可见部件。');
  if (complexity(scene.objects)>MAX_COMPLEXITY) throw new Error('当前场景较复杂，请先减少部分装饰或模型。');
  return scene;
}
