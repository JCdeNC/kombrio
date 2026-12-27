// Les alertes automatiques sont écrites par la base en une seule langue (français, une en portugais).
// Ici, l'Admin les relit et les montre dans sa langue. Une phrase inconnue, ou écrite par une personne, reste telle quelle.
import { t } from './i18n.js';
import { esc, cents as brl } from './util.js';

const RULES = [
  [/^Minha empresa · (.+) a créé l'entreprise « (.+) »\.$/s, 'co.new', ['a', 'g']],
  [/^Minha empresa · « (.+) » passe en Pix unique\.$/s, 'co.pay1', ['g']],
  [/^Minha empresa · « (.+) » passe en paiement par loja\.$/s, 'co.payn', ['g']],
  [/^Minha empresa · (.+) a refusé l'invitation de « (.+) »\.$/s, 'co.refused', ['a', 'g']],
  [/^Minha empresa · (.+) a rejoint « (.+) » comme loja propre\.$/s, 'co.joined.own', ['a', 'g']],
  [/^Minha empresa · (.+) a rejoint « (.+) » comme franchise\.$/s, 'co.joined.fr', ['a', 'g']],
  [/^Minha empresa · Nouvelle loja à valider : (.+), ajoutée par (.+) dans « (.+) » \(onglet Partenaires\)\.$/s, 'co.shop', ['a', 'b', 'g']],
  [/^Minha empresa · (.+) a été retirée de « (.+) » par (.+)\.$/s, 'co.removed', ['a', 'g', 'b']],
  [/^Minha empresa · (.+) a quitté « (.+) »\.$/s, 'co.left', ['a', 'g']],
  [/^Minha empresa · Responsável de « (.+) » : (.+) → (.+)\.$/s, 'co.owner', ['g', 'a', 'b']],
  [/^Nouvelle inscription partenaire à valider : (.+) \(onglet Partenaires\)\.$/s, 'signup', ['a']],
  [/^Badge du guide (.+) scanné chez (.+) puis chez (.+) à moins de (\d+) min d'écart \(refusé automatiquement\)\.$/s, 'badge2', ['u', 'a', 'b', 'n']],
  [/^Guide (.+) enregistré chez (.+) puis chez (.+) à moins de (\d+) min d'écart \(refusé automatiquement\)\.$/s, 'guide2', ['u', 'a', 'b', 'n']],
  [/^Chez (.+), la personne qui présentait le crachá\/code du guide (.+) ne ressemblait pas à sa photo \(passage refusé\)\.$/s, 'photo', ['a', 'u']],
  [/^Virement n° (\d+) : Inter indique un titulaire différent du guide \((.*), (.*)\)\. Vérifier tout de suite .*$/s, 'holder', ['n', 'a', 'd']],
  [/^Équipe : (.+) a enregistré des ventes chez (.+) puis chez (.+) en moins de 30 min \(même téléphone\)\.$/s, 'staff2', ['u', 'a', 'b']],
  [/^Commission baissée de (-?\d+) % : nº (\d+), calculée R\$ ([\d.,]+), déclarée R\$ ([\d.,]+)\. Motif : (.*)$/s, 'lower', ['p', 'n', 'a', 'b', 'why']],
  [/^(\d+)e passage aujourd'hui du même client \((.+), guide (.+)\) chez (.+) : à vérifier \(enregistré automatiquement\)\.$/s, 'again', ['n', 'c', 'u', 'a']],
  [/^Repasse nº (\d+) \((\d+) centavos\): não recebi(?: — (.*))?$/s, 'po.none', ['n', 'cents', 'why']],
  [/^Repasse nº (\d+) \((\d+) centavos\): valor incorreto(?: — (.*))?$/s, 'po.wrong', ['n', 'cents', 'why']],
];

export function alertRule(message) {
  for (const [rx, key, names] of RULES) {
    const m = rx.exec(message || '');
    if (m) return { key, vars: names.reduce((o, n, i) => Object.assign(o, { [n]: m[i + 1] || '' }), {}) };
  }
  return null;
}

// Texte prêt à afficher (déjà protégé).
export function alertHtml(message, lang) {
  const r = alertRule(message);
  if (!r) return esc(message);
  const { cents, why, ...vars } = r.vars;
  if (cents) vars.v = brl(Number(cents), 'BRL', lang);
  return t(`al.m.${r.key}`, vars) + (why && why !== '-' ? ` ${t('al.m.why', { why })}` : '');
}
