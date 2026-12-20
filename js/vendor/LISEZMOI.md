# Bibliothèques copiées dans le dépôt (v251, 20/12/2026)

Avant la v251, ces fichiers venaient de sites extérieurs à chaque ouverture (point orange 5 de l'audit du 19/12) :
si l'un de ces sites était piraté, le code piraté tournait dans l'app, Admin compris. Ils sont maintenant servis
par app.kombrio.com.br, versions figées. Pour changer de version : télécharger la nouvelle, remplacer le fichier,
changer le nom (numéro de version) là où il est utilisé, tester.

| Fichier | Bibliothèque | Source d'origine | Utilisé par |
| --- | --- | --- | --- |
| supabase-js-2.45.4.umd.js (+ supabase.js) | supabase-js 2.45.4 | cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js | js/store.js (toutes les apps) |
| qrcode-generator-1.4.4.min.js | qrcode-generator 1.4.4 | cdnjs.cloudflare.com | pages index.html des apps |
| jsqr-1.4.0.js | jsQR 1.4.0 | cdn.jsdelivr.net/npm/jsqr@1.4.0 | scanner de QR (établissement) |
| leaflet/ | Leaflet 1.9.4 (+ images) | unpkg.com/leaflet@1.9.4 | js/map.js (cartes) |
| xlsx-0.20.3.full.min.js | SheetJS 0.20.3 | cdn.sheetjs.com | import de relevé, relevés Excel |
| tesseract-5.1.1.min.js + .worker.min.js | Tesseract.js 5.1.1 | cdn.jsdelivr.net/npm/tesseract.js@5.1.1 | lecture du comprovante (js/receipt.js) |

Exception assumée : le moteur de Tesseract (fichier .wasm, environ 3 Mo) et le dictionnaire portugais (environ 15 Mo)
viennent encore de jsdelivr. Ils ne tournent que dans un « worker », à part de la page : ils n'ont accès ni à la session
ni à l'écran, et ne reçoivent que l'image du reçu.

La police Inter est dans /fonts/ (inter.css).
