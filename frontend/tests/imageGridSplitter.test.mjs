import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { evenStops, exportSlices, gridSlices, moveStop, splitName } from '../src/lib/imageGridSplitter.js';

test('3×3 slices partition uneven source pixels in reading order with no gaps or duplication', () => {
  const xs = evenStops(10), ys = evenStops(8);
  assert.deepEqual(xs, [0,3,7,10]);
  assert.deepEqual(ys, [0,3,5,8]);
  const cells = gridSlices(moveStop(xs, 1, 5), moveStop(ys, 2, 7), '照片');
  assert.deepEqual(cells.map(({x,y}) => [x,y]), [[0,0],[5,0],[7,0],[0,3],[5,3],[7,3],[0,7],[5,7],[7,7]]);
  assert.deepEqual(cells.map(c => c.filename), Array.from({length:9},(_,i) => '照片-0'+(i+1)+'.png'));
  const seen = new Uint8Array(80);
  for (const {x,y,width,height} of cells) {
    for (let row=y; row<y+height; row++) for (let col=x; col<x+width; col++) seen[row*10+col]++;
  }
  assert.ok(seen.every(n => n === 1));
});

test('divider movement rounds pixels and cannot cross a neighbor or replace the edge', () => {
  const initial = evenStops(16,4);
  assert.deepEqual(moveStop(initial, 2, 3), [0,4,5,12,16]);
  assert.deepEqual(moveStop(initial, 2, 17), [0,4,11,12,16]);
  assert.deepEqual(moveStop(initial, 1, 5.9), [0,6,8,12,16]);
  assert.equal(moveStop(initial, 4, 3), initial);
  assert.equal(moveStop(initial, 0, 3), initial);
  assert.deepEqual(initial, [0,4,8,12,16]);
  assert.deepEqual(evenStops(1), [0,1]);
  assert.throws(() => evenStops(3,4));
  assert.throws(() => evenStops(9000,9));
  assert.equal(gridSlices(evenStops(100,8),evenStops(100,8),'tile').at(-1).filename,'tile-64.png');
});

test('ZIP and download names cannot create directories or use dot paths', () => {
  assert.equal(splitName('../data/照片.png'), '照片');
  assert.equal(splitName('C:\\Pictures\\a:b?.jpeg'), 'a-b-');
  assert.equal(splitName('..'), '图片');
  assert.equal(splitName('测试.2.webp'), '测试.2');
});

test('batch files and archive contain the same full-resolution PNG crops, cancel interrupts a batch', async t => {
  const image = {}, calls = [];
  const create = () => {
    const context = { drawImage(...args) { calls.push(args); } };
    return { getContext:() => context, toBlob(fn,mime) {
      assert.equal(mime,'image/png');
      fn(new Blob([String(calls.length)],{type:mime}));
    }};
  };
  t.after(() => {delete globalThis.document;});
  globalThis.document = {createElement:create};
  const cells = gridSlices(evenStops(101,2),evenStops(90,1),'样图');
  const controller = new AbortController();
  const options = {signal:controller.signal, onProgress:() => {}};
  const files = await exportSlices(image,cells,options);
  assert.deepEqual(calls, [[image,0,0,51,90,0,0,51,90],[image,51,0,50,90,0,0,50,90]]);
  assert.ok(files.every(file => file.type==='image/png'));
  calls.length=0;
  const archive = await exportSlices(image,cells,{...options, archive:true});
  const entries = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  assert.deepEqual(Object.keys(entries),files.map(file => file.name));
  for (const file of files) assert.deepEqual(entries[file.name],new Uint8Array(await file.arrayBuffer()));
  calls.length = 0;
  await assert.rejects(exportSlices(image,cells,{...options,onProgress:() => controller.abort()}), {name:'AbortError'});
  assert.ok(calls.length <= 1);
  await assert.rejects(exportSlices(image,cells,options), {name:'AbortError'});
});
