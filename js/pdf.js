// Vrais fichiers PDF, sans bibliothèque. window.print() ne fait rien dans l'app installée sur iPhone (constaté par JC).
// v240 : crachá (recto + verso, taille réelle, A4 paysage). v241 (15/12/2026) : toute page imprimable (relevés, rapport,
// questionnaire, QR de la boutique) en A4 portrait, coupée entre deux lignes. On redessine ce qui est affiché
// (textes, fonds, bordures, photos, QR) sur un canevas, puis chaque page devient une image JPEG dans le PDF.
const MM = 72 / 25.4;
const num = (v) => parseFloat(v) || 0;
const visible = (c) => c && c !== 'transparent' && !/,\s*0\)$/.test(c);

const cache = new Map();
const loadImg = (src) => { if (!cache.has(src)) cache.set(src, new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; })); return cache.get(src); };
function rounded(x, px, py, w, h, r) {
  const a = Math.max(0, Math.min(r, w / 2, h / 2));
  x.beginPath(); x.moveTo(px + a, py);
  x.arcTo(px + w, py, px + w, py + h, a); x.arcTo(px + w, py + h, px, py + h, a);
  x.arcTo(px, py + h, px, py, a); x.arcTo(px, py, px + w, py, a); x.closePath();
}
const radius = (st, w) => (/%/.test(st.borderTopLeftRadius) ? (num(st.borderTopLeftRadius) / 100) * w : num(st.borderTopLeftRadius));
const fontOf = (st) => `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;

function drawText(x, node, o) {
  const st = getComputedStyle(node.parentElement);
  x.font = fontOf(st); x.fillStyle = st.color; x.textBaseline = 'alphabetic'; x.textAlign = 'left';
  const m = x.measureText('Hg'); const size = num(st.fontSize);
  const up = m.fontBoundingBoxAscent || size * 0.97; const down = m.fontBoundingBoxDescent || size * 0.24;
  const spaced = num(st.letterSpacing) !== 0;   // lettres espacées : une par une (Safari ne sait pas le faire sur un canevas)
  const re = spaced ? /\S/gu : /\S+/g; const r = document.createRange(); let hit;
  while ((hit = re.exec(node.data))) {
    r.setStart(node, hit.index); r.setEnd(node, hit.index + hit[0].length);
    const b = r.getClientRects()[0]; if (!b) continue;
    const s = st.textTransform === 'uppercase' ? hit[0].toUpperCase() : hit[0];
    x.fillText(s, b.left - o.left, b.top - o.top + (b.height - up - down) / 2 + up);
  }
}
async function drawNode(x, el, o) {
  if (el.nodeType === 3) { if (el.data.trim()) drawText(x, el, o); return; }
  if (el.nodeType !== 1) return;
  const b = el.getBoundingClientRect(); const st = getComputedStyle(el);
  const px = b.left - o.left; const py = b.top - o.top;
  if (st.display === 'none' || st.visibility === 'hidden' || (!b.width && !b.height)) return;
  if (o.skip && (b.bottom < o.skip[0] || b.top > o.skip[1]) && st.position === 'static' && el.tagName !== 'TABLE' && !el.querySelector('[style*="absolute"]')) return;
  if (el.tagName.toLowerCase() === 'svg') {
    const c = el.cloneNode(true);
    c.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); c.setAttribute('color', st.color); c.setAttribute('width', '1200'); c.setAttribute('height', '1200');
    const img = await loadImg(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(c))}`);
    x.drawImage(img, px, py, b.width, b.height); return;
  }
  const rad = radius(st, b.width); const bw = num(st.borderTopWidth);
  if (visible(st.backgroundColor)) { rounded(x, px, py, b.width, b.height, rad); x.fillStyle = st.backgroundColor; x.fill(); }
  if (el.tagName === 'IMG') {   // photo : recadrée au centre, comme object-fit: cover
    const img = await loadImg(el.src); const w = b.width - 2 * bw; const h = b.height - 2 * bw;
    const k = Math.max(w / img.naturalWidth, h / img.naturalHeight); const sw = w / k; const sh = h / k;
    x.save(); rounded(x, px + bw, py + bw, w, h, rad); x.clip();
    x.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, px + bw, py + bw, w, h); x.restore();
  }
  const sides = ['Top', 'Right', 'Bottom', 'Left'].map((k) => [num(st[`border${k}Width`]), st[`border${k}Color`], st[`border${k}Style`]]);
  if (sides.every((d) => d[0] === bw && d[1] === sides[0][1] && d[2] !== 'none') && bw && visible(st.borderTopColor)) {
    rounded(x, px + bw / 2, py + bw / 2, b.width - bw, b.height - bw, rad - bw / 2);
    x.lineWidth = bw; x.strokeStyle = st.borderTopColor; x.stroke();
  } else {   // bordures différentes selon le côté (lignes de tableau) : un trait par côté
    const [t, r, d, l] = sides; x.save();
    const line = (s0, x1, y1, x2, y2) => { if (!s0[0] || s0[2] === 'none' || !visible(s0[1])) return; x.beginPath(); x.lineWidth = s0[0]; x.strokeStyle = s0[1]; x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke(); };
    line(t, px, py + t[0] / 2, px + b.width, py + t[0] / 2); line(d, px, py + b.height - d[0] / 2, px + b.width, py + b.height - d[0] / 2);
    line(l, px + l[0] / 2, py, px + l[0] / 2, py + b.height); line(r, px + b.width - r[0] / 2, py, px + b.width - r[0] / 2, py + b.height);
    x.restore();
  }
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(checkbox|radio|hidden|file)$/.test(el.type)) {   // champ : sa valeur
    const v = el.tagName === 'SELECT' ? (el.selectedOptions[0] || {}).text || '' : el.value;
    x.font = fontOf(st); x.fillStyle = st.color; x.textBaseline = 'middle'; x.textAlign = 'left';
    x.fillText(v, px + num(st.paddingLeft) + num(st.borderLeftWidth), py + b.height / 2, Math.max(1, b.width - num(st.paddingLeft) * 2));
  }
  if (el.type === 'checkbox' || el.type === 'radio') {
    const d = Math.min(b.width, b.height, 18); const cx = px; const cy = py + (b.height - d) / 2;   // toujours un petit carré
    x.lineWidth = 1; x.strokeStyle = '#5B6F78'; rounded(x, cx, cy, d, d, el.type === 'radio' ? d / 2 : 2); x.stroke();
    if (el.checked) { x.fillStyle = '#16324A'; rounded(x, cx + d * 0.25, cy + d * 0.25, d * 0.5, d * 0.5, el.type === 'radio' ? d / 4 : 1); x.fill(); }
  }
  if (el.tagName === 'LI') {   // la pastille 1, 2, 3 est un ::before : pas de nœud à lire
    const q = getComputedStyle(el, '::before'); const d = num(q.width);
    if (/counter/.test(q.content)) {   // les listes simples n'ont pas de pastille, donc pas de numéro
      x.fillStyle = q.backgroundColor; x.beginPath(); x.arc(px + d / 2, py + d / 2, d / 2, 0, 7); x.fill();
      x.font = fontOf(q); x.fillStyle = q.color; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(String([...el.parentElement.children].indexOf(el) + 1), px + d / 2, py + d / 2);
    }
  }
  for (const c of el.childNodes) await drawNode(x, c, o);
}
// v252 : une face du crachá avec 2 mm de fond perdu (les couleurs débordent, plus de liseré blanc à la coupe) et ses traits de coupe.
const FACE = 54; const FACE_H = 85.6; const BLEED = 2; const EDGE = 6;   // mm ; EDGE = marge autour de la carte, traits compris
async function cardJpeg(card) {
  const o = card.getBoundingClientRect(); const k = 24;   // 24 points par mm : environ 600 dpi
  const face = document.createElement('canvas'); face.width = FACE * k; face.height = Math.round(FACE_H * k);
  const f = face.getContext('2d'); f.fillStyle = '#fff'; f.fillRect(0, 0, face.width, face.height);
  f.scale(face.width / o.width, face.height / o.height); await drawNode(f, card, o);
  const c = document.createElement('canvas'); c.width = (FACE + 2 * EDGE) * k; c.height = Math.round((FACE_H + 2 * EDGE) * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  const e = EDGE * k; const b = BLEED * k; const w = face.width; const h = face.height;
  // fond perdu : le bord de la carte est prolongé vers l'extérieur
  x.drawImage(face, 0, 0, w, 1, e - b, e - b, w + 2 * b, b + 1); x.drawImage(face, 0, h - 1, w, 1, e - b, e + h - 1, w + 2 * b, b + 1);
  x.drawImage(face, 0, 0, 1, h, e - b, e, b + 1, h); x.drawImage(face, w - 1, 0, 1, h, e + w - 1, e, b + 1, h);
  x.drawImage(face, e, e);
  x.strokeStyle = '#000'; x.lineWidth = k * 0.1; x.beginPath();
  for (const px of [e, e + w]) { x.moveTo(px, 0); x.lineTo(px, k * 3); x.moveTo(px, c.height); x.lineTo(px, c.height - k * 3); }
  for (const py of [e, e + h]) { x.moveTo(0, py); x.lineTo(k * 3, py); x.moveTo(c.width, py); x.lineTo(c.width - k * 3, py); }
  x.stroke();
  return jpeg(c);
}
// Consigne pour l'imprimeur, sous les deux faces (hors de la carte).
function noteJpeg(lines, w, h) {
  const k = 12; const c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#46585F'; x.textAlign = 'center'; x.font = `${3.2 * k}px Inter, Arial, sans-serif`;
  lines.forEach((l, i) => x.fillText(l, c.width / 2, (4 + i * 5) * k));
  return jpeg(c);
}
// pages : [{ W, H, imgs: [{ data, w, h, x, y, dw, dh }] }], dimensions en points PDF.
function pdf(pages) {
  const enc = new TextEncoder(); const parts = []; const pos = []; let len = 0;
  const put = (p) => { const u = typeof p === 'string' ? enc.encode(p) : p; parts.push(u); len += u.length; };
  const obj = (head, body) => { pos.push(len); put(`${pos.length} 0 obj\n${head}\n`); if (body) { put('stream\n'); put(body); put('\nendstream\n'); } put('endobj\n'); };
  const n = pages.reduce((a, p) => a + p.imgs.length, 0);
  const pageIds = pages.map((p, i) => 3 + i * 2);
  let img = 3 + pages.length * 2;
  put('%PDF-1.4\n');
  obj('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>');
  obj(`<< /Type /Pages /Kids [${pageIds.map((k) => `${k} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  const firstImg = img;
  pages.forEach((p) => {
    const ids = p.imgs.map(() => img++);
    const draw = enc.encode(p.imgs.map((m, i) => `q ${m.dw.toFixed(3)} 0 0 ${m.dh.toFixed(3)} ${m.x.toFixed(3)} ${(p.H - m.y - m.dh).toFixed(3)} cm /I${i} Do Q`).join('\n'));
    obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.W.toFixed(2)} ${p.H.toFixed(2)}] /Contents ${pos.length + 2} 0 R /Resources << /XObject << ${ids.map((k, i) => `/I${i} ${k} 0 R`).join(' ')} >> >> >>`);
    obj(`<< /Length ${draw.length} >>`, draw);
  });
  pages.forEach((p) => p.imgs.forEach((m) => obj(`<< /Type /XObject /Subtype /Image /Width ${m.w} /Height ${m.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${m.data.length} >>`, m.data)));
  if (firstImg + n !== pos.length + 1) throw new Error('pdf');
  const xref = len;
  put(`xref\n0 ${pos.length + 1}\n0000000000 65535 f \n${pos.map((q) => `${String(q).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${pos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
const jpeg = (c) => {
  const bin = atob(c.toDataURL('image/jpeg', 0.92).split(',')[1]);
  const data = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i += 1) data[i] = bin.charCodeAt(i);
  return { data, w: c.width, h: c.height };
};

// sheet : l'élément .badge-sheet affiché. On travaille sur une copie hors écran, sans l'agrandissement de l'affichage.
export async function badgePdf(sheet) {
  const copy = sheet.cloneNode(true);
  copy.style.cssText = 'position:absolute;left:-9999px;top:0;width:480mm;margin:0;-webkit-text-size-adjust:100%;text-size-adjust:100%';
  // Copie dessinée 4 fois plus grand (les lettres tombent juste).
  copy.querySelectorAll('.bdg').forEach((c) => { c.style.setProperty('--u', '4mm'); c.style.borderRadius = '0'; });
  document.body.appendChild(copy);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const cards = []; for (const c of copy.querySelectorAll('.bdg')) cards.push(await cardJpeg(c));
    const W = 297 * MM; const H = 210 * MM; const w = (FACE + 2 * EDGE) * MM; const h = (FACE_H + 2 * EDGE) * MM;
    const x0 = (W - cards.length * w) / 2; const y0 = (H - h) / 2 - 6 * MM;
    const note = { ...noteJpeg(['Cortar em 54 × 85,6 mm (CR80), cantos arredondados de 3 mm. Imprimir em tamanho real (100%), frente e verso.',
      'Furo oblongo de 13 × 3 mm, centralizado, a 5 mm da borda superior.'], 200, 13), x: (W - 200 * MM) / 2, y: y0 + h + 3 * MM, dw: 200 * MM, dh: 13 * MM };
    return pdf([{ W, H, imgs: [...cards.map((c, i) => ({ ...c, x: x0 + i * w, y: y0, dw: w, dh: h })), note] }]);
  } finally { copy.remove(); }
}

// Page imprimable → PDF A4 portrait. On copie l'élément hors écran sur 720 px de large, sans ce qui ne s'imprime pas,
// puis on découpe en pages, de préférence entre deux lignes, paragraphes ou cartes.
const HIDE = '.no-print, .ios-back, .apptabs, .bento, .itip, .itip-pop, .fv, footer.demo, button, .btn, script, style, input[type=file]';
export async function pagePdf(el) {
  const copy = el.cloneNode(true);
  copy.querySelectorAll(HIDE).forEach((n) => n.remove());
  copy.querySelectorAll('details').forEach((d) => { d.open = true; });
  copy.querySelectorAll('.kb-cut').forEach((x) => x.classList.remove('kb-cut'));
  copy.querySelectorAll('table.stack').forEach((x) => x.classList.remove('stack'));   // v254 : fiches du téléphone → vrai tableau
  copy.style.cssText = 'position:absolute;left:-9999px;top:0;width:720px;max-width:none;margin:0;padding:0;background:#fff;-webkit-text-size-adjust:100%;text-size-adjust:100%';
  // les champs clonés perdent leur valeur saisie : on la recopie
  const src = el.querySelectorAll('input, select, textarea'); const dst = copy.querySelectorAll('input, select, textarea');
  if (src.length === dst.length) dst.forEach((d, i) => { d.value = src[i].value; if ('checked' in d) d.checked = src[i].checked; });
  document.body.appendChild(copy);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    // v254 : un tableau plus large que la page était coupé à droite : on élargit la copie, la feuille est alors réduite d'autant.
    copy.querySelectorAll('.table-wrap').forEach((x) => { x.style.overflow = 'visible'; });
    for (let i = 0, w = 720; i < 4; i += 1) {
      const over = Math.max(0, ...[...copy.querySelectorAll('table')].map((x) => Math.ceil(x.getBoundingClientRect().right - x.parentElement.getBoundingClientRect().right)));
      if (over < 2 || w > 1080) break;
      w += over + 4; copy.style.width = `${w}px`;
    }
    const o = copy.getBoundingClientRect(); const total = copy.scrollHeight;
    const M = 12 * MM; const W = 210 * MM; const H = 297 * MM; const k = (W - 2 * M) / o.width; const pageH = (H - 2 * M) / k;
    const cuts = [...copy.querySelectorAll('tr, li, p, h1, h2, h3, .card, .notice, section, .row, table, div')]
      .map((n) => { const r = n.getBoundingClientRect(); return r.height ? r.bottom - o.top : 0; }).filter((y) => y > 0).sort((a, b) => a - b);
    const pages = []; let top = 0;
    while (top < total - 1 && pages.length < 40) {
      let end = Math.min(total, top + pageH);
      if (end < total) { const best = cuts.filter((y) => y > top + pageH * 0.5 && y <= end).pop(); if (best) end = Math.ceil(best); }
      const c = document.createElement('canvas'); const dpi = 2.2;
      c.width = Math.round(o.width * dpi); c.height = Math.round((end - top) * dpi);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.scale(dpi, dpi); x.beginPath(); x.rect(0, 0, o.width, end - top); x.clip();
      await drawNode(x, copy, { left: o.left, top: o.top + top, skip: [o.top + top - 2, o.top + end + 2] });
      pages.push({ W, H, imgs: [{ ...jpeg(c), x: M, y: M, dw: o.width * k, dh: (end - top) * k }] });
      top = end;
    }
    return pdf(pages);
  } finally { copy.remove(); }
}

// Bouton « PDF » : fabrique le fichier, l'ouvre dans l'app sur téléphone (Enregistrer / partager), le télécharge sur ordinateur.
// En cas d'échec, on retombe sur l'impression du navigateur.
export async function pdfButton(btn, make, name) {
  btn.disabled = true;
  try {
    const { openFile, saveFile, inApp } = await import('./fileview.js');
    const f = { blob: await make(), name, type: 'application/pdf' };
    if (inApp()) openFile(f); else await saveFile(f);
  } catch { window.print(); } finally { btn.disabled = false; }
}
