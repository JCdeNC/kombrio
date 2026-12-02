// v173 : petites feuilles en portugais (défaut) ou français (?lang=fr). Aucune donnée, aucune connexion.
(function () {
  'use strict';
  var fr = /[?&]lang=fr/.test(location.search);
  document.documentElement.lang = fr ? 'fr' : 'pt-BR';
  Array.prototype.forEach.call(document.querySelectorAll('[data-l]'), function (e) { e.style.display = e.getAttribute('data-l') === (fr ? 'fr' : 'pt') ? '' : 'none'; });
  var l = document.getElementById('d-lang');
  if (l) { l.textContent = fr ? 'Português' : 'Français'; l.href = fr ? '?lang=pt' : '?lang=fr'; }
  var p = document.getElementById('d-print');
  if (p) p.onclick = function () { window.print(); };
})();
