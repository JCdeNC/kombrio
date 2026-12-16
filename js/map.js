// v247 : cartes OpenStreetMap (Leaflet 1.9.4, chargé seulement quand on ouvre une carte ; gratuit, sans clé).
// Utilisé par l'Admin (point GPS d'un établissement) et par le client et le guide (carte des lieux recommandés).
let leafletP = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletP) return leafletP;
  leafletP = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='; css.crossOrigin = '';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    js.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='; js.crossOrigin = '';
    js.onload = () => resolve(window.L);
    js.onerror = () => { leafletP = null; reject(new Error('leaflet')); };
    document.head.appendChild(js);
  });
  return leafletP;
}
export const RIO = [-22.9068, -43.1729];   // centre par défaut
export const osmTiles = (L) => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
