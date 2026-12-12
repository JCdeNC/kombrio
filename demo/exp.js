// KOMBRIO DEMO COMPLETA · EXPERIÊNCIAS (v210, 08/12/2026) : présentation aux activités (barco, veleiro, helicóptero, van),
// en portugais du Brésil, sur le modèle de demo.js (restaurants). Version courte : experiencias.html + pub.js.
// Tout est fictif et calculé dans la page : aucune connexion à Supabase, aucun Pix, aucune donnée enregistrée.
// Mêmes règles que l'application (v209) : commission en % du prix ou montant par personne (adulte / enfant) ; palier par
// ventes sur la saison ; part non commissionnable (ex. foto e vídeo). Guide présent : guide = 100 %, l'établissement paie
// 10 % de frais Kombrio en plus. Client seul avec QR : guide = 80 % arrondi au centavo inférieur ; INSS du guide CPF = 11 %.
// Écrit sans syntaxe récente (?. ??, =>) pour les vieux téléphones (exigence : iOS 13.4 / Chrome 80).
(function () {
  'use strict';

  var SIGNUP = '../partner/?o=L-DEMO#/parceria';
  var FAQ = '../faq/?s=partner';
  var GUIDE_SHARE = 0.8, FEE_RATE = 0.10, INSS_RATE = 0.11, TOTAL = 10;

  // ---------- Les activités d'exemple ----------
  var ACTS = {
    veleiro: { e: '⛵', name: 'Veleiro', sub: 'Pôr do sol compartilhado', place: 'Veleiro Baía Azul', kind: 'pp',
      adult: 32000, child: 22000, ppA: 4800, ppC: 3300, people: 4, kids: 1, rule: 'R$ 48 por adulto e R$ 33 por criança (15 %)' },
    lancha: { e: '🚤', name: 'Lancha', sub: 'Passeio privativo, até 12 pessoas', place: 'Lancha Ilhas do Rio', kind: 'pct',
      price: 250000, rate: 10, people: 8, kids: 0, extra: 40000, rule: '10 %, e 15 % a partir da 3ª venda da temporada' },
    heli: { e: '🚁', name: 'Helicóptero', sub: 'Voo panorâmico de 15 minutos', place: 'Rio Heli Tour', kind: 'pctpp',
      price: 99000, rate: 12, people: 3, kids: 0, rule: '12 % do valor de cada passageiro' },
    van: { e: '🚐', name: 'Van', sub: 'City tour, dia inteiro', place: 'Rio Van Tour', kind: 'pp',
      adult: 28000, child: 14000, ppA: 3000, ppC: 1500, people: 6, kids: 2, rule: 'R$ 30 por adulto e R$ 15 por criança' }
  };
  var ORDER = ['veleiro', 'lancha', 'heli', 'van'];

  var state;
  function reset() {
    state = { step: 1, act: 'veleiro', people: 4, kids: 1, scanned: false, present: false, paid: false, cpf: true, sales: 1, photo: true, stage: 2 };
  }
  reset();
  function A() { return ACTS[state.act]; }

  // ---------- Calculs (centavos) ----------
  function sale(a, people, kids) {
    if (a.kind === 'pct') return a.price;
    if (a.kind === 'pctpp') return a.price * people;
    return a.adult * (people - kids) + a.child * kids;
  }
  function commissionOf(a, people, kids, rate) {
    if (a.kind === 'pp') return a.ppA * (people - kids) + a.ppC * kids;
    return Math.round(sale(a, people, kids) * (rate || a.rate) / 100);
  }
  function guidePart(c, present) { return present ? c : Math.floor(c * GUIDE_SHARE); }
  function feeOf(c, present) { return present ? Math.round(c * FEE_RATE) : 0; }
  function kombrioPart(c, present) { return present ? feeOf(c, true) : c - guidePart(c, false); }
  function inss(g) { return Math.round(g * INSS_RATE); }
  function brl(c) { return (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function day(offset) {
    var d = new Date(); d.setDate(d.getDate() + offset);
    return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var EX = '<span class="dm-ex">exemplo</span>';
  function curCommission() { return commissionOf(A(), state.people, state.kids); }

  function monthRows() {
    var a = A();
    var base = [
      { d: day(-15), guide: 'Bruno Lima', p: Math.max(2, a.people - 2), k: 0, pr: true },
      { d: day(-10), guide: 'Ana Souza', p: a.people, k: a.kids, pr: false },
      { d: day(-6), guide: 'Carla Mendes', p: Math.max(2, a.people - 1), k: a.kind === 'pp' ? 1 : 0, pr: true },
      { d: day(-3), guide: 'Bruno Lima', p: a.people, k: 0, pr: false },
      { d: day(0), guide: 'Ana Souza', p: state.people, k: state.kids, pr: state.present, now: true }
    ];
    return base.map(function (x) { x.s = sale(a, x.p, x.k); x.c = commissionOf(a, x.p, x.k); x.f = feeOf(x.c, x.pr); return x; });
  }

  // ---------- Écrans ----------
  var screens = {};

  screens[1] = function () {
    return '<p class="dm-kicker">Kombrio · passeios e experiências</p>'
      + '<h1>Comissões dos guias, sem planilha e sem cobrança.</h1>'
      + '<p class="dm-lead">Barco, veleiro, helicóptero, van ou passeio: a KOMBRIO registra quem trouxe cada cliente, calcula a comissão e paga os guias por você.</p>'
      + '<p style="margin:14px 0 4px"><b>Qual é a sua atividade?</b></p>'
      + '<div class="ex-pick">' + ORDER.map(function (k) {
        var a = ACTS[k];
        return '<button type="button" data-act="' + k + '" class="' + (state.act === k ? 'on' : '') + '"><span class="e">' + a.e + '</span><b>' + a.name + '</b><small>' + a.sub + '</small></button>';
      }).join('') + '</div>'
      + '<button type="button" class="btn dm-big" data-go="2">Começar a demonstração (3 min)</button>'
      + '<p class="dm-muted" style="margin-top:12px">Esta demonstração usa apenas exemplos: nenhum pagamento é feito.</p>';
  };

  screens[2] = function () {
    return '<p class="dm-kicker">O problema hoje</p>'
      + '<h1>Como funciona hoje com os guias?</h1>'
      + '<ul class="dm-points">'
      + '<li><span class="dm-ico bad">✕</span><span>Reservas pelo site e pelo WhatsApp, e o guia diz: <b>« esse cliente é meu »</b>.</span></li>'
      + '<li><span class="dm-ico bad">✕</span><span>Planilha no fim do mês para saber <b>quem trouxe quem</b>, e quanto pagar.</span></li>'
      + '<li><span class="dm-ico bad">✕</span><span>Chuva, mar agitado, remarcação: <b>comissões para corrigir</b> à mão.</span></li>'
      + '<li><span class="dm-ico bad">✕</span><span>Um Pix para cada guia, sem comprovante organizado.</span></li>'
      + '</ul>'
      + '<div class="notice ok"><b>Com a Kombrio:</b> cada embarque é registrado na hora, e você, o guia e a Kombrio veem a mesma informação.</div>';
  };

  screens[3] = function () {
    var a = A();
    return '<p class="dm-kicker">Etapa 1 · O guia</p>'
      + '<h1>O guia envia o QR ao cliente</h1>'
      + '<div class="dm-pass">'
      + '<div><b>Ana Souza</b> · guia de turismo ' + EX + '</div>'
      + '<div class="dm-qr" id="dm-qr"></div>'
      + '<div><b>Família Martin · ' + a.people + ' pessoas</b></div>'
      + '<div class="dm-muted">Válido de ' + day(0) + ' a ' + day(4) + '</div>'
      + '</div>'
      + '<ul class="dm-points">'
      + '<li><span class="dm-ico">📱</span><span>O cliente guarda o QR no celular. <b>Nada para instalar.</b></span></li>'
      + '<li><span class="dm-ico">🗓️</span><span>Ele reserva com você <b>como sempre</b>: no seu site, no WhatsApp ou no balcão.</span></li>'
      + '</ul>';
  };

  screens[4] = function () {
    var a = A();
    var body = state.scanned
      ? '<div class="notice ok"><div class="dm-ok"><span class="dm-ico">✓</span><b>Embarque registrado</b></div></div>'
        + '<div class="card"><div class="dm-row"><span>Guia</span><b>Ana Souza</b></div>'
        + '<div class="dm-row"><span>Cliente</span><b>Família Martin</b></div>'
        + '<div class="dm-row"><span>Passeio</span><b>' + esc(a.name + ' · ' + a.sub) + '</b></div>'
        + '<div class="dm-row"><span>Data</span><b>' + day(0) + '</b></div></div>'
        + '<p class="dm-muted">O cliente esqueceu o QR? A tripulação digita o código do guia. Ninguém precisa anotar nada.</p>'
      : '<p>No embarque, o cliente mostra o QR. A tripulação ou a recepção escaneia com a câmera do celular.</p>'
        + '<button type="button" class="btn dm-big" id="dm-scan">📷 Simular a leitura do QR</button>';
    return '<p class="dm-kicker">Etapa 2 · ' + esc(a.place) + ' ' + EX + '</p>'
      + '<h1>O cliente chega para embarcar</h1>' + body;
  };

  function stepper(id, label, val) {
    return '<div class="dm-row"><span>' + label + '</span><span class="ex-stepper"><button type="button" data-st="' + id + '" data-d="-1" aria-label="Menos">−</button><b>' + val + '</b><button type="button" data-st="' + id + '" data-d="1" aria-label="Mais">+</button></span></div>';
  }
  screens[5] = function () {
    var a = A();
    return '<p class="dm-kicker">Etapa 3 · O valor ' + EX + '</p>'
      + '<h1>A comissão se calcula sozinha</h1>'
      + '<div class="card">'
      + '<div style="display:flex;gap:10px;align-items:center;margin-bottom:6px"><span style="font-size:1.6rem">' + a.e + '</span><span><b>' + esc(a.name) + '</b><br><span class="dm-muted">' + esc(a.sub) + '</span></span></div>'
      + (a.kind === 'pct' ? '' : stepper('people', 'Pessoas', state.people))
      + (a.kind === 'pp' ? stepper('kids', 'Das quais crianças', state.kids) : '')
      + '<p class="dm-muted" style="margin:8px 0 0">Sua regra: <b>' + esc(a.rule) + '</b>. Você escolhe e muda quando quiser.</p>'
      + '</div>'
      + '<div class="row" style="gap:8px;justify-content:center;margin:4px 0 10px">'
      + '<button type="button" class="btn small ' + (state.present ? '' : 'ghost') + '" data-present="1">Guia a bordo</button>'
      + '<button type="button" class="btn small ' + (state.present ? 'ghost' : '') + '" data-present="0">Cliente sozinho com QR</button></div>'
      + '<div class="card" id="dm-calc">' + calcBox() + '</div>'
      + '<p class="dm-muted">O cliente paga o preço normal. <b>Guia a bordo: o guia recebe a comissão inteira e você paga à parte 10 % dela de taxa Kombrio. Cliente sozinho com o QR do guia: você paga só a comissão, sem taxa.</b></p>';
  };
  function calcBox() {
    var a = A(), pr = state.present, s = sale(a, state.people, state.kids), c = curCommission(), g = guidePart(c, pr), k = kombrioPart(c, pr), f = feeOf(c, pr);
    var pct = c ? Math.round(g / (g + k) * 100) : 95;
    var detail = a.kind === 'pp'
      ? (state.people - state.kids) + ' × ' + brl(a.ppA) + (state.kids ? ' + ' + state.kids + ' × ' + brl(a.ppC) : '')
      : a.rate + ' %';
    return '<div class="dm-row"><span>Valor do passeio</span><b>' + brl(s) + '</b></div>'
      + '<div class="dm-row total"><span>Comissão (' + detail + ')</span><b>' + brl(c) + '</b></div>'
      + '<div class="dm-split" aria-hidden="true"><span style="width:' + pct + '%"></span><span style="width:' + (100 - pct) + '%"></span></div>'
      + '<div class="dm-row sub"><span>Para o guia (' + (pr ? '100' : '80') + ' %)</span><b>' + brl(g) + ' bruto</b></div>'
      + '<div class="dm-row sub"><span>' + (pr ? 'Taxa Kombrio (10 % da comissão, a mais)' : 'Para a Kombrio (20 %, dentro da comissão)') + '</span><b>' + brl(k) + '</b></div>'
      + '<div class="dm-row total"><span>Você paga</span><b>' + brl(c + f) + '</b></div>';
  }

  // Palier de saison : toujours sur l'exemple de la lancha privée.
  screens[6] = function () {
    var a = ACTS.lancha, list = [];
    for (var n = 1; n <= state.sales; n++) {
      var up = n >= 3, base = a.price, c = Math.round(base * (up ? 15 : 10) / 100);
      list.push('<li><span>' + n + 'ª venda · ' + day(-40 + n * 9) + '<br><span class="dm-muted">Ana Souza · lancha privativa ' + brl(base) + '</span></span><span style="text-align:right"><b>' + brl(c) + '</b><br><span class="t' + (up ? ' up' : '') + '">' + (up ? '15 %' : '10 %') + '</span></span></li>');
    }
    var extra = state.photo ? '<div class="dm-row"><span>Foto e vídeo vendidos a bordo</span><b>' + brl(a.extra) + '</b></div><div class="dm-row sub"><span>Fora da comissão (você escolhe)</span><b>' + brl(0) + '</b></div>' : '';
    return '<p class="dm-kicker">Regras que acompanham a temporada ' + EX + '</p>'
      + '<h1>Patamar: 15 % a partir da 3ª venda</h1>'
      + '<p>Os guias que mais trazem clientes ganham mais, <b>automaticamente</b>. A contagem é por guia, desde o início da temporada que você escolhe.</p>'
      + '<div class="card"><ul class="ex-sales">' + list.join('') + '</ul>'
      + (state.sales < 5 ? '<button type="button" class="btn small" id="ex-add" style="margin-top:10px">+ Mais uma venda da Ana</button>' : '<p class="dm-muted" style="margin:10px 0 0">A partir da 3ª, todas as vendas dela ficam a 15 % até o fim da temporada.</p>')
      + '</div>'
      + '<div class="card">' + extra
      + '<label style="display:flex;gap:8px;align-items:center;margin-top:6px;font-weight:400"><input type="checkbox" id="ex-photo" style="width:auto"' + (state.photo ? ' checked' : '') + '> Mostrar uma parte fora da comissão (ex.: foto e vídeo, bebidas)</label></div>'
      + '<p class="dm-muted">Também dá: valor por pessoa e por criança, mínimo e máximo por venda, horários turbo, dias sem comissão, taxas diferentes para Tour Companies e agências.</p>';
  };

  screens[7] = function () {
    var a = A(), rows = monthRows(), com = rows.reduce(function (s, x) { return s + x.c; }, 0), fee = rows.reduce(function (s, x) { return s + x.f; }, 0);
    return '<p class="dm-kicker">Etapa 4 · O mês da ' + esc(a.place) + ' ' + EX + '</p>'
      + '<h1>Tudo em um só lugar</h1>'
      + '<div class="card" style="padding:10px 12px"><table class="dm-table"><tr><th>Data</th><th>Guia</th><th class="r">Passeio</th><th class="r">Comissão</th></tr>'
      + rows.map(function (x) {
        return '<tr' + (x.now ? ' class="now"' : '') + '><td>' + x.d + '</td><td>' + esc(x.guide) + '<div class="dm-muted">' + x.p + ' pessoas · ' + (x.pr ? 'guia a bordo' : 'QR') + '</div></td><td class="r">' + brl(x.s) + '</td><td class="r"><b>' + brl(x.c) + '</b></td></tr>';
      }).join('')
      + '</table>'
      + '<div class="dm-row" style="margin-top:6px"><span>Comissões</span><b>' + brl(com) + '</b></div>'
      + '<div class="dm-row"><span>Taxa Kombrio (10 % das comissões com guia a bordo)</span><b>' + brl(fee) + '</b></div>'
      + '<div class="dm-row total"><span>Total em um Pix</span><b>' + brl(com + fee) + '</b></div></div>'
      + (state.paid
        ? '<div class="notice ok"><b>Simulação:</b> nenhum Pix foi feito. Na vida real, você paga pelo QR Pix da Kombrio: a confirmação é automática e cada guia recebe a sua parte no repasse de segunda-feira.</div>'
        : '<button type="button" class="btn dm-big" id="dm-pay">Pagar com um único Pix (simulação)</button>')
      + '<p class="dm-muted" style="margin-top:10px">Relatório do mês em PDF e Excel para o seu contador.</p>';
  };

  screens[8] = function () {
    var a = A(), c = curCommission();
    var rows = [
      { d: day(-12), place: 'Veleiro Baía Azul', p: 4, c: 17700, pr: true },
      { d: day(-9), place: 'Rio Heli Tour', p: 2, c: 23760, pr: false },
      { d: day(-4), place: 'Restaurante Vista Mar', p: 6, c: 7200, pr: true },
      { d: day(0), place: a.place, p: state.people, c: c, pr: state.present, now: true }
    ].map(function (x) { x.g = guidePart(x.c, x.pr); x.i = state.cpf ? inss(x.g) : 0; return x; });
    var g = rows.reduce(function (s, x) { return s + x.g; }, 0), i = rows.reduce(function (s, x) { return s + x.i; }, 0);
    return '<p class="dm-kicker">Etapa 5 · O painel da guia ' + EX + '</p>'
      + '<h1>Ana vê tudo o que ganhou</h1>'
      + '<div class="card" style="padding:10px 12px"><table class="dm-table"><tr><th>Data</th><th>Onde</th><th class="r">Para a guia</th></tr>'
      + rows.map(function (x) {
        return '<tr' + (x.now ? ' class="now"' : '') + '><td>' + x.d + '</td><td>' + esc(x.place) + '<div class="dm-muted">' + x.p + ' pessoas · ' + (x.pr ? '100 %' : '80 %') + ' de ' + brl(x.c) + '</div></td><td class="r">' + brl(x.g) + '</td></tr>';
      }).join('')
      + '</table>'
      + '<div class="dm-row" style="margin-top:6px"><span>Total bruto</span><b>' + brl(g) + '</b></div>'
      + '<div class="dm-row"><span>INSS retido (' + (state.cpf ? '11 %' : 'não se aplica') + ')</span><b>' + (i ? '− ' + brl(i) : brl(0)) + '</b></div>'
      + '<div class="dm-row total"><span>Pix para a guia, na segunda-feira</span><b>' + brl(g - i) + '</b></div></div>'
      + '<div class="row" style="gap:8px;justify-content:center;margin:4px 0 10px">'
      + '<button type="button" class="btn small ' + (state.cpf ? '' : 'ghost') + '" data-cpf="1">Guia com CPF</button>'
      + '<button type="button" class="btn small ' + (state.cpf ? 'ghost' : '') + '" data-cpf="0">Guia com CNPJ</button></div>'
      + '<p class="dm-muted">Barcos, voos, vans e restaurantes: <b>um único repasse por Pix</b> para o guia, com histórico confiável. Guia motivado volta a indicar você.</p>';
  };

  screens[9] = function () {
    return '<p class="dm-kicker">Chuva, mar, remarcação</p>'
      + '<h1>Não embarcou? Não tem comissão.</h1>'
      + '<ul class="dm-points">'
      + '<li><span class="dm-ico">🌧️</span><span><b>Passeio cancelado</b> pelo tempo ou pelo mar: sem embarque, sem leitura do QR, <b>nada a pagar e nada a corrigir</b>.</span></li>'
      + '<li><span class="dm-ico">🔁</span><span><b>Remarcado?</b> No dia do novo embarque, escaneie o QR: a comissão vai para o mesmo guia.</span></li>'
      + '<li><span class="dm-ico">👥</span><span><b>Grupo com Tour Company ou agência:</b> você define uma taxa para cada um, a Kombrio reparte e você paga um só Pix.</span></li>'
      + '<li><span class="dm-ico">🧾</span><span>Cada embarque tem data, guia e número de pessoas: <b>fim das discussões</b> do tipo « esse cliente era meu ».</span></li>'
      + '</ul>';
  };

  screens[10] = function () {
    return '<p class="dm-kicker">Próximo passo</p>'
      + '<h1>Cadastre a sua atividade</h1>'
      + '<ul class="dm-points">'
      + '<li><span class="dm-ico">✓</span><span><b>Cadastro gratuito</b>, em poucos minutos, pelo celular ou pelo computador.</span></li>'
      + '<li><span class="dm-ico">✓</span><span><b>Sua regra, do seu jeito:</b> %, por pessoa, por criança, patamar da temporada.</span></li>'
      + '<li><span class="dm-ico">✓</span><span><b>Preço claro:</b> guia a bordo, 10 % da comissão de taxa Kombrio, à parte; cliente sozinho com o QR, só a comissão.</span></li>'
      + '<li><span class="dm-ico">✓</span><span><b>Um único Pix</b> para todas as comissões, com comprovante e relatório para o contador.</span></li>'
      + '<li><span class="dm-ico">✓</span><span>Sua atividade aparece na página dos turistas trazidos pelos guias.</span></li>'
      + '</ul>'
      + '<a class="btn dm-big" style="display:block;text-align:center;text-decoration:none" href="' + SIGNUP + '">Cadastrar minha atividade</a>'
      + '<a class="btn secondary dm-big" style="display:block;text-align:center;text-decoration:none;margin-top:8px" href="' + FAQ + '">Perguntas frequentes</a>'
      + '<button type="button" class="btn ghost dm-big" id="dm-reset" style="margin-left:0">Recomeçar a demonstração</button>'
      + '<p class="dm-muted" style="margin-top:12px">Demonstração: nenhum dado foi guardado e nenhum pagamento foi feito.</p>';
  };

  // ---------- Affichage et navigation ----------
  var root = document.getElementById('dm');
  function render(keep) {
    var y = window.scrollY;
    root.innerHTML = screens[state.step]();
    document.getElementById('dm-prev').style.visibility = state.step > 1 ? 'visible' : 'hidden';
    document.getElementById('dm-next').style.visibility = state.step < TOTAL ? 'visible' : 'hidden';
    var dots = '';
    for (var n = 1; n <= TOTAL; n++) dots += '<i class="' + (n <= state.step ? 'on' : '') + '"></i>';
    document.getElementById('dm-step').innerHTML = state.step + ' / ' + TOTAL + '<span class="dm-dots">' + dots + '</span>';
    mount();
    window.scrollTo(0, keep ? y : 0);
  }
  function go(n) {
    n = Math.max(1, Math.min(TOTAL, n));
    if (n >= 5) state.scanned = true;
    state.step = n;
    try { history.replaceState(null, '', '#' + n); } catch (e) { /* rien */ }
    render();
  }
  function setAct(k) {
    var a = ACTS[k]; state.act = k; state.people = a.people; state.kids = a.kids;
  }
  function mount() {
    Array.prototype.forEach.call(root.querySelectorAll('[data-go]'), function (b) { b.onclick = function () { go(Number(b.getAttribute('data-go'))); }; });
    Array.prototype.forEach.call(root.querySelectorAll('[data-act]'), function (b) { b.onclick = function () { setAct(b.getAttribute('data-act')); render(true); }; });
    var qr = document.getElementById('dm-qr');
    if (qr) {
      if (typeof window.qrcode === 'function') {
        import('../js/qr.js').then(function (m) { qr.innerHTML = m.qrMarkup('KOMBRIO DEMO - exemplo, sem valor'); }).catch(function () { qr.innerHTML = '<div class="dm-muted">[ QR ]</div>'; });   // v234 : même QR que l'app
      } else qr.innerHTML = '<div class="dm-muted">[ QR ]</div>';
    }
    var scan = document.getElementById('dm-scan');
    if (scan) scan.onclick = function () { state.scanned = true; render(); };
    Array.prototype.forEach.call(root.querySelectorAll('[data-st]'), function (b) {
      b.onclick = function () {
        var d = Number(b.getAttribute('data-d'));
        if (b.getAttribute('data-st') === 'people') { state.people = Math.max(1, Math.min(12, state.people + d)); state.kids = Math.min(state.kids, state.people - 1 < 0 ? 0 : state.people - 1); }
        else state.kids = Math.max(0, Math.min(state.people - 1, state.kids + d));
        render(true);
      };
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-present]'), function (b) { b.onclick = function () { state.present = b.getAttribute('data-present') === '1'; render(true); }; });
    var add = document.getElementById('ex-add');
    if (add) add.onclick = function () { state.sales = Math.min(5, state.sales + 1); render(true); };
    var ph = document.getElementById('ex-photo');
    if (ph) ph.onchange = function () { state.photo = ph.checked; render(true); };
    var pay = document.getElementById('dm-pay');
    if (pay) pay.onclick = function () { state.paid = true; render(true); };
    Array.prototype.forEach.call(root.querySelectorAll('[data-cpf]'), function (b) { b.onclick = function () { state.cpf = b.getAttribute('data-cpf') === '1'; render(true); }; });
    var rs = document.getElementById('dm-reset');
    if (rs) rs.onclick = function () { reset(); go(1); };
  }
  document.getElementById('dm-prev').onclick = function () { go(state.step - 1); };
  document.getElementById('dm-next').onclick = function () { go(state.step + 1); };
  document.addEventListener('keydown', function (e) {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') go(state.step + 1);
    if (e.key === 'ArrowLeft') go(state.step - 1);
  });
  // ?a=lancha (ou veleiro, heli, van) : la démo s'ouvre sur cette activité.
  var m = /[?&]a=(veleiro|lancha|heli|van)/.exec(location.search);
  if (m) setAct(m[1]);
  var start = Number((location.hash || '').replace('#', ''));
  if (start >= 1 && start <= TOTAL) state.step = start;
  if (state.step >= 5) state.scanned = true;
  render();
})();
