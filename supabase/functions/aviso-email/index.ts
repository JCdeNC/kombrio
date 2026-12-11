// Fonction Supabase « aviso-email » (v205 : textes à jour — plus de confirmation de réception, QR Pix Kombrio, Asaas ; v56 ; langue du destinataire v173 ; bienvenue partenaire v91 ; rappel des passages v59 ; bilan hebdomadaire admin + n° Brevo v66) : envoie les e-mails du cycle notés dans la boîte d'envoi (table mail_outbox).
// Appelée par la base (script 031) avec le numéro interne de l'e-mail, juste après sa mise en file.
// Sûre même si quelqu'un l'appelle à la main : elle n'envoie qu'un e-mail existant, encore « queued », une seule fois.
// Secret déjà en place : BREVO_API_KEY.

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${URL_}${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const brl = (c: unknown) => (Number(c ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const monthLabel = (m: string, fr = false) => { const [y, mo] = String(m).split('-').map(Number); return fr ? `${MOIS[(mo || 1) - 1]} ${y}` : `${MONTHS[(mo || 1) - 1]} de ${y}`; };

const box = (title: string, body: string, link: string, label: string) => `<div style="font-family:Arial,Helvetica,sans-serif;color:#102C38;max-width:520px">
  <h2 style="margin:0 0 12px">${title}</h2>${body}
  <p style="margin:20px 0"><a href="${link}" style="display:inline-block;padding:12px 20px;background:#007F65;color:#fff;border-radius:10px;text-decoration:none;font-weight:bold">${label}</a></p>
  <p style="margin:0;color:#5B6F78;font-size:12px">Kombrio · e-mail automático, não responda. Dúvidas: contato@kombrio.com.br</p></div>`;
const row = (a: string, b: string, strong = false) =>
  `<tr><td style="padding:4px 12px 4px 0;color:#5B6F78">${a}</td><td style="padding:4px 0;text-align:right">${strong ? `<b>${b}</b>` : b}</td></tr>`;

// v173 : pied de page et textes dans la langue du destinataire (portugais si elle manque).
const FOOT_PT = 'Kombrio · e-mail automático, não responda. Dúvidas: contato@kombrio.com.br';
const FOOTS: Record<string, string> = {
  fr: 'Kombrio · e-mail automatique, ne pas répondre. Questions : contato@kombrio.com.br',
  en: 'Kombrio · automatic e-mail, do not reply. Questions: contato@kombrio.com.br',
  es: 'Kombrio · e-mail automático, no responda. Dudas: contato@kombrio.com.br',
  de: 'Kombrio · automatische E-Mail, bitte nicht antworten. Fragen: contato@kombrio.com.br',
};
const foot = (html: string, lang: unknown) => html.replace(FOOT_PT, FOOTS[String(lang)] || FOOT_PT);
const pickL = <T,>(d: Record<string, T>, lang: unknown): T => d[String(lang)] || d.pt;
const PAYOUT: Record<string, Record<string, string>> = {
  pt: { s: 'repasse nº {n} enviado:', h: 'Olá {name}, seu repasse foi enviado', r1: 'Repasse', r2: 'Valor bruto (sua parte)', r3: 'INSS retido (em nome dos parceiros)', r4: 'Valor líquido por Pix', r5: 'Referência', t: 'O detalhe do repasse e o comprovante estão no aplicativo. Se não recebeu o Pix, avise pelo próprio repasse.', rpa: 'O detalhe inclui o recibo (RPA) de cada parceiro, para imprimir.', b: 'Ver o detalhe' },
  fr: { s: 'virement nº {n} envoyé :', h: 'Bonjour {name}, votre virement est parti', r1: 'Virement', r2: 'Montant brut (votre part)', r3: 'INSS retenu (au nom des établissements)', r4: 'Montant net par Pix', r5: 'Référence', t: 'Le détail du virement et le reçu sont dans l’application. Si vous n’avez pas reçu le Pix, signalez-le depuis le virement.', rpa: 'Le détail contient le reçu (RPA) de chaque établissement, à imprimer.', b: 'Voir le détail' },
  en: { s: 'payout no. {n} sent:', h: 'Hello {name}, your payout has been sent', r1: 'Payout', r2: 'Gross amount (your share)', r3: 'INSS withheld (on behalf of the venues)', r4: 'Net amount by Pix', r5: 'Reference', t: 'The payout details and the receipt are in the app. If you did not receive the Pix, report it from the payout.', rpa: 'The details include the receipt (RPA) of each venue, ready to print.', b: 'See the details' },
  es: { s: 'pago nº {n} enviado:', h: 'Hola {name}, su pago fue enviado', r1: 'Pago', r2: 'Importe bruto (su parte)', r3: 'INSS retenido (en nombre de los establecimientos)', r4: 'Importe neto por Pix', r5: 'Referencia', t: 'El detalle del pago y el comprobante están en la aplicación. Si no recibió el Pix, avise desde el propio pago.', rpa: 'El detalle incluye el recibo (RPA) de cada establecimiento, para imprimir.', b: 'Ver el detalle' },
  de: { s: 'Auszahlung Nr. {n} gesendet:', h: 'Hallo {name}, Ihre Auszahlung ist unterwegs', r1: 'Auszahlung', r2: 'Bruttobetrag (Ihr Anteil)', r3: 'Einbehaltener INSS (im Namen der Lokale)', r4: 'Nettobetrag per Pix', r5: 'Referenz', t: 'Details der Auszahlung und Beleg finden Sie in der App. Wenn Sie den Pix nicht erhalten haben, melden Sie es direkt bei der Auszahlung.', rpa: 'Die Details enthalten den Beleg (RPA) jedes Lokals zum Ausdrucken.', b: 'Details ansehen' },
};
const PARTNER_KINDS = ['payment_verified', 'payment_rejected', 'month_closed', 'visits_pending'];
// Langue du destinataire : la file ne la donne pas pour ces e-mails ; on la lit, sans jamais bloquer l'envoi.
async function langOf(kind: string, email: string, p: Record<string, unknown>): Promise<string> {
  try {
    if (p.lang) return String(p.lang);
    const e = encodeURIComponent(String(email || ''));
    const path = kind === 'payout_paid' ? `/rest/v1/guides?email=eq.${e}&select=lang&limit=1`
      : PARTNER_KINDS.includes(kind) ? `/rest/v1/partners?manager_email=eq.${e}&select=lang${p.partner ? `&name=eq.${encodeURIComponent(String(p.partner))}` : ''}&limit=1` : '';
    if (!path) return 'pt';
    const r = await admin(path);
    return r.ok ? String((await r.json())?.[0]?.lang || 'pt') : 'pt';
  } catch { return 'pt'; }
}

function build(kind: string, p: Record<string, unknown>): { subject: string; html: string } | null {
  if (kind === 'payout_paid') {
    // v173 : dans la langue du guide (5 langues).
    const inss = Number(p.inss_cents ?? 0) > 0;
    const X = pickL(PAYOUT, p.lang);
    return {
      subject: `Kombrio · ${X.s.replace('{n}', String(p.num ?? ''))} ${brl(p.net_cents)}`,
      html: foot(box(X.h.replace('{name}', esc(p.name)),
        `<table style="border-collapse:collapse;width:100%">${row(X.r1, `nº ${esc(p.num)}`)}${row(X.r2, brl(p.gross_cents))}
          ${inss ? row(X.r3, `− ${brl(p.inss_cents)}`) : ''}${row(X.r4, brl(p.net_cents), true)}
          ${p.reference ? row(X.r5, esc(p.reference)) : ''}</table>
         <p style="margin:16px 0 0">${X.t}${inss ? ` ${X.rpa}` : ''}</p>`,
        `https://app.kombrio.com.br/guide/#/repasse/${p.payout_id}`, X.b), p.lang),
    };
  }
  if (kind === 'payment_verified') {
    const fr = p.lang === 'fr';
    return {
      subject: fr ? `Kombrio · Pix nº ${p.num} confirmé` : `Kombrio · Pix nº ${p.num} confirmado`,
      html: foot(box(fr ? `Pix reçu, merci${p.manager ? `, ${esc(p.manager)}` : ''} !` : `Pix recebido, obrigado${p.manager ? `, ${esc(p.manager)}` : ''}!`,
        fr ? `<p>Nous confirmons la réception de votre Pix de <b>${brl(p.amount_cents)}</b> (paiement nº ${esc(p.num)}, ${esc(p.partner)}).
         Kombrio reverse maintenant la part de chaque guide, en votre nom.</p>`
          : `<p>Confirmamos o recebimento do seu Pix de <b>${brl(p.amount_cents)}</b> (pagamento nº ${esc(p.num)}, ${esc(p.partner)}).
         A Kombrio repassa agora a parte de cada guia, em seu nome.</p>`,
        'https://app.kombrio.com.br/partner/', fr ? 'Ouvrir mon espace' : 'Abrir meu espaço'), fr ? 'fr' : 'pt'),
    };
  }
  if (kind === 'payment_rejected') {
    const fr = p.lang === 'fr';
    return {
      subject: fr ? `Kombrio · Pix nº ${p.num} non confirmé` : `Kombrio · Pix nº ${p.num} não confirmado`,
      html: foot(box(fr ? 'Nous n’avons pas pu confirmer votre Pix' : 'Não conseguimos confirmar seu Pix',
        `<p>${fr ? `Le paiement nº ${esc(p.num)} de <b>${brl(p.amount_cents)}</b> (${esc(p.partner)}) n’a pas été confirmé.`
          : `O pagamento nº ${esc(p.num)} de <b>${brl(p.amount_cents)}</b> (${esc(p.partner)}) não foi confirmado.`}</p>
         ${p.note ? `<blockquote style="margin:0;padding:12px 16px;background:#F4F7F8;border-left:4px solid #F6B73C">${esc(p.note)}</blockquote>` : ''}
         <p>${fr ? 'Les visites sont revenues dans « à payer ». Payez-les de nouveau avec le QR Pix Kombrio de votre espace : la confirmation est automatique.'
          : 'As visitas voltaram para « a pagar ». Pague de novo pelo QR Pix da Kombrio no seu espaço: a confirmação é automática.'}</p>`,
        'https://app.kombrio.com.br/partner/', fr ? 'Ouvrir mon espace' : 'Abrir meu espaço'), fr ? 'fr' : 'pt'),
    };
  }
  if (kind === 'month_closed') {
    const due = Number(p.to_pay_cents ?? 0);
    const fr = p.lang === 'fr';
    const mes = monthLabel(String(p.month), fr);
    return {
      subject: fr ? `Kombrio · relevé de ${mes} (${p.doc_code})` : `Kombrio · demonstrativo de ${mes} (${p.doc_code})`,
      html: foot(box(fr ? `Votre relevé de ${mes} est prêt` : `Seu demonstrativo de ${mes} está pronto`,
        `<table style="border-collapse:collapse;width:100%">${row('Document' + (fr ? '' : 'o'), `${esc(p.doc_code)} · ${fr ? 'version' : 'versão'} ${esc(p.version)}`)}
          ${row(fr ? 'Commissions du mois' : 'Comissões do mês', brl(p.commission_cents))}${due > 0 ? row(fr ? 'À payer' : 'A pagar', brl(due), true) : ''}</table>
         <p style="margin:16px 0 0">${fr ? 'Ouvrez « Mon mois » dans votre espace pour télécharger le relevé (PDF ou Excel). Votre comptable le voit avec le lien du relevé.'
          : 'Abra « Meu mês » no seu espaço para baixar o demonstrativo (PDF ou Excel). Seu contador o vê pelo link do relatório.'}</p>`,
        'https://app.kombrio.com.br/partner/', fr ? 'Ouvrir mon espace' : 'Abrir meu espaço'), fr ? 'fr' : 'pt'),
    };
  }
  if (kind === 'visits_pending') {
    const n = Number(p.count ?? 0);
    const fr = p.lang === 'fr';
    return {
      subject: fr ? `Kombrio · ${n} visite(s) sans montant d’addition` : `Kombrio · ${n} visita(s) sem valor de conta`,
      html: foot(box(fr ? `Bonjour ${esc(p.manager || p.partner)}, il manque des montants` : `Olá ${esc(p.manager || p.partner)}, faltam valores de conta`,
        fr ? `<p style="margin:0">${n} groupe(s) Kombrio sont passés chez ${esc(p.partner)} et sont encore « En attente », sans le montant de l’addition.</p>
         <p style="margin:12px 0 0">Saisissez le montant (ou « N’a pas consommé ») dans « En attente maintenant », dans votre espace : une minute suffit.</p>`
          : `<p style="margin:0">${n} grupo(s) Kombrio passaram no ${esc(p.partner)} e ainda estão « Pendentes », sem o valor da conta.</p>
         <p style="margin:12px 0 0">Lance o valor (ou « Não consumiu ») em « Pendentes agora », no seu espaço: leva um minuto.</p>`,
        'https://app.kombrio.com.br/partner/', fr ? 'Saisir les montants' : 'Lançar os valores'), fr ? 'fr' : 'pt'),
    };
  }
  if (kind === 'j1_reminder') {
    // v73 : rappel du matin (jours ouvrés) — virements J+1 du guide présent à faire.
    const rows = Array.isArray(p.rows) ? (p.rows as Record<string, unknown>[]) : [];
    const brl = (c: unknown) => `R$ ${(Number(c ?? 0) / 100).toFixed(2).replace('.', ',')}`;
    const lines = rows.map((r) => `<tr><td style="padding:6px 10px 6px 0">${esc(r.guide)}</td><td style="padding:6px 10px 6px 0;text-align:right"><b>${brl(r.cents)}</b></td>
      <td style="padding:6px 0;color:${r.late ? '#D64545' : '#5B6F78'}">${r.late ? 'aujourd’hui au plus tard' : `avant le ${esc(r.due)}`}</td></tr>`).join('');
    const late = rows.filter((r) => r.late).length;
    return {
      subject: `Kombrio · ${rows.length} virement(s) J+1 à faire${late ? ` (dont ${late} aujourd’hui)` : ''}`,
      html: box(`Virements J+1 du ${esc(p.date)}`,
        `<p>Le partenaire a payé : ces guides étaient présents avec leurs clients et doivent être payés au plus tard le jour ouvré suivant.</p>
         <table style="border-collapse:collapse;width:100%;font-size:14px">${lines}</table>
         <p style="margin:16px 0 0;color:#5B6F78;font-size:13px">Admin › Virements › « Virements J+1 » : Préparer le virement J+1, puis Envoyer par Pix Asaas.</p>`,
        'https://app.kombrio.com.br/admin/', 'Ouvrir l’admin'),
    };
  }
  if (kind === 'partner_welcome') {
    // v91 : bienvenue au partenaire validé, dans la langue de son inscription (portugais par défaut).
    const W: Record<string, { s: string; h: string; b: string; l: string; f: string; n: string[] }> = {
      pt: { s: 'Bem-vindo à Kombrio', h: 'Bem-vindo à Kombrio{m}!', b: 'O cadastro de <b>{p}</b> foi validado: o seu espaço de parceiro está ativo. Os guias já podem trazer clientes e você registra cada visita escaneando o QR do cliente.', l: 'Abrir meu espaço', f: 'Kombrio · e-mail automático, não responda. Dúvidas: contato@kombrio.com.br', n: ['Próximos passos', 'Defina a sua comissão em Ajustes › Comissão. Guia presente: o guia recebe 100 % e você paga 10 % de taxa Kombrio sobre ela. Cliente com QR: nada a mais.', 'Convide a sua equipe em Ajustes › Equipe.', 'Escaneie a primeira visita: toque em « Escanear », no centro da barra.'] },
      fr: { s: 'Bienvenue chez Kombrio', h: 'Bienvenue chez Kombrio{m} !', b: 'L’inscription de <b>{p}</b> est validée : votre espace partenaire est actif. Les guides peuvent maintenant vous amener des clients ; vous enregistrez chaque visite en scannant le QR du client.', l: 'Ouvrir mon espace', f: 'Kombrio · e-mail automatique, ne pas répondre. Questions : contato@kombrio.com.br', n: ['Prochaines étapes', 'Réglez votre commission dans Réglages › Commission. Guide présent : le guide reçoit 100 % et vous payez 10 % de frais Kombrio dessus. Client avec QR : rien en plus.', 'Invitez votre équipe dans Réglages › Équipe.', 'Scannez la première visite : touchez « Scanner », au centre de la barre.'] },
      en: { s: 'Welcome to Kombrio', h: 'Welcome to Kombrio{m}!', b: '<b>{p}</b> has been approved: your partner space is active. Guides can now bring you customers; you record each visit by scanning the customer’s QR code.', l: 'Open my space', f: 'Kombrio · automatic e-mail, do not reply. Questions: contato@kombrio.com.br', n: ['Next steps', 'Set your commission. Guide present: the guide receives 100% and you pay a 10% Kombrio fee on it. Client with QR: nothing extra.', 'Invite your team.', 'Scan the first visit with the button in the centre of the bar.'] },
      es: { s: 'Bienvenido a Kombrio', h: '¡Bienvenido a Kombrio{m}!', b: 'El registro de <b>{p}</b> fue validado: su espacio de socio está activo. Los guías ya pueden traerle clientes; usted registra cada visita escaneando el QR del cliente.', l: 'Abrir mi espacio', f: 'Kombrio · e-mail automático, no responda. Dudas: contato@kombrio.com.br', n: ['Próximos pasos', 'Defina su comisión. Guía presente: el guía recibe el 100 % y usted paga un 10 % de tasa Kombrio sobre ella. Cliente con QR: nada más.', 'Invite a su equipo.', 'Escanee la primera visita con el botón central de la barra.'] },
    };
    const w = W[String(p.lang)] || (p.lang === 'de' ? W.en : W.pt);
    const m = p.manager ? `, ${esc(p.manager)}` : '';
    return {
      subject: `${w.s} · ${String(p.partner ?? '')}`,
      html: box(w.h.replace('{m}', m), `<p>${w.b.replace('{p}', esc(p.partner))}</p><p style="margin:12px 0 4px"><b>${w.n[0]}</b></p><ol style="margin:0;padding-left:20px">${w.n.slice(1).map((s) => `<li style="margin:0 0 6px">${s}</li>`).join('')}</ol>`, 'https://app.kombrio.com.br/partner/', w.l)
        .replace('Kombrio · e-mail automático, não responda. Dúvidas: contato@kombrio.com.br', w.f),
    };
  }
  if (kind === 'broadcast') {
    // v117 : aviso de Kombrio (script 069), déjà dans la langue du destinataire (sinon en portugais).
    const L: Record<string, { hi: string; open: string; legal: string; imp: string; lgl: string; f: string }> = {
      pt: { hi: 'Olá', open: 'Abrir o aplicativo', legal: 'Abra o aplicativo para confirmar a leitura (« Li e entendi »).', imp: 'Importante', lgl: 'Aviso legal', f: 'Kombrio · e-mail automático, não responda. Dúvidas: contato@kombrio.com.br' },
      fr: { hi: 'Bonjour', open: 'Ouvrir l’application', legal: 'Ouvrez l’application pour confirmer la lecture (« J’ai lu et compris »).', imp: 'Important', lgl: 'Avis légal', f: 'Kombrio · e-mail automatique, ne pas répondre. Questions : contato@kombrio.com.br' },
      en: { hi: 'Hello', open: 'Open the app', legal: 'Open the app to confirm you have read it (“I have read and understood”).', imp: 'Important', lgl: 'Legal notice', f: 'Kombrio · automatic e-mail, do not reply. Questions: contato@kombrio.com.br' },
      es: { hi: 'Hola', open: 'Abrir la aplicación', legal: 'Abra la aplicación para confirmar la lectura (« Leí y entendí »).', imp: 'Importante', lgl: 'Aviso legal', f: 'Kombrio · e-mail automático, no responda. Dudas: contato@kombrio.com.br' },
      de: { hi: 'Hallo', open: 'App öffnen', legal: 'Öffnen Sie die App, um das Lesen zu bestätigen („Gelesen und verstanden“).', imp: 'Wichtig', lgl: 'Rechtlicher Hinweis', f: 'Kombrio · automatische E-Mail, bitte nicht antworten. Fragen: contato@kombrio.com.br' },
    };
    const w = L[String(p.lang)] || L.pt;
    const legal = p.level === 'legal';
    const paras = String(p.body ?? '').trim().split(/\n{2,}/).map((x) => `<p style="margin:0 0 12px;line-height:1.5">${esc(x).replace(/\n/g, '<br>')}</p>`).join('');
    // v150 : lien précis (invitation du comptable de la LTDA), seulement vers app.kombrio.com.br.
    const link = typeof p.link === 'string' && /^https:\/\/app\.kombrio\.com\.br\/[A-Za-z0-9/#._-]*$/.test(p.link) ? p.link
      : p.app === 'admin' ? 'https://app.kombrio.com.br/admin/'
      : p.app === 'partner' ? 'https://app.kombrio.com.br/partner/' : 'https://app.kombrio.com.br/guide/';
    return {
      subject: p.level === 'info' ? `Kombrio · ${String(p.title ?? '')}` : `Kombrio · ${legal ? w.lgl : w.imp}: ${String(p.title ?? '')}`,
      html: box(esc(String(p.title ?? '')),
        `${p.name ? `<p style="margin:0 0 12px">${w.hi} ${esc(p.name)},</p>` : ''}${paras}
         ${legal ? `<p style="margin:12px 0 0;padding:10px 14px;background:#FDECEC;border-radius:10px"><b>${w.legal}</b></p>` : ''}`,
        link, w.open).replace('Kombrio · e-mail automático, não responda. Dúvidas: contato@kombrio.com.br', w.f),
    };
  }
  // v215 : une nouveauté de la veille analysée par Claude (résumé en français, concernée ou non, ce qui change, lien).
  const veilleItem = (i: Record<string, unknown>) => {
    const imp: Record<string, string> = { yes: '<b style="color:#B4232A">Kombrio est concernée</b>', no: '<b style="color:#007F65">Kombrio n’est pas concernée</b>', check: '<b style="color:#9A6700">À vérifier</b>' };
    return `<b>${esc(i.title)}</b> <span style="color:#5B6F78">· ${esc(i.source)}</span><br>
      <span>${esc(i.summary)}</span><br>
      ${imp[String(i.impact)] ?? imp.check} : ${esc(i.why)}<br>
      <span style="color:#102C39">À faire : ${esc(i.change || 'Rien à faire')}</span><br>
      <a href="${esc(i.url)}" style="color:#007F65">Lire le texte officiel</a>`;
  };
  if (kind === 'admin_report') {
    // v66 : bilan hebdomadaire pour l'administration (en français), envoyé par la routine du lundi.
    const items = Array.isArray(p.items) ? (p.items as Record<string, unknown>[]) : [];
    const grave = Number(p.grave ?? 0), att = Number(p.attention ?? 0);
    const dot: Record<string, string> = { grave: '#D64545', attention: '#F6B73C', ok: '#007F65', info: '#8AA0A8' };
    const order: Record<string, number> = { grave: 0, attention: 1, ok: 2, info: 3 };
    const lines = [...items].sort((a, b) => (order[String(a.level)] ?? 9) - (order[String(b.level)] ?? 9))
      .map((i) => `<tr><td style="padding:6px 10px 6px 0;vertical-align:top"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${dot[String(i.level)] ?? '#8AA0A8'}"></span></td><td style="padding:6px 0">${i.summary ? veilleItem(i) : esc(i.text)}</td></tr>`).join('');
    const verdict = grave > 0 ? `${grave} problème(s) grave(s) à régler` : att > 0 ? `${att} point(s) à regarder` : 'tout va bien';
    // v84 : le rappel INSS (script 049) réutilise ce gabarit avec son propre objet, titre et pied.
    if (p.subject) {
      return {
        subject: String(p.subject),
        html: box(esc(String(p.title ?? p.subject)),
          `<table style="border-collapse:collapse;width:100%;font-size:14px">${lines}</table>
           <p style="margin:16px 0 0;color:#5B6F78;font-size:13px">${esc(String(p.footer ?? ''))}</p>`,
          String(p.link ?? 'https://app.kombrio.com.br/admin/#/inss'), String(p.cta ?? 'Ouvrir l’admin › INSS')),   // v215 : la veille ouvre la Veille
      };
    }
    return {
      subject: `Kombrio · bilan de la semaine : ${verdict}`,
      html: box(`Bilan du ${esc(p.date)} : ${verdict}`,
        `<table style="border-collapse:collapse;width:100%;font-size:14px">${lines}</table>
         <p style="margin:16px 0 0;color:#5B6F78;font-size:13px">Recevoir cet e-mail prouve que la chaîne complète marche : base → fonction → Brevo → boîte de réception.
         Pas de bilan un lundi = quelque chose est cassé (GitHub envoie aussi une alerte si la routine échoue).</p>`,
        'https://app.kombrio.com.br/admin/', 'Ouvrir l’admin'),
    };
  }
  return null;
}

Deno.serve(async (req) => {
  // v156 (audit 01/12) : si la fonction plante après avoir réservé l'e-mail mais AVANT de l'avoir confié à Brevo,
  // l'e-mail repasse en « échec » (relancé par mail_retry) au lieu de rester « envoyé » sans être parti.
  let claimed: { id: string; attempts: number } | null = null;
  let handedToBrevo = false;
  try {
    const brevo = Deno.env.get('BREVO_API_KEY');
    if (!brevo) return json({ error: 'not_configured' }, 503);
    const { id } = await req.json().catch(() => ({}));
    if (!/^[0-9a-f-]{36}$/.test(id ?? '')) return json({ error: 'mail' }, 400);

    // Réserve l'envoi : ne passe que si l'e-mail est encore en file.
    const claim = await admin(`/rest/v1/mail_outbox?id=eq.${id}&status=eq.queued&select=kind,to_email,payload,attempts`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'sent', sent_at: new Date().toISOString() }),
    });
    const m = (await claim.json())?.[0];
    if (!m) return json({ ok: true, skipped: true });
    claimed = { id, attempts: m.attempts || 0 };
    const payload = m.payload || {};
    if (m.kind === 'payout_paid' || PARTNER_KINDS.includes(m.kind)) payload.lang = await langOf(m.kind, m.to_email, payload);
    const mail = build(m.kind, payload);
    const fail = async (err: string) => {
      await admin(`/rest/v1/mail_outbox?id=eq.${id}`, { method: 'PATCH',
        body: JSON.stringify({ status: 'failed', sent_at: null, attempts: (m.attempts || 0) + 1, last_error: err.slice(0, 300) }) });
    };
    if (!mail) { await fail(`kind ${m.kind}`); return json({ error: 'kind' }, 400); }

    handedToBrevo = true;
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevo, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: 'Kombrio', email: 'nao-responda@kombrio.com.br' },
        to: [{ email: m.to_email }], subject: mail.subject, htmlContent: mail.html }),
    });
    if (!r.ok) { handedToBrevo = false; await fail(`brevo ${r.status} ${(await r.text()).slice(0, 200)}`); return json({ error: 'brevo', status: r.status }, 502); }
    const sent = await r.json().catch(() => ({}));
    await admin(`/rest/v1/mail_outbox?id=eq.${id}`, { method: 'PATCH',
      body: JSON.stringify({ attempts: (m.attempts || 0) + 1, provider_id: sent?.messageId ?? null }) });
    return json({ ok: true });
  } catch (e) {
    const detail = String((e as Error)?.message ?? e).slice(0, 200);
    if (claimed && !handedToBrevo) {
      await admin(`/rest/v1/mail_outbox?id=eq.${claimed.id}`, { method: 'PATCH',
        body: JSON.stringify({ status: 'failed', sent_at: null, attempts: claimed.attempts + 1, last_error: `crash ${detail}`.slice(0, 300) }) }).catch(() => null);
    }
    return json({ error: 'crash', detail }, 500);
  }
});
