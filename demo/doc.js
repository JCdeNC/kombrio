// v173 : petites feuilles en portugais (défaut) ou français (?lang=fr). Aucune donnée, aucune connexion.
(function () {
  'use strict';
  // v175 : origine (?o=CODE) gardée 60 jours pour l'inscription, comme js/origin.js.
  var o = (/[?&]o=([A-Za-z0-9-]{4,24})/.exec(location.search) || [])[1];
  try { if (o && !/^L-(SITE|DEMO|FAQ)$/i.test(o)) localStorage.setItem('kombrio-origin', JSON.stringify({ c: o.toUpperCase(), t: Date.now() })); } catch (e) { /* rien */ }
  var fr = /[?&]lang=fr/.test(location.search);
  document.documentElement.lang = fr ? 'fr' : 'pt-BR';
  Array.prototype.forEach.call(document.querySelectorAll('[data-l]'), function (e) { e.style.display = e.getAttribute('data-l') === (fr ? 'fr' : 'pt') ? '' : 'none'; });
  var l = document.getElementById('d-lang');
  if (l) { l.textContent = fr ? 'Português' : 'Français'; l.href = (fr ? '?lang=pt' : '?lang=fr') + (o ? '&o=' + o : ''); }
  var p = document.getElementById('d-print');
  if (p) p.onclick = function () { window.print(); };
})();
