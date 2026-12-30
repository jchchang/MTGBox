// Card scanner.
//
// The camera stays on the phone: Tesseract reads the title strip inside
// the frame, the fuzzy name matcher from Search turns that imperfect text
// into a card, and MTGBox pops up the very same detail sheet you'd get
// from searching (Q6) — versions, prices, whether you already own it, and
// where to put it. A photo upload runs through the identical path, which
// matters when the camera isn't available or the light is bad.
import { h, sheet, toast } from './util.js';
import { cardNames, printingsOf } from './scryfall.js';
import { identifyTitle, bestNames } from './names.js';
import { renderDetail, createFinder } from './card.js';

let workerPromise;
function ocrWorker() {
  workerPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.0/dist/tesseract.min.js';
    s.onload = async () => {
      try {
        const w = await window.Tesseract.createWorker('eng');
        await w.setParameters({ tessedit_pageseg_mode: '7',
          tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'’,.-0123456789/ " });
        resolve(w);
      } catch (e) { reject(e); }
    };
    s.onerror = () => reject(new Error('The scanner library didn\'t load.'));
    document.head.append(s);
  });
  return workerPromise;
}
function cropCanvas(source, rect, { scale = 3, binarize = false } = {}) {
  // Tested against real card images: Tesseract reads the raw, enlarged
  // title strip cleanly, while thresholding it destroys the serif strokes.
  const c = document.createElement('canvas');
  c.width = Math.max(80, rect.w * scale); c.height = Math.max(24, rect.h * scale);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, c.width, c.height);
  if (binarize) {
    // Card titles are dark ink on a light frame; a soft threshold keeps
    // anti-aliased edges while dropping art and foil glare behind the text.
    const img = x.getImageData(0, 0, c.width, c.height), d = img.data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
    const mean = sum / (d.length / 4);
    for (let i = 0; i < d.length; i += 4) {
      const g = (d[i] + d[i + 1] + d[i + 2]) / 3;
      const v = Math.max(0, Math.min(255, (g - mean * 0.72) * 2.4));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    x.putImageData(img, 0, 0);
  }
  return c;
}
async function readText(worker, canvas) {
  const { data } = await worker.recognize(canvas);
  return (data.text || '').replace(/\s+/g, ' ').trim();
}
/** Title first, then a wider strip, because hands don't frame perfectly. */
export async function identifyImage(source, w, hgt, rects) {
  const [worker, names] = await Promise.all([ocrWorker(), cardNames()]);
  let lastRead = '';
  for (const r of rects) {
    const text = await readText(worker, cropCanvas(source, r));
    lastRead = text || lastRead;
    const hit = identifyTitle(text, names);
    if (hit) return { ...hit, text, alternatives: bestNames(text, names, 5)
      .filter(n => n !== hit.name) };
  }
  return { name: null, text: lastRead,
           alternatives: lastRead ? bestNames(lastRead, names, 5) : [] };
}

export function createScanView(pane, { onAdded } = {}) {
  const state = { stream: null, running: false, busy: false, last: '', history: [] };
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const preview = h('img', { class: 'preview', alt: '', style: { display: 'none' } });
  const status = h('div', { class: 'scanstatus' },
    'Line the card up inside the frame. MTGBox reads the title on this phone.');
  const stage = h('div', { class: 'scanstage' }, video, preview,
    h('div', { class: 'scanframe' }, h('div', { class: 'titlezone' })), status);
  const startBtn = h('button', { class: 'primary' }, 'Start camera');
  const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  const historyHost = h('div');

  const say = (msg, spin = false) => status.replaceChildren(
    ...[spin ? h('span', { class: 'spin' }) : null, spin ? '  ' : null, msg].filter(Boolean));
  function paintHistory() {
    historyHost.replaceChildren(...[state.history.length
      ? h('div', {}, h('h2', { class: 'section' }, 'Scanned this session'),
          h('div', { class: 'suggest' }, state.history.map(n =>
            h('button', { onclick: () => openCard(n) },
              h('span', { class: 'n' }, n), h('span', { class: 'muted' }, '›')))))
      : null].filter(Boolean));
  }
  /* Q6: identification opens the search popup itself, not a scan-flavoured
     variant of it, so versions, prices and "already yours" all come along. */
  function openCard(name, read = '', alternatives = []) {
    if (!state.history.includes(name)) { state.history.unshift(name); paintHistory(); }
    const wasRunning = state.running;
    state.running = false;
    const s = sheet(name, { onClose: () => {
      state.last = name;
      if (wasRunning && state.stream) { state.running = true; loop(); }
    } });
    const host = h('div');
    s.body.replaceChildren(
      h('div', { class: 'ownedbox', style: { marginBottom: '12px' } },
        h('b', {}, `Scanned ${name}`),
        read ? h('div', { class: 'small muted' }, `The camera read “${read}”.`) : null,
        alternatives.length ? h('div', { class: 'small', style: { marginTop: '5px' } },
          'Not it? ', alternatives.slice(0, 3).flatMap((n, i) => [i ? ' · ' : '',
            h('a', { href: '#', onclick: e => { e.preventDefault(); s.close(); openCard(n); } }, n)])) : null),
      host);
    renderDetail(host, name, { onAdded });
  }
  function sourceRect(fx, fy, fw, fh) {
    // The video is object-fit:cover, so map the on-screen frame back to
    // camera pixels before cropping.
    const cw = stage.clientWidth, ch = stage.clientHeight;
    const vw = video.videoWidth, vh = video.videoHeight;
    const scale = Math.max(cw / vw, ch / vh);
    const ox = (vw * scale - cw) / 2, oy = (vh * scale - ch) / 2;
    return { x: (fx * cw + ox) / scale, y: (fy * ch + oy) / scale,
             w: fw * cw / scale, h: fh * ch / scale };
  }
  async function loop() {
    if (!state.running || state.busy || !video.videoWidth) return;
    state.busy = true;
    try {
      const rects = [sourceRect(0.115, 0.085, 0.77, 0.085),
                     sourceRect(0.09, 0.06, 0.82, 0.14)];
      const hit = await identifyImage(video, video.videoWidth, video.videoHeight, rects);
      if (!state.running) return;
      if (hit.name && hit.name !== state.last) {
        say(`Found ${hit.name}`);
        openCard(hit.name, hit.text, hit.alternatives);
        return;
      }
      say(hit.name ? `${hit.name} again — show me the next card.`
        : hit.text ? `Reading “${hit.text.slice(0, 42)}”…`
        : 'Looking for a card title…', true);
    } catch (e) { say(e.message); state.running = false; }
    finally {
      state.busy = false;
      if (state.running) setTimeout(loop, 650);
    }
  }
  startBtn.addEventListener('click', async () => {
    if (state.stream) {
      state.running = false;
      state.stream.getTracks().forEach(t => t.stop());
      state.stream = null; video.srcObject = null;
      startBtn.textContent = 'Start camera'; say('Camera off.');
      return;
    }
    try {
      say('Asking for the camera…', true);
      state.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' },
                 width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      video.srcObject = state.stream;
      preview.style.display = 'none'; video.style.display = '';
      await video.play();
      state.last = ''; state.running = true;
      startBtn.textContent = 'Stop camera';
      say('Loading the scanner…', true);
      await Promise.all([ocrWorker(), cardNames()]);
      loop();
    } catch (e) {
      say('No camera here, or permission was declined. A photo works just as well below.');
    }
  });
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = async () => {
      preview.src = url; preview.style.display = ''; video.style.display = 'none';
      say('Reading the photo…', true);
      const W = img.naturalWidth, H = img.naturalHeight;
      try {
        const hit = await identifyImage(img, W, H, [
          { x: W * 0.045, y: H * 0.028, w: W * 0.85, h: H * 0.075 },
          { x: W * 0.03, y: 0, w: W * 0.94, h: H * 0.16 },
          { x: W * 0.1, y: H * 0.08, w: W * 0.8, h: H * 0.09 },
          { x: W * 0.14, y: H * 0.14, w: W * 0.72, h: H * 0.08 },
          { x: W * 0.2, y: H * 0.2, w: W * 0.6, h: H * 0.07 }]);
        if (hit.name) { say(`Found ${hit.name}`); openCard(hit.name, hit.text, hit.alternatives); }
        else {
          say(hit.text ? `I read “${hit.text.slice(0, 50)}”, which isn't a card I know.`
            : 'No title stood out. Try a flatter, brighter photo, or search below.');
          if (hit.alternatives?.length) toast(`Closest: ${hit.alternatives[0]}`);
        }
      } catch (e) { say(e.message); }
      file.value = '';
    };
    img.src = url;
  });
  pane.replaceChildren(
    h('div', { class: 'top' }, h('h1', {}, 'Scan')),
    stage,
    h('div', { class: 'stack', style: { marginTop: '13px' } },
      startBtn,
      h('button', { class: 'ghost', onclick: () => file.click() },
        'Use a photo of a card instead'),
      file,
      h('p', { class: 'tiny muted', style: { margin: 0 } },
        'Recognition runs on this phone and the photo never leaves it. MTGBox identifies the card by its title; you pick the exact printing and foil in the popup, which is also where it tells you whether you already own it.')),
    historyHost,
    h('h2', { class: 'section' }, 'Or type it'),
    createFinder({ placeholder: 'Card name…', onAdded }));
  paintHistory();
  return state;
}
