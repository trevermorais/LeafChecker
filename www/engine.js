/* LeafCheck on-device engine: runs the plant model inside the phone (no server, no internet).
 *
 * Files it looks for (all bundled in the app):
 *   /model/plant.onnx    image classifier
 *   /model/labels.json   class names, same order as the model outputs
 *   /model/config.json   optional: { "size":224, "mean":[..], "std":[..], "softmax":true }
 *   /data/conditions.json  advice text
 * If plant.onnx / labels.json are missing, results are clearly marked as DEMO samples.
 */
(() => {
  'use strict';
  const DEFAULT_CFG = { size: 224, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225], softmax: true, minConfidence: 0.6 };

  const DEMO_SAMPLES = [
    [{ label: 'Tomato___Early_blight', score: 0.91 }, { label: 'Tomato___Septoria_leaf_spot', score: 0.05 }, { label: 'Tomato___Target_Spot', score: 0.02 }],
    [{ label: 'Apple___healthy', score: 0.96 }, { label: 'Apple___Apple_scab', score: 0.02 }, { label: 'Cherry_(including_sour)___healthy', score: 0.01 }],
    [{ label: 'Potato___Late_blight', score: 0.88 }, { label: 'Potato___Early_blight', score: 0.08 }, { label: 'Tomato___Late_blight', score: 0.03 }],
    [{ label: 'Tomato___Leaf_Mold', score: 0.41 }, { label: 'Tomato___Septoria_leaf_spot', score: 0.33 }, { label: 'Tomato___Early_blight', score: 0.15 }],
  ];

  const getJSON = async url => { try { const r = await fetch(url); if (!r.ok) return null; return await r.json(); } catch (_) { return null; } };
  const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });

  let ready = null;
  function init() {
    if (ready) return ready;
    ready = (async () => {
      const [labels, cfgFile, conditions] = await Promise.all([getJSON('/model/labels.json'), getJSON('/model/config.json'), getJSON('/data/conditions.json')]);
      if (!conditions) throw new Error('App data is missing (data/conditions.json).');
      const cfg = { ...DEFAULT_CFG, ...(cfgFile || {}) };
      let session = null;
      if (Array.isArray(labels) && labels.length) {
        let buf = null;
        try { const r = await fetch('/model/plant.onnx'); if (r.ok) buf = await r.arrayBuffer(); } catch (_) {}
        if (buf && buf.byteLength > 0 && new Uint8Array(buf)[0] !== 0x3c) {   // 0x3c = '<' means an HTML error page, not a model
          await loadScript('/ort/ort.wasm.min.js');
          ort.env.wasm.wasmPaths = '/ort/';
          ort.env.wasm.numThreads = 1;
          session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
        }
      }
      return { labels, cfg, conditions, session };
    })().catch(e => { ready = null; throw e; });
    return ready;
  }

  const softmax = arr => {
    let max = -Infinity; for (const v of arr) if (v > max) max = v;
    const ex = Array.from(arr, v => Math.exp(v - max)); const t = ex.reduce((a, b) => a + b, 0);
    return ex.map(v => v / t);
  };

  async function predict(blob, { labels, cfg, session }) {
    const S = cfg.size;
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const cv = document.createElement('canvas'); cv.width = cv.height = S;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const k = Math.max(S / bmp.width, S / bmp.height);            // "cover": scale then centre-crop
    const w = bmp.width * k, h = bmp.height * k;
    ctx.drawImage(bmp, (S - w) / 2, (S - h) / 2, w, h);
    if (bmp.close) bmp.close();
    const px = ctx.getImageData(0, 0, S, S).data, plane = S * S;
    const input = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) input[c * plane + i] = (px[i * 4 + c] / 255 - cfg.mean[c]) / cfg.std[c];
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, S, S]) });
    const raw = out[session.outputNames[0]].data;
    if (raw.length !== labels.length) throw new Error(`labels.json has ${labels.length} classes but the model outputs ${raw.length}.`);
    const probs = cfg.softmax ? softmax(raw) : Array.from(raw);
    return probs.map((score, i) => ({ label: labels[i], score })).sort((a, b) => b.score - a.score).slice(0, 5);
  }

  /* ---- report (same rules as the server version) ---- */
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function describe(label, data) {
    const n = norm(label), c = data.conditions.find(c => c.match.every(m => n.includes(m)));
    if (c) return { plant: c.plant, condition: c.name, type: c.type, note: c.note };
    const pretty = s => s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    const [plant, ...rest] = String(label).split('___');
    return { plant: pretty(plant) || 'Plant', condition: pretty(rest.join(' ')) || 'Unknown problem', type: 'unknown', note: '' };
  }
  function buildReport({ demo, predictions }, data, minConf) {
    const top = predictions[0], d = describe(top.label, data);
    const type = data.types[d.type] || data.types.unknown, confident = top.score >= minConf;
    let status;
    if (!confident) status = 'uncertain'; else if (type.severity === 'none') status = 'healthy'; else if (type.severity === 'high') status = 'urgent'; else status = 'attention';
    const alternatives = predictions.slice(confident ? 1 : 0, 4).filter(p => p.score >= 0.05)
      .map(p => { const a = describe(p.label, data); return { plant: a.plant, condition: a.condition, confidence: Number(p.score.toFixed(3)) }; });
    let headline, summary, actions, prevention;
    if (!confident) { headline = "Couldn't tell for sure"; summary = data.uncertain.summary; actions = data.uncertain.actions; prevention = []; }
    else if (status === 'healthy') { headline = `${d.plant} · Healthy leaf`; summary = type.summary; actions = type.actions; prevention = type.prevention; }
    else { headline = `${d.plant} · ${d.condition}`; summary = d.note || type.summary; actions = type.actions; prevention = type.prevention; }
    const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
    return { id, createdAt: new Date().toISOString(), demo: Boolean(demo), status, headline, plant: d.plant, condition: d.condition,
      confidence: Number(top.score.toFixed(3)), summary, actions, prevention, alternatives, disclaimer: data.disclaimer };
  }

  async function analyze(blob) {
    const eng = await init();
    if (!eng.session) {
      const buf = new Uint8Array(await blob.arrayBuffer()); let sum = 0;
      for (let i = 0; i < Math.min(buf.length, 4096); i += 7) sum += buf[i];
      return buildReport({ demo: true, predictions: DEMO_SAMPLES[sum % DEMO_SAMPLES.length] }, eng.conditions, eng.cfg.minConfidence);
    }
    const predictions = await predict(blob, eng);
    return buildReport({ demo: false, predictions }, eng.conditions, eng.cfg.minConfidence);
  }

  window.LeafEngine = { analyze, init };
})();
