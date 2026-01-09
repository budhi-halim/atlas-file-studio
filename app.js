/* --- DOM --- */

const appRoot = document.querySelector('.app');
const picker = document.getElementById('picker');
const processBtn = document.getElementById('processBtn');
const logEl = document.getElementById('log');
const progressEl = document.querySelector('#progress .bar');
const progressPctEl = document.getElementById('progressPct');
const previewList = document.getElementById('previewList');
const zipCheckbox = document.getElementById('zipOutput');
const preserveExtCase = document.getElementById('preserveExtCase');
const fileHint = document.getElementById('fileHint');

/* --- NORMALIZATION --- */

const EXT_SYNONYMS = new Map([
  ['jpg', 'jpeg'],
  ['jpe', 'jpeg'],
  ['tif', 'tiff'],
  ['htm', 'html'],
  ['yaml', 'yml'],
  ['mpg', 'mpeg'],
  ['m4a', 'mp4a'],
  ['ogv', 'ogg'],
  ['svgz', 'svg'],
]);

function normalizeExt(rawExt) {
  const lower = (rawExt || '').toLowerCase();
  return EXT_SYNONYMS.get(lower) || lower;
}

function extFromFilename(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return '';
  return filename.slice(dot + 1);
}

/* --- NAMING --- */

function numberToLetters(n) {
  const A = 26;
  let s = '';
  n = Math.floor(n);

  while (n >= 0) {
    s = String.fromCharCode(65 + (n % A)) + s;
    n = Math.floor(n / A) - 1;
  }

  return s;
}

function computeNewNames(files, preserveCase) {
  const counters = new Map();
  const usedNames = new Set();

  return files.map((file) => {
    const rel = getRelativePath(file);
    const extRaw = extFromFilename(file.name);
    const canonical = normalizeExt(extRaw);
    const extOut = preserveCase ? (extRaw || '') : (canonical || '');

    const count = counters.get(canonical) ?? 0;
    const letters = numberToLetters(count);
    counters.set(canonical, count + 1);

    const base = letters;
    const newName = extOut ? `${base}.${extOut}` : base;

    let finalName = newName;
    let suffix = 1;

    while (usedNames.has(finalName)) {
      finalName = extOut ? `${base}-${suffix}.${extOut}` : `${base}-${suffix}`;
      suffix++;
    }

    usedNames.add(finalName);

    return { file, rel, canonical, newName: finalName };
  });
}

/* --- UI STATE --- */

function setProcessing(isProcessing) {
  if (!appRoot) return;
  appRoot.classList.toggle('is-processing', isProcessing);
  if (picker) picker.disabled = isProcessing;
}

function setHasPreview(hasPreview) {
  if (!appRoot) return;
  appRoot.classList.toggle('has-preview', hasPreview);
}

function isPreviewEmpty() {
  return !previewList || previewList.childElementCount === 0;
}

function setProgress(pct) {
  const safe = Math.max(0, Math.min(100, pct));
  progressEl.style.width = `${safe}%`;
  if (progressPctEl) progressPctEl.textContent = `${Math.round(safe)}%`;
}

function setStatus(msg) {
  logEl.textContent = msg;
}

/* --- RENDERING --- */

function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = bytes;

  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }

  return `${v.toFixed(v < 10 ? 2 : 1)} ${units[i]}`;
}

function escapeHtml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function createPreviewItem(originalPath, newName, size) {
  const el = document.createElement('div');
  el.className = 'item';
  el.innerHTML = `
    <div class="name">${escapeHtml(newName)}</div>
    <div class="meta">${escapeHtml(originalPath)}</div>
    <div class="meta">${formatBytes(size)}</div>
  `;
  return el;
}

/* --- FILES --- */

function getRelativePath(file) {
  return file.webkitRelativePath || file.name;
}

async function toArrayBuffer(file) {
  return await file.arrayBuffer();
}

function summarizeSelection(fileList) {
  if (!fileList || fileList.length === 0) return 'No folder selected';

  const first = fileList[0];
  const rel = getRelativePath(first);
  const top = rel.includes('/') ? rel.split('/')[0] : rel.includes('\\') ? rel.split('\\')[0] : 'Selected folder';
  const count = fileList.length;

  return `${top} • ${count.toLocaleString()} file${count === 1 ? '' : 's'}`;
}

/* --- PIPELINE --- */

async function process(files) {
  if (!files || files.length === 0) return;

  setHasPreview(false);
  setProcessing(true);
  setStatus('Preparing files…');
  setProgress(2);

  const list = Array.from(files);
  list.sort((a, b) => getRelativePath(a).localeCompare(getRelativePath(b)));

  const mappings = computeNewNames(list, preserveExtCase.checked);

  previewList.innerHTML = '';

  for (const m of mappings.slice(0, 200)) {
    previewList.appendChild(createPreviewItem(m.rel, m.newName, m.file.size));
  }

  if (mappings.length > 200) {
    const more = document.createElement('div');
    more.className = 'item';
    more.innerHTML = `<div class="meta">+ ${mappings.length - 200} more…</div>`;
    previewList.appendChild(more);
  }

  setHasPreview(!isPreviewEmpty());

  if (zipCheckbox.checked) {
    await downloadAsZip(mappings);
  } else {
    await downloadIndividually(mappings);
  }
}

/* --- OUTPUT --- */

async function downloadAsZip(mappings) {
  setStatus('Creating ZIP…');
  setProgress(5);

  if (typeof JSZip === 'undefined') {
    throw new Error('JSZip was not loaded. Ensure jszip.min.js is present next to index.html.');
  }

  const zip = new JSZip();

  let i = 0;

  for (const m of mappings) {
    const ab = await toArrayBuffer(m.file);
    zip.file(m.newName, ab);
    i++;
    if (i % 12 === 0) setProgress(5 + (i / mappings.length) * 80);
  }

  setProgress(88);

  const blob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (metadata) => setProgress(88 + Math.min(12, metadata.percent * 0.12))
  );

  triggerDownload(blob, `atlas_flattened_${new Date().toISOString().replace(/[:.]/g, '-')}.zip`);
  setProgress(100);
  setStatus(`Ready. Packaged ${mappings.length} files.`);
}

async function downloadIndividually(mappings) {
  setStatus('Starting downloads…');

  let i = 0;

  for (const m of mappings) {
    const ab = await toArrayBuffer(m.file);
    const blob = new Blob([ab], { type: m.file.type || 'application/octet-stream' });
    triggerDownload(blob, m.newName);
    i++;
    if (i % 10 === 0) setProgress((i / mappings.length) * 100);
  }

  setProgress(100);
  setStatus(`Ready. Started ${mappings.length} downloads.`);
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 0);
}

/* --- EVENTS --- */

picker.addEventListener('change', () => {
  const hasFiles = picker.files && picker.files.length > 0;
  processBtn.disabled = !hasFiles;
  setProcessing(false);
  setHasPreview(false);
  setProgress(0);
  previewList.innerHTML = '';

  if (fileHint) fileHint.textContent = summarizeSelection(picker.files);
  setStatus(hasFiles ? 'Ready to create your download.' : 'Choose a folder to begin.');
});

processBtn.addEventListener('click', async () => {
  processBtn.disabled = true;
  try {
    await process(picker.files);
  } catch (err) {
    console.error(err);
    setProgress(0);
    setStatus(`Couldn’t process the folder. ${err?.message || err}`);
  } finally {
    setProcessing(false);
    processBtn.disabled = false;
  }
});

/* --- INIT --- */

setStatus('Choose a folder to begin.');
setProcessing(false);
setHasPreview(false);
setProgress(0);
