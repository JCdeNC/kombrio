// v254 : sur téléphone, un tableau trop large pour l'écran se lit en fiches (le titre de la colonne au-dessus de chaque
// valeur) au lieu d'être coupé à droite. Sur ordinateur, à l'impression et dans les PDF : le vrai tableau.
const PHONE = '(max-width: 640px)';
function fit(table) {
  if (table.classList.contains('evo-t') || table.classList.contains('stack')) return;   // Évolution : colonnes à comparer, 1re colonne fixe
  const wrap = table.closest('.table-wrap') || table.parentElement;
  if (!wrap || !wrap.clientWidth || table.scrollWidth <= wrap.clientWidth + 2) return;
  const rows = Array.from(table.rows);
  if (!rows.length) return;
  const head = Array.from(rows[0].cells);
  if (head.length < 3 || !head.every((c) => c.tagName === 'TH')) return;
  const names = head.map((c) => c.textContent.trim());
  rows[0].classList.add('stack-h');
  rows.slice(1).forEach((r) => {
    if (r.cells.length !== names.length) return;
    const total = /^total/i.test(r.cells[0].textContent.trim());   // ligne « Total » : pas de titre au-dessus du mot
    Array.from(r.cells).forEach((c, i) => { if (names[i] && !(total && i === 0)) c.setAttribute('data-l', names[i]); });
  });
  table.classList.add('stack');
}
export function fitTables(root) {
  if (!root || !window.matchMedia(PHONE).matches) return;
  root.querySelectorAll('table').forEach(fit);
}
// Un tableau rangé dans un volet fermé n'a pas de largeur : on le regarde à l'ouverture.
document.addEventListener('toggle', (e) => { if (e.target && e.target.open) fitTables(e.target); }, true);
