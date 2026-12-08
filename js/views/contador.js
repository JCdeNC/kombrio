// v150 (script 086) : accès « Contador da LTDA » — le comptable de la société Kombrio, dans l'app Admin.
//   - #/contador/<CI-…> : page d'invitation (créer son accès avec l'e-mail invité).
//   - Comptable connecté : module « Contabilidade » en lecture seule (suivi + exports CSV pour l'escritório).
//   - Admin, onglet « Comptable LTDA » : inviter, couper / rétablir l'accès, journal de ses lectures et exports.
// Sécurité : tout passe par contador_dados() / contador_arquivo() dans la base, qui ne renvoient jamais de clé Pix,
// de jeton ni de solde, et notent chaque lecture au journal. Aucun bouton ici ne paie, ne valide ni n'envoie rien.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, notify, fmtTaxId, fmtDay, fmtMoment } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';
import { downloadText, openDataUrl } from './admin-inss.js';

const brl = (n) => cents(Number(n) || 0, 'BRL', getLang());
const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getFullYear()}-01-01`;

// Rubriques du module, dans l'ordre où l'escritório les utilise.
export const SECTIONS = [
  ['resumo', 'period'], ['repasses', 'period'], ['repasses_linhas', 'period'], ['inss', 'period'], ['irrf', 'period'],
  ['informe', 'year'], ['recebimentos', 'period'], ['comissoes', 'period'], ['ajustes', 'period'], ['nfse', 'period'],
  ['despesas', 'period'], ['guias', 'none'], ['estabelecimentos', 'none'], ['regras', 'none'], ['obrigacoes', 'period'],
  // v152 (script 087) : comptabilité de la LTDA en partidas dobradas.
  ['acc_balancete', 'period'], ['acc_dre', 'year'], ['acc_balanco', 'date'], ['acc_diario', 'period'], ['acc_razao', 'period'],
  ['acc_lancamentos', 'period'], ['acc_das', 'year'], ['acc_dividas', 'date'], ['acc_defis', 'year'], ['acc_plano', 'none'],
];

// Libellés des colonnes (pt = en-têtes du fichier, toujours en portugais ; fr = à l'écran en français).
const COL = {
  mes: ['Mês', 'Mois'], competencia: ['Competência', 'Compétence'], num: ['Nº', 'N°'], codigo: ['Código', 'Code'],
  comissoes_n: ['Comissões (qtd)', 'Commissions (nb)'], comissoes_recebidas_cents: ['Comissões recebidas', 'Commissions reçues'],
  parte_guias_cents: ['Parte dos guias', 'Part des guides'], receita_kombrio_cents: ['Receita Kombrio', 'Recette Kombrio'],
  ajustes_kombrio_cents: ['Ajustes Kombrio', 'Ajustements Kombrio'], pix_recebidos_n: ['Pix recebidos (qtd)', 'Pix reçus (nb)'],
  pix_recebidos_cents: ['Pix recebidos', 'Pix reçus'], repasses_n: ['Repasses (qtd)', 'Reversements (nb)'],
  beneficiarios_n: ['Beneficiários', 'Bénéficiaires'], repasses_bruto_cents: ['Repasses bruto', 'Reversements brut'],
  inss_retido_cents: ['INSS retido', 'INSS retenu'], irrf_pf_cents: ['IRRF PF', 'IRRF PF'], irrf_pj_cents: ['IRRF PJ', 'IRRF PJ'],
  repasses_liquido_cents: ['Repasses líquido', 'Reversements net'], inss_declarado_cents: ['INSS declarado', 'INSS déclaré'],
  inss_pago_cents: ['INSS pago', 'INSS payé'], darf_pago_cents: ['DARF pago', 'DARF payé'], despesas_cents: ['Despesas', 'Dépenses'],
  criado: ['Criado', 'Créé'], pago: ['Pago em', 'Payé le'], guia: ['Guia', 'Guide'], tipo_ator: ['Tipo', 'Type'],
  situacao_fiscal: ['Situação fiscal', 'Statut fiscal'], cpf: ['CPF', 'CPF'], cnpj: ['CNPJ', 'CNPJ'], bruto_cents: ['Bruto', 'Brut'],
  inss_cents: ['INSS', 'INSS'], liquido_cents: ['Líquido', 'Net'], expresso: ['Expresso', 'Express'], referencia: ['Referência (E2E)', 'Référence (E2E)'],
  recebimento_guia: ['Recebimento (guia)', 'Réception (guide)'], repasse: ['Repasse nº', 'Reversement n°'],
  estabelecimento: ['Estabelecimento (tomador)', 'Établissement (tomador)'], estabelecimento_cnpj: ['CNPJ do estabelecimento', 'CNPJ de l’établissement'],
  tipo: ['Tipo', 'Type'], inss_aliquota: ['Alíquota INSS', 'Taux INSS'], nf_numero: ['NF nº', 'NF n°'], nf_arquivo: ['NF anexada', 'NF jointe'],
  declarante: ['Declarante', 'Déclarant'], declarante_cnpj: ['CNPJ declarante', 'CNPJ déclarant'], quem_declara: ['Quem declara', 'Qui déclare'],
  guias_n: ['Guias', 'Guides'], base_cents: ['Base', 'Base'], situacao: ['Situação', 'Statut'], esocial_recibo: ['Recibo eSocial', 'Reçu eSocial'],
  esocial_em: ['eSocial em', 'eSocial le'], dctfweb_recibo: ['Recibo DCTFWeb', 'Reçu DCTFWeb'], dctfweb_em: ['DCTFWeb em', 'DCTFWeb le'],
  vencimento_dctfweb: ['Vencimento eSocial', 'Échéance eSocial'], vencimento_darf: ['Vencimento DARF', 'Échéance DARF'],
  darf_numero: ['DARF nº', 'DARF n°'], darf_total_cents: ['DARF total', 'DARF total'], darf_acrescimos_cents: ['Acréscimos', 'Majorations'],
  pago_em: ['Pago em', 'Payé le'], pago_como: ['Pago como', 'Payé par'], pago_ref: ['Ref. pagamento', 'Réf. paiement'],
  darf_arquivo: ['DARF anexado', 'DARF joint'], comprovante_arquivo: ['Comprovante anexado', 'Preuve jointe'], sha256: ['SHA-256', 'SHA-256'],
  beneficiario: ['Beneficiário', 'Bénéficiaire'], natureza: ['Natureza', 'Nature'], rendimento_bruto_cents: ['Rendimento bruto', 'Revenu brut'],
  irrf_cents: ['IRRF retido', 'IRRF retenu'], ano: ['Ano', 'Année'], bruto_pf_cents: ['Bruto PF (CPF)', 'Brut PF (CPF)'],
  bruto_pj_cents: ['Bruto PJ (CNPJ)', 'Brut PJ (CNPJ)'], enviado: ['Enviado', 'Envoyé'], confirmado: ['Confirmado', 'Confirmé'],
  valor_cents: ['Valor', 'Montant'], recebido_cents: ['Recebido', 'Reçu'], meio: ['Meio', 'Moyen'], dia: ['Dia', 'Jour'],
  recebido_em: ['Recebido em', 'Reçu le'], guia_codigo: ['Código do guia', 'Code du guide'], papel: ['Papel', 'Rôle'], pessoas: ['Pessoas', 'Personnes'],
  conta_cents: ['Conta', 'Addition'], comissao_cents: ['Comissão', 'Commission'], taxa: ['Taxa', 'Taux'], parte_guia_cents: ['Parte do guia', 'Part du guide'],
  parte_kombrio_cents: ['Parte Kombrio', 'Part Kombrio'], nome: ['Nome', 'Nom'], cadastur: ['Cadastur', 'Cadastur'],
  cadastur_validade: ['Validade Cadastur', 'Validité Cadastur'], email: ['E-mail', 'E-mail'], telefone: ['Telefone', 'Téléphone'],
  cidade: ['Cidade', 'Ville'], verificado_em: ['Verificado em', 'Vérifié le'], cadastro: ['Cadastro', 'Inscription'], teste: ['Teste', 'Test'],
  endereco: ['Endereço', 'Adresse'], bairro: ['Bairro', 'Quartier'], responsavel: ['Responsável', 'Responsable'],
  modelo_comissao: ['Modelo de comissão', 'Modèle de commission'], inss_quem_declara: ['INSS: quem declara', 'INSS : qui déclare'],
  procuracao_ecac: ['Procuração e-CAC', 'Procuration e-CAC'], validado: ['Validado', 'Validé'], numero: ['Número', 'Numéro'],
  arquivo: ['Arquivo', 'Fichier'], registrado: ['Registrado', 'Enregistré'], data: ['Data', 'Date'], categoria: ['Categoria', 'Catégorie'],
  nota: ['Nota', 'Note'], liquidado: ['Liquidado', 'Réglé'], diferenca_cents: ['Diferença', 'Écart'], motivo: ['Motivo', 'Motif'],
  aliquota: ['Alíquota', 'Taux'], teto_cents: ['Teto', 'Plafond'], faixas: ['Faixas', 'Tranches'], parametros: ['Parâmetros', 'Paramètres'],
  inicio: ['Início', 'Début'], fim: ['Fim', 'Fin'], fonte: ['Fonte legal', 'Source légale'], titulo: ['Obrigação', 'Obligation'],
  detalhe: ['Detalhe', 'Détail'], frequencia: ['Frequência', 'Fréquence'], regime: ['Regime', 'Régime'], feitas: ['Feitas no período', 'Faites sur la période'],
  // v152 : comptabilité
  conta: ['Conta', 'Compte'], conta_nome: ['Nome da conta', 'Nom du compte'], grupo: ['Grupo', 'Groupe'], natureza: ['Natureza', 'Nature'],
  analitica: ['Analítica', 'De détail'], codigo_escritorio: ['Código do escritório', 'Code de l’escritório'], ativa: ['Ativa', 'Active'],
  lancamento: ['Lançamento', 'Écriture'], historico: ['Histórico', 'Libellé'], documento: ['Documento', 'Pièce'], origem: ['Origem', 'Origine'],
  debito_cents: ['Débito', 'Débit'], credito_cents: ['Crédito', 'Crédit'], estorno_de: ['Estorno de', 'Annule l’écriture'], annule: ['Estornado', 'Annulée'],
  anexo: ['Anexo', 'Pièce jointe'], saldo_cents: ['Saldo', 'Solde'], saldo_anterior_cents: ['Saldo anterior', 'Solde initial'],
  debitos_cents: ['Débitos', 'Débits'], creditos_cents: ['Créditos', 'Crédits'], saldo_atual_cents: ['Saldo atual', 'Solde final'],
  linha: ['Linha', 'Ligne'], total_cents: ['Total', 'Total'], conta_debito: ['Conta débito', 'Compte débit'], conta_credito: ['Conta crédito', 'Compte crédit'],
  lote: ['Lote', 'Lot'], receita_cents: ['Receita do mês', 'Recette du mois'], meses_atividade: ['Meses de atividade', 'Mois d’activité'],
  rbt12_cents: ['RBT12', 'RBT12'], folha12_cents: ['Folha 12 meses', 'Masse salariale 12 mois'], fator_r: ['Fator R', 'Facteur R'],
  faixa: ['Faixa', 'Tranche'], aliquota_nominal: ['Alíquota nominal', 'Taux nominal'], deducao_cents: ['Parcela a deduzir', 'Abattement'],
  aliquota_efetiva: ['Alíquota efetiva', 'Taux effectif'], das_cents: ['DAS', 'DAS'], lancado_cents: ['Lançado', 'Comptabilisé'],
  vencimento: ['Vencimento', 'Échéance'], vencido_cents: ['Vencido', 'En retard'], item: ['Item', 'Élément'],
};
// Valeurs codées → mots (pt pour le fichier, fr à l'écran en français).
const VAL = {
  tipo_ator: { guide: ['Guia', 'Guide'], tc: ['Tour Company', 'Tour Company'], agency: ['Agência', 'Agence'] },
  papel: { guide: ['Guia', 'Guide'], tc: ['Tour Company', 'Tour Company'], agency: ['Agência', 'Agence'] },
  situacao_fiscal: { cpf: ['Pessoa física', 'Personne physique'], mei: ['MEI', 'MEI'], company: ['Empresa', 'Entreprise'], rep: ['Representante', 'Représentant'] },
  tipo: { cpf: ['CPF', 'CPF'], cnpj: ['CNPJ', 'CNPJ'], restaurant: ['Restaurante', 'Restaurant'], shop: ['Loja', 'Boutique'] },
  quem_declara: { kombrio: ['Kombrio (procuração)', 'Kombrio (procuration)'], accountant: ['Contador do estabelecimento', 'Comptable de l’établissement'] },
  inss_quem_declara: { kombrio: ['Kombrio (procuração)', 'Kombrio (procuration)'], accountant: ['Contador do estabelecimento', 'Comptable de l’établissement'] },
  situacao: { paid: ['Pago', 'Payé'], received: ['Recebido', 'Reçu'], payout_pending: ['Repasse em curso', 'Reversement en cours'], verified: ['Confirmado', 'Confirmé'],
    submitted: ['Enviado', 'Envoyé'], rejected: ['Recusado', 'Refusé'], validated: ['Ativo', 'Actif'], pending: ['Pendente', 'En attente'], refused: ['Recusado', 'Refusé'],
    active: ['Ativo', 'Actif'], paused: ['Pausado', 'En pause'], draft: ['A declarar', 'À déclarer'], esocial: ['eSocial enviado', 'eSocial envoyé'],
    dctfweb: ['DCTFWeb enviada', 'DCTFWeb envoyée'], darf: ['DARF emitido', 'DARF émis'], settled: ['Liquidado', 'Réglé'], refund_due: ['Reembolso devido', 'Remboursement dû'],
    extra_due: ['Complemento devido', 'Complément dû'] },
  recebimento_guia: { confirmed: ['Confirmado pelo guia', 'Confirmé par le guide'], disputed: ['Contestado', 'Contesté'] },
  grupo: { ativo: ['Ativo', 'Actif'], passivo: ['Passivo', 'Passif'], pl: ['Patrimônio líquido', 'Capitaux propres'], receita: ['Receita', 'Recette'], despesa: ['Despesa', 'Dépense'] },
  natureza: { D: ['Devedora', 'Débitrice'], C: ['Credora', 'Créditrice'] },
  origem: { payment: ['Pix recebido', 'Pix reçu'], visit: ['Comissão recebida', 'Commission reçue'], visit_rev: ['Receita (competência)', 'Recette (competência)'], expense_simple: ['Despesa lançada', 'Frais saisi'], payout: ['Repasse', 'Reversement'], adj: ['Ajuste', 'Correction'],
    adj_settle: ['Ajuste liquidado', 'Correction réglée'], expense: ['Despesa', 'Dépense'], reward: ['Prêmio', 'Prime'], reward_paid: ['Prêmio pago', 'Prime payée'],
    inss_paid: ['INSS recolhido', 'INSS versé'], das: ['DAS', 'DAS'], prolabore: ['Pró-labore', 'Pró-labore'], bank: ['Extrato bancário', 'Relevé bancaire'],
    manual: ['Manual', 'Manuelle'], capital: ['Capital', 'Capital'], year_close: ['Encerramento', 'Clôture annuelle'] },
};
const word = (k, v, lang) => (VAL[k] && VAL[k][v] ? VAL[k][v][lang === 'fr' ? 1 : 0] : v);
// Colonnes techniques : jamais affichées ni exportées (servent seulement à ouvrir un fichier).
const HIDDEN = new Set(['repasse_id', 'estabelecimento_id', 'id', 'titulo_fr', 'mes_iso', 'conta_fr', 'conta_nome_fr', 'linha_fr', 'item_fr', 'nivel', 'ano', 'regime']);
const colLabel = (k, lang) => (COL[k] ? COL[k][lang === 'fr' ? 1 : 0] : k);
// Ordre des colonnes par rubrique (la base renvoie les clés dans un ordre à elle).
const ORDER = {
  resumo: 'mes comissoes_n comissoes_recebidas_cents parte_guias_cents receita_kombrio_cents ajustes_kombrio_cents pix_recebidos_n pix_recebidos_cents repasses_n beneficiarios_n repasses_bruto_cents inss_retido_cents irrf_pf_cents irrf_pj_cents repasses_liquido_cents inss_declarado_cents inss_pago_cents darf_pago_cents despesas_cents',
  repasses: 'num criado pago guia codigo tipo_ator situacao_fiscal cpf cnpj bruto_cents inss_cents irrf_pf_cents irrf_pj_cents liquido_cents expresso referencia recebimento_guia',
  repasses_linhas: 'repasse pago guia codigo cpf cnpj estabelecimento estabelecimento_cnpj tipo bruto_cents inss_aliquota inss_cents liquido_cents nf_numero nf_arquivo',
  inss: 'num competencia estabelecimento declarante declarante_cnpj quem_declara guias_n base_cents inss_cents situacao esocial_recibo esocial_em dctfweb_recibo dctfweb_em vencimento_dctfweb vencimento_darf darf_numero darf_total_cents darf_acrescimos_cents pago_em pago_como pago_ref darf_arquivo comprovante_arquivo sha256',
  irrf: 'mes beneficiario codigo natureza cpf cnpj situacao_fiscal repasses_n rendimento_bruto_cents inss_cents irrf_cents',
  informe: 'ano beneficiario codigo cpf cnpj situacao_fiscal bruto_pf_cents bruto_pj_cents inss_cents irrf_cents meses',
  recebimentos: 'num enviado confirmado estabelecimento cnpj valor_cents recebido_cents meio situacao referencia',
  comissoes: 'num codigo dia recebido_em estabelecimento estabelecimento_cnpj guia guia_codigo tipo papel pessoas conta_cents comissao_cents taxa parte_guia_cents parte_kombrio_cents situacao repasse',
  guias: 'codigo nome tipo_ator tipo situacao_fiscal cpf cnpj cadastur cadastur_validade email telefone cidade situacao verificado_em cadastro teste',
  estabelecimentos: 'nome tipo cnpj endereco bairro cidade situacao responsavel email telefone modelo_comissao taxa inss_quem_declara procuracao_ecac cadastro validado',
  nfse: 'competencia estabelecimento cnpj numero valor_cents arquivo registrado',
  despesas: 'num data categoria valor_cents referencia nota',
  ajustes: 'num criado liquidado estabelecimento guia diferenca_cents parte_guia_cents parte_kombrio_cents motivo situacao repasse',
  regras: 'cidade tipo aliquota teto_cents faixas parametros inicio fim fonte nota',
  obrigacoes: 'codigo categoria titulo detalhe frequencia dia regime feitas',
  acc_plano: 'codigo conta grupo natureza analitica codigo_escritorio ativa',
  acc_diario: 'lancamento data historico documento origem conta conta_nome codigo_escritorio debito_cents credito_cents estorno_de annule anexo',
  acc_razao: 'conta conta_nome data lancamento historico documento debito_cents credito_cents saldo_cents',
  acc_balancete: 'codigo conta codigo_escritorio analitica saldo_anterior_cents debitos_cents creditos_cents saldo_atual_cents',
  acc_dre: 'linha meses total_cents',
  acc_balanco: 'codigo conta saldo_cents',
  acc_lancamentos: 'data conta_debito conta_credito valor_cents historico documento lote',
  acc_das: 'mes receita_cents meses_atividade rbt12_cents folha12_cents fator_r anexo faixa aliquota_nominal deducao_cents aliquota_efetiva das_cents lancado_cents vencimento',
  acc_dividas: 'conta conta_nome saldo_cents vencido_cents vencimento',
  acc_defis: 'item valor_cents',
};
// Rubriques comptables sans ligne « Total » (soldes, groupes et lignes de DRE ne s'additionnent pas).
const NOSUM = new Set(['acc_razao', 'acc_balancete', 'acc_dre', 'acc_balanco', 'acc_das', 'acc_defis', 'acc_plano', 'regras']);
// Libellé en français quand il existe (« conta_fr », « linha_fr »…) ; le fichier reste en portugais.
const frText = (r, k, lang) => (lang === 'fr' && typeof r[`${k}_fr`] === 'string' ? r[`${k}_fr`] : null);
let currentKind = '';

function columns(rows) {
  const want = (ORDER[currentKind] || '').split(' ').filter(Boolean);
  const keys = want.filter((k) => rows.some((r) => k in r));
  rows.forEach((r) => Object.keys(r).forEach((k) => { if (!HIDDEN.has(k) && k !== 'mes' + '_iso' && !keys.includes(k) && !(currentKind === 'nfse' && k === 'mes')) keys.push(k); }));
  // Informe : les 12 mois à la suite, en colonnes.
  const i = keys.indexOf('meses');
  if (i >= 0) keys.splice(i, 1, ...Array.from({ length: 12 }, (_, m) => `meses.${String(m + 1).padStart(2, '0')}`));
  return keys;
}
const valueOf = (r, k) => (k.startsWith('meses.') ? (r.meses || {})[k.slice(6)] ?? 0 : r[k]);
const isMoney = (k) => k.endsWith('_cents') || k.startsWith('meses.');
const isTax = (k) => k === 'cpf' || k === 'cnpj' || k.endsWith('_cnpj') || k === 'declarante_cnpj';
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

// Fichier pour l'escritório : séparateur « ; », UTF-8 avec BOM, montants « 1234,56 », dates jj/mm/aaaa (Excel en portugais).
export function toCsv(rows, kind = currentKind) {
  currentKind = kind;
  const keys = columns(rows);
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const cell = (r, k) => {
    const v = valueOf(r, k);
    if (v === null || v === undefined) return '';
    if (isMoney(k)) return (Number(v) / 100).toFixed(2).replace('.', ',');
    if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
    if (typeof v === 'number') return String(v).replace('.', ',');
    if (typeof v === 'object') return JSON.stringify(v);
    if (isTax(k)) return fmtTaxId(v);
    if (isDate(v)) return v.split('-').reverse().join('/');
    return word(k, v, 'pt');
  };
  const head = keys.map((k) => (k.startsWith('meses.') ? `${kind === 'informe' ? 'Bruto' : 'Mês'} ${k.slice(6)}` : colLabel(k, 'pt') + (isMoney(k) ? ' (R$)' : '')));
  return '﻿' + [head, ...rows.map((r) => keys.map((k) => cell(r, k)))].map((l) => l.map(q).join(';')).join('\r\n');
}

function cellHtml(r, k, lang) {
  const v = valueOf(r, k);
  if (v === null || v === undefined || v === '') return '<span class="hint">—</span>';
  if (isMoney(k)) return brl(v);
  if (typeof v === 'boolean') return v ? '✓' : '—';
  const fr = frText(r, k, lang); if (fr) return esc(fr);
  if (k === 'aliquota_nominal' || k === 'aliquota_efetiva' || k === 'fator_r') return `${Math.round(Number(v) * 1000000) / 10000} %`;
  if (k === 'taxa' || k === 'inss_aliquota' || k === 'aliquota') return `${Math.round(Number(v) * 10000) / 100} %`;
  if (k === 'feitas') return Array.isArray(v) && v.length ? v.map((x) => esc(fmtDay(x.vencimento, lang))).join(', ') : '<span class="hint">—</span>';
  if (typeof v === 'object') return `<span class="hint">${esc(JSON.stringify(v)).slice(0, 80)}</span>`;
  if (isTax(k)) return esc(fmtTaxId(v));
  if (isDate(v)) return esc(fmtDay(v, lang));
  if (k === 'sha256') return `<span class="hint">${esc(String(v).slice(0, 10))}…</span>`;
  return esc(String(word(k, v, lang)));
}

// Boutons « voir le fichier » (DARF, preuve, NF du guide, NFS-e) : seulement si un fichier existe.
function fileLinks(kind, r) {
  const a = (k, label, attrs) => `<a href="#" class="ct-file" data-k="${k}" ${attrs}>${label}</a>`;
  const out = [];
  if (kind === 'inss' && r.darf_arquivo) out.push(a('darf', 'DARF', `data-id="${esc(r.id)}"`));
  if (kind === 'inss' && r.comprovante_arquivo) out.push(a('proof', t('cl.proof'), `data-id="${esc(r.id)}"`));
  if (kind === 'repasses_linhas' && r.nf_arquivo) out.push(a('nf_guia', 'NF', `data-id="${esc(r.repasse_id)}" data-pa="${esc(r.estabelecimento_id)}"`));
  if (kind === 'nfse' && r.arquivo) out.push(a('nfse', 'NFS-e', `data-pa="${esc(r.estabelecimento_id)}" data-mo="${esc(r.mes)}"`));
  return out.join(' · ');
}

function table(kind, rows, lang) {
  currentKind = kind;
  if (!rows.length) return `<p class="hint">${t('cl.empty')}</p>`;
  const keys = columns(rows);
  const files = ['inss', 'repasses_linhas', 'nfse'].includes(kind);
  const shown = rows.slice(0, 300);
  const totals = keys.map((k) => (isMoney(k) || /_n$/.test(k) ? rows.reduce((s, r) => s + (Number(valueOf(r, k)) || 0), 0) : null));
  const sums = !NOSUM.has(kind) && totals.some((x) => x !== null);
  return `<div class="table-wrap"><table class="small ct-table"><thead><tr>${keys.map((k) => `<th>${esc(k.startsWith('meses.') ? k.slice(6) : colLabel(k, lang))}</th>`).join('')}${files ? `<th>${t('cl.files')}</th>` : ''}</tr></thead>
    <tbody>${shown.map((r) => `<tr${r.analitica === false || (kind === 'acc_dre' && r.nivel === 0) ? ' style="font-weight:600"' : ''}>${keys.map((k) => `<td${isMoney(k) ? ' class="num"' : ''}>${cellHtml(r, k, lang)}</td>`).join('')}${files ? `<td>${fileLinks(kind, r) || '<span class="hint">—</span>'}</td>` : ''}</tr>`).join('')}</tbody>
    ${sums ? `<tfoot><tr>${keys.map((k, i) => `<th${isMoney(k) ? ' class="num"' : ''}>${i === 0 ? t('cl.total', { n: rows.length }) : totals[i] === null ? '' : isMoney(k) ? brl(totals[i]) : totals[i]}</th>`).join('')}${files ? '<th></th>' : ''}</tr></tfoot>` : ''}
  </table></div>${rows.length > shown.length ? `<p class="hint">${t('cl.more', { n: shown.length, total: rows.length })}</p>` : ''}`;
}

// v152 : réutilisé par Admin › Comptabilité.
export const accTable = (kind, rows, lang) => table(kind, rows, lang);

/* ---------- Page d'invitation (sans compte) ---------- */
export async function contadorInviteView(token) {
  const inv = await store.contadorInviteInfo(token);
  const other = inv ? await store.currentAdmin() : null;   // ex. l'admin ouvre le lien dans son propre navigateur
  if (!inv) return { html: `<h1>${t('cl.title')}</h1><div class="notice bad">${t('cl.inv.bad')}</div><a class="btn ghost" href="#/">${t('auth.login')}</a>` };
  return {
    html: `<h1>${t('cl.title')}</h1>
      <div class="card"><h2>${t('cl.inv.hello', { name: inv.name })}</h2><p>${t('cl.inv.intro')}</p>
        <ul style="margin:8px 0 0;padding-left:18px"><li>${t('cl.inv.b1')}</li><li>${t('cl.inv.b2')}</li><li>${t('cl.inv.b3')}</li></ul></div>
      ${other ? `<div class="notice">${t('cl.inv.other', { email: other.email })}</div>` : ''}
      <form class="card" id="ct-inv">
        <div class="field"><label for="ci-e">${t('auth.email')}</label><input id="ci-e" type="email" value="${esc(inv.email)}" readonly></div>
        <div class="field"><label for="ci-p">${t('cl.inv.passlabel')}</label><input id="ci-p" name="password" type="password" required minlength="10" autocomplete="new-password">
          <p class="hint">${t('cl.inv.pass')}</p></div>
        <button class="btn block">${t('cl.inv.create')}</button>
      </form>`,
    mount(root, ctx) {
      root.querySelector('#ct-inv').onsubmit = async (e) => {
        e.preventDefault();
        const b = e.target.querySelector('button'); b.disabled = true;
        try {
          if (other) await store.signOut();   // sinon on retomberait dans la session déjà ouverte (admin)
          const ready = await store.signUpContador(inv.email, e.target.password.value, token);
          ctx.go('', tRaw(ready ? 'cl.inv.done' : 'auth.confirm'));
        } catch (err) { b.disabled = false; notify(tRaw(err.message === 'exists' ? 'cl.inv.exists' : err.message === 'invite' ? 'cl.inv.bad' : 'auth.err.signup')); }
      };
    },
  };
}

/* ---------- Module « Contabilidade » (comptable connecté) ---------- */
export async function contadorView([tab = 'resumo', from = '', to = ''], me, logout) {
  if (tab === 'revisoes') return (await import('./admin-optim.js')).contadorReviewsView(me, logout);   // v183
  const info = await store.contadorMe();
  if (!info) {
    return { html: `<h1>${t('cl.title')}</h1><div class="notice bad">${t('cl.off', { email: me.email })}</div><button class="btn ghost" id="logout">${t('common.logout')}</button>`, mount: logout };
  }
  const lang = getLang();
  const sec = SECTIONS.find(([k]) => k === tab) || SECTIONS[0];
  const [kind, mode] = sec;
  const year = /^\d{4}$/.test(from) ? from : String(new Date().getFullYear());
  const d1 = mode === 'year' ? `${year}-01-01` : mode === 'date' ? null : (/^\d{4}-\d{2}-\d{2}$/.test(from) ? from : yearStart());
  const d2 = mode === 'year' ? `${year}-12-31` : mode === 'date' ? (/^\d{4}-\d{2}-\d{2}$/.test(from) ? from : today()) : (/^\d{4}-\d{2}-\d{2}$/.test(to) ? to : today());
  const load = (exp) => (kind.startsWith('acc_') ? store.accReport(kind.slice(4), d1, d2, null, exp) : store.contadorDados(kind, d1, d2, exp));
  let rows = []; let err = false;
  try { rows = await load(false); } catch { err = true; }
  const co = info.company || {};
  const years = Array.from({ length: 4 }, (_, i) => String(new Date().getFullYear() - i));
  const period = mode === 'none' ? '' : mode === 'year'
    ? `<div class="field" style="margin:0"><label for="ct-y">${t('cl.year')}</label><select id="ct-y">${years.map((y) => `<option${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select></div>`
    : mode === 'date' ? `<div class="field" style="margin:0"><label for="ct-at">${t('ac.at')}</label><input type="date" id="ct-at" value="${d2}"></div>`
    : `<div class="field" style="margin:0"><label for="ct-from">${t('cl.from')}</label><input type="date" id="ct-from" value="${d1}"></div>
       <div class="field" style="margin:0"><label for="ct-to">${t('cl.to')}</label><input type="date" id="ct-to" value="${d2}"></div>`;
  return {
    html: `<div class="spread"><h1>${t('cl.title')}</h1>
        <span class="hint">${esc(info.name)}${info.firm ? ` · ${esc(info.firm)}` : ''}${info.access_until ? ` · ${t('cl.adm.untild', { at: fmtDay(info.access_until, lang) })}` : ''} <button class="btn ghost small" id="logout">${t('common.logout')}</button></span></div>
      <p class="hint">${co.name ? `<b>${esc(co.name)}</b>` : 'Kombrio'}${co.cnpj ? ` · CNPJ ${esc(fmtTaxId(co.cnpj))}` : ''}${co.regime ? ` · ${t(`cl.regime.${co.regime}`)}` : ''} · ${t('cl.readonly')}</p>
      <div class="card">
        <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
          <div class="field" style="margin:0;min-width:220px"><label for="ct-sec">${t('cl.section')}</label>
            <select id="ct-sec">${SECTIONS.map(([k]) => `<option value="${k}"${k === kind ? ' selected' : ''}>${esc(tRaw(`cl.s.${k}`))}</option>`).join('')}</select></div>
          ${period}
          <button type="button" class="btn secondary" id="ct-csv"${rows.length ? '' : ' disabled'}>${t('cl.csv')}</button>
        </div>
        <p class="hint" style="margin-top:10px">${t(`cl.h.${kind}`)}</p><p><a class="btn small" href="#/revisoes">${t('rv.title')}</a></p>
      </div>
      <div class="card">${err ? `<div class="notice bad">${t('err.generic')}</div>` : table(kind, rows, lang)}</div>
      <p class="hint">${t('cl.safety')}</p>`,
    mount(root, ctx) {
      if (logout) logout(root, ctx);
      const go = (k, a = '', b = '') => ctx.go([k, a, b].filter(Boolean).join('/'));
      const sel = root.querySelector('#ct-sec');
      sel.onchange = () => go(sel.value, mode === 'none' || SECTIONS.find(([k]) => k === sel.value)[1] !== mode ? '' : (mode === 'year' ? year : mode === 'date' ? d2 : d1), mode === 'period' ? d2 : '');
      const at = root.querySelector('#ct-at'); if (at) at.onchange = () => { if (at.value) go(kind, at.value); };
      const y = root.querySelector('#ct-y'); if (y) y.onchange = () => go(kind, y.value);
      const f = root.querySelector('#ct-from'); const tt = root.querySelector('#ct-to');
      if (f && tt) [f, tt].forEach((i) => { i.onchange = () => { if (f.value && tt.value && f.value <= tt.value) go(kind, f.value, tt.value); }; });
      root.querySelector('#ct-csv').onclick = async () => {
        try {
          const all = await load(true);   // export noté au journal
          downloadText(toCsv(all, kind), `kombrio-${kind}-${mode === 'year' ? year : mode === 'date' ? d2 : mode === 'none' ? today() : `${d1}_${d2}`}.csv`);
        } catch { notify(tRaw('err.generic')); }
      };
      root.querySelectorAll('.ct-file').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        const r = await store.contadorArquivo(a.dataset.k, a.dataset.id || null, a.dataset.pa || null, a.dataset.mo || null).catch(() => null);
        const src = typeof r === 'string' ? r : r && r.data;
        if (!src) { notify(tRaw('err.generic')); return; }
        openDataUrl(src);
      }; });
    },
  };
}

/* ---------- Admin : onglet « Comptable LTDA » ---------- */
let lastLink = '';
const linkBox = (link) => `<div class="notice ok" style="margin-top:10px">${t('cl.adm.sent')}<br><span style="word-break:break-all">${esc(link)}</span>
  <br><button type="button" class="btn small secondary" id="cl-copy" style="margin-top:6px">${t('acc.sp.copy')}</button>
  <br><span class="hint">${t('cl.adm.private')}</span></div>`;
export async function contadoresAdmin() {
  const d = await store.adminContadores();
  if (!d) return { html: `<div class="card"><h2>${t('admin.tab.ltda')}</h2><div class="notice">${t('cl.adm.noscript')}</div></div>` };
  const lang = getLang();
  const st = (s) => `<span class="badge ${s === 'active' ? 'ok' : s === 'invited' ? 'warn' : s === 'revoked' || s === 'ended' ? 'bad' : ''}">${t(`cl.st.${s}`)}</span>`;
  const day = (x) => (x ? fmtDay(String(x).slice(0, 10), lang) : '');
  const evt = (e) => tRaw(`cl.ev.${e}`) === `cl.ev.${e}` ? e : tRaw(`cl.ev.${e}`);
  return {
    html: `<div class="card"><h2>${t('admin.tab.ltda')}${tip('cl.adm.hint')}</h2>
        <form id="cl-inv" style="margin-top:10px"><div class="grid2">
          <div class="field"><label for="cl-n">${t('cl.adm.name')}</label><input id="cl-n" name="name" required maxlength="120"></div>
          <div class="field"><label for="cl-e">${t('auth.email')}</label><input id="cl-e" name="email" type="email" required maxlength="160"></div>
          <div class="field"><label for="cl-f">${t('acc.su.firm')}</label><input id="cl-f" name="firm" maxlength="120"></div>
          <div class="field"><label for="cl-c">${t('acc.su.crc')}</label><input id="cl-c" name="crc" maxlength="30" placeholder="RJ-123456/O-7"></div>
          <div class="field"><label for="cl-u">${t('cl.adm.untilf')}</label><input id="cl-u" name="until" type="date" min="${today()}"><p class="hint">${t('cl.adm.untilh')}</p></div>
          <div class="field"><label for="cl-l">${t('cl.adm.lang')}</label><select id="cl-l" name="lang"><option value="pt">Português</option><option value="fr">Français</option></select></div>
        </div><button class="btn">${t('cl.adm.invite')}</button></form>
        <div id="cl-link">${lastLink ? linkBox(lastLink) : ''}</div></div>
      <div class="card"><h2>${t('cl.adm.list')}</h2>
        <p class="hint">${t('cl.adm.change')}</p>
        ${d.list.length ? `<ul class="list">${d.list.map((c) => `<li class="spread"><span><b>${esc(c.name)}</b> ${st(c.status)}<br>
            <span class="hint">${esc(c.email)}${c.firm ? ` · ${esc(c.firm)}` : ''}${c.crc ? ` · CRC ${esc(c.crc)}` : ''}
            ${c.activated_at ? `<br>${t('cl.adm.since', { at: day(c.activated_at) })}` : ''}${c.access_until ? ` · ${t('cl.adm.untild', { at: day(c.access_until) })}` : ''}${c.revoked_at && c.status === 'revoked' ? ` · ${t('cl.adm.revoked', { at: day(c.revoked_at) })}` : ''}
            ${c.last_seen_at ? ` · ${t('cl.adm.seen', { at: fmtMoment(c.last_seen_at, lang) })}` : ''}${c.status === 'invited' ? ` · ${t('cl.adm.until', { at: fmtDay(String(c.invite_expires).slice(0, 10), lang) })}` : ''}</span></span>
          <span class="row" style="gap:6px">
            ${['active', 'ended'].includes(c.status) ? `<input type="date" class="cl-until" data-id="${esc(c.id)}" min="${today()}" value="${esc(c.access_until || '')}" aria-label="${esc(tRaw('cl.adm.untilf'))}" style="max-width:150px">` : ''}
            ${['active', 'ended', 'invited', 'expired'].includes(c.status) ? `<button class="btn small ghost" data-cl-set="revoked" data-id="${esc(c.id)}">${t('cl.adm.revoke')}</button>` : ''}
            ${c.status === 'revoked' && c.activated_at ? `<button class="btn small secondary" data-cl-set="active" data-id="${esc(c.id)}">${t('cl.adm.restore')}</button>` : ''}
            ${['invited', 'expired'].includes(c.status) || (c.status === 'revoked' && !c.activated_at) ? `<button class="btn small secondary" data-cl-again="${esc(c.email)}" data-name="${esc(c.name)}" data-firm="${esc(c.firm)}" data-crc="${esc(c.crc)}" data-lang="${esc(c.lang)}">${t('cl.adm.again')}</button>` : ''}
          </span></li>`).join('')}</ul>` : `<p class="hint">${t('cl.adm.none')}</p>`}</div>
      <div class="card"><h2>${t('cl.adm.log')}</h2>
        ${d.log.length ? `<div class="table-wrap"><table class="small"><tr><th>${t('cl.adm.when')}</th><th>${t('cl.adm.who')}</th><th>${t('cl.adm.what')}</th></tr>
          ${d.log.slice(0, 100).map((l) => `<tr><td>${esc(fmtMoment(l.at, lang))}</td><td>${esc(l.who || '—')}</td><td>${esc(evt(l.event))}${l.data && l.data.kind ? ` · ${esc(tRaw(`cl.s.${l.data.kind}`))}` : ''}${l.data && l.data.from ? ` <span class="hint">${esc(l.data.from)} → ${esc(l.data.to)}</span>` : ''}</td></tr>`).join('')}</table></div>`
          : `<p class="hint">${t('cl.adm.nolog')}</p>`}</div>`,
    mount(root, ctx) {
      // v150 : après l'invitation, la liste se met à jour et le lien reste affiché (pour cette visite de l'onglet).
      const show = (r) => {
        if (!r || !r.ok) { notify(tRaw(`cl.adm.err.${(r && r.reason) || 'x'}`)); return; }
        lastLink = r.link; ctx.refresh();
      };
      const copy = root.querySelector('#cl-copy');
      if (copy) copy.onclick = () => navigator.clipboard && navigator.clipboard.writeText(lastLink).then(() => notify(tRaw('cl.adm.copied')));
      root.querySelector('#cl-inv').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try { show(await store.adminContadorInvite({ name: f.name.trim(), email: f.email.trim(), firm: f.firm.trim(), crc: f.crc.trim(), lang: f.lang, until: f.until })); }
        catch { notify(tRaw('err.generic')); }
      };
      root.querySelectorAll('[data-cl-again]').forEach((b) => { b.onclick = async () => {
        try { show(await store.adminContadorInvite({ name: b.dataset.name, email: b.dataset.clAgain, firm: b.dataset.firm, crc: b.dataset.crc, lang: b.dataset.lang })); }
        catch { notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('.cl-until').forEach((i) => { i.onchange = async () => {
        try { const r = await store.adminContadorUntil(i.dataset.id, i.value); if (r && r.ok) ctx.refresh(tRaw('cl.adm.untilok')); else notify(tRaw(`cl.adm.err.${(r && r.reason) || 'x'}`)); }
        catch { notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-cl-set]').forEach((b) => { b.onclick = async () => {
        if (b.dataset.clSet === 'revoked' && !window.confirm(tRaw('cl.adm.revokeq'))) return;
        try { const r = await store.adminContadorSet(b.dataset.id, b.dataset.clSet); if (r && r.ok) ctx.refresh(); else notify(tRaw('err.generic')); }
        catch { notify(tRaw('err.generic')); }
      }; });
    },
  };
}
