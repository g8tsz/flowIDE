// Speech to text, off the main thread. Whisper runs here in WebAssembly, entirely on this PC.
// The engine and the model are both loaded from the app itself (app://nexus/), never from the internet.
import { pipeline, env } from '../node_modules/@huggingface/transformers/dist/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = 'app://nexus/models/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = 'app://nexus/node_modules/@huggingface/transformers/dist/';

let asr = null, loaded = '', loading = null;
async function load(model) {
  if (asr && loaded === model) return asr;
  if (!loading || loaded !== model) {
    loaded = model;
    loading = pipeline('automatic-speech-recognition', model, { dtype: 'q8', device: 'wasm' }).then((p) => { asr = p; return p; });
  }
  return loading;
}

self.onmessage = async (e) => {
  const { id, type, model, audio } = e.data;
  try {
    const run = await load(model);
    if (type === 'load') return self.postMessage({ id, ok: true });
    const t0 = performance.now();
    const out = await run(audio, { chunk_length_s: 30, stride_length_s: 5 });
    self.postMessage({ id, text: out.text || '', ms: Math.round(performance.now() - t0), threads: env.backends.onnx.wasm.numThreads });
  } catch (err) {
    asr = null; loading = null;
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
