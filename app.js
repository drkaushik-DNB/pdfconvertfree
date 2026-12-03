/* PDF Convert Free – browser-only Image / PDF / Word converter. Made by Dr. Kaushik. */
'use strict';

/* ---------- Language ---------- */
let LANG = 'en';
try { LANG = localStorage.getItem('pdfc-lang') || 'en'; } catch (e) {}
if (LANG !== 'en' && !(window.I18N && I18N[LANG])) LANG = 'en';
const T = s => (LANG !== 'en' && window.I18N && I18N[LANG] && I18N[LANG][s]) || s;

/* ---------- Libraries (loaded only when a tool needs them) ---------- */
const LIBS = {
  pdflib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js',
  pdfjs: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  h2c: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js',
  heic: 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
  tess: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
};
const FF_CDN = 'https://cdn.jsdelivr.net/npm/@ffmpeg/';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const loaded = {};
const VIDEO_ACCEPT = 'video/*,.mp4,.mov,.m4v,.3gp,.mkv,.webm,.avi';
let ffPromise = null;
async function blobUrl(url, type) {
  let r; try { r = await fetch(url); } catch (e) { r = null; }
  if (!r || !r.ok) throw new Error('Could not download the video engine. Check your internet connection and try again.');
  return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type }));
}
function getFF() {
  if (!ffPromise) ffPromise = (async () => {
    const ver = '0.12.10';
    const [cls, core, wasm] = await Promise.all([
      blobUrl(FF_CDN + 'ffmpeg@' + ver + '/dist/umd/814.ffmpeg.js', 'text/javascript'),
      blobUrl(FF_CDN + 'core@' + ver + '/dist/umd/ffmpeg-core.js', 'text/javascript'),
      blobUrl(FF_CDN + 'core@' + ver + '/dist/umd/ffmpeg-core.wasm', 'application/wasm')
    ]);
    await new Promise((res, rej) => { if (window.FFmpegWASM) return res(); const s = document.createElement('script'); s.src = FF_CDN + 'ffmpeg@' + ver + '/dist/umd/ffmpeg.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the video engine.')); document.head.appendChild(s); });
    const ff = new window.FFmpegWASM.FFmpeg();
    await ff.load({ classWorkerURL: cls, coreURL: core, wasmURL: wasm });
    return ff;
  })().catch(e => { ffPromise = null; throw e; });
  return ffPromise;
}
/* ---------- Video compressor (ffmpeg.wasm, runs in the browser) ---------- */
const VC = { file: null, dur: 0, w: 0, h: 0, size: 0, tab: 'presets', preset: 'medium', mode: 'crf', crf: 26, target: 0,
  codec: 'h264', speed: 'veryfast', res: '1080', fps: '30', aoff: false, abr: 'copy', vol: 100 };
const VC_PRESETS = { high: { crf: 23, res: 'orig', fps: 'orig' }, medium: { crf: 26, res: '1080', fps: '30' }, low: { crf: 28, res: '720', fps: '30' } };
function vcShort() { return Math.min(VC.w, VC.h) || 0; }
function vcOut() {
  const sh = vcShort(), lg = Math.max(VC.w, VC.h);
  let S = sh;
  if (VC.res === '3q') S = Math.round(sh * 0.75 / 2) * 2;
  else if (VC.res !== 'orig') S = Math.min(sh, +VC.res);
  const k = sh ? S / sh : 1;
  const w = Math.round(VC.w * k / 2) * 2, h = Math.round(VC.h * k / 2) * 2;
  const fps = VC.fps === 'orig' ? 30 : +VC.fps;
  const abps = VC.aoff ? 0 : (VC.abr === 'copy' ? 128000 : +VC.abr * 1000);
  let vbps;
  if (VC.mode === 'target' && VC.dur) vbps = Math.max(60000, VC.target * 8388608 * 0.96 / VC.dur - abps);
  else { vbps = w * h * Math.min(fps, 30) * 0.12 * Math.pow(2, -(VC.crf - 23) / 6) * (VC.codec === 'h265' ? 0.6 : 1); }
  let est = VC.dur ? (vbps + abps) * VC.dur / 8 : 0;
  if (VC.mode !== 'target' && VC.size && est > VC.size) est = VC.size * 0.95;
  return { S, w, h, fps, vbps: Math.round(vbps), abps, est, lg };
}
function vcLoad() {
  const ex = $('#extra'); if (!ex) return;
  const f = state.files[0] && state.files[0].file;
  if (!f) { VC.file = null; ex.innerHTML = ''; return; }
  if (VC.file === f) { vcRender(); return; }
  VC.file = f; VC.size = f.size; VC.dur = 0; VC.w = 0; VC.h = 0;
  const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
  const url = URL.createObjectURL(f);
  const done = () => { URL.revokeObjectURL(url); vcApplyPreset(VC.preset, true); vcRender(); };
  v.onloadedmetadata = () => { VC.dur = isFinite(v.duration) ? v.duration : 0; VC.w = v.videoWidth; VC.h = v.videoHeight; done(); };
  v.onerror = done; v.src = url;
  ex.innerHTML = '<div class="vc-card"><span>' + esc(T('Reading video…')) + '</span></div>';
}
function vcApplyPreset(p, quiet) {
  const P = VC_PRESETS[p]; VC.preset = p; VC.mode = 'crf'; VC.crf = P.crf; VC.res = P.res; VC.fps = P.fps;
  if (VC.res !== 'orig' && vcShort() && +VC.res >= vcShort()) VC.res = 'orig';
  if (!quiet) vcRender();
}
function vcChip(group, val, label, on, dis) {
  return '<button type="button" class="vc-chip' + (on ? ' on' : '') + '" data-g="' + group + '" data-v="' + val + '"' + (dis ? ' disabled' : '') + '>' + label + '</button>';
}
function vcRender() {
  const ex = $('#extra'); if (!ex || !VC.file) return;
  const o = vcOut(), sh = vcShort();
  const pct = VC.size && o.est ? Math.round((1 - o.est / VC.size) * 100) : 0;
  const big = VC.size > 1024 * 1048576;
  let h = '<div class="vc-card"><div><small>' + esc(T('Original')) + '</small><b>' + fmtSize(VC.size) + '</b><span>' + (VC.w ? VC.w + '×' + VC.h : '') + (VC.dur ? ' · ' + fmtDur(VC.dur) : '') + '</span></div>' +
    '<i></i><div class="r"><small>' + esc(T('Estimated')) + '</small><b>' + (VC.dur ? '≈ ' + fmtSize(o.est) : '–') + '</b><span>' + (o.w ? o.w + '×' + o.h : '') + (VC.fps !== 'orig' ? ' · ≤' + VC.fps + 'fps' : '') + '</span>' + (pct > 0 ? '<em>−' + pct + '%</em>' : '') + '</div></div>';
  if (big) h += '<div class="vc-warn">' + esc(T('Large video: on a phone this can be very slow or run out of memory. A computer works better for files over 1 GB.')) + '</div>';
  h += '<div class="vc-tabs">' + [['presets', 'Presets'], ['video', 'Video'], ['audio', 'Audio']].map(([k, l]) => '<button type="button" data-tab="' + k + '" class="' + (VC.tab === k ? 'on' : '') + '">' + esc(T(l)) + '</button>').join('') + '</div><div class="vc-body">';
  if (VC.tab === 'presets') {
    h += '<h3>' + esc(T('Change video quality')) + '</h3>' + [['high', 'High', 'Original resolution · best quality'], ['medium', 'Medium', '1080p · 30fps'], ['low', 'Low', '720p · 30fps · smallest']].map(([k, l, d]) =>
      '<button type="button" class="vc-pre' + (VC.mode === 'crf' && VC.preset === k ? ' on' : '') + '" data-pre="' + k + '"' + (k === 'medium' && sh && sh <= 1080 && false ? ' disabled' : '') + '><b>' + esc(T(l)) + '</b><span>' + esc(T(d)) + '</span></button>').join('');
    h += '<h3>' + esc(T('Target size presets')) + '</h3><div class="vc-sizes">' + [[10, 'WhatsApp status'], [16, 'WhatsApp'], [25, 'Email'], [50, 'Forms · Drive']].map(([mb, l]) =>
      '<button type="button" class="vc-size' + (VC.mode === 'target' && VC.target === mb ? ' on' : '') + '" data-mb="' + mb + '"' + (!VC.dur || mb * 1048576 >= VC.size ? ' disabled' : '') + '><b>' + mb + ' MB</b><span>' + esc(T(l)) + '</span></button>').join('') + '</div>';
  } else if (VC.tab === 'video') {
    const maxMB = Math.max(1, Math.round(VC.size / 1048576)), minMB = Math.max(1, Math.round(maxMB * 0.05));
    const cur = VC.mode === 'target' ? VC.target : Math.min(maxMB, Math.max(minMB, Math.round(o.est / 1048576)));
    h += '<h3>' + esc(T('Target size')) + '<span class="vc-val" id="vctv">' + cur + ' MB</span></h3>' +
      '<input type="range" id="vctarget" min="' + minMB + '" max="' + maxMB + '" value="' + cur + '"' + (VC.dur ? '' : ' disabled') + '><div class="vc-scale"><span>' + esc(T('Less space')) + '</span><span>' + esc(T('Balanced')) + '</span><span>' + esc(T('Higher quality')) + '</span></div>' +
      '<h3>' + esc(T('Encoding')) + '</h3><div class="vc-chips">' + vcChip('codec', 'h264', 'H.264 (' + T('works everywhere') + ')', VC.codec === 'h264') + vcChip('codec', 'h265', 'H.265 (' + T('smaller, slower') + ')', VC.codec === 'h265') + '</div>' +
      '<h3>' + esc(T('Resolution')) + '</h3><div class="vc-chips">' + vcChip('res', 'orig', T('Original') + (sh ? ' · ' + sh + 'p' : ''), VC.res === 'orig') + vcChip('res', '1080', '1080p', VC.res === '1080', sh && sh <= 1080) + vcChip('res', '3q', '¾', VC.res === '3q') + vcChip('res', '720', '720p', VC.res === '720', sh && sh <= 720) + vcChip('res', '540', '540p', VC.res === '540', sh && sh <= 540) + vcChip('res', '480', '480p', VC.res === '480', sh && sh <= 480) + '</div>' +
      '<h3>' + esc(T('Frame rate')) + '</h3><div class="vc-chips">' + vcChip('fps', 'orig', T('Original'), VC.fps === 'orig') + vcChip('fps', '60', '60fps', VC.fps === '60') + vcChip('fps', '30', '30fps', VC.fps === '30') + vcChip('fps', '24', '24fps', VC.fps === '24') + '</div>' +
      '<h3>' + esc(T('Speed')) + '</h3><div class="vc-chips">' + vcChip('speed', 'ultrafast', T('Fastest'), VC.speed === 'ultrafast') + vcChip('speed', 'veryfast', T('Fast'), VC.speed === 'veryfast') + vcChip('speed', 'medium', T('Smaller file'), VC.speed === 'medium') + '</div>';
  } else {
    h += '<div class="vc-row"><b>' + esc(T('Remove audio')) + '</b><button type="button" class="switch" id="vcaoff" role="switch" aria-checked="' + VC.aoff + '"><span></span></button></div>' +
      '<div' + (VC.aoff ? ' class="vc-dim"' : '') + '><h3>' + esc(T('Audio bitrate')) + '</h3><div class="vc-chips">' + vcChip('abr', 'copy', T('Original'), VC.abr === 'copy', VC.aoff) + vcChip('abr', '128', '128k', VC.abr === '128', VC.aoff) + vcChip('abr', '96', '96k', VC.abr === '96', VC.aoff) + vcChip('abr', '64', '64k', VC.abr === '64', VC.aoff) + '</div>' +
      '<h3>' + esc(T('Volume')) + '<span class="vc-val" id="vcvv">' + VC.vol + '%</span></h3><input type="range" id="vcvol" min="0" max="200" step="10" value="' + VC.vol + '"' + (VC.aoff ? ' disabled' : '') + '><div class="vc-scale"><span>0%</span><span>100%</span><span>200%</span></div></div>';
  }
  ex.innerHTML = h + '</div>';
  ex.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { VC.tab = b.dataset.tab; vcRender(); });
  ex.querySelectorAll('[data-pre]').forEach(b => b.onclick = () => vcApplyPreset(b.dataset.pre));
  ex.querySelectorAll('[data-mb]').forEach(b => b.onclick = () => { VC.mode = 'target'; VC.target = +b.dataset.mb; vcRender(); });
  ex.querySelectorAll('.vc-chip').forEach(b => b.onclick = () => { VC[b.dataset.g] = b.dataset.v; vcRender(); });
  const tg = $('#vctarget'); if (tg) { tg.oninput = () => { VC.mode = 'target'; VC.target = +tg.value; $('#vctv').textContent = tg.value + ' MB'; vcCardOnly(); }; tg.onchange = vcRender; }
  const vo = $('#vcvol'); if (vo) { vo.oninput = () => { VC.vol = +vo.value; $('#vcvv').textContent = vo.value + '%'; }; }
  const ao = $('#vcaoff'); if (ao) ao.onclick = () => { VC.aoff = !VC.aoff; vcRender(); };
}
function vcCardOnly() {
  const o = vcOut(), c = document.querySelector('.vc-card .r b'), e = document.querySelector('.vc-card .r em');
  if (c) c.textContent = '≈ ' + fmtSize(o.est);
  if (e) e.textContent = '−' + Math.max(0, Math.round((1 - o.est / VC.size) * 100)) + '%';
}
function fmtDur(s) { s = Math.round(s); const m = Math.floor(s / 60), h = Math.floor(m / 60); return (h ? h + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); }

async function runVideoCompress(files, o, st) {
  const file = files[0];
  if (!file) throw new Error('Choose a video first.');
  if (VC.file !== file) { VC.file = null; vcLoad(); }
  st(T('Loading video engine (first time only, about 30 MB)…'), 0);
  const ff = await getFF();
  const out = vcOut();
  let inPath = '/in/' + file.name, mounted = false;
  try { try { await ff.deleteDir('/in'); } catch (e) {} await ff.createDir('/in'); await ff.mount('WORKERFS', { files: [file] }, '/in'); mounted = true; }
  catch (e) { st(T('Reading video…'), 0.02); inPath = 'input' + (((file.name.match(/\.[a-z0-9]+$/i) || ['.mp4'])[0]).toLowerCase()); await ff.writeFile(inPath, new Uint8Array(await file.arrayBuffer())); }
  const vf = [];
  if (out.S && out.S < vcShort()) vf.push(VC.w >= VC.h ? 'scale=-2:' + out.S : 'scale=' + out.S + ':-2');
  const args = (codec, audio) => {
    const a = ['-i', inPath, '-map', '0:v:0', '-map', '0:a:0?'];
    if (vf.length) a.push('-vf', vf.join(','));
    if (VC.fps !== 'orig') a.push('-fpsmax', VC.fps);
    if (codec === 'h265') a.push('-c:v', 'libx265', '-tag:v', 'hvc1', '-preset', VC.speed === 'medium' ? 'fast' : VC.speed);
    else a.push('-c:v', 'libx264', '-preset', VC.speed, '-profile:v', 'high');
    a.push('-pix_fmt', 'yuv420p');
    if (VC.mode === 'target') a.push('-b:v', String(out.vbps), '-maxrate', String(Math.round(out.vbps * 1.5)), '-bufsize', String(out.vbps * 2));
    else a.push('-crf', String(codec === 'h265' ? VC.crf + 2 : VC.crf));
    if (VC.aoff) a.push('-an');
    else if (audio === 'copy') a.push('-c:a', 'copy');
    else { a.push('-c:a', 'aac', '-b:a', (audio === 'copy' ? 128 : audio) + 'k'); if (VC.vol !== 100) a.push('-af', 'volume=' + (VC.vol / 100).toFixed(2)); }
    a.push('-movflags', '+faststart', '-y', 'output.mp4');
    return a;
  };
  const t0 = Date.now();
  const prog = ({ progress }) => {
    if (state.cancel) { try { ff.terminate(); } catch (e) {} ffPromise = null; return; }
    const p = Math.min(1, Math.max(0, progress || 0)); const el = (Date.now() - t0) / 1000;
    const eta = p > 0.02 ? Math.round(el / p - el) : 0;
    st(T('Compressing video…') + ' ' + Math.round(p * 100) + '%' + (eta ? ' · ' + T('about') + ' ' + fmtDur(eta) + ' ' + T('left') : ''), p);
  };
  ff.on('progress', prog);
  const mp4ish = /\.(mp4|m4v|mov|3gp)$/i.test(file.name);
  const audio1 = VC.aoff ? 'none' : (VC.abr === 'copy' && VC.vol === 100 && mp4ish ? 'copy' : (VC.abr === 'copy' ? '128' : VC.abr));
  let code;
  try {
    code = await ff.exec(args(VC.codec, audio1));
    if (code !== 0 && audio1 === 'copy') code = await ff.exec(args(VC.codec, '128'));
    if (code !== 0 && VC.codec === 'h265') code = await ff.exec(args('h264', audio1 === 'copy' ? '128' : audio1));
  } catch (e) {
    if (state.cancel) throw new CancelError();
    throw new Error('The video engine stopped (the phone may be out of memory). Try a smaller video, a lower resolution or a computer.');
  } finally { try { ff.off('progress', prog); } catch (e) {} }
  if (state.cancel) throw new CancelError();
  if (code !== 0) throw new Error('Could not compress this video. Try a lower resolution or the H.264 option.');
  const data = await ff.readFile('output.mp4');
  const blob = new Blob([data.buffer], { type: 'video/mp4' });
  try { await ff.deleteFile('output.mp4'); if (mounted) { await ff.unmount('/in'); await ff.deleteDir('/in'); } else await ff.deleteFile(inPath); } catch (e) {}
  const saved = file.size ? Math.round((1 - blob.size / file.size) * 100) : 0;
  const res = [{ name: base_(file.name) + '-compressed.mp4', blob, info: fmtSize(file.size) + ' → ' + fmtSize(blob.size) + (saved > 0 ? ' (−' + saved + '%)' : '') }];
  res.msg = T('Done!') + ' ' + fmtSize(file.size) + ' → ' + fmtSize(blob.size) + ' · ' + fmtDur((Date.now() - t0) / 1000);
  return res;
}
function base_(n) { return n.replace(/\.[^.]+$/, ''); }

function load(k) {
  if (!loaded[k]) {
    loaded[k] = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = LIBS[k];
      s.onload = () => { if (k === 'pdfjs') pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; res(); };
      s.onerror = () => { delete loaded[k]; s.remove(); rej(new Error('Could not load a required library. Check your internet connection and try again.')); };
      document.head.appendChild(s);
    });
  }
  return loaded[k];
}

/* ---------- Saving files (works inside Claude and on any normal website) ---------- */
let dlNS = null;
const inClaude = !!(window.claude && typeof window.claude.use === 'function');
const dlReady = (async () => { try { if (inClaude) dlNS = await window.claude.use('downloads'); } catch (e) { dlNS = null; } })();
async function saveBlob(name, blob) {
  await dlReady;
  if (dlNS) {
    try { await dlNS.save({ filename: name, data: blob }); toast(T('Saved') + ': ' + name); }
    catch (e) { if (e && e.code === 'declined') return; toast('Could not save: ' + ((e && e.message) || 'unavailable')); }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* ---------- Helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const base = n => n.replace(/\.[^.]+$/, '') || 'file';
const fmtSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB';
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800); }
const tick = () => new Promise(r => setTimeout(r, 0));
const A4 = [595.28, 841.89];

/* Device memory profile: decides safe image sizes and when to warn about big files */
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_MOBILE = IS_IOS || /Android|Mobi/i.test(navigator.userAgent);
const MEM_GB = navigator.deviceMemory || (IS_IOS ? 3 : IS_MOBILE ? 4 : 8);
const TIER = !IS_MOBILE && MEM_GB >= 8 ? 'high' : (IS_IOS || MEM_GB <= 3) ? 'low' : 'mid';
const LIMITS = {
  high: { warnMB: 400, maxSide: 12000, docSide: 5000, maxPixels: 64e6 },
  mid: { warnMB: 120, maxSide: 8000, docSide: 4000, maxPixels: 32e6 },
  low: { warnMB: 60, maxSide: 6000, docSide: 3000, maxPixels: 16e6 }
}[TIER];
const capSide = n => Math.min(n, LIMITS.docSide);

function canvasToBlob(c, mime, q) {
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Image is too large for this device.')), mime, q));
}
function isHeic(f) { return /\.(heic|heif)$/i.test(f.name) || /hei[cf]/i.test(f.type); }
function isPdf(f) { return /\.pdf$/i.test(f.name) || f.type === 'application/pdf'; }
function newCanvas(w, h, bg) {
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d'); if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
  return c;
}

async function fileToImage(file) {
  let blob = file;
  if (isHeic(file)) {
    await load('heic');
    const r = await heic2any({ blob: file, toType: 'image/png' });
    blob = Array.isArray(r) ? r[0] : r;
  }
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw new Error('Could not read image "' + file.name + '". The format may not be supported by this browser.'); }
  img._url = url;
  return img;
}
async function fileToCanvas(file, scale = 1, bg = null, maxSide = LIMITS.maxSide) {
  const img = await fileToImage(file);
  try {
    let w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    const k = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(LIMITS.maxPixels / (w * h))); w *= k; h *= k;
    const c = newCanvas(w, h, bg);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(img._url); }
}

function parsePages(spec, n) {
  spec = (spec || '').trim();
  if (!spec || spec.toLowerCase() === 'all') return [...Array(n).keys()];
  const s = new Set();
  for (const part of spec.split(',')) {
    if (!part.trim()) continue;
    const m = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/);
    if (!m) throw new Error('Invalid page range: "' + part.trim() + '". Use a format like 1-3, 5');
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (a > b) [a, b] = [b, a];
    for (let i = a; i <= b; i++) {
      if (i < 1 || i > n) throw new Error('Page ' + i + ' does not exist (this PDF has ' + n + ' pages).');
      s.add(i - 1);
    }
  }
  return [...s].sort((x, y) => x - y);
}
const rangeGroups = (spec, n) => spec.split(',').filter(p => p.trim()).map(p => ({ label: p.trim().replace(/\s+/g, ''), idx: parsePages(p, n) }));

async function openPdfLib(file) {
  await load('pdflib');
  try { return await PDFLib.PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true }); }
  catch (e) { throw new Error('Could not open "' + file.name + '". It may be damaged or password-protected.'); }
}
async function openPdfJs(file) {
  await load('pdfjs');
  try { return await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; }
  catch (e) { throw new Error('Could not open "' + file.name + '". It may be damaged or password-protected.'); }
}
async function renderPdfPage(doc, i, scale) {
  const page = await doc.getPage(i);
  const v1 = page.getViewport({ scale: 1 });
  scale = Math.min(scale, Math.sqrt(LIMITS.maxPixels / (v1.width * v1.height)));
  const vp = page.getViewport({ scale });
  const c = newCanvas(vp.width, vp.height, '#ffffff');
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  c._pt = [v1.width, v1.height];
  page.cleanup();
  return c;
}
const closePdf = d => { try { if (d.destroy) d.destroy(); else if (d.loadingTask) d.loadingTask.destroy(); } catch (e) {} };
const pdfBlob = bytes => new Blob([bytes], { type: 'application/pdf' });
const jpegBytes = async (c, q) => new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', q)).arrayBuffer());

/* ---------- Minimal .docx writer ---------- */
function xmlEsc(s) {
  return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
async function buildDocx(blocks) {
  await load('jszip');
  const zip = new JSZip();
  let body = '', rels = '', n = 0;
  const MAXW = 6645000, MAXH = 9400000; // A4 with 0.5" margins, in EMU
  for (const b of blocks) {
    const ppr = '<w:pPr>' + (b.pageBreak ? '<w:pageBreakBefore/>' : '') + (b.type === 'p' ? '<w:spacing w:after="' + (b.after != null ? b.after : 120) + '"/>' : '') + '</w:pPr>';
    if (b.type === 'p') {
      const rpr = (b.bold || b.size) ? '<w:rPr>' + (b.bold ? '<w:b/>' : '') + (b.size ? '<w:sz w:val="' + Math.round(b.size * 2) + '"/>' : '') + '</w:rPr>' : '';
      body += '<w:p>' + ppr + '<w:r>' + rpr + '<w:t xml:space="preserve">' + xmlEsc(b.text) + '</w:t></w:r></w:p>';
    } else if (b.type === 'img') {
      n++;
      const fn = 'image' + n + '.' + b.ext;
      zip.file('word/media/' + fn, b.bytes);
      rels += '<Relationship Id="rIdImg' + n + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + fn + '"/>';
      let cx = b.w * 9525, cy = b.h * 9525;
      const k = Math.min(1, MAXW / cx, MAXH / cy);
      cx = Math.round(cx * k); cy = Math.round(cy * k);
      body += '<w:p>' + ppr + '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + n + '" name="Picture ' + n + '"/>' +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + n + '" name="' + fn + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
        '<pic:blipFill><a:blip r:embed="rIdImg' + n + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
    }
  }
  if (!body) body = '<w:p/>';
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels + '</Relationships>');
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' + body +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>');
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
/* OCR text → Word paragraphs: blank line = new paragraph, single line breaks are joined */
function ocrTextToBlocks(pagesText) {
  const blocks = [];
  pagesText.forEach((txt, i) => {
    const paras = txt.replace(/\r/g, '').split(/\n\s*\n/).map(p => joinLines(p.split('\n'))).filter(p => p.trim());
    if (!paras.length) paras.push('');
    paras.forEach((t, j) => blocks.push({ type: 'p', text: t, pageBreak: i > 0 && j === 0 }));
  });
  return blocks;
}
function joinLines(lines) {
  let out = '';
  for (let l of lines) {
    l = l.trim(); if (!l) continue;
    if (!out) out = l;
    else if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(l)) out = out.slice(0, -1) + l;
    else out += ' ' + l;
  }
  return out;
}
/* PDF page → paragraphs with headings, using text positions */
async function pdfPageBlocks(page) {
  const tc = await page.getTextContent();
  const items = tc.items.filter(it => 'str' in it && it.str.trim() !== '' || (it.str === ' ')).map(it => ({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.height) || Math.hypot(it.transform[2], it.transform[3]) || 10 }));
  if (!items.length) return [];
  items.sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const lines = [];
  for (const it of items) {
    const L = lines[lines.length - 1];
    if (L && Math.abs(L.y - it.y) < Math.max(L.h, it.h) * 0.5) {
      const gap = it.x - L.end;
      if (gap > it.h * 0.15 && !/\s$/.test(L.text) && !/^\s/.test(it.s)) L.text += ' ';
      L.text += it.s; L.end = Math.max(L.end, it.x + it.w); L.h = Math.max(L.h, it.h); L.x = Math.min(L.x, it.x);
    } else lines.push({ text: it.s, x: it.x, y: it.y, end: it.x + it.w, h: it.h });
  }
  lines.forEach(l => l.text = l.text.replace(/[\uf0a7\uf0b7\uf076\uf0d8\uf0fc]/g, '•').replace(/\s+/g, ' ').trim());
  const real = lines.filter(l => l.text);
  if (!real.length) return [];
  const med = arr => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const hMed = med(real.map(l => l.h));
  const gaps = []; for (let i = 1; i < real.length; i++) { const g = real[i - 1].y - real[i].y; if (g > 0) gaps.push(g); }
  const gMed = gaps.length ? med(gaps) : hMed * 1.2;
  const right = Math.max(...real.map(l => l.end)), left = Math.min(...real.map(l => l.x));
  const bullet = /^([•●▪◦\-–*]|\(?\d{1,3}[.)]|\(?[a-z][.)])\s/;
  const paras = []; let cur = null;
  for (let i = 0; i < real.length; i++) {
    const l = real[i], prev = real[i - 1];
    const big = l.h > hMed * 1.25;
    let brk = !cur;
    if (prev && cur) {
      const g = prev.y - l.y;
      if (g > gMed * 1.45 || g < 0) brk = true;
      else if (big !== cur.big || Math.abs(l.h - prev.h) > hMed * 0.25) brk = true;
      else if (bullet.test(l.text)) brk = true;
      else if (prev.end < left + (right - left) * 0.7 && /[.:;!?]$/.test(prev.text)) brk = true;
    }
    if (brk) { cur = { lines: [], big, h: l.h }; paras.push(cur); }
    cur.lines.push(l.text); cur.h = Math.max(cur.h, l.h);
  }
  return paras.map(p => {
    const text = joinLines(p.lines);
    return p.big ? { type: 'p', text, bold: true, size: Math.min(20, Math.max(13, Math.round(p.h * 0.95))) } : { type: 'p', text };
  });
}
const textToBlocks = pagesText => {
  const blocks = [];
  pagesText.forEach((txt, i) => {
    const lines = txt.split('\n').map(l => l.replace(/\s+$/, ''));
    const clean = []; for (const l of lines) if (l || (clean.length && clean[clean.length - 1] !== '')) clean.push(l);
    if (!clean.length) clean.push('');
    clean.forEach((t, j) => blocks.push({ type: 'p', text: t, pageBreak: i > 0 && j === 0 }));
  });
  return blocks;
};

/* ---------- Word (.docx) → pages (image + word positions for a hidden text layer) ---------- */
function waitImages(el) {
  return Promise.all([...el.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
}
function collectWords(pg, clipTop, clipBottom) {
  const b = pg.getBoundingClientRect(), out = [], range = document.createRange();
  const walker = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const re = /\S+/g; let m;
    while ((m = re.exec(node.nodeValue))) {
      range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
      const r = range.getClientRects()[0];
      if (!r || r.width <= 0) continue;
      const top = r.top - b.top, bottom = r.bottom - b.top;
      if (bottom <= clipTop + 1 || top >= clipBottom - 1) continue;
      out.push({ t: m[0], x: r.left - b.left, y: top, w: r.width, h: r.height });
    }
  }
  return out;
}
async function docxToPages(file, st) {
  if (!/\.docx$/i.test(file.name)) throw new Error('"' + file.name + '" is not a .docx file. Old .doc files are not supported – save it as .docx first.');
  await Promise.all([load('mammoth'), load('h2c')]);
  st(T('Reading Word file…'), 0.02);
  let html;
  try { html = (await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() })).value; }
  catch (e) { throw new Error('Could not read "' + file.name + '". The file may be damaged.'); }
  if (!html.trim()) html = '<p>&nbsp;</p>';
  const host = document.createElement('div'); host.className = 'render-host'; document.body.appendChild(host);
  try {
    const measure = document.createElement('div'); measure.className = 'doccontent'; measure.style.position = 'relative';
    measure.innerHTML = html; host.appendChild(measure);
    await waitImages(measure);
    const H = 979, total = measure.scrollHeight, pages = [];
    let start = 0;
    for (const el of measure.children) {
      const top = el.offsetTop, bot = top + el.offsetHeight;
      if (bot - start > H) {
        if (top > start) { pages.push([start, top]); start = top; }
        while (bot - start > H) { pages.push([start, start + H]); start += H; }
      }
    }
    if (total > start || !pages.length) pages.push([start, Math.max(total, start + 1)]);
    measure.remove();
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      st(T('Rendering page') + ' ' + (i + 1) + ' / ' + pages.length + '…', (i + 0.5) / pages.length);
      const [s, e] = pages[i];
      const pg = document.createElement('div'); pg.className = 'docpage';
      pg.innerHTML = '<div class="clip" style="height:' + (e - s) + 'px"><div class="doccontent" style="position:absolute;left:0;top:' + (-s) + 'px">' + html + '</div></div>';
      host.appendChild(pg);
      await waitImages(pg);
      const words = collectWords(pg, 72, 72 + (e - s));
      const canvas = await html2canvas(pg, { scale: 2, backgroundColor: '#ffffff', logging: false });
      pg.remove();
      out.push({ canvas, words });
    }
    return out;
  } finally { host.remove(); }
}

/* ---------- OCR (Tesseract.js) ---------- */
let ocrWorker = null, ocrLang = null, ocrLog = null;
async function getOcr(lang, st) {
  await load('tess');
  if (ocrWorker && ocrLang === lang) return ocrWorker;
  if (ocrWorker) { try { await ocrWorker.terminate(); } catch (e) {} ocrWorker = null; }
  st('Loading OCR engine and language data (first time can take a minute)…');
  try { ocrWorker = await Tesseract.createWorker(lang.split('+'), 1, { logger: m => { if (ocrLog) try { ocrLog(m); } catch (e) {} } }); }
  catch (e) {
    throw new Error('Could not load the OCR engine or its language data. Check your internet connection.' + (inClaude ? ' (Inside the Claude preview, OCR downloads may be blocked – it works once the site is on GitHub Pages.)' : ''));
  }
  ocrLang = lang;
  return ocrWorker;
}
async function* ocrSources(files, st, fr) {
  for (const f of files) {
    if (isPdf(f)) {
      const doc = await openPdfJs(f);
      for (let i = 1; i <= doc.numPages; i++) { st(f.name + ': ' + T('reading page') + ' ' + i + ' / ' + doc.numPages + '…', fr ? fr() : null); yield { canvas: await renderPdfPage(doc, i, 2.5), file: f }; }
      closePdf(doc);
    } else {
      st(T('Reading') + ' ' + f.name + '…', fr ? fr() : null);
      yield { canvas: await fileToCanvas(f, 1, '#ffffff', capSide(3500)), file: f };
    }
  }
}
/* ---------- Scan helpers (auto-crop + document filters) ---------- */
function otsu(gray) {
  const hist = new Array(256).fill(0); for (const g of gray) hist[g]++;
  const total = gray.length; let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = total - wB; if (!wF) break;
    sumB += t * hist[t]; const mB = sumB / wB, mF = (sum - sumB) / wF; const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}
function autoCrop(c) {
  const s = Math.min(1, 400 / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * s)), h = Math.max(1, Math.round(c.height * s));
  const sm = newCanvas(w, h); const sx = sm.getContext('2d'); sx.drawImage(c, 0, 0, w, h);
  const d = sx.getImageData(0, 0, w, h).data; const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0;
  const thr = otsu(gray);
  const rowF = new Float32Array(h), colF = new Float32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (gray[y * w + x] > thr) { rowF[y]++; colF[x]++; }
  const pick = (arr, len, n) => { let a = 0, b = len - 1; while (a < len && arr[a] / n < 0.4) a++; while (b > a && arr[b] / n < 0.4) b--; return [a, b]; };
  const [top, bottom] = pick(rowF, h, w), [left, right] = pick(colF, w, h);
  const bw = right - left + 1, bh = bottom - top + 1;
  if (bw < w * 0.3 || bh < h * 0.3 || (bw > w * 0.97 && bh > h * 0.97)) return c;
  const ins = 0.01;
  const X = (left / s) + c.width * ins, Y = (top / s) + c.height * ins, W = bw / s - 2 * c.width * ins, Hh = bh / s - 2 * c.height * ins;
  const out = newCanvas(W, Hh); out.getContext('2d').drawImage(c, X, Y, W, Hh, 0, 0, out.width, out.height);
  return out;
}
function localMean(gray, w, h, r) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) { let row = 0; for (let x = 1; x <= w; x++) { row += gray[(y - 1) * w + x - 1]; I[y * (w + 1) + x] = I[(y - 1) * (w + 1) + x] + row; } }
  const m = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      m[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return m;
}
/* Paper colour at every point (per colour channel): shrink, wipe out the text with a "max" filter, blur, enlarge.
   Dividing by it removes shadows and colour casts (yellow light) so the paper becomes pure white. */
function paperBackground(c) {
  const W = c.width, H = c.height, s = Math.max(1, Math.round(Math.max(W, H) / 220));
  const w = Math.max(3, Math.round(W / s)), h = Math.max(3, Math.round(H / s));
  const sm = newCanvas(w, h), sx = sm.getContext('2d'); sx.imageSmoothingQuality = 'high'; sx.drawImage(c, 0, 0, w, h);
  const id = sx.getImageData(0, 0, w, h); let d = id.data;
  const pass = (fn, r) => {
    const out = new Uint8ClampedArray(d.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let ch = 0; ch < 3; ch++) {
      let v = fn === 'max' ? 0 : 0, n = 0;
      for (let dy = -r; dy <= r; dy++) { const yy = Math.min(h - 1, Math.max(0, y + dy)); for (let dx = -r; dx <= r; dx++) { const xx = Math.min(w - 1, Math.max(0, x + dx)); const p = d[(yy * w + xx) * 4 + ch]; if (fn === 'max') { if (p > v) v = p; } else { v += p; n++; } } }
      out[(y * w + x) * 4 + ch] = fn === 'max' ? v : v / n;
    }
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    d = out;
  };
  pass('max', 2); pass('max', 1); pass('avg', 2); pass('avg', 2);
  id.data.set(d); sx.putImageData(id, 0, 0);
  const big = newCanvas(W, H), bx = big.getContext('2d'); bx.imageSmoothingQuality = 'high'; bx.drawImage(sm, 0, 0, W, H);
  return bx.getImageData(0, 0, W, H).data;
}
function docFilter(c, mode, strong) {
  if (mode === 'original') return c;
  const ctx = c.getContext('2d'), w = c.width, h = c.height, n = w * h;
  const id = ctx.getImageData(0, 0, w, h), d = id.data;
  const bg = paperBackground(c);
  // 1) flatten lighting + white balance: divide by the paper colour at each point
  for (let i = 0; i < n * 4; i += 4) for (let ch = 0; ch < 3; ch++) d[i + ch] = d[i + ch] / Math.max(bg[i + ch], 30) * 255;
  // 2) choose black / white points from this photo (paper ≈ the common bright level, ink ≈ the darkest 0.4%)
  const hist = new Uint32Array(256); let cnt = 0;
  for (let i = 0; i < n * 4; i += 16) { hist[(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0]++; cnt++; }
  const pct = p => { let a = 0; for (let v = 0; v < 256; v++) { a += hist[v]; if (a >= cnt * p) return v; } return 255; };
  const white = Math.max(200, Math.min(250, pct(0.5) - 6)), black = Math.min(90, Math.max(0, pct(0.004) + 6));
  const span = Math.max(40, white - black), gamma = strong === false ? 1.15 : 1.45;   // gamma > 1 darkens text strokes
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) { const t = Math.min(1, Math.max(0, (v - black) / span)); lut[v] = Math.round(255 * Math.pow(t, gamma)); }
  for (let i = 0; i < n * 4; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
  if (mode === 'gray' || mode === 'bw') {
    for (let i = 0; i < n * 4; i += 4) {
      let g = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      if (mode === 'bw') g = g < 140 ? 0 : g < 185 ? (g - 140) * 5.67 : 255;
      d[i] = d[i + 1] = d[i + 2] = g;
    }
  }
  // 3) sharpen letter edges (unsharp mask with a small threshold so the paper stays smooth)
  if (n < 24e6) {
    const src = new Uint8ClampedArray(d), W4 = w * 4;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * W4 + x * 4;
      for (let ch = 0; ch < 3; ch++) {
        const j = i + ch;
        const blur = (src[j - W4 - 4] + 2 * src[j - W4] + src[j - W4 + 4] + 2 * src[j - 4] + 4 * src[j] + 2 * src[j + 4] + src[j + W4 - 4] + 2 * src[j + W4] + src[j + W4 + 4]) / 16;
        const diff = src[j] - blur;
        if (diff > 5 || diff < -5) d[j] = src[j] + diff * 1.1;
      }
    }
  }
  // 4) clean paper: near-white, colourless pixels become pure white (keeps blue pen / red stamps)
  if (mode !== 'bw') for (let i = 0; i < n * 4; i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mn > 222 && mx - mn < 35) d[i] = d[i + 1] = d[i + 2] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

/* Page edges like phone scanner apps: for each side find the straight line where dark table turns into bright paper */
function detectQuadEdges(c) {
  const s = Math.min(1, 360 / Math.max(c.width, c.height));
  const w = Math.max(8, Math.round(c.width * s)), h = Math.max(8, Math.round(c.height * s));
  const sm = newCanvas(w, h), sx = sm.getContext('2d'); sx.imageSmoothingQuality = 'high'; sx.drawImage(c, 0, 0, w, h);
  const d = sx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), at = (x, y) => g[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    gx[y * w + x] = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    gy[y * w + x] = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
  }
  const side = (horiz, sign, lo, hi) => {        // horiz: line y = p + t·(x - w/2); sign: which way is "inside"
    const L = horiz ? w : h, res = [];
    for (let deg = -22; deg <= 22; deg += 1) {
      const t = Math.tan(deg * Math.PI / 180);
      for (let p = lo; p <= hi; p++) {
        let sc = 0, n = 0;
        for (let u = Math.round(L * 0.12); u < L * 0.88; u += 2) {
          const v = Math.round(p + t * (u - L / 2));
          const x = horiz ? u : v, y = horiz ? v : u; if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
          const gr = (horiz ? gy : gx)[y * w + x] * sign; if (gr > 0) sc += Math.min(gr, 400); n++;
        }
        if (n > L * 0.25) res.push({ p, t, sc: sc / n });
      }
    }
    if (!res.length) return null;
    const best = Math.max(...res.map(r => r.sc)); if (best < 8) return null;
    const good = res.filter(r => r.sc >= best * 0.6);
    good.sort((a, b) => sign > 0 ? a.p - b.p : b.p - a.p);     // outermost strong edge
    // among lines at that position keep the strongest angle
    const p0 = good[0].p; return good.filter(r => Math.abs(r.p - p0) <= 2).sort((a, b) => b.sc - a.sc)[0];
  };
  const top = side(true, 1, 1, Math.round(h * 0.5)), bot = side(true, -1, Math.round(h * 0.5), h - 2);
  const lef = side(false, 1, 1, Math.round(w * 0.5)), rig = side(false, -1, Math.round(w * 0.5), w - 2);
  if (!top || !bot || !lef || !rig) return null;
  // intersect y = a + b(x - w/2) with x = c + e(y - h/2)
  const X = (H, V) => { const a = H.p, b = H.t, cc = V.p, e = V.t; const x = (cc + e * (a - b * w / 2 - h / 2)) / (1 - e * b); const y = a + b * (x - w / 2); return [x / (w - 1), y / (h - 1)]; };
  const q = [X(top, lef), X(top, rig), X(bot, rig), X(bot, lef)].map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)]);
  const area = Math.abs(polyArea(q));
  if (area < 0.15 || area > 0.985) return null;
  return q;
}
/* Find the paper in a photo: largest bright region → its 4 corners (normalised 0..1) */
function detectQuad(c) { return detectQuadEdges(c) || detectQuadRegion(c); }
function detectQuadRegion(c) {
  const s = Math.min(1, 360 / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * s)), h = Math.max(1, Math.round(c.height * s));
  const sm = newCanvas(w, h); const sx = sm.getContext('2d'); sx.drawImage(c, 0, 0, w, h);
  const d = sx.getImageData(0, 0, w, h).data; const gray = new Uint8Array(w * h);
  // background colour = typical colour along the photo's edges; paper = whatever differs from it most
  const er = [], eg = [], eb = [], m = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < m || y < m || x >= w - m || y >= h - m) { const i = (y * w + x) * 4; er.push(d[i]); eg.push(d[i + 1]); eb.push(d[i + 2]); }
  const med = a => a.sort((p, q) => p - q)[a.length >> 1];
  const R0 = med(er), G0 = med(eg), B0 = med(eb);
  let mx = 1; const dist = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const dr = d[i * 4] - R0, dg = d[i * 4 + 1] - G0, db = d[i * 4 + 2] - B0; dist[i] = Math.sqrt(dr * dr + dg * dg + db * db); if (dist[i] > mx) mx = dist[i]; }
  for (let i = 0; i < w * h; i++) gray[i] = Math.min(255, dist[i] / mx * 255) | 0;
  // threshold relative to how far the paper is from the background (works in shadows too)
  const sorted = Float32Array.from(dist).sort(); const p90 = sorted[Math.floor(sorted.length * 0.9)];
  let thr = Math.min(otsu(gray), Math.max(18, 0.3 * p90) / mx * 255);
  // close small gaps (text, spiral binding) so the page is one solid shape
  let mk = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) mk[i] = gray[i] > thr ? 1 : 0;
  const morph = (src, dil) => { const o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = dil ? 0 : 1; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = Math.min(h - 1, Math.max(0, y + dy)), xx = Math.min(w - 1, Math.max(0, x + dx)); const p = src[yy * w + xx]; if (dil ? p : !p) v = dil ? 1 : 0; } o[y * w + x] = v; } return o; };
  mk = morph(morph(mk, true), true); mk = morph(morph(mk, false), false);
  for (let i = 0; i < w * h; i++) gray[i] = mk[i] ? 255 : 0;
  thr = 127;
  const lab = new Int32Array(w * h).fill(-1); let best = -1, bestN = 0; const stack = [];
  for (let p = 0; p < w * h; p++) {
    if (gray[p] <= thr || lab[p] !== -1) continue;
    let n = 0; stack.push(p); lab[p] = p;
    while (stack.length) {
      const q = stack.pop(); n++; const x = q % w, y = (q / w) | 0;
      if (x > 0 && lab[q - 1] === -1 && gray[q - 1] > thr) { lab[q - 1] = p; stack.push(q - 1); }
      if (x < w - 1 && lab[q + 1] === -1 && gray[q + 1] > thr) { lab[q + 1] = p; stack.push(q + 1); }
      if (y > 0 && lab[q - w] === -1 && gray[q - w] > thr) { lab[q - w] = p; stack.push(q - w); }
      if (y < h - 1 && lab[q + w] === -1 && gray[q + w] > thr) { lab[q + w] = p; stack.push(q + w); }
    }
    if (n > bestN) { bestN = n; best = p; }
  }
  if (best < 0 || bestN < w * h * 0.15 || bestN > w * h * 0.97) return null;
  let tl = [0, 0, Infinity], tr = [0, 0, -Infinity], br = [0, 0, -Infinity], bl = [0, 0, Infinity];
  for (let p = 0; p < w * h; p++) {
    if (lab[p] !== best) continue;
    const x = p % w, y = (p / w) | 0;
    if (x + y < tl[2]) tl = [x, y, x + y];
    if (x + y > br[2]) br = [x, y, x + y];
    if (x - y > tr[2]) tr = [x, y, x - y];
    if (x - y < bl[2]) bl = [x, y, x - y];
  }
  const q = [tl, tr, br, bl].map(([x, y]) => [x / (w - 1 || 1), y / (h - 1 || 1)]);
  const area = Math.abs(polyArea(q));
  if (area < 0.15 || area > 0.96) return null;
  return q;
}
function polyArea(q) { let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; a += x1 * y2 - x2 * y1; } return a / 2; }
/* Solve homography mapping (u,v) → (x,y) for 4 point pairs */
function homography(src, dst) {
  const A = [], B = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i], [x, y] = dst[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); B.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); B.push(y);
  }
  for (let c = 0; c < 8; c++) { // Gaussian elimination with pivoting
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [B[c], B[p]] = [B[p], B[c]];
    for (let r = 0; r < 8; r++) { if (r === c) continue; const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; B[r] -= f * B[c]; }
  }
  const hh = B.map((b, i) => b / A[i][i]);
  return [...hh, 1];
}
/* Straighten the 4-corner area of a photo into a flat rectangle */
function warpQuad(c, qn) {
  const q = qn.map(([x, y]) => [x * c.width, y * c.height]);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2, H = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const k = Math.min(1, LIMITS.docSide / Math.max(W, H)); W = Math.max(10, Math.round(W * k)); H = Math.max(10, Math.round(H * k));
  const Hm = homography([[0, 0], [W, 0], [W, H], [0, H]], q);
  const src = c.getContext('2d').getImageData(0, 0, c.width, c.height), sd = src.data, sw = c.width, sh = c.height;
  const out = newCanvas(W, H); const octx = out.getContext('2d'); const od = octx.createImageData(W, H); const dd = od.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const z = Hm[6] * x + Hm[7] * y + 1;
      let sx = (Hm[0] * x + Hm[1] * y + Hm[2]) / z, sy = (Hm[3] * x + Hm[4] * y + Hm[5]) / z;
      sx = Math.min(sw - 1.001, Math.max(0, sx)); sy = Math.min(sh - 1.001, Math.max(0, sy));
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, o = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) dd[o + ch] = (sd[i00 + ch] * (1 - fx) + sd[i10 + ch] * fx) * (1 - fy) + (sd[i01 + ch] * (1 - fx) + sd[i11 + ch] * fx) * fy;
      dd[o + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}
/* Scan: per-photo corners (auto-detected, adjustable by dragging) */
const scanQuads = new WeakMap();   // File → {q, auto, thumb, w, h}
let scanToken = 0;
async function scanLoad(keep) {
  const box = $('#extra'); if (!box) return;
  const my = ++scanToken;
  for (const f of state.files) {
    if (scanQuads.has(f.file)) continue;
    try {
      const c = await fileToCanvas(f.file, 1, '#ffffff', 900);
      if (my !== scanToken) return;
      const q = detectQuad(c);
      scanQuads.set(f.file, { q: q || [[0, 0], [1, 0], [1, 1], [0, 1]], auto: !!q, thumb: c.toDataURL('image/jpeg', 0.75), w: c.width, h: c.height });
    } catch (e) { scanQuads.set(f.file, { q: [[0, 0], [1, 0], [1, 1], [0, 1]], auto: false, thumb: '', w: 1, h: 1, bad: true }); }
    renderScanGrid();
  }
  renderScanGrid();
}
function quadSvg(q) { return '<svg viewBox="0 0 1 1" preserveAspectRatio="none"><polygon points="' + q.map(p => p.join(',')).join(' ') + '" /></svg>'; }
function renderScanGrid() {
  const box = $('#extra'); if (!box) return;
  const fsel = $('[data-k="filter"]'); if (fsel && fsel.parentElement && !state.files.length) fsel.parentElement.classList.remove('hide');
  const items = state.files.map((f, i) => ({ f, i, s: scanQuads.get(f.file) }));
  if (!items.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<p class="hint2">' + esc(T('Check each page. Tap "Adjust corners" if the blue frame is not on the paper edges.')) + '</p><div class="sgrid">' + items.map(({ f, i, s }) => '<div class="scard">' +
    (s ? '<div class="sthumb"><span class="sbox"><img src="' + s.thumb + '" alt="">' + quadSvg(s.q) + '</span></div>' : '<div class="sthumb"><span class="spin"></span></div>') +
    '<div class="pnum">' + (i + 1) + ' · <small>' + esc(s ? (s.manual ? T('Adjusted') : s.auto ? T('Auto-detected') : T('Full photo')) : T('Checking…')) + '</small></div>' +
    (s && !s.bad ? '<button class="chip wide" data-adj="' + i + '">✥ ' + esc(T('Adjust corners')) + '</button>' : '') + '</div>').join('') + '</div>';
  box.querySelectorAll('[data-adj]').forEach(b => b.onclick = () => cornerEditor(state.files[+b.dataset.adj].file));
  renderLookPreviews().catch(() => {});
}
function cornerEditor(file) {
  const s = scanQuads.get(file); if (!s) return;
  let q = s.q.map(p => p.slice());
  openModal(T('Adjust corners'), '<div class="ced" id="ced"><img src="' + s.thumb + '" alt="" draggable="false"><svg viewBox="0 0 1 1" preserveAspectRatio="none" id="cedsvg"><polygon id="cedpoly"/></svg>' +
    [0, 1, 2, 3].map(i => '<div class="hnd" data-h="' + i + '" role="slider" aria-label="Corner ' + (i + 1) + '" tabindex="0"></div>').join('') + '</div><p class="mute center">' + esc(T('Drag the 4 circles onto the corners of the page.')) + '</p>',
    '<button class="chip" id="cfull">⬚ ' + esc(T('Whole photo')) + '</button><button class="chip" id="cauto">✨ ' + esc(T('Auto')) + '</button><button class="save" id="cdone">' + esc(T('Done')) + '</button>');
  const ed = $('#ced');
  const draw = () => {
    $('#cedpoly').setAttribute('points', q.map(p => p.join(',')).join(' '));
    ed.querySelectorAll('.hnd').forEach(h => { const p = q[+h.dataset.h]; h.style.left = p[0] * 100 + '%'; h.style.top = p[1] * 100 + '%'; });
  };
  ed.querySelectorAll('.hnd').forEach(h => {
    h.onpointerdown = e => {
      e.preventDefault(); h.setPointerCapture(e.pointerId);
      const move = ev => { const r = ed.getBoundingClientRect(); q[+h.dataset.h] = [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))]; draw(); };
      h.onpointermove = move; h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; };
    };
    h.onkeydown = e => { const d = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key]; if (!d) return; e.preventDefault(); const p = q[+h.dataset.h]; p[0] = Math.min(1, Math.max(0, p[0] + d[0])); p[1] = Math.min(1, Math.max(0, p[1] + d[1])); draw(); };
  });
  $('#cfull').onclick = () => { q = [[0, 0], [1, 0], [1, 1], [0, 1]]; draw(); };
  $('#cauto').onclick = async () => { const c = await fileToCanvas(file, 1, '#ffffff', 900); const a = detectQuad(c); if (a) { q = a; draw(); } else toast(T('Could not find the page edges – drag the corners yourself.')); };
  $('#cdone').onclick = () => { s.q = q; s.manual = true; lookCache.delete(file); closeModal(); renderScanGrid(); };
  draw();
}
/* OCR clean-up: enlarge small images, even out lighting, straighten slight tilt */
function estimateSkew(c) {
  const s = Math.min(1, 700 / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * s)), h = Math.max(1, Math.round(c.height * s));
  const sm = newCanvas(w, h); const sx = sm.getContext('2d'); sx.drawImage(c, 0, 0, w, h);
  const d = sx.getImageData(0, 0, w, h).data; const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0;
  const thr = otsu(gray); const pts = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (gray[y * w + x] < thr) pts.push(x - w / 2, y - h / 2);
  if (pts.length < 200) return 0;
  const step = Math.max(1, Math.floor(pts.length / 2 / 40000)) * 2;
  const score = deg => {
    const a = deg * Math.PI / 180, sn = Math.sin(a), cs = Math.cos(a), bins = new Float32Array(h * 2 + 4);
    for (let i = 0; i < pts.length; i += step) { const yy = Math.round(-pts[i] * sn + pts[i + 1] * cs + h); if (yy >= 0 && yy < bins.length) bins[yy]++; }
    let s2 = 0; for (const b of bins) s2 += b * b; return s2;
  };
  let best = 0, bs = -1;
  for (let a = -6; a <= 6; a += 0.5) { const v = score(a); if (v > bs) { bs = v; best = a; } }
  for (let a = best - 0.4; a <= best + 0.4; a += 0.1) { const v = score(a); if (v > bs) { bs = v; best = a; } }
  return Math.abs(best) < 0.15 ? 0 : best;
}
function rotateCanvas(c, deg) {
  const a = deg * Math.PI / 180, cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
  const W = Math.round(c.width * cs + c.height * sn), H = Math.round(c.width * sn + c.height * cs);
  const out = newCanvas(W, H, '#ffffff'); const ctx = out.getContext('2d');
  ctx.translate(W / 2, H / 2); ctx.rotate(a); ctx.drawImage(c, -c.width / 2, -c.height / 2);
  return out;
}
function prepForOcr(c) {
  const long = Math.max(c.width, c.height);
  if (long < 1800) { const k = Math.min(2.5, 2200 / long); const u = newCanvas(c.width * k, c.height * k, '#ffffff'); const ux = u.getContext('2d'); ux.imageSmoothingQuality = 'high'; ux.drawImage(c, 0, 0, u.width, u.height); c = u; }
  const ang = estimateSkew(c);
  if (ang) c = rotateCanvas(c, -ang);
  return docFilter(c, 'enhance');
}

/* ---------- Tool runners: each returns [{name, blob, info?}] ---------- */
async function runImgConvert(files, o, st) {
  const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[o.fmt];
  const out = [];
  for (let i = 0; i < files.length; i++) {
    st(T('Converting') + ' ' + (i + 1) + ' / ' + files.length + '…', i / files.length); await tick();
    const c = await fileToCanvas(files[i], o.scale / 100, o.fmt === 'jpg' ? '#ffffff' : null);
    out.push({ name: base(files[i].name) + '.' + o.fmt, blob: await canvasToBlob(c, mime, o.q / 100), info: c.width + '×' + c.height + ' px' });
  }
  return out;
}

const RESIZE_PRESETS = {
  custom: null,
  passport: { w: 413, h: 531, fit: 'crop', max: '', min: '' },
  photo50: { w: 200, h: 230, fit: 'crop', max: '50', min: '10' },
  sign20: { w: 140, h: 60, fit: 'fit', max: '20', min: '' },
  kb100: { w: '', h: '', fit: 'fit', max: '100', min: '' },
  kb50: { w: '', h: '', fit: 'fit', max: '50', min: '' },
  kb20: { w: '', h: '', fit: 'fit', max: '20', min: '' }
};
function drawResized(img, W, H, fit, bg) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const c = newCanvas(W, H, bg); const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (fit === 'stretch') ctx.drawImage(img, 0, 0, c.width, c.height);
  else if (fit === 'crop') { const k = Math.max(c.width / iw, c.height / ih); const sw = c.width / k, sh = c.height / k; ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, c.width, c.height); }
  else { const k = Math.min(c.width / iw, c.height / ih); const dw = iw * k, dh = ih * k; ctx.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh); }
  return c;
}
async function runResize(files, o, st) {
  const out = [];
  const W0 = parseInt(o.w, 10) || 0, H0 = parseInt(o.h, 10) || 0;
  const maxKB = parseFloat(o.max) || 0, minKB = parseFloat(o.min) || 0;
  if (maxKB && minKB && minKB >= maxKB) throw new Error('Minimum size must be smaller than maximum size.');
  const fmt = (maxKB || minKB) ? 'jpg' : o.fmt;
  const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
  for (let i = 0; i < files.length; i++) {
    st(T('Resizing') + ' ' + (i + 1) + ' / ' + files.length + '…', i / files.length); await tick();
    const img = await fileToImage(files[i]);
    try {
      const iw = img.naturalWidth, ih = img.naturalHeight;
      let W = W0, H = H0;
      if (W && !H) H = Math.round(ih * W / iw); else if (H && !W) W = Math.round(iw * H / ih); else if (!W && !H) { W = iw; H = ih; }
      const fixed = !!(W0 || H0);
      let c = drawResized(img, W, H, (W0 && H0) ? o.fit : 'stretch', '#ffffff');
      let blob, warn = '';
      if (!maxKB && !minKB) blob = await canvasToBlob(c, mime, 0.92);
      else {
        const lim = maxKB ? maxKB * 1024 : Infinity;
        const best = async cv => { // highest quality that fits under the limit
          let lo = 0.05, hi = 0.95, good = null;
          const top = await canvasToBlob(cv, mime, hi); if (top.size <= lim) return top;
          for (let k = 0; k < 8; k++) { const q = (lo + hi) / 2; const b = await canvasToBlob(cv, mime, q); if (b.size <= lim) { good = b; lo = q; } else hi = q; }
          return good;
        };
        blob = await best(c);
        let tries = 0;
        while (!blob && !fixed && tries < 20) { tries++; c = drawResized(img, c.width * 0.85, c.height * 0.85, 'stretch', '#ffffff'); blob = await best(c); }
        if (!blob) { blob = await canvasToBlob(c, mime, 0.05); warn = ' · ⚠️ could not get under ' + maxKB + ' KB at this pixel size'; }
        if (minKB && blob.size < minKB * 1024) {
          const b1 = await canvasToBlob(c, mime, 1);
          if (b1.size <= lim) blob = b1;
          if (blob.size < minKB * 1024) warn += ' · ⚠️ smaller than ' + minKB + ' KB minimum – try a bigger pixel size';
        }
      }
      out.push({ name: base(files[i].name) + '-' + c.width + 'x' + c.height + '.' + fmt, blob, info: c.width + '×' + c.height + ' px' + warn });
    } finally { URL.revokeObjectURL(img._url); }
  }
  return out;
}

async function scanPage(files, i, o, st) {
  st(T('Processing page') + ' ' + (i + 1) + ' / ' + files.length + '…', i / files.length); await tick();
  let c = await fileToCanvas(files[i], 1, '#ffffff', LIMITS.docSide);
  const s = scanQuads.get(files[i]);
  let q = s && (s.manual || o.crop === 'on') ? s.q : null;
  if (!s && o.crop === 'on') q = detectQuad(c);
  const full = q && q.every((p, j) => Math.abs(p[0] - [0, 1, 1, 0][j]) < 0.005 && Math.abs(p[1] - [0, 0, 1, 1][j]) < 0.005);
  if (q && !full) { st(T('Straightening page') + ' ' + (i + 1) + '…', (i + 0.4) / files.length); await tick(); c = warpQuad(c, q); }
  st(T('Cleaning page') + ' ' + (i + 1) + '…', (i + 0.7) / files.length); await tick();
  // enlarge small / low-resolution pages to about 300 dpi for A4 (2480 px on the short side) so letters stay smooth
  const short = Math.min(c.width, c.height), target = Math.min(2480, Math.sqrt(LIMITS.maxPixels / (c.width / c.height + c.height / c.width) / 1.1) | 0);
  if (o.filter !== 'original' && short < target * 0.9) {
    const k = target / short, u = newCanvas(c.width * k, c.height * k, '#ffffff'), ux = u.getContext('2d');
    ux.imageSmoothingQuality = 'high'; ux.drawImage(c, 0, 0, u.width, u.height); c = u;
  }
  c = docFilter(c, o.filter);
  if (o.crop === 'on') { const ang = estimateSkew(c); if (Math.abs(ang) >= 0.3) c = rotateCanvas(c, -ang); }  // level the text lines
  return c;
}
async function runScanImages(files, o, st) {
  const out = [], mime = o.fmt === 'png' ? 'image/png' : 'image/jpeg';
  for (let i = 0; i < files.length; i++) {
    const c = await scanPage(files, i, o, st);
    out.push({ name: base(files[i].name) + '-scan.' + o.fmt, blob: await canvasToBlob(c, mime, 0.94), info: c.width + '×' + c.height + ' px' });
  }
  return out;
}
async function runScan(files, o, st) {
  await load('pdflib');
  const pdf = await PDFLib.PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    const c = await scanPage(files, i, o, st);
    const img = await pdf.embedJpg(await jpegBytes(c, 0.9));
    const [pw, ph] = o.page === 'fit' ? [c.width * 0.75, c.height * 0.75] : (c.width > c.height ? [A4[1], A4[0]] : A4);
    const page = pdf.addPage([pw, ph]);
    const m = o.page === 'fit' ? 0 : 14, k = Math.min((pw - 2 * m) / img.width, (ph - 2 * m) / img.height);
    page.drawImage(img, { x: (pw - img.width * k) / 2, y: (ph - img.height * k) / 2, width: img.width * k, height: img.height * k });
  }
  return [{ name: 'scan-' + new Date().toISOString().slice(0, 10) + '.pdf', blob: pdfBlob(await pdf.save()), info: files.length + ' page' + (files.length > 1 ? 's' : '') }];
}
async function runImgToPdf(files, o, st) {
  await load('pdflib');
  const pdf = await PDFLib.PDFDocument.create();
  const m = +o.margin;
  for (let i = 0; i < files.length; i++) {
    st(T('Adding image') + ' ' + (i + 1) + ' / ' + files.length + '…', i / files.length); await tick();
    const c = await fileToCanvas(files[i], 1, '#ffffff', LIMITS.docSide);
    const img = await pdf.embedJpg(await jpegBytes(c, 0.92));
    let pw, ph;
    if (o.page === 'fit') { pw = c.width * 0.75 + 2 * m; ph = c.height * 0.75 + 2 * m; }
    else { [pw, ph] = c.width > c.height ? [A4[1], A4[0]] : A4; }
    const page = pdf.addPage([pw, ph]);
    const k = Math.min((pw - 2 * m) / img.width, (ph - 2 * m) / img.height);
    page.drawImage(img, { x: (pw - img.width * k) / 2, y: (ph - img.height * k) / 2, width: img.width * k, height: img.height * k });
  }
  return [{ name: files.length === 1 ? base(files[0].name) + '.pdf' : 'images.pdf', blob: pdfBlob(await pdf.save()) }];
}

async function runPdfToImg(files, o, st) {
  const out = [], mime = o.fmt === 'png' ? 'image/png' : 'image/jpeg';
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const doc = await openPdfJs(f);
    for (let i = 1; i <= doc.numPages; i++) {
      st(f.name + ': ' + T('page') + ' ' + i + ' / ' + doc.numPages + '…', (fi + i / doc.numPages) / files.length);
      const c = await renderPdfPage(doc, i, +o.scale);
      out.push({ name: base(f.name) + '-page-' + i + '.' + o.fmt, blob: await canvasToBlob(c, mime, 0.92), info: c.width + '×' + c.height + ' px' });
      c.width = c.height = 0;
    }
    closePdf(doc);
  }
  return out;
}

async function runWordToPdf(files, o, st) {
  if (o.mode === 'print') return printDocx(files[0], st);
  await load('pdflib');
  const out = [];
  for (const f of files) {
    const pages = await docxToPages(f, st);
    st(T('Building PDF…'), 0.97);
    const pdf = await PDFLib.PDFDocument.create();
    const font = await pdf.embedFont(PDFLib.StandardFonts.Helvetica);
    for (const { canvas, words } of pages) {
      const img = await pdf.embedJpg(await jpegBytes(canvas, 0.9));
      const p = pdf.addPage(A4);
      p.drawImage(img, { x: 0, y: 0, width: A4[0], height: A4[1] });
      // Invisible text layer → text can be selected, copied and searched
      const k = A4[0] / 794;
      for (const w of words) {
        const t = w.t.replace(/[^\x20-\x7E -ÿ]/g, '');
        if (!t) continue;
        try {
          const w1 = font.widthOfTextAtSize(t, 1); if (!w1) continue;
          const size = Math.max(1, Math.min((w.w * k) / w1, w.h * k * 1.3));
          p.drawText(t, { x: w.x * k, y: A4[1] - (w.y + w.h) * k + w.h * k * 0.22, size, font, opacity: 0 });
        } catch (e) { /* character not supported by the built-in font – skip */ }
      }
    }
    out.push({ name: base(f.name) + '.pdf', blob: pdfBlob(await pdf.save()), info: pages.length + ' page' + (pages.length > 1 ? 's' : '') });
  }
  return out;
}
/* Best quality: the browser's own "Save as PDF" – real, sharp text in every language */
async function printDocx(file, st) {
  if (inClaude) throw new Error('This mode works on the live website (it uses your browser’s Print → Save as PDF). Inside the Claude preview, use "Quick" mode.');
  if (!/\.docx$/i.test(file.name)) throw new Error('"' + file.name + '" is not a .docx file. Old .doc files are not supported – save it as .docx first.');
  await load('mammoth');
  st(T('Reading Word file…'), 0.3);
  const html = (await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() })).value || '<p></p>';
  const css = [...document.styleSheets].map(() => '').join('');
  const fr = document.createElement('iframe'); fr.className = 'printframe'; fr.setAttribute('aria-hidden', 'true');
  document.body.appendChild(fr);
  const d = fr.contentDocument;
  d.open();
  d.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(base(file.name)) + '</title><style>' + css +
    '@page{size:A4;margin:19mm 20mm}body{margin:0;font:11pt/1.5 Calibri,Carlito,"Noto Sans","Noto Sans Devanagari",Arial,sans-serif;color:#000}p{margin:0 0 6pt}h1{font-size:18pt}h2{font-size:15pt}h3{font-size:13pt}img{max-width:100%;height:auto}table{border-collapse:collapse;width:100%;margin:0 0 8pt;page-break-inside:auto}tr{page-break-inside:avoid}td,th{border:1px solid #888;padding:3pt 5pt;vertical-align:top}ul,ol{margin:0 0 6pt;padding-left:20pt}</style></head><body>' + html + '</body></html>');
  d.close();
  await new Promise(r => setTimeout(r, 300));
  await Promise.all([...d.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  st(T('Opening print window…'), 0.9);
  try { fr.contentWindow.focus(); fr.contentWindow.print(); }
  catch (e) { fr.remove(); throw new Error('Printing is blocked here. Use "Quick" mode instead.'); }
  setTimeout(() => fr.remove(), 60000);
  const out = []; out.msg = T('In the print window, choose "Save as PDF" as the printer, then tap Save / Download.');
  return out;
}
async function runWordToImg(files, o, st) {
  const out = [], mime = o.fmt === 'png' ? 'image/png' : 'image/jpeg';
  for (const f of files) {
    const pages = await docxToPages(f, st);
    for (let i = 0; i < pages.length; i++) out.push({ name: base(f.name) + '-page-' + (i + 1) + '.' + o.fmt, blob: await canvasToBlob(pages[i].canvas, mime, 0.92) });
  }
  return out;
}

async function pdfTextPages(doc, f, st) {
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    st(f.name + ': ' + T('page') + ' ' + i + ' / ' + doc.numPages + '…', i / doc.numPages);
    const tc = await (await doc.getPage(i)).getTextContent();
    let t = ''; for (const it of tc.items) if ('str' in it) t += it.str + (it.hasEOL ? '\n' : '');
    pages.push(t);
  }
  return pages;
}

async function runPdfToWord(files, o, st) {
  const out = [];
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    let blocks;
    if (o.mode === 'ocr') {
      const w = await getOcr(o.lang, st); const texts = [];
      const total = await countPages([f]);
      for await (const src of ocrSources([f], st, () => texts.length / total)) {
        st(f.name + ': ' + T('recognising text on page') + ' ' + (texts.length + 1) + ' / ' + total + '…', (texts.length + 0.5) / total);
        texts.push((await w.recognize(prepForOcr(src.canvas), { rotateAuto: true })).data.text);
      }
      blocks = ocrTextToBlocks(texts);
    } else {
      const doc = await openPdfJs(f);
      blocks = [];
      if (o.mode === 'text') {
        let any = false;
        for (let i = 1; i <= doc.numPages; i++) {
          st(f.name + ': ' + T('page') + ' ' + i + ' / ' + doc.numPages + '…', (fi + i / doc.numPages) / files.length);
          const page = await doc.getPage(i);
          const pb = await pdfPageBlocks(page); page.cleanup();
          if (pb.length) any = true; else pb.push({ type: 'p', text: '' });
          pb[0].pageBreak = i > 1;
          blocks.push(...pb);
        }
        if (!any) { closePdf(doc); throw new Error('No text found in "' + f.name + '". It is probably a scanned PDF – choose "Scanned PDF (OCR)" or "Keep exact look".'); }
      } else {
        for (let i = 1; i <= doc.numPages; i++) {
          st(f.name + ': ' + T('page') + ' ' + i + ' / ' + doc.numPages + '…', (fi + i / doc.numPages) / files.length);
          const c = await renderPdfPage(doc, i, 2);
          blocks.push({ type: 'img', bytes: await jpegBytes(c, 0.88), ext: 'jpeg', w: c.width, h: c.height, pageBreak: i > 1 });
          c.width = c.height = 0;
        }
      }
      closePdf(doc);
    }
    st(T('Building Word file…'), 0.99);
    out.push({ name: base(f.name) + '.docx', blob: await buildDocx(blocks) });
  }
  return out;
}
async function runImgToWord(files, o, st) {
  const blocks = [];
  for (let i = 0; i < files.length; i++) {
    st(T('Adding image') + ' ' + (i + 1) + ' / ' + files.length + '…', i / files.length); await tick();
    const c = await fileToCanvas(files[i], 1, '#ffffff', LIMITS.docSide);
    blocks.push({ type: 'img', bytes: await jpegBytes(c, 0.92), ext: 'jpeg', w: c.width, h: c.height, pageBreak: o.layout === 'page' && i > 0 });
  }
  st(T('Building Word file…'), 0.97);
  return [{ name: files.length === 1 ? base(files[0].name) + '.docx' : 'images.docx', blob: await buildDocx(blocks) }];
}

async function runPdfToText(files, o, st) {
  const out = [];
  for (const f of files) {
    const pdoc = await openPdfJs(f); const pages = await pdfTextPages(pdoc, f, st); closePdf(pdoc);
    const txt = pages.join('\n\n').trim();
    if (!txt) throw new Error('No text found in "' + f.name + '". It is probably a scanned PDF – use the OCR tool instead.');
    out.push({ name: base(f.name) + '.txt', blob: new Blob([txt + '\n'], { type: 'text/plain' }) });
  }
  return out;
}

async function runOcr(files, o, st) {
  const w = await getOcr(o.lang, st);
  const texts = [], pdfs = [];
  let n = 0;
  const total = await countPages(files);
  for await (const src of ocrSources(files, st, () => n / total)) {
    n++; st(T('Recognising text: page') + ' ' + n + ' / ' + total + '…', (n - 0.5) / total);
    const r = await w.recognize(prepForOcr(src.canvas), { rotateAuto: true }, { text: true, pdf: o.out === 'pdf' });
    texts.push(r.data.text || '');
    if (o.out === 'pdf') pdfs.push(Uint8Array.from(r.data.pdf));
  }
  if (!texts.join('').trim() && o.out !== 'pdf') throw new Error('No text could be recognised. Try a clearer, straighter photo, or pick the right language.');
  const nm = files.length === 1 ? base(files[0].name) : 'ocr';
  if (o.out === 'txt') return [{ name: nm + '-text.txt', blob: new Blob([texts.map(t => ocrTextToBlocks([t]).map(b => b.text).join('\n\n')).join('\n\n').trim() + '\n'], { type: 'text/plain' }) }];
  if (o.out === 'docx') return [{ name: nm + '-text.docx', blob: await buildDocx(ocrTextToBlocks(texts)) }];
  await load('pdflib');
  st(T('Building searchable PDF…'), 0.98);
  const outPdf = await PDFLib.PDFDocument.create();
  for (const b of pdfs) { const d = await PDFLib.PDFDocument.load(b); (await outPdf.copyPages(d, d.getPageIndices())).forEach(p => outPdf.addPage(p)); }
  return [{ name: nm + '-searchable.pdf', blob: pdfBlob(await outPdf.save()), info: n + ' page' + (n > 1 ? 's' : '') }];
}
async function countPages(files) {
  let n = 0;
  for (const f of files) {
    if (isPdf(f)) { try { const d = await openPdfJs(f); n += d.numPages; closePdf(d); } catch (e) { n += 1; } }
    else n++;
  }
  return Math.max(1, n);
}
/* Smart compression: shrink and re-encode only the pictures inside the PDF – text stays sharp and selectable */
async function smartCompress(file, maxSide, q, st, label, frac0, fracSpan) {
  await load('pdflib');
  const { PDFName, PDFRawStream, PDFArray, PDFRef, decodePDFRawStream } = PDFLib;
  const doc = await openPdfLib(file);
  const ctx = doc.context;
  const N = name => PDFName.of(name);
  const imgs = ctx.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Image'));
  let done = 0, changed = 0;
  for (const [ref, obj] of imgs) {
    done++;
    if (done % 3 === 1) { st(label + ' ' + T('image') + ' ' + done + ' / ' + imgs.length + '…', frac0 + fracSpan * done / imgs.length); await tick(); }
    try {
      const dict = obj.dict, L = k => ctx.lookup(dict.get(N(k)));
      if (dict.get(N('ImageMask')) || dict.get(N('Decode')) || dict.get(N('Mask'))) continue;
      const w = L('Width').asNumber(), h = L('Height').asNumber(), bpc = L('BitsPerComponent') ? L('BitsPerComponent').asNumber() : 8;
      if (w * h < 40000) continue;
      const fl = L('Filter'); const filters = fl instanceof PDFArray ? fl.asArray().map(x => ctx.lookup(x).toString()) : fl ? [fl.toString()] : [];
      const cs = L('ColorSpace'); let csName = cs instanceof PDFName ? cs.toString() : null;
      if (cs instanceof PDFArray && ctx.lookup(cs.get(0)) === N('ICCBased')) { // ICC colour profile: treat as plain RGB / gray
        const icc = ctx.lookup(cs.get(1)); const nc = icc && icc.dict && ctx.lookup(icc.dict.get(N('N')));
        csName = nc && nc.asNumber() === 3 ? '/DeviceRGB' : nc && nc.asNumber() === 1 ? '/DeviceGray' : null;
      }
      if (csName !== '/DeviceRGB' && csName !== '/DeviceGray') continue;
      const smask = dict.get(N('SMask'));
      let c;
      if (filters.length === 1 && filters[0] === '/DCTDecode') {
        const url = URL.createObjectURL(new Blob([obj.contents], { type: 'image/jpeg' }));
        try { const im = new Image(); im.src = url; await im.decode(); c = newCanvas(im.naturalWidth, im.naturalHeight); c.getContext('2d').drawImage(im, 0, 0); }
        finally { URL.revokeObjectURL(url); }
      } else if (filters.length === 1 && filters[0] === '/FlateDecode' && bpc === 8 && !dict.get(N('DecodeParms'))) {
        const raw = decodePDFRawStream(obj).decode(); const comps = csName === '/DeviceRGB' ? 3 : 1;
        if (raw.length < w * h * comps) continue;
        c = newCanvas(w, h); const cx = c.getContext('2d'); const id = cx.createImageData(w, h); const dd = id.data;
        for (let i = 0, j = 0; i < w * h; i++, j += comps) { dd[i * 4] = raw[j]; dd[i * 4 + 1] = raw[j + (comps - 1 ? 1 : 0)]; dd[i * 4 + 2] = raw[j + (comps - 1 ? 2 : 0)]; dd[i * 4 + 3] = 255; }
        cx.putImageData(id, 0, 0);
      } else continue;
      let k = smask ? 1 : Math.min(1, maxSide / Math.max(c.width, c.height));
      let target = c;
      if (k < 1) { target = newCanvas(c.width * k, c.height * k, '#ffffff'); const tx = target.getContext('2d'); tx.imageSmoothingQuality = 'high'; tx.drawImage(c, 0, 0, target.width, target.height); }
      const bytes = await jpegBytes(target, q);
      if (bytes.length >= obj.contents.length * 0.9) continue;
      const nd = { Type: 'XObject', Subtype: 'Image', Width: target.width, Height: target.height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' };
      if (smask instanceof PDFRef) nd.SMask = smask;
      ctx.assign(ref, ctx.stream(bytes, nd));
      changed++;
      c.width = c.height = 0;
    } catch (e) { /* unusual image – leave it unchanged */ }
  }
  return { bytes: await doc.save({ useObjectStreams: true }), changed, images: imgs.length };
}
const SMART_LADDER = [[2400, 0.8], [2000, 0.72], [1700, 0.66], [1400, 0.58], [1150, 0.5], [950, 0.42], [800, 0.36], [650, 0.3]];
const COMPRESS_LADDER = [[2.0, 0.8], [1.7, 0.72], [1.4, 0.64], [1.15, 0.56], [0.95, 0.48], [0.8, 0.42], [0.65, 0.35], [0.5, 0.3]];
async function rasterisePdf(doc, scale, q, st, label) {
  const pdf = await PDFLib.PDFDocument.create();
  for (let i = 1; i <= doc.numPages; i++) {
    st(label + ' ' + T('page') + ' ' + i + ' / ' + doc.numPages + '…', i / doc.numPages);
    const c = await renderPdfPage(doc, i, scale);
    const img = await pdf.embedJpg(await jpegBytes(c, q));
    const p = pdf.addPage(c._pt);
    p.drawImage(img, { x: 0, y: 0, width: c._pt[0], height: c._pt[1] });
    c.width = c.height = 0;
  }
  return pdf.save();
}
async function runCompress(files, o, st) {
  await load('pdflib');
  const out = [];
  const lvl = { low: 0, medium: 2, strong: 4, extreme: 6 }[o.level];
  for (const f of files) {
    const target = (parseFloat(o.target) || 0) * 1024;
    let bytes = null, how = '';
    if (o.method !== 'image') {
      if (target) {
        for (let i = 1; i < SMART_LADDER.length; i += 2) {
          const r = await smartCompress(f, SMART_LADDER[i][0], SMART_LADDER[i][1], st, T('Try') + ' ' + ((i + 1) / 2) + ':', 0, 0.5);
          if (!bytes || r.bytes.length < bytes.length) bytes = r.bytes;
          if (bytes.length <= target || !r.images) break;
        }
        how = T('text kept');
      } else {
        const r = await smartCompress(f, SMART_LADDER[lvl][0], SMART_LADDER[lvl][1], st, T('Compressing'), 0, 1);
        bytes = r.bytes; how = r.images ? T('text kept') : T('no pictures to shrink');
      }
    }
    if (o.method === 'image' || (target && bytes.length > target)) {
      const doc = await openPdfJs(f);
      if (target) {
        let idx = 1;
        while (true) {
          const [s, q] = COMPRESS_LADDER[idx];
          const b = await rasterisePdf(doc, s, q, st, T('Try') + ' ' + idx + ':');
          if (!bytes || b.length < bytes.length) { bytes = b; how = T('pages turned into images'); }
          if (b.length <= target || idx === COMPRESS_LADDER.length - 1) break;
          idx++;
        }
      } else { bytes = await rasterisePdf(doc, ...COMPRESS_LADDER[lvl], st, T('Compressing')); how = T('pages turned into images'); }
      closePdf(doc);
    }
    let info, blob = pdfBlob(bytes);
    if (bytes.length >= f.size * 0.98) { blob = f; info = T('Already well compressed – kept the original'); }
    else info = fmtSize(f.size) + ' → ' + fmtSize(bytes.length) + ' (−' + Math.round(100 - bytes.length / f.size * 100) + '%) · ' + how;
    if (target && blob.size > target) info += ' · ⚠️ ' + T('could not reach') + ' ' + o.target + ' KB';
    out.push({ name: base(f.name) + '-compressed.pdf', blob, info });
  }
  return out;
}

async function runMerge(files, o, st) {
  if (files.length < 2) throw new Error('Add at least 2 PDF files to merge.');
  await load('pdflib');
  const out = await PDFLib.PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    st(T('Merging') + ' ' + (i + 1) + ' / ' + files.length + '…', i / files.length);
    const src = await openPdfLib(files[i]);
    (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
  }
  return [{ name: 'merged.pdf', blob: pdfBlob(await out.save()), info: out.getPageCount() + ' pages' }];
}

async function runSplit(files, o, st) {
  const out = [];
  for (const f of files) {
    const src = await openPdfLib(f), n = src.getPageCount();
    let groups;
    if (o.mode === 'each') groups = [...Array(n).keys()].map(i => ({ label: String(i + 1), idx: [i] }));
    else if (o.mode === 'groups') { if (!o.range.trim()) throw new Error('Enter page ranges, e.g. 1-3, 4-6'); groups = rangeGroups(o.range, n); }
    else { if (!o.range.trim()) throw new Error('Enter the pages to extract, e.g. 1-3, 5'); groups = [{ label: o.range.replace(/\s+/g, ''), idx: parsePages(o.range, n) }]; }
    for (let g = 0; g < groups.length; g++) {
      st(f.name + ': ' + T('file') + ' ' + (g + 1) + ' / ' + groups.length + '…', g / groups.length);
      const d = await PDFLib.PDFDocument.create();
      (await d.copyPages(src, groups[g].idx)).forEach(p => d.addPage(p));
      out.push({ name: base(f.name) + '-pages-' + groups[g].label.replace(/,/g, '_') + '.pdf', blob: pdfBlob(await d.save()) });
    }
  }
  return out;
}

async function runPageNumbers(files, o, st) {
  await load('pdflib');
  const out = [];
  for (const f of files) {
    st('Numbering ' + f.name + '…');
    const d = await openPdfLib(f);
    const font = await d.embedFont(PDFLib.StandardFonts.Helvetica);
    const pages = d.getPages(), size = +o.size, start = parseInt(o.start, 10) || 1;
    const skip = o.skip === 'yes' ? 1 : 0, N = pages.length - skip + start - 1;
    pages.forEach((p, i) => {
      if (i < skip) return;
      const num = i - skip + start;
      const txt = { n: String(num), page: 'Page ' + num, of: num + ' / ' + N, pageof: 'Page ' + num + ' of ' + N }[o.fmt];
      const { width, height } = p.getSize(), tw = font.widthOfTextAtSize(txt, size), m = 24;
      const x = o.pos.endsWith('c') ? (width - tw) / 2 : o.pos.endsWith('r') ? width - m - tw : m;
      const y = o.pos.startsWith('t') ? height - m - size : m;
      p.drawText(txt, { x, y, size, font, color: PDFLib.rgb(0.2, 0.2, 0.2) });
    });
    out.push({ name: base(f.name) + '-numbered.pdf', blob: pdfBlob(await d.save()) });
  }
  return out;
}

/* Organize: visual page grid */
let orgToken = 0;
async function organizeLoad(keep) {
  if (keep === true && state.pages.length) { renderPageGrid(); return; }
  const box = $('#extra'); const my = ++orgToken; state.pages = [];
  box.innerHTML = '';
  const f = state.files[0] && state.files[0].file; if (!f) return;
  const st = m => setStatus(m, 'busy');
  try {
    st(T('Loading pages…'));
    const doc = await openPdfJs(f);
    for (let i = 1; i <= doc.numPages; i++) {
      if (my !== orgToken) return;
      const page = await doc.getPage(i); const v1 = page.getViewport({ scale: 1 });
      const c = await renderPdfPage(doc, i, Math.min(1, 240 / v1.width));
      state.pages.push({ src: i - 1, rot: 0, del: false, url: c.toDataURL('image/jpeg', 0.7) });
      if (i % 6 === 0 || i === doc.numPages) { renderPageGrid(); st(T('Loading pages…') + ' ' + i + '/' + doc.numPages); }
    }
    if (my === orgToken) setStatus(T('Tap the buttons under each page to rotate, delete or move it.'));
  } catch (e) { if (my === orgToken) setStatus(e.message, 'err'); }
}
function renderPageGrid() {
  const box = $('#extra'); if (!box) return;
  const P = state.pages, n = P.length;
  box.innerHTML = '<div class="pbar"><button class="chip" data-g="rotall">⟳ ' + esc(T('Rotate all')) + '</button><button class="chip" data-g="reset">↺ ' + esc(T('Reset')) + '</button><span class="mute">' + P.filter(p => !p.del).length + ' / ' + n + ' ' + esc(T('pages kept')) + '</span></div>' +
    '<div class="pgrid">' + P.map((p, i) => '<div class="pcard' + (p.del ? ' del' : '') + '"><div class="pthumb"><img src="' + p.url + '" style="transform:rotate(' + p.rot + 'deg)" alt=""></div>' +
      '<div class="pnum">' + (i + 1) + (p.src !== i ? ' <small>(' + (p.src + 1) + ')</small>' : '') + '</div>' +
      '<div class="pbtns"><button class="ib" data-p="l" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move left">←</button><button class="ib" data-p="r" data-i="' + i + '" aria-label="Rotate">⟳</button>' +
      '<button class="ib' + (p.del ? ' on' : '') + '" data-p="d" data-i="' + i + '" aria-label="Delete">' + (p.del ? '↺' : '🗑') + '</button><button class="ib" data-p="m" data-i="' + i + '"' + (i === n - 1 ? ' disabled' : '') + ' aria-label="Move right">→</button></div></div>').join('') + '</div>';
  box.querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
    const i = +b.dataset.i, a = b.dataset.p;
    if (a === 'r') P[i].rot = (P[i].rot + 90) % 360;
    else if (a === 'd') P[i].del = !P[i].del;
    else if (a === 'l') [P[i - 1], P[i]] = [P[i], P[i - 1]];
    else [P[i + 1], P[i]] = [P[i], P[i + 1]];
    renderPageGrid();
  });
  box.querySelectorAll('[data-g]').forEach(b => b.onclick = () => {
    if (b.dataset.g === 'rotall') P.forEach(p => p.rot = (p.rot + 90) % 360);
    else { P.sort((x, y) => x.src - y.src); P.forEach(p => { p.rot = 0; p.del = false; }); }
    renderPageGrid();
  });
}
async function runOrganize(files, o, st) {
  const P = state.pages || [];
  if (!P.length) throw new Error('Pages are still loading – please wait a moment.');
  const keep = P.filter(p => !p.del);
  if (!keep.length) throw new Error('You cannot delete every page.');
  st(T('Saving changes…'), 0.5);
  const src = await openPdfLib(files[0]);
  const d = await PDFLib.PDFDocument.create();
  const copied = await d.copyPages(src, keep.map(p => p.src));
  copied.forEach((pg, i) => { pg.setRotation(PDFLib.degrees((pg.getRotation().angle + keep[i].rot) % 360)); d.addPage(pg); });
  return [{ name: base(files[0].name) + '-organized.pdf', blob: pdfBlob(await d.save()), info: keep.length + ' pages' }];
}

/* ---------- PDF editor: Sign PDF + Edit & fill PDF ---------- */
const ed = { doc: null, src: null, file: null, isImage: false, pageNo: 1, n: 0, objs: [], sel: null, fields: [], widgets: {}, runs: {}, sizes: {}, token: 0, sig: null, tool: null, mode: 'move', undo: [], vp: {}, ocr: {} };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ED_COLORS = { black: '#111111', blue: '#1d3fbf', red: '#c81e1e' };
const uid = () => Math.random().toString(36).slice(2);
function todayStr() { const d = new Date(); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear(); }
function snap() { ed.undo.push(JSON.stringify(ed.objs)); if (ed.undo.length > 40) ed.undo.shift(); }
function undo() { if (!ed.undo.length) return; ed.objs = JSON.parse(ed.undo.pop()); ed.sel = null; drawObjs(); }

function describeField(fl) {
  const P = PDFLib; const name = fl.getName();
  try {
    if (fl instanceof P.PDFTextField) return { name, type: 'text', value: fl.getText() || '', multi: fl.isMultiline() };
    if (fl instanceof P.PDFCheckBox) return { name, type: 'check', value: fl.isChecked() };
    if (fl instanceof P.PDFDropdown || fl instanceof P.PDFOptionList) return { name, type: 'drop', options: fl.getOptions(), value: (fl.getSelected() || [])[0] || '' };
    if (fl instanceof P.PDFRadioGroup) return { name, type: 'radio', options: fl.getOptions(), value: fl.getSelected() || '' };
  } catch (e) {}
  return null;
}

async function editorLoad(keep) {
  const box = $('#extra'); if (!box) return;
  const f = state.files[0] && state.files[0].file;
  if (!f) { box.innerHTML = ''; ed.file = null; return; }
  if (keep === true && ed.file === f && ed.doc) { renderEditor(); return; }
  const my = ++ed.token;
  Object.assign(ed, { file: f, objs: [], sel: null, pageNo: 1, fields: [], widgets: {}, runs: {}, sizes: {}, undo: [], vp: {}, ocr: {}, tool: state.tool.id });
  box.innerHTML = '<p class="mute">' + esc(T('Loading pages…')) + '</p>';
  try {
    if (ed.doc) closePdf(ed.doc);
    ed.doc = null;
    await load('pdflib'); await load('pdfjs');
    ed.isImage = !isPdf(f);
    if (ed.isImage) { // a photo / scan of a form → one-page PDF
      const c = await fileToCanvas(f, 1, '#ffffff', capSide(2600));
      const pdf = await PDFLib.PDFDocument.create();
      const img = await pdf.embedJpg(await jpegBytes(c, 0.9));
      const k = 595.28 / Math.max(c.width, c.height) * Math.max(1, Math.max(c.width, c.height) / Math.min(c.width, c.height) > 1.6 ? 1.2 : 1);
      const pw = c.width * k, ph = c.height * k;
      pdf.addPage([pw, ph]).drawImage(img, { x: 0, y: 0, width: pw, height: ph });
      ed.src = await pdf.save();
    } else ed.src = new Uint8Array(await f.arrayBuffer());
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: ed.src.slice() }).promise; }
    catch (e) { throw new Error('Could not open "' + f.name + '". It may be damaged or password-protected.'); }
    if (my !== ed.token) { closePdf(doc); return; }
    ed.doc = doc; ed.n = doc.numPages;
    if (ed.tool === 'edit-pdf' && !ed.isImage) {
      try { const d = await PDFLib.PDFDocument.load(ed.src, { ignoreEncryption: true }); ed.fields = d.getForm().getFields().map(describeField).filter(Boolean); } catch (e) { ed.fields = []; }
    }
    const runs = ed.tool === 'edit-pdf' ? await pageRuns(1) : [];
    ed.mode = ed.tool === 'sign-pdf' ? 'sig' : runs.length ? 'edit' : 'text';
    if (my === ed.token) renderEditor();
  } catch (e) { if (my === ed.token) box.innerHTML = '<p class="status err">⚠️ ' + esc(e.message) + '</p>'; }
}

/* Text lines already in the PDF (for "Edit text") */
async function pageRuns(pn) {
  if (ed.runs[pn]) return ed.runs[pn];
  const page = await ed.doc.getPage(pn); const vp = page.getViewport({ scale: 1 }); ed.vp[pn] = vp;
  const out = [];
  if (vp.rotation % 360 === 0) {
    const tc = await page.getTextContent();
    let cur = null;
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
      if (Math.abs(tx[1]) > 0.01 || Math.abs(tx[2]) > 0.01) { cur = null; continue; } // skip rotated text
      const h = Math.abs(tx[3]) || Math.abs(tx[0]); if (h < 3) continue;
      const x = tx[4], base = tx[5], w = it.width;
      if (!it.str.trim()) { if (cur && it.str) cur.text += ' '; continue; }
      const gap = cur ? x - (cur.x + cur.w) : 0;
      if (cur && Math.abs(cur.base - base) < h * 0.25 && cur.font === it.fontName && gap > -h * 0.5 && gap < h * 0.7 && !/^[._]{3,}$/.test(it.str.trim()) && !/[._]{4,}$/.test(cur.text)) {
        if (gap > h * 0.18 && !/\s$/.test(cur.text) && !/^\s/.test(it.str)) cur.text += ' ';
        cur.text += it.str; cur.w = x + w - cur.x; cur.h = Math.max(cur.h, h);
      } else { cur = { x, base, w, h, text: it.str, font: it.fontName, fam: (tc.styles[it.fontName] || {}).fontFamily || '' }; out.push(cur); }
    }
    out.forEach(r => { r.text = r.text.replace(/\s+$/, ''); });
  }
  // split "Label: ........" so only the label is editable; the dotted line stays free for typing
  const split = [];
  const mctx = newCanvas(4, 4).getContext('2d');
  for (const r of out) {
    const m = r.text.match(/^(.*?\S)\s*([._…]{4,}.*)$/);
    if (!m) { split.push(r); continue; }
    mctx.font = '100px ' + (/serif/i.test(r.fam) && !/sans/i.test(r.fam) ? 'serif' : 'sans-serif');
    const k = mctx.measureText(m[1]).width / Math.max(1, mctx.measureText(r.text).width);
    split.push({ ...r, text: m[1], w: r.w * k });
  }
  split.forEach((r, i) => r.i = i);
  ed.runs[pn] = split.filter(r => r.text.trim() && !/^[._\-–—…\s]+$/.test(r.text));
  ed.sizes[pn] = ed.runs[pn].map(r => [r.base, r.h]);
  return ed.runs[pn];
}
function fontInfo(pn, run) {
  let name = '';
  try { const p = ed.pageObj && ed.pageObj.pageNumber === pn ? ed.pageObj : null; if (p && p.commonObjs.has(run.font)) name = p.commonObjs.get(run.font).name || ''; } catch (e) {}
  if (run.ocr) return { fam: run.fam, bold: !!run.bold, italic: false };
  const n = name + ' ' + run.fam;
  const fam = /courier|mono/i.test(n) ? 'mono' : /times|serif(?!.*sans)|roman|georgia|garamond|cambria|book|minion/i.test(n) && !/sans/i.test(n) ? 'serif' : 'sans';
  return { fam, bold: /bold|black|heavy|semibold|demi/i.test(name), italic: /italic|oblique/i.test(name) };
}
const FAM_CSS = { sans: 'Arial, Helvetica, sans-serif', serif: "'Times New Roman', Times, serif", mono: "'Courier New', Courier, monospace" };
function stdFont(o) {
  const S = PDFLib.StandardFonts;
  if (o.fam === 'serif') return o.bold && o.italic ? S.TimesRomanBoldItalic : o.bold ? S.TimesRomanBold : o.italic ? S.TimesRomanItalic : S.TimesRoman;
  if (o.fam === 'mono') return o.bold && o.italic ? S.CourierBoldOblique : o.bold ? S.CourierBold : o.italic ? S.CourierOblique : S.Courier;
  return o.bold && o.italic ? S.HelveticaBoldOblique : o.bold ? S.HelveticaBold : o.italic ? S.HelveticaOblique : S.Helvetica;
}
/* sample colours from the rendered page: ink = darkest, paper = most common light colour around the box */
function sampleColors(r) {
  const cv = $('#edcv'); const vp = ed.vp[ed.pageNo]; if (!cv || !vp) return { ink: '#111111', bg: '#ffffff' };
  const k = cv.width / vp.width, ctx = cv.getContext('2d');
  const x0 = Math.max(0, Math.floor((r.x - 2) * k)), y0 = Math.max(0, Math.floor((r.base - r.h * 0.95) * k));
  const w = Math.max(1, Math.min(cv.width - x0, Math.ceil((r.w + 4) * k))), h = Math.max(1, Math.min(cv.height - y0, Math.ceil(r.h * 1.25 * k)));
  const d = ctx.getImageData(x0, y0, w, h).data;
  let dark = [255, 255, 255, 999], counts = {};
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    if (l < dark[3]) dark = [d[i], d[i + 1], d[i + 2], l];
    const key = (d[i] >> 3) + ',' + (d[i + 1] >> 3) + ',' + (d[i + 2] >> 3);
    const c = counts[key] || (counts[key] = [0, 0, 0, 0]); c[0]++; c[1] += d[i]; c[2] += d[i + 1]; c[3] += d[i + 2];
  }
  const best = Object.values(counts).sort((a, b) => b[0] - a[0])[0];
  const top = [best[1], best[2], best[3]].map(v => Math.round(v / best[0]));
  const hex = a => '#' + a.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
  return { ink: dark[3] > 160 ? '#111111' : hex(dark), bg: hex(top) };
}
function nearestSize(pn, yPt) {
  const s = (ed.sizes[pn] || []).filter(([b]) => Math.abs(b - yPt) < 80).sort((a, b) => Math.abs(a[0] - yPt) - Math.abs(b[0] - yPt));
  const vp = ed.vp[pn]; const def = vp ? Math.max(8, Math.min(14, vp.width / 55)) : 11;
  return s.length ? clamp(s[0][1], 6, 28) : def;
}

/* Fillable form boxes shown right on the page */
async function pageWidgets(pn) {
  if (ed.widgets[pn]) return ed.widgets[pn];
  const out = [];
  if (ed.fields.length) {
    try {
      const page = await ed.doc.getPage(pn); const vp = page.getViewport({ scale: 1 });
      for (const a of await page.getAnnotations()) {
        if (a.subtype !== 'Widget' || !a.fieldName) continue;
        const fi = ed.fields.findIndex(f => f.name === a.fieldName); if (fi < 0) continue;
        const m = vp.transform, tp = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
        const [x1, y1] = tp(a.rect[0], a.rect[1]), [x2, y2] = tp(a.rect[2], a.rect[3]);
        out.push({ fi, x: Math.min(x1, x2) / vp.width, y: Math.min(y1, y2) / vp.height, w: Math.abs(x2 - x1) / vp.width, h: Math.abs(y2 - y1) / vp.height, exp: a.buttonValue || a.exportValue || '' });
      }
    } catch (e) {}
  }
  return (ed.widgets[pn] = out);
}

/* Photos and scans: read the text with OCR so it can be edited like a PDF */
function showOcrHint(pn, prog, loading, err) {
  const el = $('#ocrhint'); if (!el || pn !== ed.pageNo) return;
  const st = ed.ocr[pn];
  if (!st) { el.hidden = true; return; }
  el.hidden = false; el.className = 'ocrhint' + (st === 'failed' ? ' bad' : st === 'done' ? ' ok' : '');
  if (st === 'running') el.innerHTML = '<span class="spin"></span> ' + esc(loading ? T('Loading text reader (first time ~1 min)…') : T('Reading the text so you can edit it…')) + (prog ? ' <b>' + Math.round(prog * 100) + '%</b>' : '') + ' <small>' + esc(T('You can already add text meanwhile.')) + '</small>';
  else if (st === 'done') el.textContent = ed.runs[pn].length ? '✅ ' + T('Text found – choose ✏️ Edit text and tap any line to change it.') : 'ℹ️ ' + T('No readable text found on this page. Use Add text and White-out.');
  else el.textContent = '⚠️ ' + T('Could not read the text (needs internet the first time). You can still add text and white-out.');
}
function ocrLines(d) {
  if (d.lines && d.lines.length) return d.lines;
  const out = []; for (const b of d.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) out.push(l);
  return out;
}
function ocrRuns(lines, sc) {
  const raw = [];
  for (const ln of lines) {
    let cur = null;
    const flush = () => { if (cur && cur.text.trim()) raw.push(cur); cur = null; };
    for (const w of ln.words || []) {
      const t = (w.text || '').trim(); if (!t) continue;
      const bb = w.bbox, hpx = bb.y1 - bb.y0;
      const leader = /^[.\-_…·,:;'"`~=]{3,}$/.test(t) || /([^\w])\1{3,}|(.)\2{5,}/.test(t) || (w.confidence != null && w.confidence < 12 && !/[A-Za-z0-9]{2,}/.test(t));
      if (leader) { flush(); continue; }
      if (cur && bb.x0 - cur.x1 > Math.max(cur.hpx, hpx) * 1.6) flush();
      const wa = /[bdfhklt0-9A-Z|()\/!?']/.test(t), wd = /[gjpqy()|]/.test(t);
      const wSize = hpx / (wa && wd ? 0.95 : wa ? 0.73 : wd ? 0.72 : 0.52), wBase = wd ? bb.y1 - 0.21 * wSize : bb.y1;
      if (!cur) cur = { x0: bb.x0, x1: bb.x1, top: bb.y0, bot: bb.y1, hpx, text: t, bold: !!w.is_bold, serif: !!w.is_serif, sizes: [wSize], bases: [wBase] };
      else { cur.text += ' ' + t; cur.x1 = bb.x1; cur.top = Math.min(cur.top, bb.y0); cur.bot = Math.max(cur.bot, bb.y1); cur.hpx = Math.max(cur.hpx, hpx); cur.sizes.push(wSize); cur.bases.push(wBase); }
    }
    flush();
  }
  return raw.map((r, i) => {
    const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const sizePx = med(r.sizes);            // font size from each word's ink height (middle value)
    const basePx = med(r.bases);
    return { i, x: r.x0 / sc, w: (r.x1 - r.x0) / sc, base: basePx / sc, h: sizePx / sc, text: r.text, fam: r.serif ? 'serif' : 'sans', bold: r.bold, ocr: true, top: r.top / sc, bot: r.bot / sc };
  }).filter(r => r.h > 3 && r.h < 200);
}
async function ocrPage(pn) {
  if (ed.ocr[pn]) return;
  const my = ed.token; ed.ocr[pn] = 'running'; showOcrHint(pn, 0);
  try {
    const page = await ed.doc.getPage(pn); const v1 = page.getViewport({ scale: 1 });
    const c = await renderPdfPage(ed.doc, pn, Math.min(5, 3000 / Math.max(v1.width, v1.height)));
    const sc = c.width / v1.width;
    (ed.ocrCv = ed.ocrCv || {})[pn] = { c, sc };
    const work = newCanvas(c.width, c.height); work.getContext('2d').drawImage(c, 0, 0); docFilter(work, 'enhance');
    const langEl = document.querySelector('[data-k="ocrlang"]');
    const w = await getOcr(langEl ? langEl.value : 'eng', () => showOcrHint(pn, 0, true));
    ocrLog = m => { if (m && m.status === 'recognizing text' && my === ed.token) showOcrHint(pn, m.progress); };
    let r;
    try { await w.setParameters({ tessedit_pageseg_mode: '11' }); } catch (e) {}  // "sparse text": finds scattered labels on forms
    try { r = await w.recognize(work, {}, { text: true, blocks: true }); }
    finally { try { await w.setParameters({ tessedit_pageseg_mode: '3' }); } catch (e) {} }
    ocrLog = null;
    if (my !== ed.token) return;
    ed.runs[pn] = ocrRuns(ocrLines(r.data), sc).map(x => (x.i = ed.nextRun = (ed.nextRun || 0) + 1, x));
    ed.sizes[pn] = ed.runs[pn].map(x => [x.base, x.h]);
    ed.ocr[pn] = 'done';
    if (pn === ed.pageNo) {
      if (ed.runs[pn].length && ed.mode === 'text' && !ed.objs.some(o => o.page === pn)) { ed.mode = 'edit'; refreshMode(); }
      showOcrHint(pn); drawObjs();
    }
  } catch (e) {
    ocrLog = null;
    if (my !== ed.token) return;
    ed.ocr[pn] = 'failed'; showOcrHint(pn);
  }
}
const ED_MODES = {
  edit: ['✏️', 'Edit text', 'Tap any text to change it. Tap an empty spot or a dotted line to type new text.'],
  find: ['🔍', 'Find text', 'Some text not tappable? Drag a box around it to read it.'],
  text: ['🔤', 'Add text', 'Tap where you want to type (e.g. on a dotted line).'],
  check: ['✓', 'Tick', 'Tap where the tick should go.'],
  cross: ['✗', 'Cross', 'Tap where the cross should go.'],
  date: ['📅', 'Date', 'Tap where today’s date should go.'],
  white: ['▭', 'White-out', 'Drag on the page to cover something.'],
  hl: ['▮', 'Highlight', 'Drag over text to highlight it.'],
  sig: ['✍', 'Signature', 'Tap where your signature should go.'],
  img: ['🖼', 'Image', 'Pick a picture (stamp, photo); then drag it into place.'],
  move: ['👆', 'Select', 'Tap an item to move, resize or delete it.']
};
function edModes() {
  return ed.tool === 'sign-pdf' ? ['sig', 'date', 'text', 'img', 'move'] : ['edit', 'find', 'text', 'check', 'cross', 'date', 'white', 'hl', 'sig', 'img', 'move'];
}
function renderEditor() {
  const box = $('#extra'); if (!box || !ed.doc) return;
  const nWid = ed.fields.length;
  box.innerHTML = '<div class="edtools" role="toolbar">' + edModes().map(m => '<button class="chip mode' + (ed.mode === m ? ' on' : '') + '" data-mode="' + m + '" aria-pressed="' + (ed.mode === m) + '">' + ED_MODES[m][0] + ' ' + esc(T(ED_MODES[m][1])) + '</button>').join('') +
    '<button class="chip" id="edundo" aria-label="Undo">↶ ' + esc(T('Undo')) + '</button></div>' +
    '<p class="modehint" id="modehint">' + esc(T(ED_MODES[ed.mode][2])) + '</p><p class="ocrhint" id="ocrhint" hidden></p>' +
    (nWid ? '<p class="fnote">📝 ' + esc(T('This PDF has fillable boxes – tap the blue boxes to fill them.')) + '</p>' : '') +
    '<div class="pgnav"><button class="ib" id="pprev" aria-label="Previous page"' + (ed.pageNo <= 1 ? ' disabled' : '') + '>◀</button><span>' + esc(T('Page')) + ' ' + ed.pageNo + ' / ' + ed.n + '</span><button class="ib" id="pnext" aria-label="Next page"' + (ed.pageNo >= ed.n ? ' disabled' : '') + '>▶</button>' +
    '<span class="zoom"><button class="ib" id="zout" aria-label="Zoom out"' + ((ed.zoom || 1) <= 1 ? ' disabled' : '') + '>−</button><b>' + Math.round((ed.zoom || 1) * 100) + '%</b><button class="ib" id="zin" aria-label="Zoom in"' + ((ed.zoom || 1) >= 3 ? ' disabled' : '') + '>＋</button></span></div>' +
    '<div class="edscroll" id="edscroll"><div class="edpage mode-' + ed.mode + '" id="edpage" style="width:' + ((ed.zoom || 1) * 100) + '%"><canvas id="edcv"></canvas><div class="edlayer" id="edlayer"></div></div></div>' +
    '<div class="selbar" id="selbar"></div><input type="file" id="edimg" accept="image/*" hidden>';
  box.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  $('#edundo').onclick = undo;
  const Z = [1, 1.5, 2, 3];
  $('#zin').onclick = () => { ed.zoom = Z.find(z => z > (ed.zoom || 1)) || 3; renderEditor(); };
  $('#zout').onclick = () => { ed.zoom = [...Z].reverse().find(z => z < (ed.zoom || 1)) || 1; renderEditor(); };
  $('#pprev').onclick = () => { ed.pageNo--; ed.sel = null; renderEditor(); };
  $('#pnext').onclick = () => { ed.pageNo++; ed.sel = null; renderEditor(); };
  $('#edimg').onchange = async () => {
    const f = $('#edimg').files[0]; $('#edimg').value = ''; if (!f) return;
    const c = await fileToCanvas(f, 1, null, 1600); const url = c.toDataURL(/png|gif|webp/i.test(f.type) ? 'image/png' : 'image/jpeg', 0.9);
    placeImage('img', url, c.width, c.height, 0.5, 0.45); setMode('move');
  };
  const L = $('#edlayer');
  L.onpointerdown = layerDown;
  drawEdPage();
}
function setMode(m) {
  if (m === 'sig' && !ed.sig) { ed.mode = 'sig'; refreshMode(); sigMaker(); return; }
  if (m === 'img') { $('#edimg').click(); return; }
  ed.mode = m; ed.sel = null; refreshMode(); drawObjs();
}
function refreshMode() {
  document.querySelectorAll('[data-mode]').forEach(b => { b.classList.toggle('on', b.dataset.mode === ed.mode); b.setAttribute('aria-pressed', b.dataset.mode === ed.mode); });
  const h = $('#modehint'); if (h) h.textContent = T(ED_MODES[ed.mode][2]);
  const p = $('#edpage'); if (p) p.className = 'edpage mode-' + ed.mode;
}
let edRender = 0;
async function drawEdPage() {
  const my = ++edRender, cv = $('#edcv'); if (!cv) return;
  const page = await ed.doc.getPage(ed.pageNo); if (my !== edRender) return;
  ed.pageObj = page;
  const v1 = page.getViewport({ scale: 1 }); ed.vp[ed.pageNo] = v1;
  const wrap = $('#edpage'); const cssW = wrap.clientWidth || 340;
  wrap.style.aspectRatio = v1.width + ' / ' + v1.height;
  const dpr = Math.min(2.5, Math.max(1.5, window.devicePixelRatio || 1));
  const vp = page.getViewport({ scale: cssW / v1.width * dpr });
  const tmp = newCanvas(vp.width, vp.height, '#ffffff');
  await page.render({ canvasContext: tmp.getContext('2d'), viewport: vp }).promise;
  if (my !== edRender) return;
  cv.width = tmp.width; cv.height = tmp.height; cv.getContext('2d').drawImage(tmp, 0, 0);
  if (ed.tool === 'edit-pdf') { await pageRuns(ed.pageNo); if (!ed.runs[ed.pageNo].length && !ed.ocr[ed.pageNo]) ocrPage(ed.pageNo); else showOcrHint(ed.pageNo); }
  await pageWidgets(ed.pageNo);
  drawObjs();
}

function layerPoint(e) { const r = $('#edlayer').getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1), r]; }
function keepInView(el) {
  try {
    const vv = window.visualViewport, r = el.getBoundingClientRect(), h = vv ? vv.height : innerHeight, top = vv ? vv.offsetTop : 0;
    if (r.top < top + 60 || r.bottom > top + h - 20) window.scrollBy({ top: r.top - top - h * 0.3, behavior: 'smooth' });
  } catch (e) {}
}
if (window.visualViewport) visualViewport.addEventListener('resize', () => { const a = document.activeElement; if (a && a.classList && a.classList.contains('etxt')) keepInView(a); });
function layerDown(e) {
  if (e.target.id !== 'edlayer' && !e.target.classList.contains('erun')) return;
  const dragModes = ed.mode === 'white' || ed.mode === 'hl' || ed.mode === 'find';
  if (!dragModes && !e.__tap) { // wait for the finger to lift: a scroll must not add text
    const L = e.currentTarget, x0 = e.clientX, y0 = e.clientY, t0 = Date.now(), tgt = e.target, id = e.pointerId;
    const up = ev => {
      if (ev.pointerId !== id) return; done();
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 10 || Date.now() - t0 > 800) return;
      layerDown({ __tap: true, target: tgt, currentTarget: L, clientX: ev.clientX, clientY: ev.clientY, pointerId: id, preventDefault() {} });
    };
    const done = () => { L.removeEventListener('pointerup', up); L.removeEventListener('pointercancel', done); };
    L.addEventListener('pointerup', up); L.addEventListener('pointercancel', done);
    if (ed.mode !== 'move') e.preventDefault(); // no stray mouse events that would close the keyboard
    return;
  }
  if (ed.mode !== 'move') e.preventDefault(); // keep keyboard focus on the new text box
  const focused = document.activeElement && document.activeElement.classList.contains('etxt');
  const hadSel = !!ed.sel;
  if (ed.sel) { cleanupEmpty(); ed.sel = null; }
  if (focused) { document.activeElement.blur(); drawObjs(); return; } // first tap just finishes typing
  const [nx, ny, r] = layerPoint(e);
  const vp = ed.vp[ed.pageNo]; const pt = [nx * vp.width, ny * vp.height];
  const m = ed.mode;
  if (m === 'edit') {
    if (e.target.classList.contains('erun')) { editRun(+e.target.dataset.run); return; }
    if (hadSel) { drawObjs(); return; }
    placeText(nx, ny, false); return;
  }
  if (m === 'move') { drawObjs(); return; }
  if (m === 'white' || m === 'hl' || m === 'find') { drawRect(e, m, nx, ny, r); return; }
  snap();
  const hPt = nearestSize(ed.pageNo, pt[1]);
  if (m === 'text' || m === 'date') { ed.undo.pop(); placeText(nx, ny, m === 'date'); } else if (m === 'check' || m === 'cross') {
    const w = hPt * 1.25 / vp.width;
    const o = { id: uid(), page: ed.pageNo, type: m, w, h: 0, x: nx - w / 2, y: ny - (w * vp.width / vp.height) / 2 };
    ed.objs.push(o); ed.sel = o.id; drawObjs();
  } else if (m === 'sig') {
    if (!ed.sig) { ed.undo.pop(); sigMaker([nx, ny]); return; }
    placeImage('sig', ed.sig.url, ed.sig.w, ed.sig.h, nx, ny, true);
  }
}
async function regionOcr(pn, x0, y0, x1, y1) {
  const my = ed.token;
  toast(T('Reading the selected area…'));
  try {
    const page = await ed.doc.getPage(pn); const v1 = page.getViewport({ scale: 1 });
    ed.ocrCv = ed.ocrCv || {};
    if (!ed.ocrCv[pn]) { const c0 = await renderPdfPage(ed.doc, pn, Math.min(5, 3000 / Math.max(v1.width, v1.height))); ed.ocrCv[pn] = { c: c0, sc: c0.width / v1.width }; }
    const { c, sc } = ed.ocrCv[pn];
    const X0 = Math.max(0, Math.floor(x0 * c.width) - 4), Y0 = Math.max(0, Math.floor(y0 * c.height) - 4);
    const X1 = Math.min(c.width, Math.ceil(x1 * c.width) + 4), Y1 = Math.min(c.height, Math.ceil(y1 * c.height) + 4);
    const up = (Y1 - Y0) < 90 ? Math.min(3, 90 / (Y1 - Y0)) : 1;
    const crop = newCanvas((X1 - X0) * up + 40, (Y1 - Y0) * up + 40, '#ffffff'), cx = crop.getContext('2d');
    cx.imageSmoothingQuality = 'high'; cx.drawImage(c, X0, Y0, X1 - X0, Y1 - Y0, 20, 20, (X1 - X0) * up, (Y1 - Y0) * up);
    docFilter(crop, 'enhance');
    const langEl = document.querySelector('[data-k="ocrlang"]');
    const w = await getOcr(langEl ? langEl.value : 'eng', () => toast(T('Loading text reader (first time ~1 min)…')));
    let r;
    try { await w.setParameters({ tessedit_pageseg_mode: '6' }); } catch (e) {}
    try { r = await w.recognize(crop, {}, { text: true, blocks: true }); }
    finally { try { await w.setParameters({ tessedit_pageseg_mode: '3' }); } catch (e) {} }
    if (my !== ed.token) return;
    const k = sc * up;
    const runs = ocrRuns(ocrLines(r.data), k).map(x => {
      const dx = (X0 - 20 / up) / sc, dy = (Y0 - 20 / up) / sc;
      x.x += dx; x.base += dy; x.top += dy; x.bot += dy; x.i = ed.nextRun = (ed.nextRun || 0) + 1; return x;
    });
    if (!runs.length) { toast(T('No text found there – use White-out and Add text instead.')); return; }
    // drop old runs that overlap the newly read ones
    ed.runs[pn] = (ed.runs[pn] || []).filter(o => !runs.some(n => o.x < n.x + n.w && n.x < o.x + o.w && Math.abs(o.base - n.base) < Math.max(o.h, n.h) * 0.7)).concat(runs);
    ed.sizes[pn] = ed.runs[pn].map(x => [x.base, x.h]);
    ed.mode = 'edit'; refreshMode(); drawObjs();
    if (pn === ed.pageNo) editRun(runs[0].i);
  } catch (e) { toast(T('Could not read the text (needs internet the first time). You can still add text and white-out.')); }
}
/* Line up new text with the form: same baseline as the label on that line, or just above a dotted / ruled line */
function pageFam(pn) {
  const c = { sans: 0, serif: 0, mono: 0 }; for (const r of ed.runs[pn] || []) c[fontInfo(pn, r).fam] += r.text.length;
  return c.serif > c.sans ? 'serif' : 'sans';
}
function findRule(nx, ny, sizePt) {
  const cv = $('#edcv'), vp = ed.vp[ed.pageNo]; if (!cv || !vp) return null;
  const k = cv.width / vp.width, cx = nx * cv.width, cy = ny * cv.height;
  const x0 = Math.max(0, Math.round(cx - 70 * k)), x1 = Math.min(cv.width, Math.round(cx + 70 * k));
  const y0 = Math.max(0, Math.round(cy - sizePt * 0.8 * k)), y1 = Math.min(cv.height, Math.round(cy + sizePt * 2.4 * k));
  if (x1 - x0 < 4 || y1 - y0 < 2) return null;
  const d = cv.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data, w = x1 - x0;
  let best = null;
  for (let y = 0; y < y1 - y0; y++) {
    let dark = 0; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < 150) dark++; }
    const f = dark / w;
    if (f > 0.28) { const dist = Math.abs(y0 + y - cy); if (!best || dist < best.dist - 2 || (Math.abs(dist - best.dist) <= 2 && f > best.f)) best = { y: (y0 + y) / k, dist, f }; }
  }
  return best ? best.y : null;
}
function snapLine(pn, nx, ny) {
  const vp = ed.vp[pn], y = ny * vp.height, x = nx * vp.width, runs = ed.runs[pn] || [];
  let best = null;
  for (const r of runs) { const dd = Math.abs(r.base - r.h * 0.35 - y); if (dd < r.h * 0.9 && (!best || dd < best.dd)) best = { r, dd }; }
  let base, size, fam;
  if (best) { base = best.r.base; size = best.r.h; fam = fontInfo(pn, best.r).fam; }
  else {
    size = nearestSize(pn, y); fam = pageFam(pn);
    const rule = findRule(nx, ny, size);
    base = rule != null ? rule - size * 0.18 : y + size * 0.35;
  }
  // line up with the left edge of nearby text if the tap is just beside it
  let sx = x;
  for (const r of runs) if (Math.abs(r.x - x) < size * 0.8 && Math.abs(r.base - base) < size * 6) { sx = r.x; break; }
  return { base, size, fam, x: sx };
}
function placeText(nx, ny, isDate) {
  snap();
  const vp = ed.vp[ed.pageNo], sn = snapLine(ed.pageNo, nx, ny), fs = sn.size / vp.width;
  const o = { id: uid(), page: ed.pageNo, type: 'text', text: isDate ? todayStr() : '', fs, color: 'black', fam: sn.fam, x: sn.x / vp.width - fs * 0.2, y: (sn.base - sn.size * 1.17) / vp.height };
  ed.objs.push(o); ed.sel = o.id; drawObjs(); focusText(o, isDate);
}
function focusText(o, selectIt) {
  const t = document.querySelector('[data-oid="' + o.id + '"] .etxt'); if (!t) return;
  t.focus();
  try { const r = document.createRange(); r.selectNodeContents(t); if (!selectIt) r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } catch (e) {}
}
function editRun(i) {
  const run = ed.runs[ed.pageNo].find(r => r.i === i); if (!run) return;
  const exist = ed.objs.find(o => o.type === 'etext' && o.page === ed.pageNo && o.run === i);
  if (exist) { ed.sel = exist.id; drawObjs(); focusText(exist); return; }
  snap();
  const vp = ed.vp[ed.pageNo], fi = fontInfo(ed.pageNo, run), col = sampleColors(run);
  const o = { id: uid(), page: ed.pageNo, type: 'etext', run: i, text: run.text, orig: run.text, x: run.x / vp.width, base: run.base / vp.height, w: run.w / vp.width, h: run.h / vp.height, fsPt: run.h, fam: fi.fam, bold: fi.bold, italic: fi.italic, ink: col.ink, bg: col.bg };
  if (run.ocr) { const m = run.h * 0.18; o.box = [(run.x - m) / vp.width, (run.top - m) / vp.height, (run.w + 2 * m) / vp.width, (run.bot - run.top + 2 * m) / vp.height]; }
  ed.objs.push(o); ed.sel = o.id; drawObjs(); focusText(o);
}
function drawRect(e, type, nx, ny, r) {
  e.preventDefault(); snap();
  const o = { id: uid(), page: ed.pageNo, type, x: nx, y: ny, w: 0.001, h: 0.001 };
  ed.objs.push(o); ed.sel = o.id; drawObjs();
  const L = $('#edlayer'); try { L.setPointerCapture(e.pointerId); } catch (er) {}
  L.onpointermove = ev => {
    const [mx, my] = layerPoint(ev);
    o.x = Math.min(nx, mx); o.y = Math.min(ny, my); o.w = Math.abs(mx - nx); o.h = Math.abs(my - ny);
    const el = document.querySelector('[data-oid="' + o.id + '"]'); if (el) { el.style.left = o.x * 100 + '%'; el.style.top = o.y * 100 + '%'; el.style.width = o.w * 100 + '%'; el.style.height = o.h * r.height + 'px'; }
  };
  L.onpointerup = L.onpointercancel = () => {
    L.onpointermove = null; L.onpointerup = null;
    if (type === 'find') { ed.undo.pop(); ed.objs = ed.objs.filter(x => x !== o); ed.sel = null; drawObjs(); if (o.w > 0.01 && o.h > 0.005) regionOcr(ed.pageNo, o.x, o.y, o.x + o.w, o.y + o.h); else toast(T('Drag a box around the text.')); return; }
    if (o.w < 0.015 || o.h < 0.006) { o.w = type === 'white' ? 0.25 : 0.3; o.h = 0.025; }
    drawObjs();
  };
}
function placeImage(type, url, iw, ih, cx, cy, keepMode) {
  snap();
  const L = $('#edlayer'); const w = type === 'sig' ? 0.28 : 0.25; const h = w * (ih / iw) * (L.clientWidth / L.clientHeight);
  const o = { id: uid(), page: ed.pageNo, type, img: url, w, h, x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h) };
  ed.objs.push(o); ed.sel = o.id; drawObjs();
  if (!keepMode) setMode('move');
}
function cleanupEmpty() { ed.objs = ed.objs.filter(o => !(o.type === 'text' && !(o.text || '').trim())); }

function drawObjs() {
  const L = $('#edlayer'); if (!L) return;
  const W = L.clientWidth, H = L.clientHeight, pn = ed.pageNo, vp = ed.vp[pn];
  let html = '';
  // clickable text lines in Edit mode
  if (ed.mode === 'edit' && vp) {
    const done = new Set(ed.objs.filter(o => o.type === 'etext' && o.page === pn).map(o => o.run));
    html += (ed.runs[pn] || []).filter(r => !done.has(r.i)).map(r => '<div class="erun" data-run="' + r.i + '" style="left:' + (r.x / vp.width * 100) + '%;top:' + ((r.base - r.h * 0.95) / vp.height * 100) + '%;width:' + (r.w / vp.width * 100) + '%;height:' + (r.h * 1.2 / vp.height * 100) + '%"></div>').join('');
  }
  // fillable form fields
  for (const wd of ed.widgets[pn] || []) {
    const f = ed.fields[wd.fi], st = 'left:' + wd.x * 100 + '%;top:' + wd.y * 100 + '%;width:' + wd.w * 100 + '%;height:' + wd.h * 100 + '%';
    const fsz = Math.max(9, Math.min(wd.h * H * 0.7, 18));
    if (f.type === 'text') html += f.multi ? '<textarea class="ffield" data-fld="' + wd.fi + '" style="' + st + ';font-size:' + fsz + 'px" aria-label="' + esc(f.name) + '">' + esc(f.value) + '</textarea>' : '<input class="ffield" data-fld="' + wd.fi + '" style="' + st + ';font-size:' + fsz + 'px" value="' + esc(f.value) + '" aria-label="' + esc(f.name) + '">';
    else if (f.type === 'check') html += '<input type="checkbox" class="ffield fchk" data-fld="' + wd.fi + '" style="' + st + '"' + (f.value ? ' checked' : '') + ' aria-label="' + esc(f.name) + '">';
    else if (f.type === 'radio') html += '<input type="radio" class="ffield fchk" name="r' + wd.fi + '" data-fld="' + wd.fi + '" value="' + esc(wd.exp) + '" style="' + st + '"' + (f.value && f.value === wd.exp ? ' checked' : '') + ' aria-label="' + esc(f.name + ' ' + wd.exp) + '">';
    else html += '<select class="ffield" data-fld="' + wd.fi + '" style="' + st + ';font-size:' + fsz + 'px" aria-label="' + esc(f.name) + '"><option value="">—</option>' + f.options.map(op => '<option' + (op === f.value ? ' selected' : '') + '>' + esc(op) + '</option>').join('') + '</select>';
  }
  for (const o of ed.objs.filter(o => o.page === pn)) {
    const sel = o.id === ed.sel ? ' sel' : '';
    if (o.type === 'text') { html += '<div class="eobj etext' + sel + '" data-oid="' + o.id + '" style="left:' + o.x * 100 + '%;top:' + o.y * 100 + '%;font-size:' + (o.fs * W) + 'px;color:' + ED_COLORS[o.color] + ';font-family:' + FAM_CSS[o.fam || 'sans'] + '"><span class="emove" aria-label="Move">✥</span><div class="etxt" contenteditable="true" spellcheck="false" data-ph="' + esc(T('Type here')) + '">' + esc(o.text).replace(/\n/g, '<br>') + '</div></div>'; continue; }
    if (o.type === 'etext') {
      const k = W / vp.width, fpx = o.fsPt * k;
      if (o.box) html += '<div class="ecover" style="left:' + o.box[0] * 100 + '%;top:' + o.box[1] * 100 + '%;width:' + o.box[2] * 100 + '%;height:' + o.box[3] * 100 + '%;background:' + o.bg + '"></div>';
      html += '<div class="eobj eedit' + sel + '" data-oid="' + o.id + '" style="left:' + (o.x * 100) + '%;top:' + ((o.base * H - fpx * 0.95) / H * 100) + '%;min-width:' + (o.w * 100 + 0.4) + '%;height:' + (fpx * 1.25) + 'px;background:' + o.bg + '"><div class="etxt" contenteditable="true" spellcheck="false" style="font-family:' + FAM_CSS[o.fam] + ';font-size:' + fpx + 'px;line-height:' + fpx + 'px;padding-top:' + (fpx * 0.1) + 'px;font-weight:' + (o.bold ? 700 : 400) + ';font-style:' + (o.italic ? 'italic' : 'normal') + ';color:' + o.ink + '">' + esc(o.text) + '</div></div>';
      continue;
    }
    const hpx = (o.type === 'check' || o.type === 'cross') ? o.w * W : o.h * H;
    const inner = (o.type === 'sig' || o.type === 'img') ? '<img src="' + o.img + '" alt="" draggable="false">' : o.type === 'check' ? '<svg viewBox="0 0 1 1"><path d="M.1 .5 L.4 .85 L.9 .15" /></svg>' : o.type === 'cross' ? '<svg viewBox="0 0 1 1"><path d="M.15 .15 L.85 .85 M.15 .85 L.85 .15" /></svg>' : '';
    html += '<div class="eobj e' + o.type + sel + '" data-oid="' + o.id + '" style="left:' + o.x * 100 + '%;top:' + o.y * 100 + '%;width:' + o.w * 100 + '%;height:' + hpx + 'px">' + inner + ['nw', 'ne', 'sw', 'se'].map(c => '<span class="ersz ' + c + '" data-c="' + c + '" aria-label="Resize"></span>').join('') + '</div>';
  }
  setTimeout(() => { if (typeof keepId === 'string') { const o = ed.objs.find(x => x.id === keepId); if (o && document.activeElement !== document.querySelector('[data-oid="' + keepId + '"] .etxt')) focusText(o); } }, 0);
  const ae = document.activeElement, keepId = ae && ae.classList && ae.classList.contains('etxt') && ae.closest('[data-oid]') ? ae.closest('[data-oid]').dataset.oid : null;
  L.innerHTML = html;
  L.querySelectorAll('.eobj').forEach(el => {
    const o = ed.objs.find(x => x.id === el.dataset.oid);
    if (o.type === 'text' || o.type === 'etext') {
      const t = el.querySelector('.etxt');
      t.oninput = () => { o.text = t.innerText.replace(/\n$/, ''); if (o.type === 'etext') o.text = o.text.replace(/\n/g, ' '); };
      t.onkeydown = ev => { if (o.type === 'etext' && ev.key === 'Enter') { ev.preventDefault(); t.blur(); } };
      t.onfocus = () => { if (ed.sel !== o.id) { ed.sel = o.id; markSel(); } setTimeout(() => keepInView(t), 350); };
      t.onblur = () => setTimeout(() => {
        if (o.type === 'text' && !(o.text || '').trim() && document.activeElement !== t && ed.objs.includes(o)) { ed.objs = ed.objs.filter(x => x !== o); if (ed.sel === o.id) ed.sel = null; drawObjs(); }
      }, 250);
      t.onpointerdown = ev => ev.stopPropagation();
      const mv = el.querySelector('.emove'); if (mv) mv.onpointerdown = e => startDrag(e, o, 'move');
      if (o.type === 'etext') el.onpointerdown = e => { if (e.target === el) startDrag(e, o, 'move'); };
    } else {
      el.onpointerdown = e => { if (e.target.classList.contains('ersz')) startDrag(e, o, 'size', e.target.dataset.c); else startDrag(e, o, 'move'); };
    }
  });
  L.querySelectorAll('[data-fld]').forEach(el => {
    const f = ed.fields[+el.dataset.fld];
    el.onpointerdown = e => e.stopPropagation();
    el.addEventListener(el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
      f.value = el.type === 'checkbox' ? el.checked : el.value; f.touched = true;
    });
  });
  markSel();
}
function markSel() {
  document.querySelectorAll('.eobj').forEach(el => el.classList.toggle('sel', el.dataset.oid === ed.sel));
  const bar = $('#selbar'); if (!bar) return;
  const o = ed.objs.find(x => x.id === ed.sel);
  if (!o) { bar.innerHTML = ''; return; }
  const txt = o.type === 'text', et = o.type === 'etext';
  bar.innerHTML = (txt || et ? '<button class="chip" data-s="smaller" aria-label="Smaller text">A−</button><button class="chip" data-s="bigger" aria-label="Bigger text">A+</button>' : '') +
    (et || txt ? '<button class="chip" data-s="font" aria-label="Change font" title="' + esc(T('Change font')) + '" style="font-family:' + FAM_CSS[o.fam || 'sans'].replace(/"/g, '') + '">Aa</button>' : '') + (et ? '<button class="chip' + (o.bold ? ' on' : '') + '" data-s="bold" aria-label="Bold"><b>B</b></button><button class="chip' + (o.italic ? ' on' : '') + '" data-s="italic" aria-label="Italic"><i>I</i></button>' : '') +
    (txt || et ? Object.keys(ED_COLORS).map(c => '<button class="dot' + ((txt ? o.color === c : o.ink === ED_COLORS[c]) ? ' on' : '') + '" data-s="c-' + c + '" style="background:' + ED_COLORS[c] + '" aria-label="' + c + '"></button>').join('') : '') +
    (o.type === 'sig' ? '<button class="chip" data-s="newsig">✍ ' + esc(T('New signature')) + '</button>' : '') +
    (et ? '<button class="chip" data-s="revert">↺ ' + esc(T('Original')) + '</button>' : '') +
    '<button class="chip danger" data-s="del">🗑 ' + esc(T('Delete')) + '</button>';
  bar.querySelectorAll('[data-s]').forEach(b => b.onclick = () => {
    const a = b.dataset.s; snap();
    if (a === 'del' || a === 'revert') { ed.objs = ed.objs.filter(x => x !== o); ed.sel = null; }
    else if (a === 'smaller') { if (txt) o.fs = Math.max(0.006, o.fs / 1.12); else o.fsPt = Math.max(4, o.fsPt / 1.12); }
    else if (a === 'bigger') { if (txt) o.fs = Math.min(0.12, o.fs * 1.12); else o.fsPt = Math.min(72, o.fsPt * 1.12); }
    else if (a === 'bold') o.bold = !o.bold;
    else if (a === 'font') o.fam = { sans: 'serif', serif: 'mono', mono: 'sans' }[o.fam || 'sans'];
    else if (a === 'italic') o.italic = !o.italic;
    else if (a === 'newsig') { ed.undo.pop(); sigMaker(null, o); return; }
    else if (a.startsWith('c-')) { if (txt) o.color = a.slice(2); else o.ink = ED_COLORS[a.slice(2)]; }
    drawObjs();
  });
}
function startDrag(e, o, mode, corner) {
  e.preventDefault(); e.stopPropagation();
  const act = document.activeElement; if (act && act.classList && act.classList.contains('etxt')) act.blur();
  if (ed.sel !== o.id) { cleanupEmpty(); ed.sel = o.id; markSel(); }
  snap();
  const L = $('#edlayer').getBoundingClientRect(); const sx = e.clientX, sy = e.clientY; const o0 = { ...o };
  const tgt = e.currentTarget; try { tgt.setPointerCapture(e.pointerId); } catch (er) {}
  const el = document.querySelector('[data-oid="' + o.id + '"]');
  let moved = false;
  tgt.onpointermove = ev => {
    const dx = (ev.clientX - sx) / L.width, dy = (ev.clientY - sy) / L.height;
    if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true;
    if (mode === 'move') {
      o.x = clamp(o0.x + dx, -0.02, 0.98);
      if (o.type === 'etext') { o.base = clamp(o0.base + dy, 0, 1); el.style.left = o.x * 100 + '%'; el.style.top = (o.base * L.height - o.fsPt * L.width / ed.vp[o.page].width * 0.95) / L.height * 100 + '%'; return; }
      o.y = clamp(o0.y + dy, -0.02, 0.98);
      el.style.left = o.x * 100 + '%'; el.style.top = o.y * 100 + '%';
    } else {
      const c = corner || 'se', west = c[1] === 'w', north = c[0] === 'n';
      o.w = clamp(o0.w + (west ? -dx : dx), 0.012, 1);
      const sq = o.type === 'check' || o.type === 'cross';
      if (o.type === 'sig' || o.type === 'img') o.h = o.w * (o0.h / o0.w);
      else if (!sq) o.h = clamp(o0.h + (north ? -dy : dy), 0.004, 1);
      if (west) o.x = o0.x + (o0.w - o.w);
      if (north) o.y = o0.y + (sq ? (o0.w - o.w) * L.width / L.height : o0.h - o.h);
      el.style.left = o.x * 100 + '%'; el.style.top = o.y * 100 + '%';
      el.style.width = o.w * 100 + '%';
      el.style.height = ((o.type === 'check' || o.type === 'cross') ? o.w * L.width : o.h * L.height) + 'px';
    }
  };
  tgt.onpointerup = tgt.onpointercancel = () => { tgt.onpointermove = null; if (!moved) ed.undo.pop(); };
}

/* Signature maker: draw / type / upload */
const SIG_FONTS = ['Dancing Script', 'Great Vibes', 'Caveat'];
function trimCanvas(c) {
  const ctx = c.getContext('2d'), d = ctx.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const p = 6; x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p); x1 = Math.min(c.width - 1, x1 + p); y1 = Math.min(c.height - 1, y1 + p);
  const out = newCanvas(x1 - x0 + 1, y1 - y0 + 1); out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
function sigMaker(point, replaceObj) {
  let tab = 'draw', color = '#111111', fontI = 0, upCanvas = null;
  openModal(T('Create signature'), '<div class="tabs" role="tablist">' + [['draw', '✍ ' + T('Draw')], ['type', '⌨ ' + T('Type')], ['upload', '🖼 ' + T('Upload')]].map(([k, l]) => '<button class="tab" data-tab="' + k + '" role="tab">' + esc(l) + '</button>').join('') + '</div><div id="sigbody"></div>',
    '<button class="chip" id="sigclear">↺ ' + esc(T('Clear')) + '</button><button class="save" id="sigok">' + esc(T('Use signature')) + '</button>');
  const body = $('#sigbody');
  const colors = () => '<div class="sigcolors">' + ['#111111', '#1d3fbf'].map(c => '<button class="dot' + (c === color ? ' on' : '') + '" data-col="' + c + '" style="background:' + c + '" aria-label="' + (c === '#111111' ? 'black' : 'blue') + '"></button>').join('') + '</div>';
  let pad;
  const show = () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === tab));
    if (tab === 'draw') {
      body.innerHTML = '<canvas id="sigpad" class="sigpad"></canvas><p class="mute center">' + esc(T('Sign with your finger in the box')) + '</p>' + colors();
      pad = $('#sigpad'); const r = pad.getBoundingClientRect(); pad.width = Math.round(r.width * 2); pad.height = Math.round(r.width * 2 * 0.4);
      const ctx = pad.getContext('2d'); ctx.lineCap = ctx.lineJoin = 'round';
      let last = null;
      const pt = e => { const b = pad.getBoundingClientRect(); return [(e.clientX - b.left) * pad.width / b.width, (e.clientY - b.top) * pad.height / b.height]; };
      pad.onpointerdown = e => { e.preventDefault(); pad.setPointerCapture(e.pointerId); last = pt(e); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(last[0], last[1], 2.5, 0, 7); ctx.fill(); };
      pad.onpointermove = e => { if (!last) return; const p = pt(e); ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; };
      pad.onpointerup = pad.onpointercancel = () => { last = null; };
    } else if (tab === 'type') {
      body.innerHTML = '<input type="text" id="signame" class="signame" placeholder="' + esc(T('Your name')) + '" autocomplete="name"><div class="sigfonts">' + SIG_FONTS.map((f, i) => '<button class="sigfont' + (i === fontI ? ' on' : '') + '" data-font="' + i + '" style="font-family:\'' + f + '\',cursive">' + esc(T('Signature')) + '</button>').join('') + '</div>' + colors();
      const n = $('#signame'); n.oninput = () => body.querySelectorAll('.sigfont').forEach(b => b.textContent = n.value || T('Signature'));
      setTimeout(() => n.focus(), 50);
      body.querySelectorAll('[data-font]').forEach(b => b.onclick = () => { fontI = +b.dataset.font; body.querySelectorAll('.sigfont').forEach(x => x.classList.toggle('on', x === b)); });
    } else {
      body.innerHTML = '<label class="drop"><input type="file" id="sigfile" accept="image/*" hidden><b>' + esc(T('Choose a photo of your signature')) + '</b><small>' + esc(T('Sign on white paper; the background is removed automatically')) + '</small></label><div id="sigprev" class="sigprev"></div>';
      $('#sigfile').onchange = async () => {
        const f = $('#sigfile').files[0]; if (!f) return;
        const c = await fileToCanvas(f, 1, '#ffffff', 1600);
        const ctx = c.getContext('2d'), id = ctx.getImageData(0, 0, c.width, c.height), d = id.data;
        for (let i = 0; i < d.length; i += 4) { const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114; const a = l > 185 ? 0 : l < 110 ? 255 : Math.round((185 - l) / 75 * 255); d[i + 3] = a; }
        ctx.putImageData(id, 0, 0); upCanvas = trimCanvas(c);
        $('#sigprev').innerHTML = upCanvas ? '<img src="' + upCanvas.toDataURL() + '" alt="">' : '<p class="mute">' + esc(T('No signature found in this photo.')) + '</p>';
      };
    }
    body.querySelectorAll('[data-col]').forEach(b => b.onclick = () => { color = b.dataset.col; body.querySelectorAll('[data-col]').forEach(x => x.classList.toggle('on', x === b)); });
  };
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => { tab = t.dataset.tab; show(); });
  $('#sigclear').onclick = () => { upCanvas = null; show(); };
  $('#sigok').onclick = async () => {
    let c = null;
    if (tab === 'draw') c = trimCanvas(pad);
    else if (tab === 'type') {
      const name = ($('#signame').value || '').trim(); if (!name) { toast(T('Type your name first')); return; }
      const fam = SIG_FONTS[fontI];
      try { await document.fonts.load('96px "' + fam + '"', name); } catch (e) {}
      const t = newCanvas(1400, 300); const ctx = t.getContext('2d'); ctx.font = '120px "' + fam + '", cursive'; ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(name, 20, 150);
      c = trimCanvas(t);
    } else c = upCanvas;
    if (!c) { toast(T('Please add your signature first')); return; }
    ed.sig = { url: c.toDataURL('image/png'), w: c.width, h: c.height };
    closeModal(); sigDone(point, replaceObj);
  };
  ensureSigFonts();
  show();
}
let sigFontsAdded = false;
function ensureSigFonts() {
  if (sigFontsAdded) return; sigFontsAdded = true;
  const l = document.createElement('link'); l.rel = 'stylesheet';
  l.href = 'https://fonts.googleapis.com/css2?family=Caveat:wght@600&family=Dancing+Script:wght@600&family=Great+Vibes&display=swap';
  document.head.appendChild(l);
}

function sigDone(point, replaceObj) {
  if (replaceObj) {
    snap(); const L = $('#edlayer');
    replaceObj.img = ed.sig.url; replaceObj.h = replaceObj.w * (ed.sig.h / ed.sig.w) * (L.clientWidth / L.clientHeight); drawObjs(); return;
  }
  if (point) { placeImage('sig', ed.sig.url, ed.sig.w, ed.sig.h, point[0], point[1], true); return; }
  ed.mode = 'sig'; refreshMode(); toast(T('Now tap on the page where the signature should go.'));
}
/* Save: draw everything into the real PDF */
const WIN_ANSI_OK = /^[\x20-\x7E -ÿ‘’“”–—•€…™]*$/;
function textToPng(text, sizePx, color, cssFont) {
  const fontStr = cssFont ? cssFont.replace('{px}', sizePx + 'px') : sizePx + 'px Arial, "Noto Sans", "Noto Sans Devanagari", sans-serif';
  const c = newCanvas(10, 10); let ctx = c.getContext('2d'); ctx.font = fontStr; const w = Math.ceil(ctx.measureText(text).width) + 4;
  const out = newCanvas(w, Math.ceil(sizePx * 1.3)); ctx = out.getContext('2d'); ctx.font = fontStr; ctx.fillStyle = color; ctx.textBaseline = 'alphabetic'; ctx.fillText(text, 2, Math.ceil(sizePx * 1.02));
  return out;
}
const hexRgb = h => PDFLib.rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
async function runEditPdf(files, o, st) {
  const f = files[0];
  if (!ed.doc || ed.file !== f) throw new Error('The PDF is still loading – please wait a moment.');
  const act = document.activeElement; if (act && act.blur) act.blur();
  cleanupEmpty();
  const P = PDFLib;
  st(T('Saving changes…'), 0.15);
  const pdf = await P.PDFDocument.load(ed.src, { ignoreEncryption: true });
  const fonts = {}; const getFont = async key => fonts[key] || (fonts[key] = await pdf.embedFont(key));
  const helv = await getFont(P.StandardFonts.Helvetica);
  const warns = [];
  // 1) fillable form fields
  if (ed.fields.length) {
    const form = pdf.getForm();
    for (const fd of ed.fields) {
      if (!fd.touched) continue;
      try {
        if (fd.type === 'text') { if (!WIN_ANSI_OK.test(fd.value)) { warns.push(fd.name); continue; } form.getTextField(fd.name).setText(fd.value); }
        else if (fd.type === 'check') { const cb = form.getCheckBox(fd.name); fd.value ? cb.check() : cb.uncheck(); }
        else if (fd.type === 'radio') { if (fd.value) form.getRadioGroup(fd.name).select(fd.value); }
        else if (fd.type === 'drop') { if (fd.value) form.getField(fd.name).select(fd.value); }
      } catch (e) { warns.push(fd.name); }
    }
    try { if (o.flatten === 'flatten') { form.updateFieldAppearances(helv); form.flatten(); } } catch (e) {}
  }
  // 2) everything placed on the pages
  const imgCache = {}; const embed = url => imgCache[url] || (imgCache[url] = /^data:image\/png/.test(url) ? pdf.embedPng(url) : pdf.embedJpg(url));
  const pages = [...new Set(ed.objs.map(x => x.page))];
  for (let pi = 0; pi < pages.length; pi++) {
    const pn = pages[pi];
    st(T('Saving changes…'), 0.2 + 0.6 * pi / pages.length);
    const page = pdf.getPage(pn - 1);
    const vp = (await ed.doc.getPage(pn)).getViewport({ scale: 1 });
    const Pt = (vx, vy) => vp.convertToPdfPoint(vx, vy);
    const o0 = Pt(0, 0), o1 = Pt(1, 0); const rotRad = Math.atan2(o1[1] - o0[1], o1[0] - o0[0]);
    const rot = P.degrees(rotRad * 180 / Math.PI);
    const rx = Math.cos(rotRad), ry = Math.sin(rotRad), ux = -ry, uy = rx;
    const drawLine = async (line, xV, baseV, size, colHex, fontKey, cssFont) => { // one line of text at a baseline (viewport units)
      if (!line) return;
      if (WIN_ANSI_OK.test(line)) { const b = Pt(xV, baseV); page.drawText(line, { x: b[0], y: b[1], size, font: await getFont(fontKey), color: hexRgb(colHex), rotate: rot }); return; }
      const px = 72, c = textToPng(line, px, colHex, cssFont), k = size / px, hpt = c.height * k;
      const top = Pt(xV - 2 * k, baseV - px * 1.02 * k);
      page.drawImage(await embed(c.toDataURL('image/png')), { x: top[0] - ux * hpt, y: top[1] - uy * hpt, width: c.width * k, height: hpt, rotate: rot });
    };
    // white-outs and edited-text covers first, so new text sits on top
    for (const ob of ed.objs.filter(x => x.page === pn)) {
      if (ob.type === 'etext' && ob.text !== ob.orig) {
        const size = ob.fsPt, fkey = stdFont(ob), font = await getFont(fkey);
        let newW = 0; try { newW = WIN_ANSI_OK.test(ob.text) ? font.widthOfTextAtSize(ob.text, size) : ob.text.length * size * 0.55; } catch (e) {}
        let X = ob.x * vp.width - 1, top = ob.base * vp.height - ob.h * vp.height * 0.95 - 0.5, W = Math.max(ob.w * vp.width, newW) + 2, H = ob.h * vp.height * 1.25 + 1;
        if (ob.box) { X = Math.min(X, ob.box[0] * vp.width); const t2 = ob.box[1] * vp.height, b2 = (ob.box[1] + ob.box[3]) * vp.height; H = Math.max(top + H, b2) - Math.min(top, t2); top = Math.min(top, t2); W = Math.max(W, ob.box[2] * vp.width, newW + 2); }
        const bl = Pt(X, top + H);
        page.drawRectangle({ x: bl[0], y: bl[1], width: W, height: H, rotate: rot, color: hexRgb(ob.bg), borderWidth: 0 });
      }
      if (ob.type === 'white') { const w = ob.w * vp.width, h = ob.h * vp.height, bl = Pt(ob.x * vp.width, ob.y * vp.height + h); page.drawRectangle({ x: bl[0], y: bl[1], width: w, height: h, rotate: rot, color: P.rgb(1, 1, 1), borderWidth: 0 }); }
    }
    for (const ob of ed.objs.filter(x => x.page === pn)) {
      const X = ob.x * vp.width, Y = (ob.y || 0) * vp.height;
      if (ob.type === 'etext') {
        if (ob.text === ob.orig) continue;
        const fam = FAM_CSS[ob.fam].split(',')[0];
        await drawLine(ob.text, ob.x * vp.width, ob.base * vp.height, ob.fsPt, ob.ink, stdFont(ob), (ob.italic ? 'italic ' : '') + (ob.bold ? 'bold ' : '') + '{px} ' + fam + ', "Noto Sans Devanagari", sans-serif');
      } else if (ob.type === 'text') {
        const size = ob.fs * vp.width, pad = size * 0.2;
        const lines = (ob.text || '').split('\n');
        for (let i = 0; i < lines.length; i++) await drawLine(lines[i], X + pad, Y + pad + size * 0.97 + i * size * 1.25, size, ED_COLORS[ob.color], stdFont({ fam: ob.fam || 'sans' }), '{px} ' + FAM_CSS[ob.fam || 'sans'].split(',')[0] + ', "Noto Sans Devanagari", sans-serif');
      } else if (ob.type === 'hl') {
        const w = ob.w * vp.width, h = ob.h * vp.height, bl = Pt(X, Y + h);
        page.drawRectangle({ x: bl[0], y: bl[1], width: w, height: h, rotate: rot, color: P.rgb(1, 0.92, 0.2), opacity: 0.4, borderWidth: 0 });
      } else if (ob.type === 'check' || ob.type === 'cross') {
        const w = ob.w * vp.width, h = w, bl = Pt(X, Y + h);
        const Q = (u, v) => ({ x: bl[0] + rx * w * u + ux * h * v, y: bl[1] + ry * w * u + uy * h * v });
        const segs = ob.type === 'check' ? [[0.1, 0.5, 0.4, 0.15], [0.4, 0.15, 0.9, 0.85]] : [[0.15, 0.85, 0.85, 0.15], [0.15, 0.15, 0.85, 0.85]];
        for (const [a, b2, c2, d2] of segs) page.drawLine({ start: Q(a, b2), end: Q(c2, d2), thickness: w * 0.11, color: P.rgb(0.07, 0.07, 0.07), lineCap: P.LineCapStyle.Round });
      } else if (ob.type === 'sig' || ob.type === 'img') {
        const w = ob.w * vp.width, h = ob.h * vp.height, bl = Pt(X, Y + h);
        page.drawImage(await embed(ob.img), { x: bl[0], y: bl[1], width: w, height: h, rotate: rot });
      }
    }
  }
  st(T('Saving changes…'), 0.9);
  const bytes = await pdf.save();
  const nm = base(f.name) + (ed.tool === 'sign-pdf' ? '-signed' : '-edited');
  const nItems = ed.objs.filter(x => x.type !== 'etext' || x.text !== x.orig).length;
  const info = nItems + ' ' + T('changes') + (ed.fields.some(x => x.touched) ? ' · ' + T('form filled') : '');
  let out;
  if (o.out === 'jpg') {
    await load('pdfjs');
    const d2 = await pdfjsLib.getDocument({ data: bytes.slice() }).promise; out = [];
    for (let i = 1; i <= d2.numPages; i++) { st(T('page') + ' ' + i + ' / ' + d2.numPages, 0.9 + 0.1 * i / d2.numPages); const c = await renderPdfPage(d2, i, 2.2); out.push({ name: nm + (d2.numPages > 1 ? '-page-' + i : '') + '.jpg', blob: await canvasToBlob(c, 'image/jpeg', 0.92), info }); }
    closePdf(d2);
  } else out = [{ name: nm + '.pdf', blob: pdfBlob(bytes), info }];
  if (warns.length) out.msg = '⚠️ ' + T('Saved, but some form fields could not be filled (Hindi text is not supported inside form fields – use “Text” instead):') + ' ' + warns.join(', ');
  return out;
}


/* ---------- Excel / CSV → PDF ---------- */
function colIndex(ref) { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; }
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const delim = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const BUILTIN_DATE = new Set([14, 15, 16, 17, 22, 45, 46, 47]);
function fmtCell(v, fmtCode, id) {
  const n = parseFloat(v);
  if (isNaN(n)) return v;
  const code = (fmtCode || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  const isDate = BUILTIN_DATE.has(id) || (/[dmy]/i.test(code) && !/^general$/i.test(code));
  if (isDate) {
    const d = new Date(Math.round((n - 25569) * 86400000));
    const dd = String(d.getUTCDate()).padStart(2, '0'), mm = String(d.getUTCMonth() + 1).padStart(2, '0'), yy = d.getUTCFullYear();
    const hasTime = /h/i.test(code) || id === 22;
    const ds = n >= 1 ? dd + '/' + mm + '/' + yy : '';
    const ts = hasTime ? String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') : '';
    return [ds, ts].filter(Boolean).join(' ') || v;
  }
  if (/%/.test(code) || id === 9 || id === 10) { const dec = (code.split('.')[1] || '').replace(/[^0]/g, '').length || (id === 10 ? 2 : 0); return (n * 100).toFixed(dec) + '%'; }
  const decM = code.match(/0\.(0+)/); const thou = /#,##|0,0/.test(code) || id === 3 || id === 4;
  let s = decM ? n.toFixed(decM[1].length) : id === 2 || id === 4 ? n.toFixed(2) : String(+n.toPrecision(12));
  if (thou) { const [a, b] = s.split('.'); s = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (b ? '.' + b : ''); }
  return s;
}
async function readSpreadsheet(file) {
  if (/\.(csv|txt)$/i.test(file.name)) return [{ name: base(file.name), rows: parseCsv(await file.text()) }];
  if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files are not supported – open it and save as .xlsx (or .csv) first.');
  if (!/\.(xlsx|xlsm)$/i.test(file.name)) throw new Error('"' + file.name + '" is not an Excel (.xlsx) or CSV file.');
  await load('jszip');
  let zip; try { zip = await JSZip.loadAsync(await file.arrayBuffer()); } catch (e) { throw new Error('Could not open "' + file.name + '". It may be damaged or password-protected.'); }
  const xml = async p => { const f = zip.file(p); return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null; };
  const all = (node, tag) => node ? [...node.getElementsByTagNameNS('*', tag)] : [];
  const shared = all(await xml('xl/sharedStrings.xml'), 'si').map(si => all(si, 't').map(t => t.textContent).join(''));
  const styles = await xml('xl/styles.xml');
  const fmts = {}; all(styles, 'numFmt').forEach(n => fmts[+n.getAttribute('numFmtId')] = n.getAttribute('formatCode'));
  const xfsNode = all(styles, 'cellXfs')[0]; const xfs = xfsNode ? all(xfsNode, 'xf').map(x => +x.getAttribute('numFmtId') || 0) : [];
  const wb = await xml('xl/workbook.xml'); const rels = await xml('xl/_rels/workbook.xml.rels');
  const relMap = {}; all(rels, 'Relationship').forEach(r => relMap[r.getAttribute('Id')] = r.getAttribute('Target'));
  const sheets = [];
  for (const sh of all(wb, 'sheet')) {
    if (sh.getAttribute('state') === 'hidden' || sh.getAttribute('state') === 'veryHidden') continue;
    const rid = sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sh.getAttribute('r:id');
    let target = relMap[rid] || ''; target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
    const doc = await xml('xl/' + target); if (!doc) continue;
    const rows = [], widths = {};
    all(doc, 'col').forEach(c => { for (let i = +c.getAttribute('min'); i <= +c.getAttribute('max') && i < 200; i++) widths[i - 1] = +c.getAttribute('width'); });
    for (const r of all(doc, 'row')) {
      const ri = (+r.getAttribute('r') || rows.length + 1) - 1; const row = rows[ri] = rows[ri] || [];
      for (const c of all(r, 'c')) {
        const ref = c.getAttribute('r'); const ci = ref ? colIndex(ref) : row.length; const t = c.getAttribute('t');
        const vEl = all(c, 'v')[0]; let v = vEl ? vEl.textContent : '';
        if (t === 's') v = shared[+v] || '';
        else if (t === 'inlineStr') v = all(c, 't').map(x => x.textContent).join('');
        else if (t === 'b') v = v === '1' ? 'TRUE' : 'FALSE';
        else if (t !== 'str' && t !== 'e' && v !== '') { const id = xfs[+c.getAttribute('s') || 0] || 0; v = fmtCell(v, fmts[id], id); }
        row[ci] = v;
      }
    }
    for (let i = 0; i < rows.length; i++) rows[i] = rows[i] || [];
    sheets.push({ name: sh.getAttribute('name'), rows, widths });
  }
  return sheets;
}
function tidyRows(rows) {
  rows = rows.map(r => Array.from({ length: r.length }, (_, i) => r[i] == null ? '' : String(r[i])));
  while (rows.length && rows[rows.length - 1].every(x => !x.trim())) rows.pop();
  let cols = 0; rows.forEach(r => { for (let i = r.length - 1; i >= 0; i--) if (r[i].trim()) { cols = Math.max(cols, i + 1); break; } });
  return { rows: rows.map(r => Array.from({ length: cols }, (_, i) => r[i] || '')), cols };
}
const ansi = s => s.replace(/[^\x20-\x7E -ÿ‘’“”–—•€…™]/g, '?');
function wrapText(t, font, size, maxW) {
  const out = [];
  for (const para of t.split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const tryL = line + word;
      if (font.widthOfTextAtSize(tryL, size) <= maxW || !line.trim()) {
        if (font.widthOfTextAtSize(tryL, size) > maxW && !line.trim()) { // single long word: hard-break
          let w = ''; for (const ch of tryL) { if (font.widthOfTextAtSize(w + ch, size) > maxW && w) { out.push(w); w = ''; } w += ch; } line = w;
        } else line = tryL;
      } else { out.push(line.trimEnd()); line = word.trimStart(); }
    }
    out.push(line.trimEnd());
  }
  return out.length ? out : [''];
}
async function runExcelToPdf(files, o, st) {
  if (o.mode === 'print') return printSheets(files[0], o, st);
  await load('pdflib');
  const P = PDFLib, out = [];
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    st(T('Reading') + ' ' + f.name + '…', fi / files.length);
    let sheets = await readSpreadsheet(f);
    if (o.sheets === 'first') sheets = sheets.slice(0, 1);
    const pdf = await P.PDFDocument.create();
    const font = await pdf.embedFont(P.StandardFonts.Helvetica), bold = await pdf.embedFont(P.StandardFonts.HelveticaBold);
    let replaced = false, any = false;
    for (const sh of sheets) {
      const { rows, cols } = tidyRows(sh.rows);
      if (!rows.length || !cols) continue;
      any = true;
      const cells = rows.map(r => r.map(v => { const a = ansi(v); if (a !== v) replaced = true; return a; }));
      // natural column widths at 10pt
      const nat = Array.from({ length: cols }, (_, c) => {
        let w = 0; for (const r of cells.slice(0, 500)) w = Math.max(w, ...r[c].split('\n').map(x => font.widthOfTextAtSize(x, 10)));
        if (sh.widths && sh.widths[c]) w = Math.max(Math.min(w, 260), sh.widths[c] * 5.2);
        return Math.min(Math.max(w + 8, 22), 260);
      });
      const total = nat.reduce((a, b) => a + b, 0), M = 28;
      const land = o.orient === 'landscape' || (o.orient === 'auto' && total > A4[0] - 2 * M);
      const [PW, PH] = land ? [A4[1], A4[0]] : A4;
      const usable = PW - 2 * M;
      const k = Math.min(1.2, usable / total), size = Math.max(5.5, 10 * k);
      let colW = nat.map(w => w * k); const sumW = colW.reduce((a, b) => a + b, 0);
      if (sumW > usable) colW = colW.map(w => w * usable / sumW);
      const lineH = size * 1.25, padX = 3 * Math.min(1, k + 0.2), padY = 2.5;
      const head = o.header === 'yes' && rows.length > 1;
      const rowLines = cells.map((r, ri) => r.map((v, c) => wrapText(v, ri === 0 && head ? bold : font, size, colW[c] - 2 * padX)));
      const rowH = rowLines.map(ls => Math.max(...ls.map(l => l.length)) * lineH + 2 * padY);
      let page, y, pageNo = 0;
      const newPage = () => {
        page = pdf.addPage([PW, PH]); pageNo++; y = PH - M;
        page.drawText(ansi(sh.name) + (pageNo > 1 ? ' (' + pageNo + ')' : ''), { x: M, y: y - 9, size: 9, font: bold, color: P.rgb(0.35, 0.35, 0.4) }); y -= 16;
      };
      const drawRow = ri => {
        let x = M; const h = rowH[ri], isHead = head && ri === 0;
        if (isHead) page.drawRectangle({ x: M, y: y - h, width: colW.reduce((a, b) => a + b, 0), height: h, color: P.rgb(0.91, 0.93, 0.97) });
        for (let c = 0; c < cols; c++) {
          page.drawRectangle({ x, y: y - h, width: colW[c], height: h, borderColor: P.rgb(0.72, 0.74, 0.78), borderWidth: 0.4 });
          const num = /^-?[\d,]+(\.\d+)?%?$/.test(cells[ri][c].trim());
          rowLines[ri][c].forEach((ln, li) => {
            if (!ln) return;
            const f2 = isHead ? bold : font, tw = f2.widthOfTextAtSize(ln, size);
            page.drawText(ln, { x: num && !isHead ? x + colW[c] - padX - tw : x + padX, y: y - padY - size * 0.95 - li * lineH, size, font: f2, color: P.rgb(0.07, 0.07, 0.1) });
          });
          x += colW[c];
        }
        y -= h;
      };
      newPage();
      for (let ri = 0; ri < rows.length; ri++) {
        if (ri % 40 === 0) { st(f.name + ' · ' + sh.name + ': ' + T('row') + ' ' + (ri + 1) + ' / ' + rows.length, (fi + ri / rows.length) / files.length); await tick(); }
        if (y - rowH[ri] < M && ri > 0) { newPage(); if (head && ri > 0) drawRow(0); }
        drawRow(ri);
      }
    }
    if (!any) throw new Error('"' + f.name + '" has no data to convert.');
    out.push({ name: base(f.name) + '.pdf', blob: pdfBlob(await pdf.save()), info: pdf.getPageCount() + ' ' + T('pages') + (replaced ? ' · ⚠️ ' + T('some characters need Best mode') : '') });
  }
  return out;
}
async function printSheets(file, o, st) {
  if (inClaude) throw new Error('This mode works on the live website (it uses your browser’s Print → Save as PDF). Inside the Claude preview, use "Quick" mode.');
  st(T('Reading') + ' ' + file.name + '…', 0.3);
  let sheets = await readSpreadsheet(file); if (o.sheets === 'first') sheets = sheets.slice(0, 1);
  const html = sheets.map(sh => { const { rows } = tidyRows(sh.rows); if (!rows.length) return ''; const head = o.header === 'yes' && rows.length > 1;
    return '<h2>' + esc(sh.name) + '</h2><table>' + (head ? '<thead><tr>' + rows[0].map(v => '<th>' + esc(v) + '</th>').join('') + '</tr></thead>' : '') + '<tbody>' + rows.slice(head ? 1 : 0).map(r => '<tr>' + r.map(v => '<td' + (/^-?[\d,]+(\.\d+)?%?$/.test(v.trim()) ? ' class="n"' : '') + '>' + esc(v).replace(/\n/g, '<br>') + '</td>').join('') + '</tr>').join('') + '</tbody></table>'; }).join('<div class="pb"></div>');
  const orient = o.orient === 'portrait' ? 'portrait' : 'landscape';
  const fr = document.createElement('iframe'); fr.className = 'printframe'; document.body.appendChild(fr);
  const d = fr.contentDocument; d.open();
  d.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(base(file.name)) + '</title><style>@page{size:A4 ' + orient + ';margin:12mm}body{font:9pt Arial,"Noto Sans","Noto Sans Devanagari",sans-serif;margin:0}h2{font-size:10pt;color:#555;margin:0 0 4pt}table{border-collapse:collapse;width:100%}th,td{border:0.5pt solid #aaa;padding:2pt 4pt;vertical-align:top;word-break:break-word}th{background:#e8edf7;text-align:left}td.n{text-align:right}thead{display:table-header-group}tr{page-break-inside:avoid}.pb{page-break-after:always}</style></head><body>' + html + '</body></html>');
  d.close();
  await new Promise(r => setTimeout(r, 300));
  st(T('Opening print window…'), 0.9);
  try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { fr.remove(); throw new Error('Printing is blocked here. Use "Quick" mode instead.'); }
  setTimeout(() => fr.remove(), 60000);
  const out = []; out.msg = T('In the print window, choose "Save as PDF" as the printer, then tap Save / Download.');
  return out;
}

/* ---------- Tool catalogue ---------- */
const IMG_ACCEPT = 'image/*,.heic,.heif';
const PDF_ACCEPT = 'application/pdf,.pdf';
const DOCX_ACCEPT = '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const SECTIONS = [
  { id: 'img', title: 'Image tools', color: 'var(--img)' },
  { id: 'conv', title: 'Convert between formats', color: 'var(--conv)' },
  { id: 'pdf', title: 'PDF tools', color: 'var(--pdf)' },
  { id: 'vid', title: 'Video tools', color: 'var(--vid)' }
];
const fmtImgOpt = { k: 'fmt', label: 'Image format', type: 'select', options: [['jpg', 'JPG'], ['png', 'PNG']] };
const OCR_LANG = { k: 'lang', label: 'Text language', type: 'select', options: [['eng', 'English'], ['eng+hin', 'English + Hindi'], ['eng+guj', 'English + Gujarati'], ['hin', 'Hindi'], ['guj', 'Gujarati']] };
const TOOLS = [
  { id: 'image-convert', libs: ['heic', 'jszip'], cat: 'img', badge: 'JPG ⇄ PNG ⇄ WEBP', title: 'Convert image', desc: 'JPG, PNG, WebP and iPhone HEIC. Resize and compress too.', seo: 'JPG to PNG, PNG to JPG, HEIC to JPG Converter', accept: IMG_ACCEPT, hint: 'JPG, PNG, WebP, HEIC, GIF, BMP', multi: true, btn: 'Convert images',
    opts: [{ k: 'fmt', label: 'Convert to', type: 'select', options: [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']] }, { k: 'q', label: 'Quality', type: 'range', min: 10, max: 100, val: 90, unit: '%', hint: 'Lower = smaller file (JPG/WebP only)' }, { k: 'scale', label: 'Resize', type: 'range', min: 10, max: 100, val: 100, unit: '%' }], run: runImgConvert },
  { id: 'image-resize', hot: true, libs: ['heic'], cat: 'img', badge: 'PX · KB', title: 'Resize image to exact size / KB', desc: 'Exact pixels or under a KB limit – for exam and job forms.', seo: 'Resize Image to 20 KB, 50 KB, 100 KB – Photo & Signature Resizer', accept: IMG_ACCEPT, hint: 'Photo, signature or any image', multi: true, btn: 'Resize',
    opts: [{ k: 'preset', label: 'Quick preset', type: 'select', options: [['custom', 'Custom'], ['passport', 'Passport photo 3.5×4.5 cm (413×531 px)'], ['photo50', 'Photo 200×230 px, 10–50 KB'], ['sign20', 'Signature 140×60 px, under 20 KB'], ['kb100', 'Under 100 KB (keep proportions)'], ['kb50', 'Under 50 KB (keep proportions)'], ['kb20', 'Under 20 KB (keep proportions)']], hint: 'Always check your form’s own size rules' },
      { k: 'w', label: 'Width (px)', type: 'num', ph: 'auto' }, { k: 'h', label: 'Height (px)', type: 'num', ph: 'auto' },
      { k: 'fit', label: 'If both width and height are set', type: 'select', options: [['crop', 'Crop to fill (no borders)'], ['fit', 'Fit inside (white borders)'], ['stretch', 'Stretch']] },
      { k: 'max', label: 'Max size (KB)', type: 'num', ph: 'no limit' }, { k: 'min', label: 'Min size (KB)', type: 'num', ph: 'none' },
      { k: 'fmt', label: 'Format', type: 'select', options: [['jpg', 'JPG'], ['png', 'PNG']], hint: 'A KB limit always saves as JPG' }], run: runResize, onOpt: applyPreset },
  { id: 'scan-to-pdf', hot: true, libs: ['pdflib'], onFiles: scanLoad, cat: 'img', badge: 'CAMERA → PDF', title: 'Image scan to PDF', desc: 'Photograph pages – auto-crop, straighten and clean them into one PDF.', seo: 'Scan Document to PDF with Phone Camera', accept: 'image/*', hint: 'Take a photo of each page, or pick from gallery', multi: true, camera: true, btn: 'Create PDF',
    opts: [{ k: 'crop', label: 'Auto-crop & straighten', type: 'select', options: [['on', 'On'], ['off', 'Off (unless adjusted)']] }, { k: 'filter', label: 'Look', type: 'select', options: [['enhance', 'Enhanced (white background)'], ['bw', 'Black & white'], ['gray', 'Grayscale'], ['original', 'Original colour']] }, { k: 'page', label: 'Page size', type: 'select', options: [['a4', 'A4'], ['fit', 'Same as photo']] }], run: runScan,
    note: 'Corners are found automatically – tap “Adjust corners” to fix any page. For best results, put the paper on a darker surface.' },
  { id: 'image-scanner', hot: true, libs: [], onFiles: scanLoad, cat: 'img', badge: 'SCANNER', title: 'Image scanner', desc: 'Turn phone photos of documents into clean, flat scanned images.', seo: 'Image Scanner Online – Scan Documents with Phone Camera', accept: 'image/*', hint: 'Take a photo of each page, or pick from gallery', multi: true, camera: true, btn: 'Scan images',
    opts: [{ k: 'crop', label: 'Auto-crop & straighten', type: 'select', options: [['on', 'On'], ['off', 'Off (unless adjusted)']] }, { k: 'filter', label: 'Look', type: 'select', options: [['enhance', 'Enhanced (white background)'], ['bw', 'Black & white'], ['gray', 'Grayscale'], ['original', 'Original colour']] }, { k: 'fmt', label: 'Save as', type: 'select', options: [['jpg', 'JPG'], ['png', 'PNG']] }], run: runScanImages,
    note: 'Corners are found automatically – tap “Adjust corners” to fix any page. For best results, put the paper on a darker surface.' },
  { id: 'image-to-pdf', libs: ['pdflib', 'heic'], cat: 'conv', badge: 'IMG → PDF', title: 'Image to PDF', desc: 'Combine one or many photos into a single PDF.', seo: 'JPG to PDF Converter – Combine Images into PDF', accept: IMG_ACCEPT, hint: 'Add images in the order you want the pages', multi: true, btn: 'Create PDF',
    opts: [{ k: 'page', label: 'Page size', type: 'select', options: [['fit', 'Same as image'], ['a4', 'A4 (auto portrait / landscape)']] }, { k: 'margin', label: 'Margin', type: 'select', options: [['0', 'None'], ['20', 'Small'], ['40', 'Large']], hint: 'White space around the image on each page' }], run: runImgToPdf },
  { id: 'pdf-to-image', libs: ['pdfjs', 'jszip'], cat: 'conv', badge: 'PDF → IMG', title: 'PDF to Image', desc: 'Turn every page of a PDF into a JPG or PNG.', seo: 'PDF to JPG Converter', accept: PDF_ACCEPT, hint: 'PDF files', multi: true, btn: 'Convert to images',
    opts: [fmtImgOpt, { k: 'scale', label: 'Quality', type: 'select', options: [['2', 'High (recommended)'], ['1.25', 'Normal'], ['3', 'Very high (large files)']] }], run: runPdfToImg },
  { id: 'word-to-pdf', libs: ['mammoth', 'h2c', 'pdflib'], cat: 'conv', badge: 'DOCX → PDF', title: 'Word to PDF', desc: 'Convert .docx documents to PDF with selectable text.', seo: 'Word to PDF Converter (DOCX to PDF)', accept: DOCX_ACCEPT, hint: '.docx files', multi: true, btn: 'Convert to PDF', run: runWordToPdf,
    opts: [{ k: 'mode', label: 'Quality', type: 'select', options: [['quick', 'Quick – direct download'], ['print', 'Best – real text (Print → Save as PDF)']], hint: 'Best mode gives sharp, selectable text in every language. It opens your browser’s print window – choose “Save as PDF”. One file at a time.' }],
    note: 'Text, headings, lists, tables and images are kept. Quick mode: pages are pictures with selectable English text. Best mode: real text in any language, smaller file. Complex layouts (columns, text boxes, headers/footers) may look different.' },
  { id: 'pdf-to-word', libs: ['pdfjs', 'jszip'], cat: 'conv', badge: 'PDF → DOCX', title: 'PDF to Word', desc: 'Editable text (even from scans), or keep the exact look.', seo: 'PDF to Word Converter (PDF to DOCX)', accept: PDF_ACCEPT, hint: 'PDF files', multi: true, btn: 'Convert to Word',
    opts: [{ k: 'mode', label: 'Mode', type: 'select', options: [['text', 'Editable text (normal PDF)'], ['ocr', 'Editable text (scanned PDF – OCR)'], ['image', 'Keep exact look (pages as pictures)']] }, OCR_LANG], run: runPdfToWord,
    note: 'Editable text gets the words but not the layout. OCR is slower and needs a one-time download of language data.' },
  { id: 'ocr', libs: ['tess', 'pdfjs', 'jszip'], cat: 'conv', badge: 'OCR', title: 'OCR – scan to text', desc: 'Read text from photos or scanned PDFs. English, Hindi, Gujarati.', seo: 'OCR Online – Image to Text, Scanned PDF to Text (Hindi, Gujarati)', accept: IMG_ACCEPT + ',' + PDF_ACCEPT, hint: 'Images or scanned PDFs', multi: true, btn: 'Recognise text',
    opts: [OCR_LANG, { k: 'out', label: 'Save as', type: 'select', options: [['docx', 'Word (.docx)'], ['txt', 'Text (.txt)'], ['pdf', 'Searchable PDF']] }], run: runOcr,
    note: 'First use downloads the OCR engine and language data (about 2–15 MB). Clear, straight photos work best.' },
  { id: 'excel-to-pdf', libs: ['jszip', 'pdflib'], cat: 'conv', badge: 'XLSX → PDF', title: 'Excel to PDF', desc: 'Turn spreadsheets (.xlsx, .csv) into a neat PDF table.', seo: 'Excel to PDF Converter (XLSX and CSV to PDF)', accept: '.xlsx,.xlsm,.csv,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv', hint: '.xlsx or .csv files', multi: true, btn: 'Convert to PDF',
    opts: [{ k: 'mode', label: 'Quality', type: 'select', options: [['quick', 'Quick – direct download'], ['print', 'Best – any language (Print → Save as PDF)']] }, { k: 'orient', label: 'Page', type: 'select', options: [['auto', 'Auto (landscape if wide)'], ['portrait', 'Portrait'], ['landscape', 'Landscape']] },
      { k: 'header', label: 'First row is a heading', type: 'select', options: [['yes', 'Yes – repeat on every page'], ['no', 'No']] }, { k: 'sheets', label: 'Sheets', type: 'select', options: [['all', 'All sheets'], ['first', 'First sheet only']] }], run: runExcelToPdf,
    note: 'Values, dates and numbers are kept as shown in Excel. Charts, pictures, colours and merged cells are not copied. Quick mode supports English text; use Best mode for Hindi.' },
  { id: 'word-to-image', libs: ['mammoth', 'h2c', 'jszip'], cat: 'conv', badge: 'DOCX → IMG', title: 'Word to Image', desc: 'Each page of a .docx becomes an image.', seo: 'Word to JPG Converter', accept: DOCX_ACCEPT, hint: '.docx files', multi: true, btn: 'Convert to images', opts: [fmtImgOpt], run: runWordToImg },
  { id: 'image-to-word', libs: ['jszip', 'heic'], cat: 'conv', badge: 'IMG → DOCX', title: 'Image to Word', desc: 'Put photos into a Word document.', seo: 'JPG to Word Converter', accept: IMG_ACCEPT, hint: 'Add images in the order you want', multi: true, btn: 'Create Word file',
    opts: [{ k: 'layout', label: 'Layout', type: 'select', options: [['page', 'One image per page'], ['flow', 'One after another']] }], run: runImgToWord,
    note: 'This places the pictures in Word. To get editable text from a photo, use the OCR tool.' },
  { id: 'pdf-to-text', libs: ['pdfjs'], cat: 'conv', badge: 'PDF → TXT', title: 'PDF to Text', desc: 'Pull all the text out of a PDF.', seo: 'PDF to Text Converter', accept: PDF_ACCEPT, hint: 'PDF files', multi: true, btn: 'Extract text', run: runPdfToText },
  { id: 'sign-pdf', libs: ['pdflib', 'pdfjs'], cat: 'pdf', badge: 'SIGN', title: 'Sign PDF', desc: 'Draw, type or upload your signature and place it on the PDF.', seo: 'Sign PDF Online Free – Add Signature to PDF', accept: PDF_ACCEPT + ',' + IMG_ACCEPT, hint: 'PDF or photo of a document', multi: false, btn: 'Save signed PDF', run: runEditPdf, onFiles: editorLoad,
    opts: [{ k: 'out', label: 'Save as', type: 'select', options: [['pdf', 'PDF'], ['jpg', 'JPG image']] }] },
  { id: 'edit-pdf', hot: true, libs: ['pdflib', 'pdfjs'], cat: 'pdf', badge: 'EDIT · FILL', title: 'Edit & fill PDF', desc: 'Change text in a PDF and fill PDF forms. Add ticks, dates and signatures.', seo: 'Edit PDF Text and Fill PDF Forms Online Free', accept: PDF_ACCEPT, hint: 'PDF file', multi: false, btn: 'Save PDF', run: runEditPdf, onFiles: editorLoad,
    opts: [{ k: 'out', label: 'Save as', type: 'select', options: [['pdf', 'PDF'], ['jpg', 'JPG image']] }, { k: 'ocrlang', label: 'Text language in scanned PDFs', type: 'select', options: [['eng', 'English'], ['eng+hin', 'English + Hindi'], ['eng+guj', 'English + Gujarati']], hint: 'Used to read text in scanned pages so you can edit it' }, { k: 'flatten', label: 'Form fields after saving', type: 'select', options: [['keep', 'Stay editable'], ['flatten', 'Locked (cannot be changed)']], hint: 'Only matters if the PDF has fillable form fields' }],
    note: 'Edit text: the old words are covered with the page colour and your new words are written on top in a matching font. Scanned PDFs are read automatically (OCR) so their text can be edited too – font matching is approximate (use Aa to switch font). Edited text and white-out only hide the old text visually – not secure for removing private information.' },
  { id: 'compress-pdf', libs: ['pdflib', 'pdfjs'], cat: 'pdf', badge: 'COMPRESS', title: 'Compress PDF', desc: 'Make PDFs smaller – choose a level or a target KB.', seo: 'Compress PDF to 100 KB, 200 KB, 500 KB', accept: PDF_ACCEPT, hint: 'PDF files', multi: true, btn: 'Compress PDF',
    opts: [{ k: 'method', label: 'Method', type: 'select', options: [['smart', 'Smart – keep text sharp (recommended)'], ['image', 'Maximum – turn pages into images']] }, { k: 'level', label: 'Compression', type: 'select', options: [['medium', 'Medium (recommended)'], ['low', 'Low (best quality)'], ['strong', 'Strong'], ['extreme', 'Extreme (smallest)']] }, { k: 'target', label: 'Or target size (KB)', type: 'num', ph: 'e.g. 200', hint: 'If filled, the level above is ignored' }], run: runCompress,
    note: 'Smart mode shrinks only the pictures inside the PDF, so text stays sharp and selectable. If a target KB cannot be reached that way, pages are turned into images (text can then no longer be selected). Keep your original file.' },
  { id: 'compress-video', libs: [], onFiles: vcLoad, cat: 'vid', badge: 'VIDEO', title: 'Compress video', desc: 'Make videos smaller – presets, target size, resolution, frame rate and audio.', seo: 'Compress video online free – MP4, no upload', accept: VIDEO_ACCEPT, hint: 'Video – MP4, MOV, 3GP, MKV, WEBM', multi: false, btn: 'Start compression', run: runVideoCompress,
    note: 'Runs fully on your device – the video is never uploaded. The first time, the video engine (about 30 MB) is downloaded. Compression in a browser is slower than a phone app; long or very large videos can take a long time or fail on a phone.' },
  { id: 'merge-pdf', libs: ['pdflib'], cat: 'pdf', badge: 'MERGE', title: 'Merge PDFs', desc: 'Join several PDFs into one, in your order.', seo: 'Merge PDF Files', accept: PDF_ACCEPT, hint: 'Add 2 or more PDFs – use ↑ ↓ to reorder', multi: true, btn: 'Merge PDFs', run: runMerge },
  { id: 'split-pdf', libs: ['pdflib', 'jszip'], cat: 'pdf', badge: 'SPLIT', title: 'Split / extract pages', desc: 'Take out pages or split into separate files.', seo: 'Split PDF – Extract Pages', accept: PDF_ACCEPT, hint: 'PDF file', multi: false, btn: 'Split PDF',
    opts: [{ k: 'mode', label: 'Mode', type: 'select', options: [['extract', 'Extract pages into one PDF'], ['groups', 'Each range as a separate PDF'], ['each', 'Every page as a separate PDF']] }, { k: 'range', label: 'Pages', type: 'text', ph: 'e.g. 1-3, 5, 8-10', hint: 'Not needed for "every page"' }], run: runSplit },
  { id: 'organize-pdf', libs: ['pdflib', 'pdfjs'], cat: 'pdf', badge: 'ROTATE · DELETE · REORDER', title: 'Organize pages', desc: 'See all pages – rotate, delete and reorder them.', seo: 'Rotate, Delete and Reorder PDF Pages', accept: PDF_ACCEPT, hint: 'PDF file', multi: false, btn: 'Save changes', run: runOrganize, onFiles: organizeLoad },
  { id: 'page-numbers', libs: ['pdflib'], cat: 'pdf', badge: '1 2 3', title: 'Add page numbers', desc: 'Number the pages of a PDF.', seo: 'Add Page Numbers to PDF', accept: PDF_ACCEPT, hint: 'PDF files', multi: true, btn: 'Add numbers',
    opts: [{ k: 'pos', label: 'Position', type: 'select', options: [['bc', 'Bottom centre'], ['br', 'Bottom right'], ['bl', 'Bottom left'], ['tc', 'Top centre'], ['tr', 'Top right']] }, { k: 'fmt', label: 'Style', type: 'select', options: [['n', '1'], ['page', 'Page 1'], ['of', '1 / 10'], ['pageof', 'Page 1 of 10']] },
      { k: 'start', label: 'Start at', type: 'num', ph: '1' }, { k: 'skip', label: 'Skip first page (cover)', type: 'select', options: [['no', 'No'], ['yes', 'Yes']] }, { k: 'size', label: 'Text size', type: 'select', options: [['11', 'Normal'], ['9', 'Small'], ['14', 'Large']] }], run: runPageNumbers }
];
function applyPreset(k, el) {
  if (k !== 'preset') return;
  const p = RESIZE_PRESETS[el.value]; if (!p) return;
  for (const [key, v] of Object.entries(p)) { const f = document.querySelector('[data-k="' + key + '"]'); if (f) f.value = v; }
}

/* ---------- UI ---------- */
const state = { tool: null, files: [], results: [], busy: false, cancel: false, pages: [] };
let fid = 0, installEvt = null;
const BASE = document.body.dataset.base || '';
const PAGE_TOOL = document.body.dataset.tool || '';
const REAL_LINKS = !inClaude && /^https?:$/.test(location.protocol);
const toolHref = id => REAL_LINKS ? BASE + id + '/' : '#' + id;
class CancelError extends Error { constructor() { super('Cancelled'); this.cancelled = true; } }

/* Recently used tools (this browser only) */
function getRecent() { try { return JSON.parse(localStorage.getItem('pdfc-recent') || '[]').filter(id => TOOLS.some(t => t.id === id)); } catch (e) { return []; } }
function addRecent(id) { try { const r = [id, ...getRecent().filter(x => x !== id)].slice(0, 4); localStorage.setItem('pdfc-recent', JSON.stringify(r)); } catch (e) {} }

function langPicker() {
  return '<div class="langs" role="group" aria-label="Language">' + [['en', 'EN'], ['hi', 'हिंदी']].map(([k, l]) => '<button class="lang' + (k === LANG ? ' on' : '') + '" data-lang="' + k + '" aria-pressed="' + (k === LANG) + '">' + l + '</button>').join('') + '</div>';
}
function goHome() {
  if (PAGE_TOOL && REAL_LINKS) location.href = BASE || './';
  else location.hash = 'home';
}
function renderHeader(tool) {
  document.body.classList.toggle('toolpage', !!tool);
  if (tool) {
    $('#hdr').innerHTML = '<div class="tbar"><button class="tback" id="back" aria-label="' + esc(T('All tools')) + '">' + ico('back', 24) + '</button><h1>' + esc(T(tool.title)) + '</h1>' + langPicker() + '</div><p class="tdesc">' + esc(T(tool.desc)) + '</p>';
    $('#back').onclick = goHome;
    document.querySelectorAll('[data-lang]').forEach(x => x.onclick = () => { LANG = x.dataset.lang; try { localStorage.setItem('pdfc-lang', LANG); } catch (e) {} document.documentElement.lang = LANG; route(true); });
    return;
  }
  $('#hdr').innerHTML = '<div class="topbar">' + '<span></span>' + langPicker() + '</div>' +
    (false ? ''
      : '<div class="logo"><img src="' + BASE + 'logo-96.png" alt=""><h1>PDF Convert Free</h1></div><p>' + esc(T('Convert images, PDFs and Word files – free, fast and right on your phone.')) + '</p><span class="privacy">🔒 ' + esc(T('Files never leave your device')) + '</span>' +
        (installEvt ? ' <button class="privacy install" id="install">⬇ ' + esc(T('Install app')) + '</button>' : ''));
  const b = $('#back'); if (b) b.onclick = goHome;
  const ins = $('#install'); if (ins) ins.onclick = async () => { try { installEvt.prompt(); await installEvt.userChoice; } catch (e) {} installEvt = null; renderHeader(state.tool); };
  document.querySelectorAll('[data-lang]').forEach(x => x.onclick = () => {
    LANG = x.dataset.lang; try { localStorage.setItem('pdfc-lang', LANG); } catch (e) {}
    document.documentElement.lang = LANG; route(true);
  });
}
function setSeo(tool) {
  document.title = tool ? tool.seo + ' – Free & Private | PDF Convert Free' : 'PDF Convert Free – Image, PDF & Word Converter (JPG, PDF, DOCX, OCR)';
  const m = document.querySelector('meta[name=description]');
  if (m) m.content = tool ? tool.desc + ' Free, no upload – works in your browser.' : 'Free online converter: JPG to PDF, PDF to Word, Word to PDF, compress PDF, resize image to KB, OCR in Hindi. Files never leave your device.';
}

function card(t) {
  const s = SECTIONS.find(x => x.id === t.cat);
  return '<a class="card' + (t.hot ? ' hot' : '') + '" href="' + toolHref(t.id) + '" data-id="' + t.id + '">' + (t.hot ? '<span class="hottag">⭐ ' + esc(T('Popular')) + '</span>' : '') + '<span class="badge" style="background:' + s.color + '">' + esc(t.badge) + '</span><b>' + esc(T(t.title)) + '</b><small>' + esc(T(t.desc)) + '</small></a>';
}
function optField(o) {
  let f;
  const id = 'opt-' + o.k;
  if (o.type === 'select') f = '<select id="' + id + '" data-k="' + o.k + '">' + o.options.map(([v, l]) => '<option value="' + v + '">' + esc(T(l)) + '</option>').join('') + '</select>';
  else if (o.type === 'range') f = '<input id="' + id + '" type="range" data-k="' + o.k + '" min="' + o.min + '" max="' + o.max + '" value="' + o.val + '">';
  else if (o.type === 'num') f = '<input id="' + id + '" type="text" data-k="' + o.k + '" placeholder="' + esc(T(o.ph || '')) + '" inputmode="numeric" autocomplete="off">';
  else f = '<input id="' + id + '" type="text" data-k="' + o.k + '" placeholder="' + esc(T(o.ph || '')) + '" autocomplete="off">';
  const lab = o.type === 'range' ? esc(T(o.label)) + ': <span data-out="' + o.k + '">' + o.val + (o.unit || '') + '</span>' : esc(T(o.label));
  return '<div class="opt' + (o.hideIn && inClaude ? ' hide' : '') + '"><label for="' + id + '">' + lab + '</label>' + f + (o.hint ? '<div class="hint">' + esc(T(o.hint)) + '</div>' : '') + '</div>';
}

function renderTool(t, keep) {
  const prevFiles = keep ? state.files : [];
  const prevOpts = {}; if (keep) document.querySelectorAll('[data-k]').forEach(el => prevOpts[el.dataset.k] = el.value);
  state.tool = t; state.files = prevFiles; state.results = []; renderHeader(t); setSeo(t);
  if (!keep) { state.pages = []; orgToken++; addRecent(t.id); }
  const color = SECTIONS.find(s => s.id === t.cat).color;
  const opts = (t.opts || []).map(optField).join('');
  const pick = t.multi ? T('Tap to choose files') : T('Tap to choose a file');
  $('#main').innerHTML = '<div class="panel">' +
    (t.camera ? '<div class="pickrow"><label class="drop cam"><input type="file" id="fic" accept="image/*" capture="environment" hidden><b>📷 ' + esc(T('Take photo')) + '</b><small>' + esc(T('One page at a time')) + '</small></label>' +
      '<label class="drop" id="drop"><input type="file" id="fi" accept="' + t.accept + '" multiple hidden><b>🖼 ' + esc(T('From gallery')) + '</b><small>' + esc(T('or drag and drop')) + '</small></label></div>'
      : '<label class="drop" id="drop"><input type="file" id="fi" accept="' + t.accept + '"' + (t.multi ? ' multiple' : '') + ' hidden><b>' + esc(pick) + '</b><small>' + esc(T('or drag and drop here')) + ' · ' + esc(T(t.hint)) + '</small></label>') +
    '<ul class="flist" id="flist"></ul><div id="extra"></div>' +
    (opts ? '<div class="opts">' + opts + '</div>' : '') +
    '<button class="go" id="go" disabled style="background:' + color + '">' + esc(T(t.btn)) + '</button>' +
    '<div class="status" id="status" role="status" aria-live="polite"></div><div class="results" id="results"></div>' +
    (t.note ? '<div class="note">' + esc(T(t.note)) + '</div>' : '') + '</div>';
  for (const id of ['#fi', '#fic']) { const fi = $(id); if (fi) fi.onchange = () => { addFiles(fi.files); fi.value = ''; }; }
  const camLabel = document.querySelector('.drop.cam');
  if (camLabel) camLabel.addEventListener('click', e => { if (canLiveCamera() && e.target.id !== 'fic') { e.preventDefault(); openCamera(); } });
  if (!keep && /scan/.test(t.id)) { const fsel = $('[data-k="filter"]'); if (fsel) { fsel.value = getSet('look', 'enhance'); fsel.addEventListener('change', renderLookPreviews); } }
  const drop = $('#drop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
  document.querySelectorAll('[data-k]').forEach(el => {
    if (prevOpts[el.dataset.k] !== undefined) el.value = prevOpts[el.dataset.k];
    el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
      if (el.type === 'range') { const o = t.opts.find(x => x.k === el.dataset.k); $('[data-out="' + el.dataset.k + '"]').textContent = el.value + (o.unit || ''); }
      if (t.onOpt) t.onOpt(el.dataset.k, el);
      if (t.id === 'image-resize' && el.dataset.k !== 'preset') { const p = $('[data-k="preset"]'); if (p) p.value = 'custom'; }
    });
  });
  $('#go').onclick = run;
  renderFiles();
  if (keep && t.onFiles) t.onFiles(true);
  if (!keep) window.scrollTo(0, 0);
  // Start downloading this tool's libraries in the background so the first conversion starts faster
  setTimeout(() => (t.libs || []).forEach(k => load(k).catch(() => {})), 400);
}

function addFiles(list) {
  const t = state.tool; let arr = [...list];
  if (!arr.length) return;
  if (t.id === 'edit-pdf') { const bad = arr.filter(f => !isPdf(f)); arr = arr.filter(f => isPdf(f)); if (bad.length) toast(T('Please choose a PDF file.')); if (!arr.length) return; }
  if (!t.multi) { arr = arr.slice(0, 1); state.files = []; }
  for (const f of arr) state.files.push({ id: ++fid, file: f });
  clearResults(); renderFiles();
  if (t.onFiles) t.onFiles();
}
function bigFileWarning() {
  const total = state.files.reduce((a, f) => a + f.file.size, 0) / 1048576;
  if (total <= LIMITS.warnMB) return '';
  const dev = IS_MOBILE ? T('this phone') : T('this device');
  return '<div class="warn">⚠️ ' + esc(T('Large file')) + ' (' + fmtSize(total * 1048576) + '). ' +
    esc(T('It may be slow or fail on')) + ' ' + esc(dev) + '. ' + esc(T('Tip: split the PDF or use a laptop/computer.')) + '</div>';
}
function renderFiles() {
  const ul = $('#flist'); const n = state.files.length;
  const warn = n ? bigFileWarning() : '';
  ul.innerHTML = state.files.map((f, i) => '<li><span class="nm">' + esc(f.file.name) + '</span><span class="sz">' + fmtSize(f.file.size) + '</span>' +
    (state.tool.multi && n > 1 ? '<button class="ib" data-a="up" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up">↑</button><button class="ib" data-a="dn" data-i="' + i + '"' + (i === n - 1 ? ' disabled' : '') + ' aria-label="Move down">↓</button>' : '') +
    '<button class="ib" data-a="rm" data-i="' + i + '" aria-label="Remove">✕</button></li>').join('') + (warn ? '<li class="wli">' + warn + '</li>' : '');
  ul.querySelectorAll('button').forEach(b => b.onclick = () => {
    const i = +b.dataset.i, F = state.files;
    if (b.dataset.a === 'rm') F.splice(i, 1);
    else if (b.dataset.a === 'up') [F[i - 1], F[i]] = [F[i], F[i - 1]];
    else [F[i + 1], F[i]] = [F[i], F[i + 1]];
    clearResults(); renderFiles();
    if (state.tool.onFiles) state.tool.onFiles();
  });
  $('#go').disabled = !n || state.busy;
  const panel = ul.closest('.panel'); if (panel) { panel.classList.toggle('hasfiles', n > 0); panel.classList.toggle('single', !state.tool.multi); }
  const add = $('#drop'); if (add && state.tool.multi) { const b = add.querySelector('b'); if (b) b.textContent = n ? '＋ ' + T('Add more files') : (T('Tap to choose files')); }
}
function setStatus(msg, kind, frac) {
  const s = $('#status'); if (!s) return;
  s.className = 'status' + (kind === 'err' ? ' err' : '') + (kind === 'busy' ? ' busy' : '');
  if (kind === 'busy') {
    const pct = frac == null ? null : Math.max(2, Math.min(100, Math.round(frac * 100)));
    s.innerHTML = '<div class="prow"><span class="spin"></span><span class="pmsg">' + esc(msg) + '</span>' + (pct != null ? '<b class="ppct">' + pct + '%</b>' : '') +
      '<button class="cancel" id="cancel">' + esc(T('Cancel')) + '</button></div><div class="pbarw"><div class="pbarf' + (pct == null ? ' ind' : '') + '" style="width:' + (pct == null ? 35 : pct) + '%"></div></div>';
    $('#cancel').onclick = () => { state.cancel = true; setStatus(T('Stopping…'), 'busy', frac); };
    return;
  }
  s.innerHTML = msg ? (kind === 'err' ? '⚠️ ' : kind === 'ok' ? '✅ ' : '') + '<span>' + esc(msg) + '</span>' : '';
}
function clearResults() {
  state.results.forEach(r => r.url && URL.revokeObjectURL(r.url));
  state.results = []; const r = $('#results'); if (r) r.innerHTML = ''; setStatus('');
}

async function run() {
  const t = state.tool; if (!state.files.length || state.busy) return;
  const o = {}; document.querySelectorAll('[data-k]').forEach(el => o[el.dataset.k] = el.value);
  clearResults(); state.busy = true; state.cancel = false; $('#go').disabled = true;
  let last = null;
  const st = (m, frac) => {
    if (state.cancel) throw new CancelError();
    if (frac != null) last = frac;
    if (state.tool === t) setStatus(m, 'busy', frac != null ? frac : last);
  };
  st(T('Starting…'));
  try {
    const out = await t.run(state.files.map(f => f.file), o, st);
    if (state.tool !== t) return;
    if (state.cancel) throw new CancelError();
    state.results = out;
    showResults();
    keepResults(out, t);
    setStatus(out.msg || (T('Done!') + ' ' + out.length + ' ' + T(out.length > 1 ? 'files ready' : 'file ready')), 'ok');
  } catch (e) {
    if (state.tool !== t) return;
    if (e && e.cancelled) { setStatus(T('Cancelled.')); return; }
    console.error(e);
    setStatus((e && e.message) || 'Something went wrong.', 'err');
  } finally {
    state.busy = false; state.cancel = false; if (state.tool === t && $('#go')) $('#go').disabled = !state.files.length;
  }
}

/* ---------- Results: preview, share, save ---------- */
const EXT_COLOR = { pdf: '#dc2626', docx: '#2563eb', txt: '#475569', zip: '#18202f' };
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', zip: 'application/zip' };
function canShareFile(r) {
  if (inClaude || !navigator.canShare) return false;
  try { return navigator.canShare({ files: [new File([r.blob], r.name, { type: MIME[r.name.split('.').pop().toLowerCase()] || r.blob.type })] }); } catch (e) { return false; }
}
async function shareFile(r) {
  try { await navigator.share({ files: [new File([r.blob], r.name, { type: MIME[r.name.split('.').pop().toLowerCase()] || r.blob.type })], title: r.name }); }
  catch (e) { if (e && e.name !== 'AbortError') toast(T('Sharing is not available here – use Save.')); }
}
const ICON_SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';
const ICON_EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_SAVE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M6.5 10.5L12 16l5.5-5.5M4 20h16"/></svg>';
function showResults() {
  const box = $('#results'); const R = state.results;
  box.innerHTML = R.map((r, i) => {
    const ext = r.name.split('.').pop().toLowerCase();
    let thumb;
    if (/^(jpg|png|webp)$/.test(ext)) { r.url = r.url || URL.createObjectURL(r.blob); thumb = '<img src="' + r.url + '" alt="">'; }
    else thumb = '<span class="ic" style="background:' + (EXT_COLOR[ext] || '#64748b') + '">' + ext.toUpperCase() + '</span>';
    const canPrev = /^(jpg|png|webp|pdf|docx|txt)$/.test(ext);
    return '<div class="res">' + thumb + '<div class="meta"><div>' + esc(r.name) + '</div><small>' + fmtSize(r.blob.size) + (r.info ? ' · ' + esc(r.info) : '') + '</small></div>' +
      '<div class="ract">' + (canPrev ? '<button class="rb" data-pv="' + i + '">' + ICON_EYE + '<span>' + esc(T('View')) + '</span></button>' : '') +
      (canShareFile(r) ? '<button class="rb share" data-sh="' + i + '">' + ICON_SHARE + '<span>' + esc(T('Share')) + '</span></button>' : '') +
      '<button class="save" data-i="' + i + '">' + ICON_SAVE + '<span>' + esc(T('Save')) + '</span></button></div></div>';
  }).join('') + (R.length > 1 ? '<button class="save saveall" id="saveall">' + esc(T('Save all as ZIP')) + '</button>' : '');
  box.querySelectorAll('.save[data-i]').forEach(b => b.onclick = () => { const r = R[+b.dataset.i]; saveBlob(r.name, r.blob); });
  box.querySelectorAll('[data-pv]').forEach(b => b.onclick = () => preview(R[+b.dataset.pv]));
  box.querySelectorAll('[data-sh]').forEach(b => b.onclick = () => shareFile(R[+b.dataset.sh]));
  const sa = $('#saveall');
  if (sa) sa.onclick = async () => {
    sa.disabled = true; sa.textContent = T('Preparing ZIP…');
    try {
      await load('jszip'); const z = new JSZip(); const used = {};
      for (const r of R) { let n = r.name; if (used[n]) n = base(n) + '-' + (++used[r.name]) + '.' + n.split('.').pop(); else used[n] = 1; z.file(n, r.blob); }
      await saveBlob(state.tool.id + '-files.zip', await z.generateAsync({ type: 'blob' }));
    } catch (e) { toast(e.message || 'Could not make ZIP'); }
    finally { sa.disabled = false; sa.textContent = T('Save all as ZIP'); }
  };
}

/* Modal used by Preview and the Scan corner editor */
function openModal(title, bodyHtml, footHtml) {
  closeModal();
  const m = document.createElement('div'); m.className = 'modal'; m.id = 'modal';
  m.innerHTML = '<div class="mbox" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="mhead"><b>' + esc(title) + '</b><button class="ib" id="mclose" aria-label="Close">✕</button></div><div class="mbody" id="mbody">' + bodyHtml + '</div>' + (footHtml ? '<div class="mfoot">' + footHtml + '</div>' : '') + '</div>';
  document.body.appendChild(m); document.body.classList.add('noscroll');
  $('#mclose').onclick = closeModal;
  m.onclick = e => { if (e.target === m) closeModal(); };
  return m;
}
function closeModal() { const m = $('#modal'); if (m) { if (m._onclose) m._onclose(); m.remove(); } document.body.classList.remove('noscroll'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

let pvToken = 0;
async function preview(r) {
  const my = ++pvToken;
  const ext = r.name.split('.').pop().toLowerCase();
  const m = openModal(r.name, '<p class="mute center">' + esc(T('Loading preview…')) + '</p>');
  m._onclose = () => { pvToken++; };
  const body = $('#mbody');
  try {
    if (/^(jpg|png|webp)$/.test(ext)) { r.url = r.url || URL.createObjectURL(r.blob); body.innerHTML = '<img class="pvimg" src="' + r.url + '" alt="">'; }
    else if (ext === 'txt') { body.innerHTML = '<pre class="pvtxt">' + esc((await r.blob.text()).slice(0, 200000)) + '</pre>'; }
    else if (ext === 'docx') {
      await load('mammoth');
      const html = (await mammoth.convertToHtml({ arrayBuffer: await r.blob.arrayBuffer() })).value;
      if (my !== pvToken) return;
      body.innerHTML = '<div class="pvdoc doccontent">' + (html || '<p>(' + esc(T('empty')) + ')</p>') + '</div>';
    } else if (ext === 'pdf') {
      await load('pdfjs');
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await r.blob.arrayBuffer()) }).promise;
      if (my !== pvToken) return;
      const N = doc.numPages, max = Math.min(N, 30);
      body.innerHTML = '<p class="mute center">' + N + ' ' + esc(T('pages')) + (N > max ? ' · ' + esc(T('showing first')) + ' ' + max : '') + '</p>';
      const width = Math.min(900, body.clientWidth - 24) * Math.min(2, window.devicePixelRatio || 1);
      for (let i = 1; i <= max; i++) {
        if (my !== pvToken) { closePdf(doc); return; }
        const page = await doc.getPage(i); const v1 = page.getViewport({ scale: 1 });
        const c = await renderPdfPage(doc, i, width / v1.width);
        c.className = 'pvpage'; body.appendChild(c);
      }
      closePdf(doc);
    }
  } catch (e) { if (my === pvToken) body.innerHTML = '<p class="center">⚠️ ' + esc(T('Preview is not available for this file, but you can still save it.')) + '</p>'; }
}

/* ---------- App shell: tabs, icons, Files store, Settings, live camera ---------- */
const UI_ICONS = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  resize: '<path d="M4 9V4h5M20 15v5h-5M4 4l7 7M20 20l-7-7"/>',
  compress: '<path d="M9 4v5H4M15 20v-5h5M4 9l5-5M20 15l-5 5"/>',
  merge: '<path d="M7 4v6a5 5 0 0 0 5 5h5"/><path d="M14 12l3 3-3 3"/><path d="M17 4v4"/>',
  word: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 11l1.2 5 1.8-4 1.8 4 1.2-5"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.7"/><path d="M21 16l-5-5-8 8"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  flash: '<path d="M13 3L5 13h6l-1 8 8-10h-6z"/>',
  share: '<circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="M8.4 13.4l7.2 4.2M15.6 6.4l-7.2 4.2"/>',
  more: '<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1L3.2 9.4l6.1-.8z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  sign: '<path d="M3 17c3-6 5-9 6-8s-2 7 0 7 3-4 4-4 1 3 3 3 3-2 5-2"/><path d="M3 21h18"/>',
  ocr: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 9h8M8 12h8M8 15h5"/>',
  split: '<path d="M6 3h8l4 4v14H6z"/><path d="M4 13h16" stroke-dasharray="2 2"/>',
  pages: '<rect x="4" y="3" width="11" height="14" rx="1.5"/><path d="M9 21h9a2 2 0 0 0 2-2V8"/>',
  num: '<path d="M6 3h8l4 4v14H6z"/><path d="M10 17h4M12 13v4"/>',
  sheet: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M10 3v18"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  download: '<path d="M12 3v12M6.5 10.5L12 16l5.5-5.5M4 20h16"/>',
  eye: '<path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>'
};
const ico = (n, s = 22) => '<svg aria-hidden="true" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (UI_ICONS[n] || '') + '</svg>';
const TOOL_ICON = {
  'image-convert': ['image', '#0891b2'], 'image-resize': ['resize', '#4f46e5'], 'scan-to-pdf': ['scan', '#0891b2'], 'image-scanner': ['camera', '#0e7490'],
  'image-to-pdf': ['doc', '#7c3aed'], 'pdf-to-image': ['image', '#7c3aed'], 'word-to-pdf': ['doc', '#2563eb'], 'pdf-to-word': ['word', '#2563eb'],
  'ocr': ['ocr', '#7c3aed'], 'excel-to-pdf': ['sheet', '#15803d'], 'word-to-image': ['image', '#2563eb'], 'image-to-word': ['word', '#7c3aed'],
  'compress-video': ['compress', '#be185d'], 'pdf-to-text': ['text', '#475569'], 'sign-pdf': ['sign', '#dc2626'], 'edit-pdf': ['edit', '#7c3aed'], 'compress-pdf': ['compress', '#dc2626'],
  'merge-pdf': ['merge', '#dc2626'], 'split-pdf': ['split', '#dc2626'], 'organize-pdf': ['pages', '#dc2626'], 'page-numbers': ['num', '#dc2626']
};
const POPULAR = ['scan-to-pdf', 'image-scanner', 'edit-pdf', 'image-resize'];
const POP_SHORT = { 'scan-to-pdf': 'Photos → clean PDF', 'image-scanner': 'Photos → sharp scans', 'edit-pdf': 'Change text, fill forms', 'image-resize': 'Photo & signature for forms' };
const QUICK = ['compress-pdf', 'pdf-to-word', 'merge-pdf', 'image-to-pdf', 'sign-pdf', 'ocr'];
const TABS = ['home', 'tools', 'files', 'settings'];
const PLAY_URL = ''; // fill in after the app is published on Google Play

/* settings kept in this browser */
function getSet(k, d) { try { const v = localStorage.getItem('pdfc-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
function setSet(k, v) { try { localStorage.setItem('pdfc-' + k, JSON.stringify(v)); } catch (e) {} }

function bottomNav(active) {
  return '<nav class="bnav" aria-label="Main">' + [['home', 'home', 'Home'], ['tools', 'grid', 'Tools'], ['files', 'folder', 'Files'], ['settings', 'gear', 'Settings']].map(([k, i, l]) =>
    '<a href="#' + k + '" class="' + (k === active ? 'on' : '') + '"' + (k === active ? ' aria-current="page"' : '') + '><span>' + ico(i, 22) + '</span>' + esc(T(l)) + '</a>').join('') + '</nav>';
}
function tabHeader(title) {
  $('#hdr').innerHTML = '<div class="topbar"><div class="logo small"><img src="' + BASE + 'logo-96.png" alt=""><h1>' + esc(T(title)) + '</h1></div>' + langPicker() + '</div>';
  bindLang();
}
function bindLang() {
  document.querySelectorAll('[data-lang]').forEach(x => x.onclick = () => {
    LANG = x.dataset.lang; try { localStorage.setItem('pdfc-lang', LANG); } catch (e) {}
    document.documentElement.lang = LANG; route(true);
  });
}
function iconTile(t, size) {
  const [i, c] = TOOL_ICON[t.id] || ['doc', '#4f46e5'];
  return '<span class="itile" style="background:' + c + '">' + ico(i, size || 24) + '</span>';
}
function toolRow(t) {
  const [i, c] = TOOL_ICON[t.id] || ['doc', '#4f46e5'];
  return '<a class="trow" href="' + toolHref(t.id) + '"><span class="ticon" style="background:' + c + '1a;color:' + c + '">' + ico(i, 22) + '</span><span class="ttext"><b>' + esc(T(t.title)) + '</b><small>' + esc(T(t.desc)) + '</small></span><span class="tchev">' + ico('chev', 20) + '</span></a>';
}
function bindSearch(onEmpty) {
  const q = $('#q'); if (!q) return;
  q.oninput = () => {
    const v = q.value.trim().toLowerCase();
    $('#homelist').hidden = !!v; const box = $('#qres'); box.hidden = !v;
    if (!v) return;
    const words = v.split(/\s+/);
    const hits = TOOLS.filter(t => { const hay = [t.title, t.desc, t.badge, t.seo, T(t.title), T(t.desc), t.id.replace(/-/g, ' ')].join(' ').toLowerCase(); return words.every(w => hay.includes(w)); });
    box.innerHTML = hits.length ? '<div class="tlist">' + hits.map(toolRow).join('') + '</div>' : '<p class="mute center">' + esc(T('No tool found. Try another word.')) + '</p>';
  };
}
function renderHome() {
  state.tool = null; setSeo(null); document.body.classList.add('tabbed');
  $('#hdr').innerHTML = '<div class="topbar"><div class="logo small"><img src="' + BASE + 'logo-96.png" alt=""><h1>PDF Convert Free</h1></div>' + langPicker() + '</div>' +
    '<label class="hsearch">' + ico('search', 20) + '<input type="search" id="q" placeholder="' + esc(T('Search tools… e.g. compress, jpg, word')) + '" aria-label="' + esc(T('Search tools')) + '" autocomplete="off"></label>' +
    '<p class="hpriv">' + ico('lock', 15) + esc(T('Files never leave your device')) + (installEvt ? ' <button class="hinstall" id="install">' + ico('download', 15) + esc(T('Install app')) + '</button>' : '') + '</p>';
  bindLang();
  const ins = $('#install'); if (ins) ins.onclick = async () => { try { installEvt.prompt(); await installEvt.userChoice; } catch (e) {} installEvt = null; renderHome(); };
  const recent = getRecent().map(id => TOOLS.find(t => t.id === id)).filter(t => t && !POPULAR.includes(t.id)).slice(0, 3);
  const quick = [...recent, ...QUICK.map(id => TOOLS.find(t => t.id === id)).filter(t => !recent.includes(t))].slice(0, 6);
  $('#main').innerHTML = '<div id="homelist">' +
    '<h2 class="sh hot">' + ico('star', 16) + esc(T('Popular')) + '</h2><div class="pgrid2">' + POPULAR.map(id => TOOLS.find(t => t.id === id)).map(t =>
      '<a class="pcard" href="' + toolHref(t.id) + '">' + iconTile(t) + '<b>' + esc(T(t.title)) + '</b><small>' + esc(T(POP_SHORT[t.id] || t.desc)) + '</small></a>').join('') + '</div>' +
    '<div class="shrow"><h2 class="sh">' + esc(T(recent.length ? 'Recent & quick tools' : 'Quick tools')) + '</h2><a href="#tools">' + esc(T('See all')) + ' ' + TOOLS.length + '</a></div>' +
    '<div class="tlist">' + quick.map(toolRow).join('') + '</div></div><div id="qres" hidden></div>' +
    '<button class="fab" id="fab" aria-label="' + esc(T('Scan a document')) + '">' + ico('camera', 28) + '</button>' + bottomNav('home');
  bindSearch();
  $('#fab').onclick = () => startScan('scan-to-pdf');
}
function renderTools() {
  state.tool = null; document.body.classList.add('tabbed');
  document.title = 'All tools | PDF Convert Free';
  tabHeader('All tools');
  $('#main').innerHTML = '<div class="search"><input type="search" id="q" placeholder="' + esc(T('Search tools… e.g. compress, jpg, word')) + '" aria-label="' + esc(T('Search tools')) + '" autocomplete="off"></div>' +
    '<div id="homelist">' + SECTIONS.map(s => '<h2>' + esc(T(s.title)) + '</h2><div class="grid">' + TOOLS.filter(t => t.cat === s.id).map(card).join('') + '</div>').join('') + '</div><div id="qres" hidden></div>' + bottomNav('tools');
  bindSearch();
}
function startScan(toolId) {
  if (location.hash !== '#' + toolId) location.hash = toolId;
  route(false);
  if (canLiveCamera()) openCamera(); else { const fic = $('#fic'); if (fic) fic.click(); }
}

/* ---------- Files: results kept on this device (IndexedDB) ---------- */
let fdb = null;
function filesDb() {
  if (fdb) return fdb;
  fdb = new Promise((res, rej) => {
    try {
      const r = indexedDB.open('pdfc-files', 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore('files', { keyPath: 'id' }); s.createIndex('ts', 'ts'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
  fdb.catch(() => { fdb = null; });
  return fdb;
}
async function fdbAll() {
  const db = await filesDb();
  return new Promise((res, rej) => { const q = db.transaction('files').objectStore('files').getAll(); q.onsuccess = () => res(q.result.sort((a, b) => b.ts - a.ts)); q.onerror = () => rej(q.error); });
}
async function fdbPut(rec) { const db = await filesDb(); return new Promise((res, rej) => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').put(rec); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function fdbDel(id) { const db = await filesDb(); return new Promise((res, rej) => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').delete(id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function keepResults(out, tool) {
  if (!getSet('keep', true) || !out || !out.length) return;
  try {
    const now = Date.now();
    for (let i = 0; i < out.length; i++) await fdbPut({ id: now + '-' + i + '-' + Math.random().toString(36).slice(2, 6), name: out[i].name, size: out[i].blob.size, type: out[i].blob.type, tool: tool.id, ts: now + i, info: out[i].info || '', blob: out[i].blob });
    // keep the newest 60 files and at most ~300 MB
    const all = await fdbAll(); let total = 0;
    for (let i = 0; i < all.length; i++) { total += all[i].size; if (i >= 60 || total > 300 * 1048576) await fdbDel(all[i].id); }
  } catch (e) { /* storage not available here – ignore */ }
}
function whenStr(ts) {
  const d = new Date(ts), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return T('Today') + ', ' + t;
  if (d.toDateString() === y.toDateString()) return T('Yesterday') + ', ' + t;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}
let filesTab = 'recent';
async function renderFilesTab() {
  state.tool = null; document.body.classList.add('tabbed');
  document.title = 'Files | PDF Convert Free';
  tabHeader('Files');
  $('#main').innerHTML = '<div class="ftabs" role="tablist">' + [['recent', 'Recent'], ['scans', 'Scans'], ['pdf', 'PDFs'], ['img', 'Images']].map(([k, l]) =>
    '<button role="tab" aria-selected="' + (k === filesTab) + '" class="chip' + (k === filesTab ? ' on' : '') + '" data-ft="' + k + '">' + esc(T(l)) + '</button>').join('') + '</div>' +
    '<ul class="flist2" id="flist2"><li class="mute">' + esc(T('Loading…')) + '</li></ul><p class="fprivacy">' + ico('lock', 16) + esc(T('Saved only on this phone – never uploaded')) + '</p>' + bottomNav('files');
  document.querySelectorAll('[data-ft]').forEach(b => b.onclick = () => { filesTab = b.dataset.ft; renderFilesTab(); });
  let all;
  try { all = await fdbAll(); } catch (e) { $('#flist2').innerHTML = '<li class="fempty">' + esc(T('Files cannot be kept in this browser.')) + '</li>'; return; }
  if (state.tool || location.hash !== '#files') return;
  const ext = n => n.split('.').pop().toLowerCase();
  const list = all.filter(r => filesTab === 'recent' ? true : filesTab === 'scans' ? /scan/.test(r.tool) : filesTab === 'pdf' ? ext(r.name) === 'pdf' : /^(jpg|jpeg|png|webp)$/.test(ext(r.name)));
  const ul = $('#flist2');
  if (!list.length) { ul.innerHTML = '<li class="fempty">' + ico('folder', 36) + '<b>' + esc(T('No files yet')) + '</b><span>' + esc(T('Files you create appear here, so you can open or share them again later.')) + '</span><a class="save" href="#home">' + esc(T('Start with a tool')) + '</a></li>'; return; }
  ul.innerHTML = list.map(r => {
    const e = ext(r.name);
    return '<li><button class="fitem" data-open="' + r.id + '"><span class="ic" style="background:' + (EXT_COLOR[e] || (/^(jpg|jpeg|png|webp)$/.test(e) ? '#0891b2' : '#64748b')) + '">' + esc(e.toUpperCase()) + '</span><span class="fmeta"><b>' + esc(r.name) + '</b><small>' + esc(whenStr(r.ts)) + ' · ' + fmtSize(r.size) + '</small></span></button>' +
      (canShareFile({ blob: r.blob, name: r.name }) ? '<button class="fbtn share" data-sh2="' + r.id + '" aria-label="' + esc(T('Share')) + ' ' + esc(r.name) + '">' + ico('share', 19) + '</button>' : '') +
      '<button class="fbtn" data-more="' + r.id + '" aria-label="' + esc(T('More options')) + ' ' + esc(r.name) + '">' + ico('more', 20) + '</button></li>';
  }).join('');
  const byId = id => list.find(r => r.id === id);
  ul.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { const r = byId(b.dataset.open); preview({ name: r.name, blob: r.blob }); });
  ul.querySelectorAll('[data-sh2]').forEach(b => b.onclick = () => { const r = byId(b.dataset.sh2); shareFile({ name: r.name, blob: r.blob }); });
  ul.querySelectorAll('[data-more]').forEach(b => b.onclick = () => {
    const r = byId(b.dataset.more);
    openModal(r.name, '<div class="sheet">' +
      '<button data-a="view">' + ico('eye', 20) + esc(T('View')) + '</button>' +
      '<button data-a="save">' + ico('download', 20) + esc(T('Save')) + '</button>' +
      (canShareFile({ blob: r.blob, name: r.name }) ? '<button data-a="share">' + ico('share', 20) + esc(T('Share')) + '</button>' : '') +
      '<button data-a="del" class="danger">' + ico('trash', 20) + esc(T('Delete')) + '</button></div>');
    document.querySelectorAll('.sheet [data-a]').forEach(x => x.onclick = async () => {
      const a = x.dataset.a; closeModal();
      if (a === 'view') preview({ name: r.name, blob: r.blob });
      else if (a === 'save') saveBlob(r.name, r.blob);
      else if (a === 'share') shareFile({ name: r.name, blob: r.blob });
      else { try { await fdbDel(r.id); } catch (e) {} renderFilesTab(); }
    });
  });
}

/* ---------- Settings ---------- */
async function renderSettings() {
  state.tool = null; document.body.classList.add('tabbed');
  document.title = 'Settings | PDF Convert Free';
  tabHeader('Settings');
  let used = '';
  try { const all = await fdbAll(); used = all.length + ' ' + T('files') + ' · ' + fmtSize(all.reduce((a, r) => a + r.size, 0)); } catch (e) { used = T('Not available in this browser'); }
  if (location.hash !== '#settings') return;
  const sw = (k, d) => '<button role="switch" class="switch" aria-checked="' + getSet(k, d) + '" data-sw="' + k + '" data-def="' + d + '"><span></span></button>';
  const item = (i, title, sub, right, attrs) => '<div class="sitem"' + (attrs || '') + '><span class="sicon">' + ico(i, 20) + '</span><span class="stext"><b>' + esc(T(title)) + '</b><small>' + esc(sub) + '</small></span>' + (right || '') + '</div>';
  const looks = [['enhance', 'Enhanced (white background)'], ['bw', 'Black & white'], ['gray', 'Grayscale'], ['original', 'Original colour']];
  const lookSel = '<select id="setlook" aria-label="' + esc(T('Default scan look')) + '">' + looks.map(([v, l]) => '<option value="' + v + '"' + (getSet('look', 'enhance') === v ? ' selected' : '') + '>' + esc(T(l)) + '</option>').join('') + '</select>';
  const views = [['auto', 'Auto'], ['mobile', 'Mobile view'], ['desktop', 'Desktop view']];
  const viewSel = '<select id="setview" aria-label="' + esc(T('Layout')) + '">' + views.map(([v, l]) => '<option value="' + v + '"' + (getSet('view', 'auto') === v ? ' selected' : '') + '>' + esc(T(l)) + '</option>').join('') + '</select>';
  $('#main').innerHTML =
    '<section class="setcard"><h2>' + esc(T('General')) + '</h2>' +
      item('globe', 'Language', LANG === 'hi' ? 'हिंदी' : 'English', langPicker()) +
      item('folder', 'Keep my files', T('Show created files in the Files tab'), sw('keep', true)) +
      item('trash', 'Clear saved files', used, '<button class="chip danger" id="clearfiles">' + esc(T('Clear')) + '</button>') + '</section>' +
    '<section class="setcard"><h2>' + esc(T('Scanner')) + '</h2>' +
      item('camera', 'Auto capture', T('Take the photo when the page is steady'), sw('autocap', true)) +
      item('scan', 'Default scan look', '', lookSel) + '</section>' +
    '<section class="setcard"><h2>' + esc(T('Display')) + '</h2>' +
      item('grid', 'Layout', T('Auto uses the phone layout on phones'), viewSel) + '</section>' +
    '<section class="setcard"><h2>' + esc(T('About')) + '</h2>' +
      (installEvt ? item('download', 'Install app', T('Add to your home screen'), '<button class="chip" id="install2">' + esc(T('Install')) + '</button>') : '') +
      (PLAY_URL ? '<a class="sitem" href="' + PLAY_URL + '"><span class="sicon">' + ico('star', 20) + '</span><span class="stext"><b>' + esc(T('Rate on Play Store')) + '</b><small>' + esc(T('Help others find the app')) + '</small></span><span class="tchev">' + ico('chev', 20) + '</span></a>' : '') +
      '<button class="sitem" id="shareapp"><span class="sicon">' + ico('share', 20) + '</span><span class="stext"><b>' + esc(T('Share app')) + '</b><small>' + esc(T('Send to friends and colleagues')) + '</small></span><span class="tchev">' + ico('chev', 20) + '</span></button>' +
      '<a class="sitem" href="' + BASE + 'privacy.html"><span class="sicon">' + ico('shield', 20) + '</span><span class="stext"><b>' + esc(T('Privacy policy')) + '</b><small>' + esc(T('Files never leave your phone')) + '</small></span><span class="tchev">' + ico('chev', 20) + '</span></a>' +
      item('info', 'Version 2.0', 'Made by Dr. Kaushik') + '</section>' + bottomNav('settings');
  document.querySelectorAll('.setcard').forEach(sec => { const d = document.createElement('div'); d.className = 'slist'; [...sec.children].filter(c => c.tagName !== 'H2').forEach(c => d.appendChild(c)); sec.appendChild(d); });
  bindLang();
  document.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => { const v = !getSet(b.dataset.sw, b.dataset.def === 'true'); setSet(b.dataset.sw, v); b.setAttribute('aria-checked', v); });
  $('#setlook').onchange = e => setSet('look', e.target.value);
  $('#setview').onchange = e => { setSet('view', e.target.value); if (window.applyView) applyView(); };
  $('#clearfiles').onclick = async () => { try { for (const r of await fdbAll()) await fdbDel(r.id); toast(T('Saved files cleared')); } catch (e) {} renderSettings(); };
  const i2 = $('#install2'); if (i2) i2.onclick = async () => { try { installEvt.prompt(); await installEvt.userChoice; } catch (e) {} installEvt = null; renderSettings(); };
  $('#shareapp').onclick = async () => {
    const url = 'https://drkaushik-dnb.github.io/pdfconvertfree/';
    try { if (navigator.share && !inClaude) { await navigator.share({ title: 'PDF Convert Free', text: T('Free PDF, image & Word tools – scan, edit, compress. Files stay on your phone.'), url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast(T('Link copied')); } catch (e) { toast(url); }
  };
}

/* ---------- Live camera scanner ---------- */
function canLiveCamera() { return !inClaude && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext; }
let cam = null;
async function openCamera() {
  if (cam) return;
  const ov = document.createElement('div'); ov.className = 'camview'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', T('Camera'));
  ov.innerHTML = '<video playsinline muted autoplay></video><canvas class="camov"></canvas><div class="camflash"></div>' +
    '<div class="camtop"><button class="cbtn" id="camclose" aria-label="' + esc(T('Close')) + '">' + ico('close', 24) + '</button><span></span>' +
    '<button class="cbtn" id="camtorch" aria-label="' + esc(T('Flash')) + '" hidden>' + ico('flash', 20) + '</button>' +
    '<button class="cpill" id="camauto" aria-pressed="' + getSet('autocap', true) + '">' + esc(T('Auto capture')) + '</button></div>' +
    '<p class="camhint" id="camhint">' + esc(T('Point the camera at the page')) + '</p>' +
    '<div class="cambot"><button class="camdone" id="camdone" aria-label="' + esc(T('Done')) + '"><span class="camthumb" id="camthumb"></span><span class="camcount" id="camcount">0</span></button>' +
    '<button class="shutter" id="shutter" aria-label="' + esc(T('Take photo')) + '"><span></span></button>' +
    '<button class="cbtn big" id="camgal" aria-label="' + esc(T('From gallery')) + '">' + ico('image', 24) + '</button></div>';
  document.body.appendChild(ov); document.body.classList.add('noscroll');
  const video = ov.querySelector('video'), oc = ov.querySelector('.camov');
  cam = { ov, video, stream: null, timer: 0, quad: null, hist: [], count: 0, busy: false, lastShot: null, auto: getSet('autocap', true) };
  const close = () => {
    if (!cam) return;
    clearInterval(cam.timer); if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
    ov.remove(); document.body.classList.remove('noscroll'); cam = null;
  };
  $('#camclose').onclick = close;
  $('#camdone').onclick = close;
  $('#camgal').onclick = () => { close(); const fi = $('#fi'); if (fi) fi.click(); };
  $('#camauto').onclick = () => { cam.auto = !cam.auto; setSet('autocap', cam.auto); $('#camauto').setAttribute('aria-pressed', cam.auto); };
  $('#shutter').onclick = () => capture();
  try {
    cam.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  } catch (e) {
    close(); toast(T('Camera not available – opening your phone camera instead.'));
    const fic = $('#fic'); if (fic) fic.click(); return;
  }
  video.srcObject = cam.stream;
  try { await video.play(); } catch (e) {}
  const track = cam.stream.getVideoTracks()[0];
  try { const caps = track.getCapabilities ? track.getCapabilities() : {}; if (caps.torch) { const tb = $('#camtorch'); tb.hidden = false; let on = false; tb.onclick = () => { on = !on; track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); tb.classList.toggle('on', on); }; } } catch (e) {}
  const small = newCanvas(8, 8);
  // where the video picture sits on screen (object-fit: cover)
  const geom = () => { const vw = video.videoWidth, vh = video.videoHeight, W = ov.clientWidth, H = ov.clientHeight, k = Math.max(W / vw, H / vh); return { k, ox: (W - vw * k) / 2, oy: (H - vh * k) / 2, W, H }; };
  const draw = () => {
    const g = geom(); oc.width = g.W; oc.height = g.H; const ctx = oc.getContext('2d'); ctx.clearRect(0, 0, g.W, g.H);
    if (!cam || !cam.quad) return;
    const pts = cam.quad.map(([x, y]) => [g.ox + x * video.videoWidth * g.k, g.oy + y * video.videoHeight * g.k]);
    ctx.fillStyle = 'rgba(99,102,241,0.18)'; ctx.strokeStyle = '#818cf8'; ctx.lineWidth = 3; ctx.beginPath();
    pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; pts.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.stroke(); });
  };
  const moved = (a, b) => !a || !b ? 1 : Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
  cam.timer = setInterval(() => {
    if (!cam || cam.busy || !video.videoWidth) return;
    const s = 320 / Math.max(video.videoWidth, video.videoHeight);
    small.width = Math.round(video.videoWidth * s); small.height = Math.round(video.videoHeight * s);
    small.getContext('2d').drawImage(video, 0, 0, small.width, small.height);
    const q = detectQuad(small);
    cam.quad = q; draw();
    cam.hist.push(q); if (cam.hist.length > 4) cam.hist.shift();
    const hint = $('#camhint');
    if (!q) { hint.textContent = T('Point the camera at the page'); hint.className = 'camhint'; return; }
    const steady = cam.hist.length >= 3 && cam.hist.every(h => h && moved(h, q) < 0.02);
    const fresh = moved(q, cam.lastShot) > 0.08;   // do not take the same page twice
    hint.textContent = steady ? (fresh ? T('Page found – hold steady') : T('Turn to the next page')) : T('Page found – hold steady');
    hint.className = 'camhint ok';
    if (cam.auto && steady && fresh) capture();
  }, 350);
  async function capture() {
    if (!cam || cam.busy || !video.videoWidth) return;
    cam.busy = true;
    const fl = ov.querySelector('.camflash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    try {
      const c = newCanvas(video.videoWidth, video.videoHeight); c.getContext('2d').drawImage(video, 0, 0);
      const q = cam.quad;
      const blob = await canvasToBlob(c, 'image/jpeg', 0.95);
      cam.count++;
      const file = new File([blob], 'scan-' + new Date().toISOString().slice(11, 19).replace(/:/g, '') + '-' + cam.count + '.jpg', { type: 'image/jpeg' });
      const tw = 900 / Math.max(c.width, c.height), t = newCanvas(c.width * tw, c.height * tw); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
      scanQuads.set(file, { q: q || [[0, 0], [1, 0], [1, 1], [0, 1]], auto: !!q, thumb: t.toDataURL('image/jpeg', 0.75), w: t.width, h: t.height });
      $('#camthumb').style.backgroundImage = 'url(' + t.toDataURL('image/jpeg', 0.5) + ')';
      $('#camcount').textContent = cam.count;
      cam.lastShot = q; cam.hist = [];
      if (state.tool) { state.files.push({ id: ++fid, file }); clearResults(); renderFiles(); if (state.tool.onFiles) state.tool.onFiles(); }
    } catch (e) { toast(T('Could not take the photo')); }
    setTimeout(() => { if (cam) cam.busy = false; }, 700);
  }
}

/* Look previews for the scanner tools: tap a small picture to choose the look */
const lookCache = new WeakMap();
async function renderLookPreviews() {
  const box = $('#extra'); if (!box || !state.files.length || !state.tool || !/scan/.test(state.tool.id)) return;
  const f = state.files[0].file, s = scanQuads.get(f); if (!s || !s.thumb) return;
  let prev = lookCache.get(f);
  if (!prev) {
    const img = new Image(); img.src = s.thumb; await img.decode();
    const c0 = newCanvas(img.width, img.height); c0.getContext('2d').drawImage(img, 0, 0);
    const full = s.q.every((p, j) => Math.abs(p[0] - [0, 1, 1, 0][j]) < 0.005 && Math.abs(p[1] - [0, 0, 1, 1][j]) < 0.005);
    const w = full ? c0 : warpQuad(c0, s.q), k = 150 / Math.max(w.width, w.height);
    prev = {};
    for (const m of ['enhance', 'bw', 'gray', 'original']) { const t = newCanvas(w.width * k * 2, w.height * k * 2); t.getContext('2d').drawImage(w, 0, 0, t.width, t.height); prev[m] = docFilter(t, m).toDataURL('image/jpeg', 0.7); }
    lookCache.set(f, prev);
  }
  const sel = $('[data-k="filter"]'); if (!sel) return;
  if (sel.parentElement) sel.parentElement.classList.add('hide');
  let row = $('#looks'); if (!row) { row = document.createElement('div'); row.id = 'looks'; row.className = 'looks'; box.appendChild(row); }
  const names = { enhance: 'Enhanced', bw: 'Black & white', gray: 'Grayscale', original: 'Original' };
  row.innerHTML = '<h3>' + esc(T('Look')) + '</h3><div>' + Object.keys(names).map(m => '<button class="look' + (sel.value === m ? ' on' : '') + '" data-look="' + m + '" aria-pressed="' + (sel.value === m) + '"><img src="' + prev[m] + '" alt=""><span>' + esc(T(names[m])) + '</span></button>').join('') + '</div>';
  row.querySelectorAll('[data-look]').forEach(b => b.onclick = () => { sel.value = b.dataset.look; renderLookPreviews(); });
}

function route(langChange) {
  const id = location.hash.replace(/^#/, '');
  const t = TOOLS.find(x => x.id === id) || (!id && PAGE_TOOL ? TOOLS.find(x => x.id === PAGE_TOOL) : null);
  if (!t && id !== 'tools' && id !== 'files' && id !== 'settings') document.body.classList.remove('tabbed');
  if (t) document.body.classList.remove('tabbed');
  if (!t && (id === 'tools' || id === 'files' || id === 'settings')) {
    state.busy = false;
    if (id === 'tools') renderTools(); else if (id === 'files') renderFilesTab(); else renderSettings();
    if (langChange !== true) window.scrollTo(0, 0);
    return;
  }
  if (t) {
    const keep = langChange === true && state.tool === t;
    if (!keep) state.busy = false;
    renderTool(t, keep);
    if (keep && state.results.length) showResults();
  } else { state.busy = false; renderHome(); if (langChange !== true) window.scrollTo(0, 0); }
}
window.addEventListener('hashchange', () => { closeModal(); route(false); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (!state.tool) renderHeader(null); });
document.documentElement.lang = LANG;
route(false);

/* Installable app + offline (only on a normal website such as GitHub Pages) */
if (!inClaude && 'serviceWorker' in navigator && location.protocol === 'https:') {
  try {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // A newer version was just installed: reload once to show it (not on first install, not mid-task)
      if (hadController && !reloaded && !state.busy) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register(BASE + 'sw.js', { scope: BASE || './', updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  } catch (e) {}
}
