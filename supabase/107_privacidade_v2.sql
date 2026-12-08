-- 107 · Politique de confidentialité v2 (08/12 : Banco Inter → Asaas, accord de JC). À LANCER LE 21/12/2026, PAS AVANT : elle s'affiche dès son insertion.
do $$ begin
  if (now() at time zone 'America/Sao_Paulo')::date < date '2026-12-21' then raise exception 'Trop tôt : à lancer à partir du 21/12/2026'; end if;
end $$;

insert into terms_texts (kind, version, body, sha256) values ('privacy', 'v2 · 21/12/2026', $body$<h3>Responsável</h3>
<p>Kombrio Intermediação Ltda., CNPJ 70.426.203/0001-20, com sede na Rua Doutor Olinto de Magalhães, 50, apto 401, Vidigal, Rio de Janeiro/RJ, CEP 22.450-250. Contato para os dados pessoais: contato@kombrio.com.br. Uma única política para guias, Tour Companies, agências, parceiros, equipes, contadores e turistas.</p>
<h3>Dados, finalidades e base legal (LGPD, art. 7)</h3>
<p>• <b>Guia, Tour Company, agência:</b> nome, telefone, e-mail, CPF ou CNPJ, Cadastur, chave Pix, foto de rosto. Para verificar o cadastro, reconhecer o guia no local, calcular e pagar as comissões. Execução do contrato e obrigações legais.</p>
<p>• <b>Parceiro:</b> nome e contato do responsável, CNPJ ou CPF, valores, comprovantes, relatório de caixa importado (só as colunas escolhidas). Para registrar visitas, cobrar e repassar comissões, e a assinatura quando houver. Execução do contrato e obrigações legais.</p>
<p>• <b>Equipe do parceiro:</b> nome, função, ações no aplicativo (leituras, contas registradas). Para a segurança e o controle do estabelecimento. Legítimo interesse.</p>
<p>• <b>Contador:</b> nome, e-mail, acesso aos relatórios autorizados. Execução do contrato.</p>
<p>• <b>Turista:</b> nome do grupo, número de pessoas (e de crianças), datas da estadia e das visitas. Para registrar as visitas nos parceiros. Legítimo interesse. Nenhum dado de pagamento do turista é pedido.</p>
<h3>Foto do guia</h3>
<p>Ela é apenas olhada por uma pessoa no caixa, sem reconhecimento facial automático. Só a veem a Kombrio e os estabelecimentos onde o guia se apresenta. É apagada quando o guia deixa a Kombrio e sai das cópias de segurança em até 30 dias.</p>
<h3>Foto da conta</h3>
<p>Quando a equipe fotografa a nota, a foto é apagada após 90 dias.</p>
<h3>Compartilhamento</h3>
<p>Os dados não são vendidos. São compartilhados só com os prestadores necessários: hospedagem dos dados (Supabase, São Paulo), conta de pagamento, Pix e extrato (Asaas), envio de e-mails (Brevo), hospedagem das páginas e cópias de segurança (GitHub), carteira digital (Google, só se a pessoa a usar) e WhatsApp (só quando a pessoa usa esse canal). Alguns prestadores podem tratar dados fora do Brasil. O parceiro vê só as visitas do seu estabelecimento; o guia vê só as suas comissões; o contador do parceiro vê só os relatórios autorizados, sem acesso aos pagamentos. O contador da Kombrio vê os registros contábeis, sem chave Pix. Os tributos são declarados aos órgãos públicos, como a lei exige. O CPF do guia nunca é mostrado publicamente.</p>
<h3>Prazo de conservação</h3>
<p>Dados de pagamento e comprovantes: 5 anos após o fim da relação, para as obrigações fiscais e de prova. Dados do turista: 2 anos após a estadia, depois anonimizados.</p>
<h3>Direitos</h3>
<p>Qualquer pessoa pode pedir acesso, correção, cópia ou exclusão dos seus dados pelo e-mail acima, com resposta em até 15 dias. O que a lei obriga a guardar não pode ser apagado antes do prazo. Também é possível reclamar à ANPD.</p>
<h3>Segurança</h3>
<p>Acesso por e-mail e senha, verificação em duas etapas para a administração, permissões separadas por função, histórico das operações e cópia de segurança diária.</p>$body$, '')
on conflict (kind, version) do nothing;

insert into ledger (actor_kind, event, data) select 'system', 'privacidade_v2_installed', jsonb_build_object('script', '107')
where not exists (select 1 from ledger where event = 'privacidade_v2_installed');

-- Résultat : une ligne « oui ».
select 'privacy v2 · 21/12/2026' as texte, case when sha256 = '82e88225a56adb625da509600ff067b4ce5cef7247e6a098e82143eee2cb195a' then 'oui' else 'NON' end as ok from terms_texts where kind = 'privacy' and version = 'v2 · 21/12/2026';
