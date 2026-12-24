// The measurements taken inside the rendered page (ADR-0246). One function, run in the page after it has loaded and
// been scrolled through. It only reads: geometry, computed styles and the DOM. It returns plain numbers and short
// samples; check-browser.ts turns them into findings. Everything measured here is a rule that can be stated, not a taste.

/** Runs before any page script (addScriptToEvaluateOnNewDocument): largest paint and layout shift, as the browser reports them. */
export const PERF_INIT = String.raw`(() => {
  const p = window.__impexPerf = { lcp: 0, cls: 0, lcpTag: '' };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { p.lcp = e.startTime; p.lcpTag = e.element ? e.element.tagName : ''; } }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) p.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
})()`;

export const AUDIT = String.raw`(() => {
  const doc = document.documentElement;
  const vw = doc.clientWidth, vh = window.innerHeight;
  const touch = vw <= 820;
  const clip = (s, n) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n || 40);
  const sel = (el) => {
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(s + '#' + n.id); break; }
      const c = (typeof n.className === 'string' ? n.className : '').trim().split(/\s+/)[0];
      if (c) s += '.' + c;
      parts.unshift(s);
    }
    return parts.join(' > ');
  };
  const cs = (el, p) => getComputedStyle(el, p);
  const rectOf = (el) => el.getBoundingClientRect();
  const visible = (el) => {
    const r = rectOf(el);
    if (r.width < 1 || r.height < 1) return false;
    // Content the browser does not paint although it has a box: a closed <details> answer, content-visibility:hidden (E-860).
    if (el.checkVisibility && !el.checkVisibility()) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = cs(n);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      if (n.hasAttribute('hidden') && s.display === 'none') return false;
    }
    const s = cs(el);
    if (s.clip === 'rect(0px, 0px, 0px, 0px)' || (s.position === 'absolute' && r.width <= 1 && r.height <= 1)) return false;
    return true;
  };
  const inScroller = (el) => {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const s = cs(n);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1) return true;
      if (/(auto|scroll)/.test(s.overflowX)) return true;
    }
    return false;
  };

  // ---- colours
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  const norm = (c) => {
    if (cache.has(c)) return cache.get(c);
    let out = [0, 0, 0, 0];
    try { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; out = [d[0], d[1], d[2], d[3] / 255]; } catch (e) {}
    cache.set(c, out); return out;
  };
  const over = (top, bottom) => { const a = top[3] + bottom[3] * (1 - top[3]); if (a === 0) return [0, 0, 0, 0]; return [0, 1, 2].map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat([a]); };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => '#' + [0, 1, 2].map((i) => Math.round(c[i]).toString(16).padStart(2, '0')).join('');
  const canvasColor = norm('Canvas');
  const bgOf = (el) => {
    const layers = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = cs(n);
      if (s.backgroundImage !== 'none') return null;
      const c = norm(s.backgroundColor);
      if (c[3] > 0) { layers.push(c); if (c[3] >= 0.999) break; }
    }
    let acc = canvasColor[3] > 0 ? canvasColor : [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) acc = over(layers[i], acc);
    return acc;
  };
  const opacityOf = (el) => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number(cs(n).opacity); return o; };

  // ---- text elements (own text only)
  const all = Array.from(document.body ? document.body.querySelectorAll('*') : []);
  const textEls = [];
  for (const el of all) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|PATH|HEAD|TITLE|META|LINK)$/i.test(el.tagName)) continue;
    let own = '';
    for (const n of el.childNodes) if (n.nodeType === 3) own += n.textContent;
    if (own.trim().length < 2) continue;
    if (!visible(el)) continue;
    textEls.push({ el, text: clip(own, 60) });
  }

  // 1. horizontal overflow
  const offenders = [];
  for (const el of all) {
    if (offenders.length >= 8) break;
    const r = rectOf(el);
    if (r.width < 1 || r.height < 1) continue;
    if (r.right > vw + 1 || r.left < -1) {
      const s = cs(el);
      if (s.position === 'fixed' || !visible(el) || inScroller(el)) continue;
      if (el.closest('[hidden],[aria-hidden=true],dialog:not([open])')) continue;
      const parent = el.parentElement;
      if (parent && parent !== document.body && (rectOf(parent).right > vw + 1 || rectOf(parent).left < -1) && !inScroller(parent) && parent !== doc) { /* report the outermost only */ continue; }
      offenders.push({ sel: sel(el), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), text: clip(el.innerText, 30) });
    }
  }
  const overflow = { page: doc.scrollWidth > vw + 1, scrollW: doc.scrollWidth, vw, offenders };

  // 2. text contrast
  const fails = []; let checked = 0, unknown = 0; const seen = new Set();
  for (const { el, text } of textEls) {
    if (el.matches(':disabled') || el.closest('[disabled],[aria-disabled=true]')) continue;
    const s = cs(el);
    const bg = bgOf(el);
    if (!bg) { unknown++; continue; }
    let fg = norm(s.color); fg = [fg[0], fg[1], fg[2], fg[3] * opacityOf(el)];
    const eff = over(fg, bg);
    const size = parseFloat(s.fontSize), bold = parseInt(s.fontWeight, 10) >= 700 || s.fontWeight === 'bold';
    const large = size >= 24 || (size >= 18.66 && bold);
    const min = large ? 3 : 4.5;
    const r = ratio(eff, bg);
    checked++;
    if (r < min - 0.01) {
      const key = hex(eff) + hex(bg) + sel(el);
      if (seen.has(key) || fails.length >= 14) continue;
      seen.add(key);
      fails.push({ sel: sel(el), text, ratio: Math.round(r * 100) / 100, min, fg: hex(eff), bg: hex(bg), size: Math.round(size) });
    }
  }
  for (const el of Array.from(document.querySelectorAll('input[placeholder],textarea[placeholder]'))) {
    if (!visible(el)) continue;
    const bg = bgOf(el.parentElement || el); const ph = norm(cs(el, '::placeholder').color);
    const fieldBg = norm(cs(el).backgroundColor);
    const base = bg ? (fieldBg[3] > 0 ? over(fieldBg, bg) : bg) : null;
    if (!base) { unknown++; continue; }
    checked++;
    const r = ratio(over(ph, base), base);
    if (r < 4.5 - 0.01 && fails.length < 14) fails.push({ sel: sel(el) + '::placeholder', text: clip(el.getAttribute('placeholder')), ratio: Math.round(r * 100) / 100, min: 4.5, fg: hex(over(ph, base)), bg: hex(base), size: Math.round(parseFloat(cs(el).fontSize)) });
  }
  const contrast = { fails, checked, unknown };

  // 3. pictures
  const broken = [], blurry = [], distorted = [];
  for (const im of Array.from(document.images)) {
    const src = im.currentSrc || im.getAttribute('src') || '';
    if (!src) continue;
    if (im.complete && im.naturalWidth === 0) { broken.push({ sel: sel(im), src: clip(im.getAttribute('src'), 80) }); continue; }
    if (!visible(im) || !im.naturalWidth || /\.svg(\?|$)/i.test(src)) continue;
    const r = rectOf(im);
    if (r.width > im.naturalWidth * 1.25 && r.width > 120) blurry.push({ sel: sel(im), shown: Math.round(r.width), natural: im.naturalWidth });
    const fit = cs(im).objectFit;
    if (fit === 'fill' && im.naturalHeight && Math.abs((r.width / r.height) / (im.naturalWidth / im.naturalHeight) - 1) > 0.06) distorted.push({ sel: sel(im), shown: Math.round(r.width) + 'x' + Math.round(r.height), natural: im.naturalWidth + 'x' + im.naturalHeight });
  }
  const images = { broken, blurry: blurry.slice(0, 5), distorted: distorted.slice(0, 5), total: document.images.length };

  // 4. targets
  const smallT = [], tightT = []; let tapChecked = 0;
  for (const el of Array.from(document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab]'))) {
    if (!visible(el)) continue;
    const s = cs(el);
    if (s.display === 'inline' && el.tagName === 'A') continue; // inline links inside text are exempt (WCAG 2.2, 2.5.8)
    if (el.type === 'checkbox' || el.type === 'radio') { const lab = el.labels && el.labels[0]; if (lab) continue; }
    const r = rectOf(el); tapChecked++;
    if (r.width < 24 || r.height < 24) smallT.push({ sel: sel(el), w: Math.round(r.width), h: Math.round(r.height), text: clip(el.innerText || el.getAttribute('aria-label') || el.value, 24) });
    else if (touch && (r.height < 40 || (r.width < 40 && r.height < 44))) tightT.push({ sel: sel(el), w: Math.round(r.width), h: Math.round(r.height), text: clip(el.innerText || el.getAttribute('aria-label') || el.value, 24) });
  }
  const targets = { small: smallT.slice(0, 8), smallCount: smallT.length, tight: tightT.slice(0, 5), tightCount: tightT.length, checked: tapChecked, touch };

  // 5. text size and the heading order
  const tiny = [];
  for (const { el, text } of textEls) { const size = parseFloat(cs(el).fontSize); if (size < 12 && tiny.length < 6) tiny.push({ sel: sel(el), size: Math.round(size * 10) / 10, text }); }
  const px = (el) => (el ? parseFloat(cs(el).fontSize) : 0);
  const firstH1 = Array.from(document.querySelectorAll('h1')).find(visible);
  const firstH2 = Array.from(document.querySelectorAll('h2')).find(visible);
  const bodyPx = px(document.body);
  const headings = { h1: px(firstH1), h2: px(firstH2), body: bodyPx };

  // 6. a main action visible without scrolling
  const isCta = (e) => visible(e) && (e.tagName === 'BUTTON' || e.tagName === 'INPUT' || /\bbtn\b|button|cta|primary/i.test(typeof e.className === 'string' ? e.className : ''));
  const cta = Array.from(document.querySelectorAll('a[href],button,input[type=submit]')).filter(isCta);
  const ctaAboveFold = cta.some((e) => { const r = rectOf(e); return r.top >= 0 && r.bottom <= vh + 4 && !e.closest('header,nav'); });
  const ctaAny = cta.some((e) => !e.closest('header,nav'));

  // 7. empty vertical bands
  const boxes = [];
  for (const el of Array.from(document.querySelectorAll('h1,h2,h3,h4,p,li,img,figure,button,a.btn,input,textarea,select,table,dt,dd,summary,blockquote,svg'))) {
    if (!visible(el)) continue; const r = rectOf(el); if (r.height < 4) continue;
    boxes.push([r.top + window.scrollY, r.bottom + window.scrollY]);
  }
  boxes.sort((a, b) => a[0] - b[0]);
  let reach = 0, biggest = { h: 0, at: 0 };
  for (const [t, b] of boxes) { if (reach && t - reach > biggest.h) biggest = { h: Math.round(t - reach), at: Math.round(reach) }; reach = Math.max(reach, b); }
  const gaps = { biggest, pageH: Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0) };

  // 8. text over text, line by line: a text that wraps has one frame around all its lines, as wide as the paragraph, and
  // the text next to it lies inside that frame (E-1417). A line counts as high as its letters, not as its font's full box.
  const overlaps = [];
  const cand = textEls.filter((t) => cs(t.el).position !== 'fixed' && cs(t.el).position !== 'sticky' && !t.el.closest('header[style*=fixed],[hidden]')).slice(0, 400);
  const rects = cand.map((t) => rectOf(t.el));
  const lines = new Map();
  const linesOf = (el) => {
    if (lines.has(el)) return lines.get(el);
    const out = [], em = parseFloat(cs(el).fontSize) || 16;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const range = document.createRange(); range.selectNodeContents(n);
      for (const r of Array.from(range.getClientRects()).slice(0, 200)) { const cut = Math.max(0, (r.height - em) / 2); if (r.width > 1) out.push({ left: r.left, right: r.right, top: r.top + cut, bottom: r.bottom - cut }); }
    }
    lines.set(el, out); return out;
  };
  const shared = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const size = (ls) => ls.reduce((n, r) => n + (r.right - r.left) * (r.bottom - r.top), 0);
  for (let i = 0; i < cand.length && overlaps.length < 5; i++) {
    for (let j = i + 1; j < cand.length; j++) {
      const a = cand[i].el, b = cand[j].el;
      if (a.contains(b) || b.contains(a) || shared(rects[i], rects[j]) < 16) continue;
      const la = linesOf(a), lb = linesOf(b), small = Math.min(size(la), size(lb));
      let area = 0;
      for (const x of la) for (const y of lb) area += shared(x, y);
      if (small > 0 && area / small > 0.35) { overlaps.push({ a: sel(a), b: sel(b), at: clip(cand[i].text, 20) + ' / ' + clip(cand[j].text, 20) }); break; }
    }
  }

  // 9. text cut off by its own box
  const clipped = [];
  for (const { el, text } of textEls) {
    if (clipped.length >= 5) break;
    const s = cs(el);
    if (/(hidden|clip)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 2 && s.textOverflow !== 'ellipsis') clipped.push({ sel: sel(el), text });
    else if (/(hidden|clip)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 2 && s.display !== 'inline' && !/-webkit-box/.test(s.display)) clipped.push({ sel: sel(el), text });
  }

  // 10. how many different looks the page uses (a design with tokens uses few)
  const sizes = new Set(), colors = new Set(), families = new Set(), radii = new Set();
  for (const { el } of textEls) { const s = cs(el); sizes.add(Math.round(parseFloat(s.fontSize))); colors.add(hex(norm(s.color))); families.add(s.fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase()); }
  for (const el of Array.from(document.querySelectorAll('button,a,input,img,div,section,article,figure')).slice(0, 600)) { const r = cs(el).borderTopLeftRadius; if (r && r !== '0px') radii.add(r); }
  const consistency = { sizes: sizes.size, colors: colors.size, families: families.size, radii: radii.size };

  // 11. does anything show
  const text = document.body ? clip(document.body.innerText, 100000).length : 0;
  const perf = window.__impexPerf || { lcp: 0, cls: 0, lcpTag: '' };
  const lang = { dir: doc.dir, lang: doc.lang };
  // The notes that say what is not real yet, as a visitor reads them: painted, on the page and not cut away (review of E-1980).
  const legible = (el) => {
    if (!visible(el)) return false;
    const r = rectOf(el);
    if (r.right <= 0 || r.left >= Math.max(vw, doc.scrollWidth) || r.bottom + window.scrollY <= 0) return false;
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const s = cs(n), b = rectOf(n);
      if (/hidden|clip/.test(s.overflowX + s.overflowY) && (b.height < 2 || b.width < 2 || r.top >= b.bottom || r.bottom <= b.top || r.left >= b.right || r.right <= b.left)) return false;
    }
    return true;
  };
  const notes = all.filter((el) => el.tagName === 'STRONG' && /^(?:Sample content\.|This form is not connected yet:)$/.test(clip(el.textContent, 60)) && legible(el)).length;

  return { vw, vh, notes, pageH: gaps.pageH, text, overflow, contrast, images, targets, tiny, headings, ctaAboveFold, ctaAny, gaps, overlaps, clipped, consistency, perf, lang, scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' };
})()`;

/** Before and after a Tab key press: what the focused control looks like, to see whether a keyboard user can tell where they are. */
export const FOCUS_BASELINE = String.raw`(() => {
  const sig = (el) => { const s = getComputedStyle(el); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderTopColor, s.borderTopWidth, s.backgroundColor, s.color, s.textDecorationLine, s.textDecorationThickness, s.transform].join('|'); };
  const map = new WeakMap();
  const items = Array.from(document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[tabindex]:not([tabindex="-1"])')).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; });
  for (const e of items) map.set(e, sig(e));
  window.__impexFocus = { map, sig, items: items.length, ids: new WeakMap(), next: 1 };
  return items.length;
})()`;

export const FOCUS_NOW = String.raw`(() => {
  const f = window.__impexFocus, el = document.activeElement;
  if (!f || !el || el === document.body) return null;
  const was = f.map.get(el), now = f.sig(el);
  let id = f.ids.get(el); if (!id) { id = f.next++; f.ids.set(el, id); }
  const s = getComputedStyle(el);
  const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
  const r = el.getBoundingClientRect();
  const name = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('name') || el.id || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  const parts = []; for (let n = el, i = 0; n && n.nodeType === 1 && i < 2; n = n.parentElement, i++) { let t = n.tagName.toLowerCase(); if (n.id) { parts.unshift(t + '#' + n.id); break; } const c = (typeof n.className === 'string' ? n.className : '').trim().split(/\s+/)[0]; if (c) t += '.' + c; parts.unshift(t); }
  // Parts inside it that Tab visits one after the other while the page still names this one element (E-1415).
  const inner = el.tagName === 'IFRAME' || el.tagName.includes('-') || el.shadowRoot ? 30 : /^(?:VIDEO|AUDIO)$/.test(el.tagName) ? 12 : el.tagName === 'INPUT' && /^(?:date|time|datetime-local|month|week)$/.test(el.type) ? 8 : 0;
  return { id, sel: parts.join(' > '), name, visibleIndicator: outline || was !== now, focusVisible: el.matches(':focus-visible'), inView: r.bottom > 0 && r.top < innerHeight, tag: el.tagName, inner, extra: was === undefined };
})()`;
