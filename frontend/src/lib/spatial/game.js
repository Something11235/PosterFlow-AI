export const gameModes = {platform:'平台跳跃', maze:'迷宫寻宝', breaker:'弹球消砖'};
export const heroes = {fox:'小狐狸', robot:'机器人', bunny:'白兔'};
export const themes = {aurora:'极光蓝夜', ember:'落日余晖', lilac:'暮紫星港', lagoon:'薄荷海湾'};
export const defaultMap = {
  platform: [
    '....................',
    '....................',
    '....................',
    '.................*..',
    '........*.......###.',
    '.......###..........',
    '...*.........*......',
    '..###.......###...E.',
    '.......*.........###',
    '......###...........',
    '.P........^....*....',
    '####################',
  ],
  maze: [
    '####################',
    '#P...#....*...#....#',
    '#.##.#.######.#.##.#',
    '#..#...#......#..#.#',
    '##.#####.####.##.#.#',
    '#..#...#.#^.#....#.#',
    '#.##.#...#*.####.#.#',
    '#....#####....#..#.#',
    '#.##.##....##.#.##.#',
    '#.*#....##.##.#..#.#',
    '#..######...^.#..#E#',
    '####################',
  ],
  breaker: [
    '....................',
    '....11........11....',
    '...1221......1221...',
    '..1222311111132221..',
    '..1222333333332221..',
    '..1233413333143321..',
    '...12333344333321...',
    '.....1233333321.....',
    '....................',
    '....................',
    '....................',
    '....................',
  ],
};

const emptyRow='.'.repeat(20);

export function gameProject(mode='platform',{blank=false}={}) {
  return {version:1,mode,theme:'aurora',hero:'fox',accent:'#ffc161',speed:1,seconds:mode==='breaker'?240:120,
    lives:mode==='breaker'?5:3,map:blank?Array(12).fill(emptyRow):[...defaultMap[mode]]};
}

export function gameIdeaProject({mode,audio}) {
  const game=gameProject(mode);
  if(mode==='platform'){
    return {...game,hero:'bunny',theme:'lagoon',audio};
  }
  if(mode==='maze'){
    return {...game,hero:'robot',seconds:100,audio};
  }
  return {...game,theme:'lilac',speed:.9,seconds:180,audio};
}

export function isBlankGame(game) {
  return game.map.every(row=>row===emptyRow);
}

export const musicStyles={arcade:'像素街机',dream:'梦幻空灵',adventure:'轻快冒险',pulse:'电子律动',off:'关闭音乐'};
export const effectStyles={retro:'复古街机',soft:'轻柔清脆',off:'关闭音效'};
const fields=['version','mode','theme','hero','accent','speed','seconds','lives','map','audio'];
const option=(v,catalog)=>typeof v==='string' && Object.hasOwn(catalog,v);
function validAudio(audio) {
  return audio && typeof audio==='object' && !Array.isArray(audio) &&
    Object.keys(audio).every(k=>['style','bpm','effects','melody'].includes(k)) &&
    option(audio.style,musicStyles) && option(audio.effects,effectStyles) &&
    Number.isInteger(audio.bpm) && audio.bpm>=60 && audio.bpm<=180 &&
    (!('melody' in audio) || (Array.isArray(audio.melody) && [16,32].includes(audio.melody.length) &&
      audio.melody.every(n=>Number.isInteger(n) && (n===0 || (n>=48 && n<=84)))));
}

export function checkGame(game, editing=false) {
  if (!game || game.version!==1 || Object.keys(game).some(k=>!fields.includes(k)) ||
      ('audio' in game && !validAudio(game.audio)) ||
      !option(game.mode,gameModes) || !option(game.theme,themes) || !option(game.hero,heroes) ||
      typeof game.accent!=='string' || !/^#[a-f\d]{6}$/i.test(game.accent) ||
      typeof game.speed!=='number' || !(game.speed>=0.6 && game.speed<=1.6) ||
      !Number.isInteger(game.seconds) || game.seconds<30 || game.seconds>300 ||
      !Number.isInteger(game.lives) || game.lives<1 || game.lives>9 ||
      !Array.isArray(game.map) || game.map.length!==12 ||
      !game.map.every(row=>typeof row==='string' && (game.mode==='breaker' ? /^[.1-4]{20}$/ : /^[.#*PE^]{20}$/).test(row)))
    throw new Error('无法读取关卡，请选择有效的 PosterFlow 游戏工程。');
  const grid=game.map.join('');
  if (game.mode==='breaker' && /[^.]/.test(grid.slice(160))) throw new Error('请给球拍留出底部四行。');
  if (editing) return game;
  if (game.mode==='breaker') {
    if (!/[1-4]/.test(grid)) throw new Error('请在关卡中放置砖块。');
    return game;
  }
  if (grid.split('P').length!==2 || grid.split('E').length!==2) throw new Error('请设置一个起点和一个出口。');
  const start=grid.indexOf('P');
  if (game.mode==='platform') {
    const below=game.map.slice(Math.floor(start/20)+1).map(row=>row[start%20]).join('');
    if (!below.split('^')[0].includes('#')) throw new Error('请在起点下方放置平台。');
  } else {
    const seen=new Set([start]);
    for(const i of seen) {
      for (const n of [i-1,i+1,i-20,i+20]) {
        if(n>=0 && n<240 && Math.abs(n%20-i%20)<=1 && !'#^'.includes(grid[n])) seen.add(n);
      }
    }
    if ([...grid].some((c,i)=>'E*'.includes(c) && !seen.has(i))) throw new Error('有晶石或出口被挡住了，请留出通道。');
  }
  return game;
}

// A drag is committed as one operation so undo puts the whole stroke back.
export function paintCells(game,brush,from,to) {
  if(!Number.isInteger(from) || !Number.isInteger(to) || from<0 || from>=240 || to<0 || to>=240 ||
    typeof brush!=='string' || brush.length!==1 || !(game.mode==='breaker'?'.1234':'.#PE^*').includes(brush))return game;
  const grid=game.map.join('').split('');
  const unique=brush==='P'||brush==='E';
  const x=from%20,y=Math.floor(from/20),dx=to%20-x,dy=Math.floor(to/20)-y;
  const n=Math.max(1,Math.abs(dx),Math.abs(dy));
  for(let i=unique?n:0;i<=n;i++){
    const pos=Math.round(x+dx*i/n)+Math.round(y+dy*i/n)*20;
    if(game.mode==='breaker' && pos>=160)continue;
    if(brush!=='.' && 'PE'.includes(grid[pos]))continue;
    if(unique && grid.includes(brush))grid[grid.indexOf(brush)]='.';
    grid[pos]=brush;
  }
  const next=grid.join('');
  if(next===game.map.join(''))return game;
  return {...game,map:next.match(/.{20}/g)};
}
