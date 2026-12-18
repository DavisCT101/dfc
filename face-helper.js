/* face-helper.js — Shared browser face extraction & album face matching for DFC static CMS */
(function () {
  let modelsPromise = null;

  function resolveModelsUri() {
    const src = (document.currentScript && document.currentScript.src) || location.href;
    return new URL('./models', src).href.replace(/\/$/, '');
  }

  const MODELS_URI = resolveModelsUri();

  async function ensureModels() {
    if (typeof faceapi === 'undefined') {
      throw new Error('Face recognition library did not load.');
    }
    if (modelsPromise) return modelsPromise;
    modelsPromise = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODELS_URI),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODELS_URI),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODELS_URI)
    ]).catch(err => {
      modelsPromise = null;
      throw err;
    });
    return modelsPromise;
  }

  function euclideanDistance(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - b[i];
      sum += d * d;
    }
    return Math.sqrt(sum);
  }

  function loadImg(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load image'));
      img.src = url;
    });
  }

  function makeAvatar(img, box, size = 180) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (box) {
      const pad = Math.max(box.width, box.height) * 0.4;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      const side = Math.max(box.width, box.height) + pad * 2;
      const sx = Math.max(0, cx - side / 2);
      const sy = Math.max(0, cy - side / 2);
      const sw = Math.max(1, Math.min(img.naturalWidth - sx, side));
      const sh = Math.max(1, Math.min(img.naturalHeight - sy, side));
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);
    } else {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    }
    return c.toDataURL('image/jpeg', 0.8);
  }

  async function extractFaceFromFile(file) {
    await ensureModels();
    const blobUrl = URL.createObjectURL(file);
    try {
      const img = await loadImg(blobUrl);
      const maxDim = 900;
      let target = img;
      let scale = 1;
      if (Math.max(img.naturalWidth, img.naturalHeight) > maxDim) {
        scale = maxDim / Math.max(img.naturalWidth, img.naturalHeight);
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        target = c;
      }

      const dets = await faceapi
        .detectAllFaces(target, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 }))
        .withFaceLandmarks(true)
        .withFaceDescriptors();

      if (!dets.length) {
        throw new Error('No clear face detected. Please choose a well-lit front-facing photo.');
      }

      dets.sort((a, b) => b.detection.box.width * b.detection.box.height - a.detection.box.width * a.detection.box.height);
      const best = dets[0];
      const b = best.detection.box;
      const origBox = { x: b.x / scale, y: b.y / scale, width: b.width / scale, height: b.height / scale };

      return {
        avatarUrl: makeAvatar(img, origBox, 180),
        descriptor: Array.from(best.descriptor).map(n => Number(n.toFixed(6)))
      };
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  async function detectFacesInProxiedPhoto(photoUrl, apiBase) {
    await ensureModels();
    const r = await fetch(`${apiBase || ''}/api/photo-proxy?w=560&url=${encodeURIComponent(photoUrl)}`);
    if (!r.ok) return [];
    const blobUrl = URL.createObjectURL(await r.blob());
    try {
      const img = await loadImg(blobUrl);
      const dets = await faceapi
        .detectAllFaces(img, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 }))
        .withFaceLandmarks(true)
        .withFaceDescriptors();

      return dets.map(d => ({
        descriptor: Array.from(d.descriptor).map(n => Number(n.toFixed(5))),
        thumb: makeAvatar(img, d.detection.box, 92)
      }));
    } catch {
      return [];
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  window.DFCFace = {
    ensureModels,
    euclideanDistance,
    extractFaceFromFile,
    detectFacesInProxiedPhoto
  };
})();
