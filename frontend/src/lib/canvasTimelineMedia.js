import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input } from "mediabunny";
import { getCanvasAsset } from "./creationCanvasProject.js";

// Serialize analysis so a long project never opens dozens of video decoders at once.
let queue = Promise.resolve();
export function drawLocalMedia(canvas, {owner, projectId, assetId, startMs, endMs, audio}, signal) {
  const draw = async () => {
    signal.throwIfAborted();
    const blob = await getCanvasAsset(owner, projectId, assetId);
    if (!blob || signal.aborted) return false;
    const input = new Input({source:new BlobSource(blob), formats:ALL_FORMATS});
    try {
      const track = audio ? await input.getPrimaryAudioTrack() : await input.getPrimaryVideoTrack();
      if (!track || !await track.canDecode()) return false;
      const origin = await track.getFirstTimestamp();
      signal.throwIfAborted();
      const context = canvas.getContext("2d");
      if (!audio) {
        const sink = new CanvasSink(track, {width:canvas.width, height:canvas.height, fit:"cover"});
        const frame = await sink.getCanvas(origin + (startMs + Math.min(250, (endMs-startMs)/2))/1000);
        if (!frame || signal.aborted) return false;
        context.drawImage(frame.canvas, 0, 0);
        return true;
      }

      const peaks = new Float32Array(canvas.width / 3);
      const duration = (endMs-startMs)/1000;
      const start = origin + startMs/1000;
      for await (const {buffer,timestamp} of new AudioBufferSink(track).buffers(start,start+duration)) {
        signal.throwIfAborted();
        for (let channel=0; channel<buffer.numberOfChannels; channel++) {
          const samples = buffer.getChannelData(channel);
          for (let i=0; i<samples.length; i++) {
            const bin = Math.floor((timestamp-start+i/buffer.sampleRate)*peaks.length/duration);
            if (bin>=0 && bin<peaks.length) peaks[bin] = Math.max(peaks[bin],Math.abs(samples[i]));
          }
        }
      }
      signal.throwIfAborted();
      const scale = (canvas.height-4)/Math.max(0.02,...peaks);
      context.fillStyle = getComputedStyle(canvas).color;
      peaks.forEach((peak,i)=>{
        const height = Math.max(2,peak*scale);
        context.fillRect(i*3,(canvas.height-height)/2,2,height);
      });
      return true;
    } finally {
      input.dispose();
    }
  };
  queue = queue.then(draw).catch(()=>false);
  return queue;
}
