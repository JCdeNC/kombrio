// v251 : supabase-js 2.45.4 copié dans le dépôt (avant : chargé depuis cdn.jsdelivr.net à chaque ouverture).
// Le fichier .umd.js est la version officielle « dist/umd » du même paquet ; il pose window.supabase.
import './supabase-js-2.45.4.umd.js';
export const createClient = (...args) => self.supabase.createClient(...args);
