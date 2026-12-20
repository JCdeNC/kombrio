// v247 : cartes OpenStreetMap (Leaflet 1.9.4, chargé seulement quand on ouvre une carte ; gratuit, sans clé).
// Utilisé par l'Admin (point GPS d'un établissement) et par le client et le guide (carte des lieux recommandés).
let leafletP = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletP) return leafletP;
  leafletP = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = new URL('./vendor/leaflet/leaflet.css', import.meta.url).href;   // v251 : copie dans le dépôt (avant : unpkg.com)
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = new URL('./vendor/leaflet/leaflet.js', import.meta.url).href;
    js.onload = () => resolve(window.L);
    js.onerror = () => { leafletP = null; reject(new Error('leaflet')); };
    document.head.appendChild(js);
  });
  return leafletP;
}
export const RIO = [-22.9068, -43.1729];   // centre par défaut
export const osmTiles = (L) => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
