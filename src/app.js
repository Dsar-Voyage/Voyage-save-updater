const $ = id => document.getElementById(id);
let catalog, worker, file, busy = false, blob, report;
let sectionExports = [];
function clearOutput() {
  blob = report = undefined;
  sectionExports = []; $('section-exports').replaceChildren();
  $('report-panel').hidden = true; $('reviewed').checked = false;
  $('export-status').textContent = ''; updateButtons();
}
function updateButtons() {
  $('analyze').disabled = busy || !catalog || !$('backup').checked || !(file || $('input').value.trim());
  $('update').disabled = busy || !$('backup').checked || !$('base').value || !$('target').value;
  const ready = !busy && !!blob && $('backup').checked && $('reviewed').checked;
  $('copy').disabled = $('download').disabled = !ready;
  for (const section of sectionExports) section.copy.disabled = section.download.disabled = !ready || !section.blob;
  $('world').disabled = busy || !catalog;
  $('base').disabled = $('target').disabled = busy;
  $('input').disabled = $('file').disabled = busy;
}
function showSections() {
  const all = $('show-all-sections').checked;
  for (const section of sectionExports) section.row.hidden = !all && !section.changed;
  $('section-empty').hidden = !sectionExports.length || all || sectionExports.some(section => section.changed);
}
function setBusy(value) { busy = value; $('activity').hidden = !value; if (!value) $('progress-text').textContent = ''; updateButtons(); }
function showError(message) { $('error').hidden = false; $('error').textContent = message; setBusy(false); }
function resetWorker() {
  worker?.terminate(); worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const active = worker;
  worker.onmessage = event => { if (worker === active) receive(event); };
  worker.onerror = () => { if (worker === active) showError('The worker stopped. Read your original save again. For a large save, choose a JSON file.'); };
}
function world() { return catalog.worlds.find(w => w.id === $('world').value); }
function option(select, text, value) { const node = document.createElement('option'); node.textContent = text; node.value = value; select.append(node); }
function releaseOptions() {
  for (const id of ['base', 'target']) {
    $(id).replaceChildren();
    if (id === 'base') option($(id), 'Choose the release your save started on…', '');
    for (const r of [...world().releases].reverse()) option($(id), `${r.label} · ${r.date}${r.sameContentAs ? ` (same content as ${r.sameContentAs}, Voyage 2.67 layout)` : ''}`, r.label);
  }
}
function receive({ data }) {
  if (data.type === 'progress') {
    $('progress-text').textContent = data.message;
    if (Number.isFinite(data.fraction)) $('progress').value = data.fraction; else $('progress').removeAttribute('value');
  } else if (data.type === 'error') { clearOutput(); showError(data.message); }
  else if (data.type === 'detected') {
    const { detection, adapter } = data;
    releaseOptions();
    if (detection.confident) $('base').value = detection.best.label;
    $('detected').textContent = `Detected release: ${detection.best.label} — ${(detection.best.rate * 100).toFixed(1)}% match (${detection.best.matched} of ${detection.best.compared} available trigger definitions). Save format: v${adapter.version}, revision ${adapter.revision}.`;
    $('adapter-warning').hidden = !adapter.warning; $('adapter-warning').textContent = adapter.warning || '';
    $('confidence').hidden = detection.confident; $('confidence').textContent = detection.reason;
    $('matches').replaceChildren();
    for (const result of detection.results) {
      const li = document.createElement('li'); li.textContent = `${result.label}: ${(result.rate * 100).toFixed(1)}% (${result.matched}/${result.compared})${result.sameContentAs ? ` (same content as ${result.sameContentAs.join(', ')})` : ''}`; $('matches').append(li);
    }
    $('release-panel').hidden = false; setBusy(false); $('release-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (data.type === 'report') {
    report = data.report;
    report.sourceRelease = $('base').value; report.targetRelease = $('target').value;
    report.world = world().name;
    $('counts').replaceChildren();
    for (const [section, counts] of Object.entries(report.sections)) {
      const tr = document.createElement('tr');
      for (const value of [section, counts.added, counts.updated, counts.removed, counts.kept]) {
        const td = document.createElement('td'); td.textContent = value; tr.append(td);
      }
      $('counts').append(tr);
    }
    $('report-summary').textContent = `${report.world}: ${report.sourceRelease} → ${report.targetRelease}. ${report.changes.length} reported entry actions; ${report.conflicts.length} conflicts; ${report.needsNewGame.length} changes need a new game. ${data.bytes ? (data.bytes / 1048576).toFixed(1) + ' MB of updated JSON is ready for review.' : 'Output is blocked.'}`;
    $('report-details').replaceChildren();
    for (const [label, entries] of [['Output blocked', report.blocked], ['Conflicts', report.conflicts],
      ['Needs a new game', report.needsNewGame], ['Warnings', report.warnings], ['All entry changes', report.changes]]) {
      if (!entries.length) continue;
      const details = document.createElement('details'), summary = document.createElement('summary'), list = document.createElement('ul');
      summary.textContent = `${label} (${entries.length})`;
      if (label === 'Output blocked' || label === 'Warnings') details.open = true;
      // Large reports use a bounded on-screen list; the downloaded report contains EVERY entry.
      for (const entry of entries.slice(0, 250)) {
        const li = document.createElement('li');
        li.textContent = typeof entry === 'string' ? entry : `${entry.section} · ${entry.name}${entry.field ? ' · ' + entry.field : ''}: ${entry.message}`;
        list.append(li);
      }
      if (entries.length > 250) { const li = document.createElement('li'); li.textContent = 'Download the change report to read the remaining entries.'; list.append(li); }
      details.append(summary, list); $('report-details').append(details);
    }
    $('preview').textContent = data.preview || '';
    $('copy').hidden = data.bytes > 5 * 1048576;
    // Whole-table saves (39/14 and the Studio-style table) have no per-file export: the whole save is the paste.
    $('whole-save-note').textContent = !(data.sections || []).length ?
      'Paste the whole save: download it, open it in a text editor, copy everything, then in the State Editor open All sections, switch to JSON with { }, select all and paste. A large save can take a while to paste.' :
      data.bytes > 5 * 1048576 ?
      'This is a large save. Paste each changed file separately; pasting the whole save into All sections can freeze Voyage for a long time. The whole file is available as a backup.' :
      'For small saves, you can also copy or download the whole file and paste it into All sections (JSON view).';
    $('section-exports').replaceChildren(); sectionExports = [];
    const listed = [...(data.sections || [])].sort((x, y) => Number(y.changed) - Number(x.changed));
    for (const { name, path, bytes, changed } of listed) {
      const row = document.createElement('li'), label = document.createElement('span');
      const where = path || name.replace(/^entities\./, '');
      label.textContent = `${changed ? 'Changed' : 'Unchanged'} · ${where} · ${(bytes / 1048576).toFixed(2)} MB${path ? '' : ' (no file of its own in the State Editor: paste the whole save instead)'}`;
      const copy = document.createElement('button'), downloadButton = document.createElement('button');
      copy.textContent = 'Copy'; downloadButton.textContent = 'Download'; downloadButton.className = 'secondary';
      copy.setAttribute('aria-label', `Copy ${name}`); downloadButton.setAttribute('aria-label', `Download ${name}`);
      const section = { name, copy, download: downloadButton, row, changed: !!changed };
      copy.addEventListener('click', () => copyJson(section.blob, path ? `Copied. In the State Editor, open ${path}, switch to JSON with { }, select all and paste.` : `Copied ${where}.`));
      downloadButton.addEventListener('click', () => {
        if (!section.blob) return;
        download(section.blob, `voyage-${world().id}-${$('target').value}-${name}.json`);
        $('export-status').textContent = `Downloaded ${name.replace(/^entities\./, '')}.`;
      });
      row.append(label, copy, downloadButton); $('section-exports').append(row); sectionExports.push(section);
    }
    showSections();
    $('report-panel').hidden = false; setBusy(false);
    if (data.bytes) {
      worker.postMessage({ type: 'export' });
      for (const section of sectionExports) worker.postMessage({ type: 'export', section: section.name });
    }
    $('report-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (data.type === 'export') {
    const exported = new Blob([data.buffer], { type: 'application/json' });
    if (data.section === undefined) blob = exported;
    else { const section = sectionExports.find(s => s.name === data.section); if (section) section.blob = exported; }
    updateButtons();
  }
}

function chooseFile(value) {
  if (!value) return;
  if (!value.name.toLowerCase().endsWith('.json')) { showError('Choose the .json file from the State Editor’s Download whole game state JSON button.'); return; }
  file = value; $('filename').textContent = `${value.name} · ${(value.size / 1048576).toFixed(1)} MB`;
  $('input').value = ''; clearOutput(); $('release-panel').hidden = true; updateButtons();
}
for (const id of ['backup', 'reviewed']) $(id).addEventListener('change', updateButtons);
$('show-all-sections').addEventListener('change', showSections);
$('input').addEventListener('input', () => { file = undefined; $('file').value = ''; $('filename').textContent = ''; clearOutput(); $('release-panel').hidden = true; });
$('file').addEventListener('change', () => chooseFile($('file').files[0]));
$('world').addEventListener('change', () => { clearOutput(); $('release-panel').hidden = true; resetWorker(); });
for (const id of ['base', 'target']) $(id).addEventListener('change', clearOutput);
$('drop').addEventListener('dragover', event => { event.preventDefault(); if (!busy) $('drop').classList.add('over'); });
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('over'));
$('drop').addEventListener('drop', event => { event.preventDefault(); $('drop').classList.remove('over'); if (!busy) chooseFile(event.dataTransfer.files[0]); });
$('analyze').addEventListener('click', () => {
  clearOutput(); $('error').hidden = true; $('release-panel').hidden = true;
  resetWorker(); setBusy(true); $('progress-text').textContent = 'Reading your save…'; $('progress').removeAttribute('value');
  worker.postMessage({ type: 'load', file, text: file ? undefined : $('input').value, worldId: $('world').value });
});
$('update').addEventListener('click', () => {
  clearOutput(); $('error').hidden = true; setBusy(true);
  worker.postMessage({ type: 'update', base: $('base').value, target: $('target').value });
});
$('cancel').addEventListener('click', () => { resetWorker(); clearOutput(); $('release-panel').hidden = true; setBusy(false); $('error').hidden = false; $('error').textContent = 'Canceled. Read your original save again to continue.'; });
function download(value, name) {
  const url = URL.createObjectURL(value), anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
$('download').addEventListener('click', () => { if (blob) { download(blob, `voyage-${world().id}-${$('target').value}-updated.json`); $('export-status').textContent = 'Updated JSON downloaded. Keep your original backup.'; } });
$('download-report').addEventListener('click', () => { if (report) download(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), 'voyage-update-report.json'); });
async function copyJson(value, message) {
  if (!value) return;
  try {
    if (navigator.clipboard?.write && globalThis.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([value], { type: 'text/plain' }) })]);
    else await navigator.clipboard.writeText(await value.text());
    $('export-status').textContent = message;
  } catch { $('export-status').textContent = 'Your browser could not copy this JSON. Download this section and open it in a text editor on a computer to select all and copy.'; }
}
$('copy').addEventListener('click', () => copyJson(blob, 'Updated JSON copied. In the State Editor, open All sections, switch to JSON with { }, select all and paste.'));
try {
  const response = await fetch('catalog.json', { credentials: 'omit', cache: 'no-cache' });
  if (!response.ok) throw new Error('catalog');
  catalog = await response.json(); $('world').replaceChildren();
  for (const entry of catalog.worlds) for (const release of entry.releases) delete release.triggerRecipes;
  for (const entry of catalog.worlds) option($('world'), entry.name, entry.id);
  updateButtons();
} catch { showError('Could not load the world catalog. Open this page through a local web server or GitHub Pages, then reload.'); }
