// The Reader: a paper's own PDF, drawn by PDF.js, with notes kept beside it in
// the library. Highlights are boxes over the page, stored as fractions of its
// size, so they fit at any zoom and the PDF file is never touched.
'use strict';

const COLOURS = { yellow: '#F6DE7A', green: '#A9D8B4', blue: '#A8C8E6', pink: '#EDB3C6' };

const reader = {
  paper: null, doc: null, page: 1, pages: 0, scale: 1.1, tool: 'select', colour: 'yellow',
  opening: 0, finding: 0, notes: [], tab: 'notes', words: [], selection: null, from: 'papers', draw: 0, findText: '', comment: null,
  boxes: [], watch: null, seek: 0, token: 0, citedSoon: 0, followed: 0,
};

let pdfjs;

async function loadPDFjs() {
  if (!pdfjs) {
    pdfjs = await import('./pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = 'pdfjs/pdf.worker.min.mjs';
  }
  return pdfjs;
}

// openDocument opens a paper's PDF; indexed asks for only the edition its text
// was read from.
async function openDocument(id, indexed) {
  const lib = await loadPDFjs();
  const url = '/api/papers/' + encodeURIComponent(id) + '/pdf' + (indexed ? '?indexed=true' : '');
  return lib.getDocument({ url, disableAutoFetch: true }).promise;
}

// drawPage draws one page into box, with the text layer that lets its words be
// selected and found, and the page's links. It returns where each matching
// word is on the page. A draw overtaken by a newer one, as current says,
// leaves box as it is. goTo, when given, follows a link to another page of the
// paper; without it only links out to the web are drawn.
async function drawPage(doc, n, scale, box, words, current, goTo) {
  const page = await doc.getPage(n);
  if (current && !current()) return [];
  const viewport = page.getViewport({ scale });
  const ratio = window.devicePixelRatio || 1;
  const canvas = el('canvas');
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = viewport.width + 'px';
  canvas.style.height = viewport.height + 'px';
  const text = el('div', 'textLayer');
  const marks = el('div', 'mark-layer');
  box.style.width = viewport.width + 'px';
  box.style.height = viewport.height + 'px';
  box.style.setProperty('--scale-factor', scale);
  const links = el('div', 'link-layer');
  box.replaceChildren(canvas, marks, text, links, el('div', 'pin-layer'));
  box.dataset.page = n; // what is on screen, which reader.page can run ahead of
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] }).promise;
  const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
  await layer.render();
  await drawLinks(doc, page, viewport, links, goTo).catch(() => {}); // a page reads the same without them
  return matchWords(text, marks, words);
}

// webLink is a link's address if it is one to open in the browser: never a
// file on the computer, nor a script.
function webLink(url) {
  try {
    const u = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}

// drawLinks lays a clickable box over each of the page's links, placed as a
// share of the page so that it fits at any zoom. A link to the web opens in
// the person's own browser; one to a place in the paper goes to its page.
async function drawLinks(doc, page, viewport, layer, goTo) {
  const share = (v, of) => (100 * v) / of + '%';
  for (const a of await page.getAnnotations({ intent: 'display' })) {
    if (a.subtype !== 'Link' || !Array.isArray(a.rect)) continue;
    const url = webLink(a.url || a.unsafeUrl || '');
    const dest = !url && goTo ? a.dest : null;
    if (!url && !dest) continue;
    const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(a.rect);
    const link = el('a', 'pdf-link');
    link.style.left = share(Math.min(x1, x2), viewport.width);
    link.style.top = share(Math.min(y1, y2), viewport.height);
    link.style.width = share(Math.abs(x2 - x1), viewport.width);
    link.style.height = share(Math.abs(y2 - y1), viewport.height);
    if (url) {
      link.href = url;
      link.title = url;
      link.addEventListener('click', (e) => { e.preventDefault(); openOutside(url); });
    } else {
      link.href = '#';
      link.title = 'Go to the place this links to';
      link.addEventListener('click', async (e) => {
        e.preventDefault();
        const to = await linkedPage(doc, dest).catch(() => 0);
        if (to) goTo(to);
      });
    }
    layer.append(link);
  }
}

// linkedPage is the page, from 1, a link within the paper points to: a named
// place or an explicit one. 0 when the paper does not say.
async function linkedPage(doc, dest) {
  const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(explicit) || explicit.length === 0) return 0;
  const target = explicit[0];
  if (Number.isInteger(target)) return target + 1;
  if (target && typeof target === 'object') return (await doc.getPageIndex(target)) + 1;
  return 0;
}

// wholeWords matches these words alone, so that "art" does not light "partial".
function wholeWords(words) {
  const any = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp('(?<![\\p{L}\\p{N}])(' + any + ')(?![\\p{L}\\p{N}])', 'giu');
}

// matchWords lights up each matching word on the page.
//
// Each box is placed as a share of the page, as a note's boxes are. The word's
// position is measured on screen, and with the window zoomed (View, Zoom In,
// which sets CSS zoom on the page) screen pixels are zoomed pixels; a box
// placed in plain pixels inside the zoomed page was zoomed a second time, so
// every highlight drifted from its word, further the further from the corner.
function matchWords(text, marks, words) {
  const wanted = [...new Set(words.map((w) => w.toLowerCase()).filter(Boolean))];
  if (wanted.length === 0) return [];
  const re = wholeWords(wanted);
  const base = marks.getBoundingClientRect();
  if (base.width === 0 || base.height === 0) return [];
  const share = (v, of) => (100 * v) / of + '%';
  const found = [];
  const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    for (const m of node.data.matchAll(re)) {
      const range = document.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      for (const r of range.getClientRects()) {
        const b = el('div', 'hit');
        b.style.left = share(r.left - base.left, base.width);
        b.style.top = share(r.top - base.top, base.height);
        b.style.width = share(r.width, base.width);
        b.style.height = share(r.height, base.height);
        marks.append(b);
        found.push(b);
      }
    }
  }
  return found;
}

function onThisFile(n) {
  return !n.file || n.file === reader.paper.file;
}

// drawNotes marks the notes on every page drawn now.
function drawNotes() {
  for (const box of reader.boxes) if (box.dataset.ready) drawNotesOn(box);
}

function drawNotesOn(box) {
  const marks = box.querySelector('.mark-layer');
  if (!marks) return;
  const pins = box.querySelector('.pin-layer');
  const n0 = Number(box.dataset.page);
  marks.querySelectorAll('.note-box').forEach((n) => n.remove());
  pins.replaceChildren();
  // A note's boxes fit only the file it was made on; another edition has other pages.
  const here = reader.notes.filter((n) => n.page === n0 && onThisFile(n) && Array.isArray(n.rects) && n.rects.length > 0);
  for (const n of here) {
    for (const r of n.rects) {
      const b = el('div', 'note-box');
      b.style.left = r.x * 100 + '%';
      b.style.top = r.y * 100 + '%';
      b.style.width = r.w * 100 + '%';
      b.style.height = r.h * 100 + '%';
      b.style.background = COLOURS[n.colour] || COLOURS.yellow;
      marks.append(b);
    }
    if (n.comment) {
      const pin = button('', 'note-pin', () => focusNote(n.id));
      pin.setAttribute('aria-label', 'Comment on this highlight');
      pin.title = n.comment;
      pin.style.top = n.rects[0].y * 100 + '%';
      pins.append(pin);
    }
  }
}

// The pages scroll as one column. Each has a place of its size from the start,
// so the scroll bar is the whole paper's, but a page is drawn only as it comes
// near the screen, and let go again far from it: a 300-page book would
// otherwise hold 300 full-size images.

// stopPages lets go of the pages of the paper shown, before another takes its place.
function stopPages() {
  reader.draw++;
  if (reader.watch) reader.watch.disconnect();
  reader.watch = null;
  reader.boxes = [];
  reader.seek = 0;
}

// layOut gives every page its place at the zoom in hand. False when another
// paper or zoom overtook it.
async function layOut() {
  stopPages();
  const draw = reader.draw;
  const first = await reader.doc.getPage(1);
  if (draw !== reader.draw) return false;
  const size = first.getViewport({ scale: reader.scale }); // most papers keep one size; a page drawn corrects its own
  const boxes = [];
  for (let n = 1; n <= reader.pages; n++) {
    const box = el('div', 'pdf-page');
    box.dataset.page = n;
    box.style.width = size.width + 'px';
    box.style.height = size.height + 'px';
    boxes.push(box);
  }
  $('reader-page').replaceChildren(...boxes);
  reader.boxes = boxes;
  reader.watch = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) drawOne(e.target, draw);
      else letGo(e.target);
    }
  }, { root: $('reader-view'), rootMargin: '100% 0px' });
  boxes.forEach((b) => reader.watch.observe(b));
  return true;
}

async function drawOne(box, draw) {
  if (box.dataset.token) return;
  const token = String(++reader.token);
  box.dataset.token = token;
  const current = () => draw === reader.draw && box.dataset.token === token;
  const view = $('reader-view');
  const before = box.offsetHeight;
  const above = box.getBoundingClientRect().bottom <= view.getBoundingClientRect().top;
  try {
    await drawPage(reader.doc, Number(box.dataset.page), reader.scale, box, reader.words, current, showPage);
    if (!current()) return;
    // A page above the screen that came out another size would move what is being read.
    if (above) view.scrollTop += box.offsetHeight - before;
    box.dataset.ready = '1';
    drawNotesOn(box);
    if (reader.seek === Number(box.dataset.page)) seekHit();
  } catch (e) {
    if (current()) box.replaceChildren(el('div', 'note error', e.message));
  }
}

function letGo(box) {
  if (!box.dataset.token) return;
  delete box.dataset.token;
  delete box.dataset.ready;
  box.querySelectorAll('canvas').forEach((c) => { c.width = 0; c.height = 0; }); // WebKit frees it sooner
  box.replaceChildren();
}

// where is the page being read and how far down it the top of the screen is,
// as a share of its height, to come back to after a zoom or another tab.
function where() {
  const box = reader.boxes[reader.page - 1];
  if (!box) return { page: reader.page, frac: 0 };
  const top = $('reader-view').getBoundingClientRect().top;
  const r = box.getBoundingClientRect();
  return { page: reader.page, frac: (top - r.top) / r.height };
}

// scrollToPage brings page n to the top of the screen: frac down it, or with
// a little of the grey above it.
function scrollToPage(n, frac) {
  const box = reader.boxes[n - 1];
  if (!box) return;
  const view = $('reader-view');
  const offset = frac == null ? -12 : frac * box.offsetHeight;
  view.scrollTop += box.getBoundingClientRect().top - view.getBoundingClientRect().top + offset;
}

// pageChanged follows the page being read: the page box, the arrows, the
// thumbnails, the tab, and what is cited on it.
function pageChanged(page) {
  if (page === reader.followed) return;
  reader.followed = page;
  reader.page = page;
  tabPaged(reader.paper.id, page);
  $('reader-pg').value = page;
  $('reader-prev').disabled = page <= 1;
  $('reader-next').disabled = page >= reader.pages;
  document.querySelectorAll('.thumb').forEach((t) => t.classList.toggle('on', Number(t.dataset.page) === page));
  const on = document.querySelector('.thumb.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
  if (reader.tab === 'cited') {
    clearTimeout(reader.citedSoon);
    reader.citedSoon = setTimeout(() => { if (reader.tab === 'cited') renderSide(); }, 250);
  }
}

// The page being read is the one across the upper third of the screen; the
// last one once the paper is scrolled to its end.
function pageInView() {
  const view = $('reader-view');
  if (view.scrollTop + view.clientHeight >= view.scrollHeight - 2) return reader.pages;
  const line = view.getBoundingClientRect().top + view.clientHeight / 3;
  for (const box of reader.boxes) {
    if (box.getBoundingClientRect().bottom > line) return Number(box.dataset.page);
  }
  return reader.pages;
}

let scrolling = 0;
$('reader-view').addEventListener('scroll', () => {
  if (scrolling || reader.boxes.length === 0) return;
  scrolling = requestAnimationFrame(() => {
    scrolling = 0;
    if (reader.boxes.length > 0) pageChanged(pageInView());
  });
});

// showPage goes to page n, and to the first word found on it.
function showPage(n) {
  if (!reader.doc || reader.boxes.length === 0) return;
  const page = Math.min(reader.pages, Math.max(1, n));
  hideMenu();
  scrollToPage(page);
  pageChanged(page);
  reader.seek = reader.words.length > 0 ? page : 0;
  seekHit();
}

// seekHit shows the first word found on the page sought, once it is drawn.
function seekHit() {
  const box = reader.boxes[reader.seek - 1];
  if (!box || !box.dataset.ready) return;
  reader.seek = 0;
  const hit = box.querySelector('.hit');
  if (hit) hit.scrollIntoView({ block: 'center' });
}

// markFound lights up the words found, on every page drawn now.
function markFound() {
  for (const box of reader.boxes) {
    if (!box.dataset.ready) continue;
    box.querySelectorAll('.hit').forEach((h) => h.remove());
    matchWords(box.querySelector('.textLayer'), box.querySelector('.mark-layer'), reader.words);
  }
}

async function drawThumbs(id) {
  const list = $('reader-thumbs');
  list.replaceChildren();
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      thumbImage(e.target, id);
    }
  }, { root: list });
  for (let n = 1; n <= reader.pages; n++) {
    const b = button('', 'thumb' + (n === reader.page ? ' on' : ''), () => showPage(n));
    b.dataset.page = n;
    b.setAttribute('aria-label', 'Page ' + n);
    b.append(el('span', 'thumb-sheet'), el('span', 'thumb-n', String(n)));
    list.append(b);
    seen.observe(b);
  }
}

async function thumbImage(b, id) {
  if (reader.paper.id !== id) return;
  const page = await reader.doc.getPage(Number(b.dataset.page)).catch(() => null); // the paper may have closed
  if (!page) return;
  const viewport = page.getViewport({ scale: 72 / page.getViewport({ scale: 1 }).width });
  const canvas = el('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  b.querySelector('.thumb-sheet').replaceChildren(canvas);
}

// The Reader shows one paper at a time: the one in the tab in front. Each
// paper's tab (tabs.js) keeps its document and where the reader was in it;
// these put a tab on the page, and take it off again.

// loadTab fetches a tab's paper, PDF and notes, then shows it if it is still
// the tab in front.
async function loadTab(t, fresh) {
  const opening = ++reader.opening;
  reader.doc = null; // nothing is drawn from the last paper meanwhile
  stopPages();
  hideMenu();
  $('reader-title').textContent = t.paper ? t.paper.title : '';
  $('reader-of').textContent = '';
  $('reader-thumbs').replaceChildren();
  $('reader-side').replaceChildren();
  $('reader-page').replaceChildren(el('div', 'note', 'Opening…'));
  try {
    const id = encodeURIComponent(t.id);
    const [paper, doc, notes] = await Promise.all([api('/api/papers/' + id), openDocument(t.id), api('/api/papers/' + id + '/notes')]);
    if (!tabOf(t.id)) { // closed meanwhile
      doc.destroy();
      return;
    }
    t.paper = paper;
    t.doc = doc;
    t.notes = notes.notes;
    tabsLoaded();
    if (opening === reader.opening && tabs.active === t.id) await presentTab(t, fresh);
  } catch (e) {
    if (opening === reader.opening && tabs.active === t.id) $('reader-page').replaceChildren(el('div', 'note error', e.message));
  }
}

// presentTab puts a loaded tab on the page, where it was left. fresh means it
// was opened at a page, a search's say, rather than returned to.
async function presentTab(t, fresh) {
  reader.paper = t.paper;
  reader.doc = t.doc;
  reader.pages = t.doc.numPages;
  reader.notes = t.notes || [];
  reader.scale = t.scale || 1.1;
  reader.tab = t.side || 'notes';
  reader.words = t.words || [];
  reader.findText = t.find || '';
  reader.comment = null;
  hideMenu();
  $('reader-title').textContent = t.paper.title;
  $('reader-of').textContent = 'of ' + reader.pages;
  $('reader-zoom').textContent = Math.round(reader.scale * 100) + '%';
  $('reader-find').value = t.find || '';
  $('reader-found').textContent = t.found || '';
  reader.page = Math.min(reader.pages, Math.max(1, t.page || 1));
  reader.followed = 0; // so that the page it opens at is followed everywhere
  drawThumbs(t.id);
  renderSide();
  if (!(await layOut()) || tabs.active !== t.id || reader.paper !== t.paper) return;
  const page = reader.page;
  if (fresh || !t.scroll) showPage(page);
  else {
    scrollToPage(page, t.scroll);
    pageChanged(page);
  }
}

// stashTab keeps where the reader is in the tab in front, before another
// tab, or the Library, takes its place.
function stashTab(t) {
  if (!t || !reader.paper || reader.paper.id !== t.id || reader.doc !== t.doc) return;
  t.page = reader.page;
  t.scale = reader.scale;
  t.side = reader.tab;
  t.words = reader.words;
  t.notes = reader.notes;
  t.find = $('reader-find').value.trim();
  t.found = $('reader-found').textContent;
  t.scroll = where().frac; // how far down its page, which survives the pages being laid out again
}

screens.reader = () => {};

// The selection menu.
function hideMenu() {
  $('sel-menu').hidden = true;
  $('sel-copies').hidden = true;
  reader.selection = null;
}

// selectionHere returns what is selected on the page, as text and as boxes in
// fractions of the page's size.
function selectionHere() {
  const sel = window.getSelection();
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  if (!text || sel.rangeCount === 0 || !sel.anchorNode) return null;
  const anchor = sel.anchorNode.nodeType === Node.ELEMENT_NODE ? sel.anchorNode : sel.anchorNode.parentElement;
  const box = anchor && anchor.closest('#reader-page .pdf-page');
  if (!box) return null;
  const base = box.getBoundingClientRect();
  // A selection run on to the next page is kept to the page it began on.
  const onPage = (r) => r.top + r.height / 2 >= base.top && r.top + r.height / 2 <= base.bottom;
  const rects = [...sel.getRangeAt(0).getClientRects()]
    .filter((r) => r.width > 1 && r.height > 1 && onPage(r))
    .map((r) => ({
      x: (r.left - base.left) / base.width,
      y: (r.top - base.top) / base.height,
      w: r.width / base.width,
      h: r.height / base.height,
    }));
  if (rects.length === 0) return null;
  return { text, rects, box, page: Number(box.dataset.page), bottom: Math.max(...rects.map((r) => r.y + r.h)), left: Math.min(...rects.map((r) => r.x)) };
}

function cited(sel) {
  const c = reader.paper.citation;
  const where = (c ? c + ', ' : '') + 'p. ' + sel.page;
  return '“' + sel.text + '” (' + where + ')';
}

// placeOnScreen puts a pop-up at x, y in the pages' column, moved left as far
// as it needs to stay on the part of the column on screen: the paper may be
// zoomed wider than the window, and a selection near its right edge would
// otherwise carry the menu out of sight.
function placeOnScreen(pop, x, y) {
  const view = $('reader-view');
  const wrap = pop.parentElement.getBoundingClientRect();
  const left = view.getBoundingClientRect().left - wrap.left;
  const lo = left + 8;
  const hi = left + view.clientWidth - pop.offsetWidth - 8;
  pop.style.left = Math.max(lo, Math.min(x, hi)) + 'px';
  pop.style.top = y + 'px';
}

function showMenu(sel) {
  reader.selection = sel;
  const menu = $('sel-menu');
  $('sel-copies').hidden = true;
  menu.hidden = false;
  const wrap = menu.parentElement.getBoundingClientRect();
  const page = sel.box.getBoundingClientRect();
  placeOnScreen(menu, page.left - wrap.left + sel.left * page.width, page.top - wrap.top + sel.bottom * page.height + 8);
}

async function copyText(text) {
  if (window.runtime) await window.runtime.ClipboardSetText(text);
  else await navigator.clipboard.writeText(text);
}

async function addHighlight(colour, comment) {
  const sel = reader.selection;
  if (!sel) return null;
  const id = reader.paper.id;
  const n = await api('/api/papers/' + encodeURIComponent(id) + '/notes', 'POST',
    { page: sel.page, colour, quote: sel.text, rects: sel.rects, comment: comment || '' });
  if (reader.paper.id !== id) return n; // saved, but another paper is open now
  reader.notes.push(n);
  reader.notes.sort((a, b) => a.page - b.page || a.id - b.id);
  window.getSelection().removeAllRanges();
  hideMenu();
  drawNotes();
  reader.tab = 'notes';
  renderSide();
  return n;
}

// The side panel.
function renderSide() {
  document.querySelectorAll('[data-side]').forEach((b) => b.classList.toggle('on', b.dataset.side === reader.tab));
  $('side-notes-tab').textContent = 'Notes ' + reader.notes.length;
  if (reader.tab === 'notes') renderNotes();
  else if (reader.tab === 'cited') renderCited();
  else renderDetails();
}

function noteCard(n) {
  const card = el('div', 'note-card');
  card.dataset.id = n.id;
  const top = el('div', 'note-top');
  const dot = el('span', 'dot');
  dot.style.background = COLOURS[n.colour] || 'transparent';
  top.append(dot, button('Page ' + n.page, 'link', () => showPage(n.page)));
  top.append(button('Delete', 'link quiet', async () => {
    await api('/api/notes/' + n.id + '/delete', 'POST');
    reader.notes = reader.notes.filter((o) => o.id !== n.id);
    drawNotes();
    renderSide();
  }));
  card.append(top);
  if (!onThisFile(n)) card.append(el('span', 'muted', 'Made on another edition (' + n.file.split('/').pop() + '), so it is not marked on this page.'));
  if (n.quote) {
    const q = el('p', 'note-quote', n.quote);
    q.style.borderLeftColor = COLOURS[n.colour] || 'var(--line)';
    card.append(q);
  }
  if (n.comment) card.append(el('p', 'note-comment', n.comment));
  card.append(button(n.comment ? 'Edit comment' : 'Add a comment', 'link quiet', () => {
    reader.comment = { id: n.id, text: n.comment };
    renderSide();
  }));
  return card;
}

function focusNote(id) {
  reader.tab = 'notes';
  renderSide();
  const card = document.querySelector('.note-card[data-id="' + id + '"]');
  if (card) card.scrollIntoView({ block: 'center' });
}

function commentForm() {
  const c = reader.comment;
  const form = el('form', 'comment-form');
  const label = el('label', '', c.id ? 'Comment on this note' : 'Comment on the selection');
  label.htmlFor = 'new-note';
  const text = el('textarea');
  text.id = 'new-note';
  text.rows = 3;
  text.placeholder = 'Write a note…';
  text.value = c.text || '';
  const error = el('div', 'error');
  const actions = el('div', 'dialog-actions');
  const save = el('button', 'btn primary', 'Save comment');
  save.type = 'submit';
  actions.append(button('Cancel', 'btn plain', () => {
    reader.comment = null;
    renderSide();
  }), save);
  form.append(label, text, error, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      if (c.id) {
        await api('/api/notes/' + c.id, 'POST', { comment: text.value });
        reader.notes.find((n) => n.id === c.id).comment = text.value;
      } else {
        reader.selection = c.selection;
        await addHighlight(reader.colour, text.value);
      }
      reader.comment = null;
      drawNotes();
      renderSide();
    } catch (err) {
      error.textContent = err.message;
    }
  });
  return form;
}

function renderNotes() {
  const box = $('reader-side');
  const parts = reader.notes.map(noteCard);
  if (reader.comment) parts.unshift(commentForm());
  if (parts.length === 0) parts.push(el('div', 'note', 'Select text on the page to highlight it or comment on it.'));
  box.replaceChildren(...parts);
  const area = box.querySelector('textarea');
  if (area) area.focus();
}

async function renderCited() {
  const box = $('reader-side');
  box.replaceChildren(el('div', 'note', 'Looking…'));
  const page = reader.page;
  const id = reader.paper.id;
  try {
    const res = await api('/api/papers/' + encodeURIComponent(id) + '/cited/' + page);
    if (page !== reader.page || reader.tab !== 'cited' || id !== reader.paper.id) return;
    if (res.cited.length === 0) {
      box.replaceChildren(el('div', 'note', 'No citation was found on this page.'));
      return;
    }
    // One with a PDF opens in a tab beside this one, so the two can be read
    // back and forth; one without is shown in the Papers list.
    const go = (c) => (c.pdf ? openReader(c.id) : openInPapers(c.id));
    box.replaceChildren(...res.cited.map((c) => {
      const card = el('div', 'note-card');
      card.append(button(c.title, 'link', () => go(c)));
      if (c.by) card.append(el('span', 'muted', c.by));
      card.append(el('p', 'note-quote', c.sentence));
      card.append(button(!c.pdf ? 'No PDF · show it in Papers' : tabOf(c.id) ? 'Go to its tab' : 'Open in a new tab', 'link quiet', () => go(c)));
      return card;
    }));
  } catch (e) {
    if (page === reader.page && reader.tab === 'cited' && id === reader.paper.id) box.replaceChildren(el('div', 'note error', e.message));
  }
}

function renderDetails() {
  const p = reader.paper;
  const card = el('div', 'note-card');
  card.append(el('div', 'link-title', p.title));
  if (p.authors) card.append(el('div', 'authors', p.authors));
  if (p.meta) card.append(el('div', 'meta', p.meta));
  if (p.abstract) card.append(el('p', 'note-comment', p.abstract));
  card.append(button('Open in your PDF reader', 'btn wide', () => api('/api/papers/' + encodeURIComponent(p.id) + '/open', 'POST')));
  $('reader-side').replaceChildren(card);
}

// Find in this paper: the next page with these words, by the library's search.
async function findInPaper(words) {
  if (!words) return;
  reader.findText = words;
  const id = reader.paper.id;
  const finding = ++reader.finding;
  const q = new URLSearchParams({ q: words, paper: id, references: 'true', limit: 'all' });
  const res = await api('/api/search?' + q);
  if (id !== reader.paper.id || finding !== reader.finding) return;
  reader.words = [...new Set(res.hits.flatMap((h) => h.parts.filter((x) => x.mark).map((x) => x.text)))];
  const pages = [...new Set(res.hits.map((h) => h.page))].sort((a, b) => a - b);
  const atLeast = res.capped ? 'at least ' : '';
  $('reader-found').textContent = pages.length === 0 ? 'Not found' : pages.length === 1 ? 'On ' + atLeast + '1 page' : 'On ' + atLeast + pages.length + ' pages';
  markFound();
  if (pages.length > 0) showPage(pages.find((p) => p > reader.page) || pages[0]);
}

$('reader-prev').addEventListener('click', () => showPage(reader.page - 1));
$('reader-next').addEventListener('click', () => showPage(reader.page + 1));
$('reader-pg').addEventListener('change', (e) => showPage(Number(e.target.value) || reader.page));
async function zoom(by) {
  if (!reader.doc) return;
  reader.scale = Math.min(3, Math.max(0.5, Math.round((reader.scale + by) * 10) / 10));
  $('reader-zoom').textContent = Math.round(reader.scale * 100) + '%';
  hideMenu();
  const at = where();
  if (!(await layOut())) return;
  scrollToPage(at.page, at.frac);
  pageChanged(at.page);
}
$('reader-out').addEventListener('click', () => zoom(-0.1));
$('reader-in').addEventListener('click', () => zoom(0.1));
$('reader-export').addEventListener('click', () => {
  api('/api/papers/' + encodeURIComponent(reader.paper.id) + '/notes/export', 'POST').catch((e) => { $('reader-found').textContent = e.message; });
});

document.querySelectorAll('[data-tool]').forEach((b) => {
  b.addEventListener('click', () => {
    reader.tool = b.dataset.tool;
    $('reader-view').dataset.tool = reader.tool; // links give way to highlighting
    document.querySelectorAll('[data-tool]').forEach((o) => {
      o.classList.toggle('on', o === b);
      o.setAttribute('aria-pressed', o === b ? 'true' : 'false');
    });
  });
});

document.querySelectorAll('[data-colour]').forEach((b) => {
  b.addEventListener('click', () => {
    reader.colour = b.dataset.colour;
    document.querySelectorAll('[data-colour]').forEach((o) => {
      o.classList.toggle('on', o === b);
      o.setAttribute('aria-checked', o === b ? 'true' : 'false');
    });
  });
});

document.querySelectorAll('[data-side]').forEach((b) => {
  b.addEventListener('click', () => {
    reader.tab = b.dataset.side;
    renderSide();
    saveTabsSoon();
  });
});

// A finished selection acts by the tool in hand.
$('reader-page').addEventListener('mouseup', () => {
  setTimeout(() => {
    const sel = selectionHere();
    if (!sel) return;
    reader.selection = sel;
    if (reader.tool === 'highlight') addHighlight(reader.colour);
    else if (reader.tool === 'comment') {
      reader.comment = { text: '', selection: sel };
      reader.tab = 'notes';
      renderSide();
    } else showMenu(sel);
  }, 0);
});

$('reader-view').addEventListener('mousedown', (e) => {
  if (!e.target.closest('#sel-menu')) hideMenu();
});

$('sel-copy').addEventListener('click', () => { if (reader.selection) copyText(reader.selection.text); });
$('sel-cite').addEventListener('click', () => {
  if (!reader.selection) return;
  const text = cited(reader.selection);
  copyText(text);
  const copies = $('sel-copies');
  copies.textContent = 'Copied: ' + text;
  copies.hidden = false;
  const menu = $('sel-menu');
  placeOnScreen(copies, parseFloat(menu.style.left), parseFloat(menu.style.top) + menu.offsetHeight + 8);
});
$('sel-menu').querySelectorAll('[data-mark]').forEach((b) => {
  b.addEventListener('click', () => addHighlight(b.dataset.mark));
});
$('sel-comment').addEventListener('click', () => {
  reader.comment = { text: '', selection: reader.selection };
  reader.tab = 'notes';
  renderSide();
});
$('sel-search').addEventListener('click', () => {
  if (!reader.selection) return;
  const text = reader.selection.text;
  hideMenu();
  show('search');
  $('only-paper').checked = false; // the whole library, whatever it was opened from
  $('q').value = text;
  runSearch();
});

$('reader-find-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const mine = reader.finding + 1;
  findInPaper($('reader-find').value.trim()).catch((err) => {
    if (mine === reader.finding) $('reader-found').textContent = err.message;
  });
});
