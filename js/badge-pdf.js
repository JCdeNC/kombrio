// v240 (demande de JC, 14/12/2026) : vrai fichier PDF du crachá. window.print() ne marche pas dans l'app installée sur iPhone.
// On redessine le badge affiché (textes, fonds, photo, QR) sur un canevas à 600 points par pouce, puis on pose
// recto et verso côte à côte, en taille réelle (54 × 85,6 mm), sur une page A4 paysage. Aucune bibliothèque.
const MM = 72 / 25.4;
const num = (v) => parseFloat(v) || 0;
const visible = (c) => c && c !== 'transparent' && !/,\s*0\)$/.test(c);

const loadImg = (src) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; });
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
  if (el.tagName.toLowerCase() === 'svg') {
    const c = el.cloneNode(true);
    c.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); c.setAttribute('width', '1200'); c.setAttribute('height', '1200');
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
  if (bw && visible(st.borderTopColor)) {
    rounded(x, px + bw / 2, py + bw / 2, b.width - bw, b.height - bw, rad - bw / 2);
    x.lineWidth = bw; x.strokeStyle = st.borderTopColor; x.stroke();
  }
  if (el.tagName === 'LI') {   // la pastille 1, 2, 3 est un ::before : pas de nœud à lire
    const q = getComputedStyle(el, '::before'); const d = num(q.width);
    x.fillStyle = q.backgroundColor; x.beginPath(); x.arc(px + d / 2, py + d / 2, d / 2, 0, 7); x.fill();
    x.font = fontOf(q); x.fillStyle = q.color; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(String([...el.parentElement.children].indexOf(el) + 1), px + d / 2, py + d / 2);
  }
  for (const c of el.childNodes) await drawNode(x, c, o);
}
async function cardJpeg(card) {
  const o = card.getBoundingClientRect();
  const c = document.createElement('canvas'); c.width = 1276; c.height = Math.round((1276 * o.height) / o.width);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.scale(c.width / o.width, c.height / o.height);
  x.save(); rounded(x, 0, 0, o.width, o.height, num(getComputedStyle(card).borderTopLeftRadius)); x.clip();
  await drawNode(x, card, o); x.restore();
  const bin = atob(c.toDataURL('image/jpeg', 0.95).split(',')[1]);
  const data = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i += 1) data[i] = bin.charCodeAt(i);
  return { data, w: c.width, h: c.height };
}
function pdf(cards) {
  const W = 297 * MM; const H = 210 * MM; const w = 54 * MM; const h = 85.6 * MM; const gap = 12 * MM;
  const x0 = (W - cards.length * w - (cards.length - 1) * gap) / 2; const y = (H - h) / 2;
  const enc = new TextEncoder(); const parts = []; const pos = []; let len = 0;
  const put = (p) => { const u = typeof p === 'string' ? enc.encode(p) : p; parts.push(u); len += u.length; };
  const obj = (head, body) => { pos.push(len); put(`${pos.length} 0 obj\n${head}\n`); if (body) { put('stream\n'); put(body); put('\nendstream\n'); } put('endobj\n'); };
  const draw = enc.encode(cards.map((c, i) => `q ${w.toFixed(3)} 0 0 ${h.toFixed(3)} ${(x0 + i * (w + gap)).toFixed(3)} ${y.toFixed(3)} cm /I${i} Do Q`).join('\n'));
  put('%PDF-1.4\n');
  obj('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>');
  obj('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Contents 4 0 R /Resources << /XObject << ${cards.map((c, i) => `/I${i} ${5 + i} 0 R`).join(' ')} >> >> >>`);
  obj(`<< /Length ${draw.length} >>`, draw);
  cards.forEach((c) => obj(`<< /Type /XObject /Subtype /Image /Width ${c.w} /Height ${c.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${c.data.length} >>`, c.data));
  const xref = len;
  put(`xref\n0 ${pos.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${pos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

// sheet : l'élément .badge-sheet affiché. On travaille sur une copie hors écran, sans l'agrandissement de l'affichage.
export async function badgePdf(sheet) {
  const copy = sheet.cloneNode(true);
  copy.style.cssText = 'position:absolute;left:-9999px;top:0;width:150mm;margin:0;-webkit-text-size-adjust:100%;text-size-adjust:100%';
  copy.querySelectorAll('.bdg').forEach((c) => { c.style.zoom = '1'; });
  document.body.appendChild(copy);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const cards = []; for (const c of copy.querySelectorAll('.bdg')) cards.push(await cardJpeg(c));
    return pdf(cards);
  } finally { copy.remove(); }
}
