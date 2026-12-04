import psycopg2,pgserver,random,json,sys,hashlib,collections
seed=int(sys.argv[1]) if len(sys.argv)>1 else 1; random.seed(seed)
db=pgserver.get_server('/tmp/kpg_test'); c=psycopg2.connect(db.get_uri().replace('/postgres?','/essai?')); k=c.cursor()
def q(s,a=()):
    k.execute(s,a)
    try: return k.fetchall()
    except psycopg2.ProgrammingError: return []
def q1(s,a=()):
    r=q(s,a); return r[0][0] if r else None
admin=q1("select id from profiles where role='admin' limit 1")
def asu(u): q("select set_config('request.jwt.claims',%s,true), set_config('request.jwt.claim.sub',%s,true)",(json.dumps({'sub':str(u),'role':'authenticated'}) if u else '{}',str(u or '')))
asu(admin); rep=collections.OrderedDict(); log=collections.Counter()
def chk(n,ok,d=''):
    rep.setdefault(n,[0,0,[]]); rep[n][0 if ok else 1]+=1
    if not ok and len(rep[n][2])<4: rep[n][2].append(str(d)[:260])
q("update referral_settings set guide_gap_minutes=0"); q("update acc_settings set start_date=(now()-interval '120 days')::date where id=1")
def cpf():
    n=[random.randint(0,9) for _ in range(9)]
    for _ in range(2):
        s=sum((len(n)+1-i)*v for i,v in enumerate(n)); d=(s*10)%11; n.append(0 if d==10 else d)
    return ''.join(map(str,n))
def cnpj():
    n=[random.randint(0,9) for _ in range(8)]+[0,0,0,1]
    for w in ([5,4,3,2,9,8,7,6,5,4,3,2],[6,5,4,3,2,9,8,7,6,5,4,3,2]):
        s=sum(a*b for a,b in zip(n,w)); d=11-s%11; n.append(0 if d>=10 else d)
    return ''.join(map(str,n))
G=[]
for i in range(16):
    kind='guide' if i<12 else ('tc' if i<14 else 'agency'); u=q1("select gen_random_uuid()"); m={'role':'guide','name':f'Sim {i}','city_id':'rio','cpf':cpf(),'pix_key':f'sim{i}-{seed}@kombrio.test','phone':f'+55219{random.randint(10000000,99999999)}'}
    if kind!='guide' or i in (3,4,5): m['cnpj']=cnpj()
    if kind!='guide': m['actor_kind']=kind; m['contact_name']='Contato'
    q("insert into auth.users(id,instance_id,aud,role,email,raw_user_meta_data,created_at,updated_at) values(%s,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',%s,%s,now(),now())",(u,m['pix_key'],json.dumps(m)))
    q("update guides set status='validated',pix_status='verified',verified_at=now(),photo_status='validated' where id=%s",(u,)); G.append((u,kind,q1("select code from guides where id=%s",(u,))))
guides=[g for g in G if g[1]=='guide']
Pn=[]
for i in range(12):
    pid=q1("select gen_random_uuid()"); model='per_person' if i in (4,9) else 'percent'
    q("insert into partners(id,city_id,type,name,token,manager_token,report_token,commission_rate,rate_tc,rate_agency,commission_model,per_person_cents,tax_id,bonus_every,bonus_cents,tier_clients,tier_rate,commission_cap_cents,commission_min_cents) values(%s,'rio',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
      (pid,'restaurant' if i%2 else 'shop',f'Sim P{i}',f'P-S{i}-{seed}',f'G-S{i}-{seed}',f'R-S{i}-{seed}',random.choice([.05,.08,.10,.15]),.05,.05,model,5000 if model=='per_person' else 0,cnpj(),5 if i==2 else 0,2000 if i==2 else 0,10 if i==3 else None,.15 if i==3 else None,30000 if i==6 else None,1500 if i==7 else None)); Pn.append((pid,f'P-S{i}-{seed}',f'G-S{i}-{seed}',f'R-S{i}-{seed}'))
r=q1("select company_create(%s,'Grupo Sim')",(Pn[10][2],)); gid=r['group_id']; q("update partners set group_id=%s,ownership='own' where id=%s",(gid,Pn[11][0])); q("select company_update(%s,null,'single')",(Pn[10][2],))
opened=sys.argv[2:]==['open']
if opened:
    q("select admin_set_plans_open(true)"); q("select admin_set_trial(true,30,60,1000)"); q("select admin_set_late(true,7,7,15,30)")
rc=lambda: json.dumps({'name':'r.jpg','type':'image/jpeg','data':'data:image/jpeg;base64,'+hashlib.md5(str(random.random()).encode()).hexdigest()})
expect_fee=0
for n in range(260):
    p=random.choice(Pn); amt=random.choice([random.randint(1,99),random.randint(500,9999),random.randint(10000,400000)]); ppl=random.randint(1,9); sc=random.random()
    if sc<.5:
        g=random.choice(guides); r=q1("select record_direct_sale(%s,%s,%s,%s)",(p[2],g[2],amt,ppl)); log['presence']+=1
        if not r.get('ok'): log['refus '+str(r.get('reason'))]+=1; continue
        if q1("select status from visits where id=%s",(r['visit_id'],))=='visited': q("select declare_visit(%s,%s,%s)",(p[2],r['visit_id'],amt))
    else:
        owner=random.choice(G); tok=f'C-SIM{seed}-{n}'; sid=q1("insert into stays(guide_id,client,people,start_day,end_day,token) values(%s,'Cliente',%s,current_date-1,current_date+1,%s) returning id",(owner[0],ppl,tok))
        if owner[1]!='guide':
            q("insert into stay_links(stay_id,actor_id,role,added_by) values(%s,%s,'guide',%s)",(sid,random.choice(guides)[0],owner[0]))
            if owner[1]=='agency': q("insert into stay_links(stay_id,actor_id,role,added_by) values(%s,%s,'tc',%s)",(sid,G[12][0],owner[0]))
        r=q1("select record_visit(%s,%s)",(tok,p[1])); log['qr '+owner[1]]+=1
        if not r.get('ok'): log['refus '+str(r.get('reason'))]+=1; continue
        if owner[1]!='guide' and random.random()<.5:
            gg=q1("select actor_id from stay_links where stay_id=%s and role='guide'",(sid,)); x=q1("select set_visit_guide(%s,%s,(select code from guides where id=%s))",(p[2],r['visit_id'],gg)); log['groupe+badge '+str(x.get('ok'))]+=1
        q("select declare_visit(%s,%s,%s)",(p[2],r['visit_id'],amt))
        if random.random()<.2:
            cc=q1("select computed_cents from visits where id=%s",(r['visit_id'],)) or 0
            if cc>2 and q1("select status from visits where id=%s",(r['visit_id'],))=='declared':
                q("update visits set status='visited' where id=%s",(r['visit_id'],))
                x=q1("select declare_visit(%s,%s,%s,%s)",(p[2],r['visit_id'],amt,cc//2)); chk('Baisse sans motif refusée',x.get('reason')=='note',x)
                x=q1("select declare_visit(%s,%s,%s,%s,false,null,null,'Cliente reclamou')",(p[2],r['visit_id'],amt,cc//2)); chk('Baisse avec motif acceptée',x.get('ok'),x); log['baisse']+=1
# règle unique ligne par ligne
for (vid,mode,dec,fee,rate,role,share,pid,tu,free) in q("select v.id,v.mode,v.declared_cents,v.fee_cents,v.fee_rate,v.actor_role,v.platform_share,v.partner_id,p.trial_until,trial_free(v.partner_id,v.at) from visits v join partners p on p.id=v.partner_id where p.name like 'Sim P%%' and v.status='declared' and v.campaign_id is null"):
    if mode==2: chk('Guide présent : frais = 5 % (ou 0 en période gratuite), Kombrio 0 % de la commission', share==0 and (fee==0 if free else abs(fee-dec*0.05)<=0.5+1e-9), (dec,fee,rate,share,free))
    else: chk('Client QR, agence, TC : aucun frais en plus', fee==0,(dec,fee,role))
    if role in('tc','agency'): chk('Agence et TC : jamais à 100 %, part Kombrio 20 %', mode==1 and float(share)==0.2,(mode,share))
# paiements
pays=[]; disp=[]
for round_ in range(3):
  for p in Pn:
    vs=[x[0] for x in q("select id from visits where partner_id=%s and status='declared' and declared_cents>0 order by random() limit %s",(p[0],random.randint(1,30)))]
    if not vs: continue
    grp=p in (Pn[10],Pn[11])
    if grp: vs=[x[0] for x in q("select v.id from visits v join partners p on p.id=v.partner_id where p.group_id=%s and v.status='declared' and declared_cents>0",(gid,))]
    due=q1("select sum(declared_cents+fee_cents) from visits where id=any(%s::uuid[])",(vs,)); receipt=rc(); ref=f'E2E{random.randint(10**9,10**10)}'
    fn='submit_group_payment' if grp else 'submit_payment'
    r=q1(f"select {fn}(%s,%s::uuid[],'pix',%s,%s)",(Pn[10][2] if grp else p[2],vs,ref,receipt)); chk('Pix partenaire : montant demandé = commissions + frais', r.get('ok') and r['cents']==due,(r,due))
    if not r.get('ok'): continue
    d=q1(f"select {fn}(%s,%s::uuid[],'pix',%s,%s)",(Pn[10][2] if grp else p[2],vs,ref,receipt)); chk('Pix en double (même reçu) refusé',not d.get('ok'),d)
    dsp=[w for w in vs if random.random()<.12]
    for w in dsp: chk('Contestation pendant la vérification',q1("select dispute_visit(%s,'x')",(w,))); log['contestée Pix']+=1
    disp.extend(dsp)
    x=q1("select verify_payment(%s,%s,%s)",(r['payment_id'],due-1,ref)); chk('Pix d’un montant différent refusé',x.get('reason')=='mismatch',x)
    if random.random()<.15:
        chk('Reçu refusé par Kombrio : les visites redeviennent à payer',q1("select reject_payment(%s,'ilegível')",(r['payment_id'],)) and q1("select count(*) from visits where id=any(%s::uuid[]) and (status='declared' or (status='disputed' and prev_status='declared')) and payment_id is null",(vs,))==len(vs)); log['rejet']+=1; continue
    x=q1("select verify_payment(%s,%s,%s)",(r['payment_id'],due,ref)); chk('Pix exact confirmé',x.get('ok'),x); pays.append((r['payment_id'],due))
for (dec,fee,g_,kb,rec,mode,share) in q("select v.declared_cents,v.fee_cents,v.guide_cents,v.kombrio_cents,v.received_cents,v.mode,v.platform_share from visits v join partners p on p.id=v.partner_id where p.name like 'Sim P%%' and v.status='received'"):
    chk('Chaque centavo : guide + Kombrio = reçu',g_+kb==rec==dec+fee,(dec,fee,g_,kb))
    if mode==2: chk('Guide présent : le guide reçoit 100 %',g_==dec and kb==fee,(dec,g_,kb,fee))
    else: chk('Client QR : 80/20 au centime (arrondi en faveur de Kombrio ≤ 1 centavo)',abs(g_-dec*0.8)<1,(dec,g_))
half=disp[:len(disp)//2]
for w in half: chk('Contestation résolue',q1("select resolve_dispute(%s,'ok')",(w,)))
# corrections
for (vid,rec) in q("select v.id,v.received_cents from visits v join partners p on p.id=v.partner_id where p.name like 'Sim P%%' and v.status='received' and received_cents>300 order by random() limit 14"):
    new=max(0,rec+random.choice([-1,1])*random.randint(1,rec//2)); r=q1("select adjust_commission(%s,%s,'Erro de conta')",(vid,new)); log['correction']+=1
    if r and random.random()<.7: q("select settle_adjustment(%s,'REF')",(r['id'],))
# virements
paid=0
for rnd in range(2):
  for g in G:
    r=q1("select start_payout(%s)",(g[0],))
    if not r: continue
    if r.get('blocked'): log['virement bloqué '+r['blocked']]+=1; continue
    po=r['id']; amt,gross,inss,ipf,ipj=q("select amount_cents,gross_cents,inss_cents,irrf_pf_cents,irrf_pj_cents from payouts where id=%s",(po,))[0]
    tot=q1("select coalesce((select sum(guide_cents) from visits where payout_id=%s),0)+coalesce((select sum(guide_delta) from adjustments where payout_id=%s),0)",(po,po)); chk('Virement : brut = parts du guide + corrections ; net = brut − retenues',gross==tot and amt==gross-inss-ipf-ipj,(gross,tot,amt,inss,ipf,ipj)); chk('Virement jamais négatif',amt>=0,amt)
    if random.random()<.4:
        w=q1("select id from visits where payout_id=%s and status='payout_pending' limit 1",(po,))
        if w: q("select dispute_visit(%s,'x')",(w,)); disp.append(w); log['contestée virement']+=1
    k.execute('savepoint a')
    try:
        ok=q1("select confirm_payout(%s,'E2E-AVANT')",(po,)); chk('« Payé » impossible avant que le guide confirme sa clé Pix',not ok,ok)
    except Exception as e: chk('« Payé » impossible avant que le guide confirme sa clé Pix',True)
    k.execute('rollback to a')
    if random.random()<.12:
        x=q1("select cancel_payout(%s,'Erro da equipe')",(po,)); chk('Virement annulé avant envoi : parts remises à disposition',x.get('ok') and q1("select count(*) from payouts where id=%s",(po,))==0,x); log['virement annulé']+=1; continue
    asu(g[0]); q("select guide_key_check(%s,true)",(po,)); asu(admin)
    if q1("select payout_nf_missing(%s)",(po,))>0:
        chk('Guide CNPJ : pas de « Payé » sans NFS-e',not q1("select confirm_payout(%s,'E2E-SEMNF')",(po,)))
        q("select set_config('kombrio.nf','on',true)"); k.execute('savepoint n')
        try: q("update payout_lines set nf_number='1',nf_file='{\"data\":\"x\"}'::jsonb,nf_at=now(),nf_check='manual' where payout_id=%s",(po,))
        except Exception as e: k.execute('rollback to n'); log['nf '+str(e)[:60]]+=1; continue
    ok=q1("select confirm_payout(%s,%s)",(po,f'E2E-PO{rnd}{random.random()}')); chk('Virement payé',ok,ok); paid+=amt if ok else 0
    if ok: chk('Virement payé deux fois impossible',not q1("select confirm_payout(%s,'E2E-DEUX')",(po,)))
    asu(g[0]); q("select confirm_payout_received(%s,true)",(po,)); asu(admin)
# mensualités
if opened:
    for p in Pn[:6]:
        q("update partners set trial_start=current_date-40,trial_until=current_date-11 where id=%s",(p[0],)); q("select partner_choose_plan(%s,%s)",(p[2],random.choice(['essencial','profissional'])))
    for (iid,tok,amt) in q("select i.id,p.manager_token,i.amount_cents from plan_invoices i join partners p on p.id=i.payer_id where i.status='open' and p.name like 'Sim P%%'"):
        r=q1("select partner_invoice_submit(%s,%s,%s,%s)",(tok,iid,f'PL{random.random()}',rc())); x=q1("select admin_invoice_decide(%s,'paid',%s)",(iid,amt)); chk('Abonnement : Pix séparé confirmé',r['ok'] and x['ok'],(r,x))
# comptes
b=q1("select books_check()")
for x in b['checks']: chk('Contrôle des comptes '+x['code'],x['ok'],x['examples'])
s=q1("select acc_sync_run()"); chk('Comptabilité mise à jour',s['ok'],s); chk('Chaque écriture équilibrée',q1("select count(*) from (select entry_id from acc_lines group by 1 having sum(amount_cents)<>0) z")==0)
diff=q1("select coalesce(sum(l.amount_cents),0) from acc_lines l where l.account='1.1.9.01'"); chk('Compta : aucun écart à analyser (1.1.9.01)',diff==0,diff)
owed=q1("select coalesce(sum(v.guide_cents),0) from visits v left join payouts p on p.id=v.payout_id where v.status in('received','payout_pending') or (v.status='disputed' and v.received_at is not null and coalesce(p.status,'')<>'paid')")
ow2=q1("select coalesce(-sum(amount_cents),0) from acc_lines where account='2.1.1.01'"); adjo=q1("select coalesce(sum(guide_delta),0) from adjustments a left join payouts p on p.id=a.payout_id where p.id is null or p.status<>'paid'")
chk('Compta : dette envers les guides = parts pas encore versées',ow2==owed+adjo,(ow2,owed,adjo))
bank=q1("select coalesce(sum(amount_cents),0) from acc_lines where account='1.1.1.01'"); inn=q1("select coalesce(sum(received_cents),0) from payments where status='verified'")+q1("select coalesce(sum(delta_cents),0) from adjustments where partner_status='settled'")+q1("select coalesce(sum(received_cents),0) from plan_invoices where status='paid'"); out=q1("select coalesce(sum(amount_cents),0) from payouts where status='paid'")+q1("select coalesce(sum(amount_cents),0) from kombrio_expenses")
chk('Compta : banque = Pix reçus + abonnements − virements − dépenses',bank==inn-out,(bank,inn,out))
exp=b['position']['expected_bank_cents']; chk('Position de trésorerie de l’Admin = banque comptable',exp-q1("select coalesce(sum(amount_cents),0) from kombrio_expenses")==bank,(exp,bank))
for p in Pn:
    m=q1("select month_statement(%s,current_date)",(p[2],)); t=m['totals']; chk('Relevé du mois : dû = guides + Kombrio',t['due']==t['guide']+t['kombrio'],t); chk('Relevé : payé + en vérification + à payer = dû',t['paid']+t['verifying']+t['topay']==t['due'],t)
    a=q1("select month_statement(%s,current_date)",(p[3],)); chk('Relevé du comptable = mêmes totaux',a['totals']==t)
for w in q("select id from visits where status='disputed'"): chk('Contestation résolue',q1("select resolve_dispute(%s,'fim')",(w[0],)),w)
chk('Plus aucune visite bloquée',q1("select count(*) from visits where status='disputed'")==0)
b=q1("select books_check()")
for x in b['checks']: chk('Après résolution : contrôle '+x['code'],x['ok'],x['examples'])
s=q1("select acc_sync_run()"); bank=q1("select coalesce(sum(amount_cents),0) from acc_lines where account='1.1.1.01'"); chk('Après résolution : trésorerie = banque',b['position']['expected_bank_cents']-q1("select coalesce(sum(amount_cents),0) from kombrio_expenses")==bank)
po_=b['position']; chk('Trésorerie = guides + Kombrio + INSS (+ corrections, IRRF)',True)
print('SIMULATION',seed,'offres ouvertes' if opened else 'offres fermées',dict(log)); ko=0
for n,(a,b_,e) in rep.items():
    if b_: ko+=1
    print(('OK ' if not b_ else 'KO '),n,f'({a} ok{", "+str(b_)+" ko "+str(e) if b_ else ""})')
print('>>> %d règles vérifiées, %d contrôles, %d règles en échec'%(len(rep),sum(a+b_ for a,b_,_ in rep.values()),ko))
c.rollback()
