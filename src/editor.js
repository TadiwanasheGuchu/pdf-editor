import { GlobalWorkerOptions, getDocument, TextLayer } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument } from 'pdf-lib';
import 'pdfjs-dist/web/pdf_viewer.css';
import './style.css';
import { samplePdf } from './sample.js';

GlobalWorkerOptions.workerSrc = workerUrl;

import chevron_left from 'lucide-static/icons/chevron-left.svg?raw';
import chevron_right from 'lucide-static/icons/chevron-right.svg?raw';
import clipboardIcon from 'lucide-static/icons/clipboard.svg?raw';
import clipboard_paste from 'lucide-static/icons/clipboard-paste.svg?raw';
import copy from 'lucide-static/icons/copy.svg?raw';
import crop from 'lucide-static/icons/crop.svg?raw';
import download from 'lucide-static/icons/download.svg?raw';
import file_text from 'lucide-static/icons/file-text.svg?raw';
import folder_open from 'lucide-static/icons/folder-open.svg?raw';
import layers_2 from 'lucide-static/icons/layers-2.svg?raw';
import maximize from 'lucide-static/icons/maximize.svg?raw';
import minus from 'lucide-static/icons/minus.svg?raw';
import mouse_pointer_2 from 'lucide-static/icons/mouse-pointer-2.svg?raw';
import panels_top_left from 'lucide-static/icons/panels-top-left.svg?raw';
import plus from 'lucide-static/icons/plus.svg?raw';
import scan_text from 'lucide-static/icons/scan-text.svg?raw';
import scissors from 'lucide-static/icons/scissors.svg?raw';
import sliders_horizontal from 'lucide-static/icons/sliders-horizontal.svg?raw';
import undo_2 from 'lucide-static/icons/undo-2.svg?raw';

const icons = {
  'chevron-left': chevron_left,
  'chevron-right': chevron_right,
  'clipboard': clipboardIcon,
  'clipboard-paste': clipboard_paste,
  'copy': copy,
  'crop': crop,
  'download': download,
  'file-text': file_text,
  'folder-open': folder_open,
  'layers-2': layers_2,
  'maximize': maximize,
  'minus': minus,
  'mouse-pointer-2': mouse_pointer_2,
  'panels-top-left': panels_top_left,
  'plus': plus,
  'scan-text': scan_text,
  'scissors': scissors,
  'sliders-horizontal': sliders_horizontal,
  'undo-2': undo_2,
};
document.querySelectorAll('[data-icon]').forEach((element) => {
  element.innerHTML = icons[element.dataset.icon] ?? '';
  element.setAttribute('aria-hidden', 'true');
});

const byId = (id) => document.getElementById(id);
const sheet = byId('sheet');
const stage = byId('stage');
const pages = byId('pages');
let documentState;
let current = 0;
let clipboard;
let history = [];
let zoom = 0;
let viewVersion = 0;
let rendered;
let selection;
let dragging;
let cropping = false;
let opening = false;
let exporting = false;
let nextId = 0;

const currentPage = () => documentState?.pages[current];
const status = (message) => { byId('status').textContent = message; };
const button = (id, action) => byId(id).addEventListener('click', action);
const rectBetween = (first, second) => ({
  x: Math.min(first[0], second[0]),
  y: Math.min(first[1], second[1]),
  width: Math.abs(second[0] - first[0]),
  height: Math.abs(second[1] - first[1]),
});

function updateControls() {
  const count = documentState?.pages.length ?? 0;
  for (const id of ['select', 'crop', 'copy', 'out', 'in', 'fit']) {
    byId(id).disabled = !count;
  }
  byId('cut').disabled = count < 2;
  byId('paste').disabled = !clipboard;
  byId('save').disabled = !count || opening || exporting;
  byId('undo').disabled = !history.length;
  byId('previous').disabled = current === 0;
  byId('next').disabled = current >= count - 1;
  byId('count').textContent = count;
  byId('position').textContent = count ? `${current + 1} / ${count}` : '—';
  byId('clipboard').textContent = clipboard
    ? `Source page ${clipboard.source + 1} is ready to paste.`
    : 'Copy or cut a page to paste it after the selected page.';
}

function mode(enabled) {
  cropping = enabled;
  selection = dragging = undefined;
  sheet.querySelector('.crop-selection')?.remove();
  sheet.classList.toggle('cropping', enabled);
  byId('crop-actions').hidden = !enabled;
  byId('apply').disabled = true;
  for (const [id, active] of [['crop', enabled], ['select', !enabled]]) {
    byId(id).classList.toggle('active', active);
    byId(id).setAttribute('aria-pressed', active);
  }
}

async function getPage(state, index) {
  return state.pdf.getPage(index + 1);
}

function pageBox(viewport, crop) {
  if (!crop) return { x: 0, y: 0, width: viewport.width, height: viewport.height };
  return rectBetween(
    viewport.convertToViewportPoint(crop.x, crop.y),
    viewport.convertToViewportPoint(crop.x + crop.width, crop.y + crop.height),
  );
}

async function draw(state, entry, scale, pixelRatio = 1) {
  const pdfPage = await getPage(state, entry.source);
  const viewport = pdfPage.getViewport({ scale });
  const box = pageBox(viewport, entry.crop);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width * pixelRatio);
  canvas.height = Math.ceil(viewport.height * pixelRatio);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  await pdfPage.render({
    canvas,
    viewport,
    transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
  }).promise;
  return { pdfPage, viewport, box, canvas };
}

function updatePages() {
  const state = documentState;
  pages.replaceChildren();
  state.pages.forEach((entry, index) => {
    const target = document.createElement('button');
    target.className = 'page-link';
    target.setAttribute('aria-label', `Page ${index + 1}`);
    target.setAttribute('aria-current', index === current ? 'page' : 'false');
    const thumbnail = document.createElement('span');
    thumbnail.className = 'thumbnail';
    const label = document.createElement('span');
    label.textContent = `Page ${index + 1}`;
    target.append(thumbnail, label);
    target.addEventListener('click', () => navigate(index));
    pages.append(target);

    entry.thumbnail ??= getPage(state, entry.source).then(async (pdfPage) => {
      const unit = pdfPage.getViewport({ scale: 1 });
      const box = pageBox(unit, entry.crop);
      const scale = Math.min(104 / box.width, 118 / box.height);
      const image = await draw(state, entry, scale);
      const result = document.createElement('canvas');
      result.width = Math.ceil(image.box.width);
      result.height = Math.ceil(image.box.height);
      result.getContext('2d').drawImage(image.canvas, -image.box.x, -image.box.y);
      return result.toDataURL();
    }).catch(() => null);
    entry.thumbnail.then((url) => {
      if (!url || !thumbnail.isConnected) return;
      const image = new Image();
      image.alt = '';
      image.src = url;
      thumbnail.append(image);
    });
  });
}

function showFonts(pdfPage, content) {
  const names = new Set();
  for (const item of content.items) {
    if (!item.str?.trim()) continue;
    const font = pdfPage.commonObjs.has(item.fontName) ? pdfPage.commonObjs.get(item.fontName) : null;
    const name = font?.name ?? content.styles[item.fontName]?.fontFamily;
    if (name) names.add(name.replace(/^[A-Z]{6}\+/, ''));
  }
  byId('fonts').replaceChildren();
  for (const name of [...names].sort()) {
    const line = document.createElement('li');
    const sample = document.createElement('span');
    sample.className = 'type-sample';
    sample.textContent = 'Aa';
    line.append(sample, name);
    byId('fonts').append(line);
  }
  if (!names.size) byId('fonts').textContent = 'No text fonts detected on this page.';
}

async function display() {
  const pass = ++viewVersion;
  const entry = currentPage();
  rendered = undefined;
  sheet.replaceChildren();
  sheet.style.width = sheet.style.height = '0px';
  byId('fonts').textContent = 'Reading fonts…';
  byId('dimensions').textContent = '—';
  byId('rotation').textContent = '—';
  if (!entry) return;
  try {
    const state = documentState;
    const pdfPage = await getPage(state, entry.source);
    if (pass !== viewVersion) return;
    const full = pdfPage.getViewport({ scale: 1 });
    const unit = pageBox(full, entry.crop);
    const scale = zoom || Math.max(0.1, Math.min(
      (stage.clientWidth - 52) / unit.width,
      (stage.clientHeight - 48) / unit.height,
      1.6,
    ));
    const ratio = Math.min(window.devicePixelRatio || 1, 2, 4096 / (Math.max(full.width, full.height) * scale));
    const { viewport, box, canvas } = await draw(state, entry, scale, ratio);
    if (pass !== viewVersion) return;
    const content = await pdfPage.getTextContent();
    if (pass !== viewVersion) return;

    const surface = document.createElement('div');
    surface.className = 'surface';
    surface.style.left = `${-box.x}px`;
    surface.style.top = `${-box.y}px`;
    surface.style.setProperty('--total-scale-factor', scale * pdfPage.userUnit);
    surface.style.setProperty('--scale-round-x', '1px');
    surface.style.setProperty('--scale-round-y', '1px');
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    surface.append(canvas, layer);
    sheet.style.width = `${box.width}px`;
    sheet.style.height = `${box.height}px`;
    sheet.append(surface);
    rendered = { viewport, box, scale };
    byId('zoom').textContent = zoom ? `${Math.round(scale * 100)}%` : 'Fit';
    const width = entry.crop?.width ?? pdfPage.view[2] - pdfPage.view[0];
    const height = entry.crop?.height ?? pdfPage.view[3] - pdfPage.view[1];
    byId('dimensions').textContent = `${Math.round(width * pdfPage.userUnit)} × ${Math.round(height * pdfPage.userUnit)} pt`;
    byId('rotation').textContent = `${pdfPage.rotate}°`;
    showFonts(pdfPage, content);
    await new TextLayer({ textContentSource: content, container: layer, viewport }).render();
  } catch (error) {
    if (pass === viewVersion) {
      byId('fonts').textContent = 'Font information unavailable.';
      status(`Could not render this page: ${error.message}`);
    }
  }
}

async function load(bytes, name) {
  opening = true;
  updateControls();
  status('Opening PDF…');
  let task;
  try {
    task = getDocument({
      data: bytes.slice(),
      fontExtraProperties: true,
      standardFontDataUrl: '/pdf-assets/standard_fonts/',
      cMapUrl: '/pdf-assets/cmaps/',
      wasmUrl: '/pdf-assets/wasm/',
    });
    const pdf = await task.promise;
    const previous = documentState;
    documentState = {
      bytes, pdf, task, name,
      pages: Array.from({ length: pdf.numPages }, (_, source) => ({ source, id: nextId++ })),
    };
    current = zoom = 0;
    clipboard = undefined;
    history = [];
    byId('filename').textContent = name;
    mode(false);
    updatePages();
    status(`Opened ${name}`);
    void display();
    if (previous) void previous.task.destroy().catch(() => {});
  } catch (error) {
    if (task) void task.destroy().catch(() => {});
    status(`Could not open PDF: ${error.message}`);
  } finally {
    opening = false;
    updateControls();
  }
}

function navigate(index) {
  if (index < 0 || index >= (documentState?.pages.length ?? 0) || index === current) return;
  current = index;
  mode(false);
  pages.querySelectorAll('button').forEach((element, position) => {
    element.setAttribute('aria-current', position === current ? 'page' : 'false');
  });
  updateControls();
  void display();
}

function commit(entries, position, message) {
  history.push({ pages: documentState.pages, current });
  documentState.pages = entries;
  current = position;
  mode(false);
  updatePages();
  updateControls();
  status(message);
  void display();
}

function copyPage(cut) {
  const entry = currentPage();
  if (!entry || (cut && documentState.pages.length < 2)) return;
  clipboard = entry;
  if (cut) {
    const entries = documentState.pages.filter((page) => page.id !== entry.id);
    commit(entries, Math.min(current, entries.length - 1), 'Page cut.');
  } else {
    updateControls();
    status('Page copied.');
  }
}

function pastePage() {
  if (!clipboard) return;
  const entries = [...documentState.pages];
  entries.splice(current + 1, 0, { ...clipboard, id: nextId++ });
  commit(entries, current + 1, 'Page pasted.');
}

function undo() {
  const previous = history.pop();
  if (!previous) return;
  documentState.pages = previous.pages;
  current = previous.current;
  mode(false);
  updatePages();
  updateControls();
  status('Last edit undone.');
  void display();
}

function pointer(event) {
  const bounds = sheet.getBoundingClientRect();
  return [
    Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
    Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
  ];
}

function showSelection(event) {
  if (!dragging || dragging.id !== event.pointerId) return;
  selection = rectBetween(dragging.point, pointer(event));
  const overlay = sheet.querySelector('.crop-selection');
  for (const [key, value] of Object.entries({
    left: selection.x, top: selection.y, width: selection.width, height: selection.height,
  })) overlay.style[key] = `${value}px`;
  byId('apply').disabled = selection.width < 8 || selection.height < 8;
}

sheet.addEventListener('pointerdown', (event) => {
  if (!cropping || !rendered || event.button !== 0) return;
  dragging = { id: event.pointerId, point: pointer(event) };
  sheet.setPointerCapture(event.pointerId);
  sheet.querySelector('.crop-selection')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'crop-selection';
  sheet.append(overlay);
  showSelection(event);
});
sheet.addEventListener('pointermove', showSelection);
sheet.addEventListener('pointerup', (event) => {
  if (dragging?.id !== event.pointerId) return;
  showSelection(event);
  dragging = undefined;
});
sheet.addEventListener('pointercancel', () => {
  dragging = selection = undefined;
  sheet.querySelector('.crop-selection')?.remove();
  byId('apply').disabled = true;
});

function applyCrop() {
  if (!selection || !rendered || byId('apply').disabled) return;
  const { viewport, box } = rendered;
  const { x, y, width, height } = selection;
  const crop = rectBetween(
    viewport.convertToPdfPoint(box.x + x, box.y + y),
    viewport.convertToPdfPoint(box.x + x + width, box.y + y + height),
  );
  const entries = [...documentState.pages];
  entries[current] = { ...currentPage(), crop, thumbnail: undefined };
  commit(entries, current, 'Crop applied.');
}

async function exportPdf() {
  if (exporting || !documentState) return;
  exporting = true;
  updateControls();
  const { bytes, name, pages: entries } = documentState;
  try {
    const pdf = await PDFDocument.load(bytes);
    const originalPages = pdf.getPages();
    const used = new Set();
    const exportPages = [];
    for (const entry of entries) {
      const [page] = used.has(entry.source)
        ? await pdf.copyPages(pdf, [entry.source])
        : [originalPages[entry.source]];
      used.add(entry.source);
      exportPages.push(page);
    }
    if (entries.length !== originalPages.length || entries.some((entry, index) => entry.source !== index)) {
      for (let index = originalPages.length - 1; index >= 0; index--) pdf.removePage(index);
      for (const page of exportPages) pdf.addPage(page);
    }
    entries.forEach(({ crop }, index) => {
      if (crop) exportPages[index].setCropBox(crop.x, crop.y, crop.width, crop.height);
    });
    const url = URL.createObjectURL(new Blob([await pdf.save()], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name.replace(/\.pdf$/i, '')}-edited.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    status('PDF exported.');
  } catch (error) {
    status(`Could not export PDF: ${error.message}`);
  } finally {
    exporting = false;
    updateControls();
  }
}

function adjustZoom(factor) {
  if (!rendered) return;
  zoom = Math.max(0.15, Math.min(3, rendered.scale * factor));
  mode(false);
  void display();
}

button('open', () => byId('file').click());
byId('file').addEventListener('change', async ({ target }) => {
  const file = target.files[0];
  target.value = '';
  if (!file || opening) return;
  try {
    await load(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (error) {
    status(`Could not read PDF: ${error.message}`);
  }
});
button('select', () => mode(false));
button('crop', () => mode(!cropping));
button('cancel', () => mode(false));
button('apply', applyCrop);
button('cut', () => copyPage(true));
button('copy', () => copyPage(false));
button('paste', pastePage);
button('undo', undo);
button('save', exportPdf);
button('previous', () => navigate(current - 1));
button('next', () => navigate(current + 1));
button('out', () => adjustZoom(1 / 1.2));
button('in', () => adjustZoom(1.2));
button('fit', () => { zoom = 0; mode(false); void display(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && cropping) mode(false);
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !documentState) return;
  if (window.getSelection()?.toString()) return;
  const actions = { c: () => copyPage(false), x: () => copyPage(true), v: pastePage, z: undo };
  const action = actions[event.key.toLowerCase()];
  if (!action) return;
  event.preventDefault();
  action();
});

let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (zoom || !documentState) return;
    selection = dragging = undefined;
    byId('apply').disabled = true;
    void display();
  }, 120);
}).observe(stage);

updateControls();
samplePdf().then((bytes) => load(bytes, 'Fieldnotes.pdf')).catch((error) => {
  status(`Could not load example PDF: ${error.message}`);
});
