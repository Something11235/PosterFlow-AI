import {strToU8,zipSync} from 'fflate';
import {checkGame} from './game.js';
import {createArt} from './art.js';
import {projectTitle} from './projects.js';
import {GAME_SAMPLE_RATE,renderGameAudio} from './score.js';
import script from './Main.gd?raw';

const settings=`config_version=5

[application]
config/name="PosterFlow Game"
run/main_scene="res://Main.tscn"
config/features=PackedStringArray("4.3", "GL Compatibility")

[display]
window/size/viewport_width=1200
window/size/viewport_height=780
window/stretch/mode="canvas_items"
window/stretch/aspect="keep"

[physics]
common/physics_ticks_per_second=120

[rendering]
renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`;

const scene=`[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://Main.gd" id="1_game"]

[node name="Game" type="Node2D"]
script = ExtResource("1_game")
`;

async function png(canvas) {
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('贴图导出失败。');
  return [new Uint8Array(await blob.arrayBuffer()),{level:0}];
}

// Bake the browser's synthesized samples into editable, offline PCM16 assets.
function monoWav(samples) {
  const bytes=new Uint8Array(44+samples.length*2);
  const view=new DataView(bytes.buffer);
  bytes.set(strToU8('RIFF'),0);
  view.setUint32(4,bytes.length-8,true);
  bytes.set(strToU8('WAVEfmt '),8);
  view.setUint32(16,16,true);
  view.setUint16(20,1,true);
  view.setUint16(22,1,true);
  view.setUint32(24,GAME_SAMPLE_RATE,true);
  view.setUint32(28,GAME_SAMPLE_RATE*2,true);
  view.setUint16(32,2,true);
  view.setUint16(34,16,true);
  bytes.set(strToU8('data'),36);
  view.setUint32(40,bytes.length-44,true);
  for(let i=0;i<samples.length;i++) {
    view.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);
  }
  return bytes;
}

export async function packGodot(draft) {
  const game=checkGame(draft.project);
  const art=createArt(game);
  const [sky,atlas]=await Promise.all([png(art.sky),png(art.atlas)]);
  const audio={};
  for(const [id,samples] of Object.entries(renderGameAudio(game))) {
    audio['audio/'+id+'.wav']=[monoWav(samples),{level:0}];
  }
  const archive=zipSync({
    ...audio,
    'project.godot':strToU8(settings),
    'Main.tscn':strToU8(scene),
    'Main.gd':strToU8(script),
    'game.json':strToU8(JSON.stringify({...game,title:projectTitle(draft.title)},null,2)),
    'sky.png':sky,
    'atlas.png':atlas,
    '说明.txt':strToU8(`解压后用 Godot 4.3 或以上版本导入 project.godot，按 F5 试玩。
方向键或 WASD 移动，空格跳跃或发球，P 暂停，R 重新开始，M 切换静音。弹球也可用鼠标控制。
在 game.json 中编辑 map（20 列 × 12 行），speed、seconds、lives 分别为速度倍率、时间和生命。
. 是空白，# 是地形，P 是起点，E 是出口，* 是晶石，^ 是尖刺。弹球模式用 1 至 4 放置四种砖块，底部四行留空。
hero 可用 fox、bunny、robot。主题色和背景已绘制到 atlas.png 和 sky.png，可直接替换。
配乐和音效已按导出时的设置生成 WAV。可替换 audio/music.wav（循环配乐）及同目录下的音效，关闭的声音不会打包。
玩法脚本在 Main.gd。导出可执行版本时请选择导出所有资源，并在资源筛选器中包含 game.json。`),
  });
  return new Blob([archive],{type:'application/zip'});
}
