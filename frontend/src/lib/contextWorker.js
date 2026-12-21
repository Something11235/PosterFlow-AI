import {measure} from "./contextCodec.js";

self.onmessage = async ({data}) => {
  try {
    self.postMessage({id:data.id, result:await measure(data)});
  } catch {
    self.postMessage({id:data.id, error:true});
  }
};
