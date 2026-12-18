import {
  BoxGeometry, CapsuleGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry,
  DodecahedronGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, LatheGeometry,
  Mesh, MeshStandardMaterial, OctahedronGeometry, Quaternion, Shape, SphereGeometry,
  TorusGeometry, TubeGeometry, Vector2, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PI = Math.PI;
export const TAU = 2*PI;
const unitY = new Vector3(0,1,0);
const style = {
  matte:{roughness:0.81}, gloss:{roughness:0.26}, metal:{metalness:0.82,roughness:0.28},
  glass:{roughness:0.14,transparent:true,opacity:0.56,depthWrite:false},
  glow:{roughness:0.4,emissiveIntensity:0.7},
};

export function seed(n) {
  return () => {n = (Math.imul(1664525,n) + 1013904223)>>>0; return n/4294967296;};
}

function polygon(points, depth, bevel) {
  const path = new Shape(points.map(p => new Vector2(...p)));
  return new ExtrudeGeometry(path,{depth,bevelEnabled:!!bevel,bevelThickness:bevel,bevelSize:bevel,bevelSegments:2}).translate(0,0,-depth/2);
}

// Bake local transforms and colors into geometry. A diorama is hundreds of
// little pieces but costs only one draw per finish per editable object.
export function buildPart(item, prefabs) {
  const group = new Group();
  const batches = new Map();
  function put(geo, color, pos=[0,0,0], rot, material, size) {
    if (size) geo.scale(...size);
    if (rot?.isQuaternion) geo.applyQuaternion(rot);
    else if (rot) {
      if (rot[2]) geo.rotateZ(rot[2]);
      if (rot[1]) geo.rotateY(rot[1]);
      if (rot[0]) geo.rotateX(rot[0]);
    }
    geo.translate(...pos);
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.deleteAttribute('uv');
    const c = new Color(color);
    const f = material || item.material;
    const k = f==='glow' ? f+color : f;
    const attrs = new Float32Array(g.attributes.position.count*3);
    for (let i=0;i<attrs.length;i+=3) c.toArray(attrs,i);
    g.setAttribute('color',new Float32BufferAttribute(attrs,3));
    if (!batches.has(k)) batches.set(k,{list:[],f,c});
    batches.get(k).list.push(g);
  }
  function box(c,p,s,r,bevel=0,m) {
    put(bevel ? new RoundedBoxGeometry(...s,2,bevel) : new BoxGeometry(...s),c,p,r,m);
  }
  function cyl(c,p,top,bottom,h,n=24,r,m) {
    put(new CylinderGeometry(top,bottom,h,n),c,p,r,m);
  }
  function orb(c,p,s,r,m,faceted=false) {
    put(faceted ? new DodecahedronGeometry(0.5,0) : new SphereGeometry(0.5,20,14),c,p,r,m,
      Array.isArray(s) ? s : [s,s,s]);
  }
  function ring(c,p,radius,width,r=[PI/2,0,0],m,arc=TAU) {
    put(new TorusGeometry(radius,width,7,42,arc),c,p,r,m);
  }
  function line(c,a,b,radius,m,n=8) {
    const v = new Vector3(...b).sub(new Vector3(...a));
    cyl(c,a.map((x,i)=>(x+b[i])/2),radius,radius,v.length(),n,
      new Quaternion().setFromUnitVectors(unitY,v.normalize()),m);
  }
  function plate(c,points,depth,pos,rot,m,bevel=0) {
    put(polygon(points,depth,bevel),c,pos,rot,m);
  }
  const {kind, color, points} = item;
  if (Object.hasOwn(prefabs,kind)) prefabs[kind]({put,box,cyl,orb,ring,line,plate,c:color});
  else {
    const make = {
      box:()=>new BoxGeometry(),round:()=>new RoundedBoxGeometry(1,1,1,3,0.15),
      cylinder:()=>new CylinderGeometry(0.5,0.5,1,40),cone:()=>new ConeGeometry(0.5,1,36),
      sphere:()=>new SphereGeometry(0.5,36,24),capsule:()=>new CapsuleGeometry(0.3,0.4,8,24),
      torus:()=>new TorusGeometry(0.395,0.105,14,48),diamond:()=>new OctahedronGeometry(0.5),
      crystal:()=>new DodecahedronGeometry(0.5),pyramid:()=>new ConeGeometry(0.65,1,4).rotateY(PI/4),
      lathe:()=>new LatheGeometry(points.map(p=>new Vector2(...p)),36),
      tube:()=>new TubeGeometry(new CatmullRomCurve3(points.map(p=>new Vector3(...p))),Math.max(24,points.length*4),0.08,10),
      extrude:()=>polygon(points,1,0),
    };
    put(make[kind](),color);
  }
  for (const {list,f,c} of batches.values()) {
    const geo = list.length===1 ? list[0] : mergeGeometries(list);
    if (list.length>1) for (const g of list) g.dispose();
    if (!geo || !geo.attributes.position.count) throw new Error('部件缺少有效的几何数据。');
    const mat = new MeshStandardMaterial({...style[f],vertexColors:true,emissive:f==='glow'?c:0});
    const mesh = new Mesh(geo,mat);
    mesh.name = kind;
    mesh.castShadow = f!=='glass' && kind!=='sea';
    mesh.receiveShadow = f!=='glow';
    group.add(mesh);
  }
  return group;
}

export function disposeMeshes(group) {
  group.traverse(node => {
    node.geometry?.dispose();
    if (Array.isArray(node.material)) node.material.forEach(m=>m.dispose());
    else node.material?.dispose();
  });
}

export function pose(group, o) {
  group.name=o.name;
  group.position.fromArray(o.position);
  group.rotation.set(...o.rotation.map(x=>x*PI/180));
  group.scale.fromArray(o.scale);
  group.visible=!o.hidden;
}
