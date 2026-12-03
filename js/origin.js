// v175 : d'où vient l'inscription. Un lien ?o=CODE (guide, établissement ou canal) est gardé 60 jours sur l'appareil,
// puis joint à l'inscription. Purement informatif. Les codes généraux (site, démo, FAQ) ne remplacent jamais une personne.
const KEY = 'kombrio-origin';
const WEAK = ['L-SITE', 'L-DEMO', 'L-FAQ'];
const clean = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);

export function getOrigin() {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) || 'null');
    return x && x.c && Date.now() - x.t < 60 * 864e5 ? clean(x.c) : '';
  } catch (e) { return ''; }
}
export function captureOrigin() {
  try {
    const u = new URL(location.href);
    if (!u.searchParams.has('o')) return;
    const c = clean(u.searchParams.get('o'));
    const cur = getOrigin();
    if (c.length > 3 && !(WEAK.indexOf(c) >= 0 && cur && WEAK.indexOf(cur) < 0)) localStorage.setItem(KEY, JSON.stringify({ c, t: Date.now() }));
    u.searchParams.delete('o');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  } catch (e) { /* stockage bloqué : origine inconnue */ }
}
export const partnerOrigin = (id) => `KP-${String(id || '').slice(0, 8).toUpperCase()}`;
// Ajoute ?o=CODE avant le # d'une adresse.
export function withOrigin(url, code) {
  if (!code) return url;
  const i = url.indexOf('#');
  const base = i < 0 ? url : url.slice(0, i);
  return `${base}${base.indexOf('?') < 0 ? '?' : '&'}o=${encodeURIComponent(code)}${i < 0 ? '' : url.slice(i)}`;
}
