import struct,zlib,sys,pgserver,psycopg2,glob,io,shutil
D=sys.argv[1]  # chemin de la sauvegarde .dump
b=open(D,'rb').read(); p=0
def by(n):
    global p; r=b[p:p+n]; p+=n; return r
def b1(): return by(1)[0]
assert by(5)==b'PGDMP'
v=(b1(),b1(),b1()); isz=b1(); osz=b1(); fmt=b1()
def it():
    s=b1(); n=int.from_bytes(by(isz),'little'); return -n if s else n
def st():
    n=it(); return None if n<0 else by(n).decode()
comp=b1(); [it() for _ in range(7)]; st();st();st(); n=it(); es=[]
for _ in range(n):
    e={}; e['id']=it(); e['had']=it(); st();st(); e['tag']=st(); e['desc']=st(); e['sec']=it(); e['defn']=st(); st(); e['copy']=st(); e['ns']=st(); st(); st()
    if v>=(1,16,0): it()
    st(); st()
    while st() is not None: pass
    f=b1(); e['off']=int.from_bytes(by(osz),'little'); e['f']=f; es.append(e)
print(v,comp,len(es))
db=pgserver.get_server('/tmp/kpg_test'); u=db.get_uri(); c=psycopg2.connect(u); c.autocommit=True; k=c.cursor()
for r in ('anon','authenticated','service_role','supabase_auth_admin'):
    try:k.execute('create role '+r)
    except Exception:pass
k.execute('drop database if exists essai'); k.execute('create database essai'); c.close()
c=psycopg2.connect(u.replace('/postgres?','/essai?')); c.autocommit=True; k=c.cursor(); k.execute("set check_function_bodies=off; set row_security=off")
err=0
for e in es:
    if e['desc']=='ACL': continue   # appliqués à la fin (droits d'accès, sauvegardes depuis le 04/12/2026)
    if e['desc'] in('DEFAULT ACL','ENCODING','STDSTRINGS','SEARCHPATH','DATABASE','COMMENT'): continue
    try:
        k.execute("select set_config('search_path','',false)")
        if e['desc']=='TABLE DATA':
            if e['f']!=2: continue
            p=e['off']; assert b1()==1; it(); o=b''
            while True:
                l=it()
                if l==0: break
                o+=by(l)
            d=zlib.decompress(o) if comp==1 else o
            d=d[:d.rindex(b'\\.')] if b'\\.' in d[-10:] else d
            k.copy_expert(e['copy'],io.BytesIO(d))
        elif e['defn']: k.execute(e['defn'])
    except Exception as x:
        err+=1
        if err<25: print(e['desc'],e['tag'],str(x)[:110].replace('\n',' '))
acl=0; acl_err=0
for e in es:   # droits d'accès : après tous les objets, pour que les essais de droits soient vrais en local
    if e['desc']!='ACL' or not e['defn']: continue
    try: k.execute("select set_config('search_path','',false)"); k.execute(e['defn']); acl+=1
    except Exception: acl_err+=1
print('droits',acl,'(non appliqués',acl_err,')')
print('erreurs',err); k.execute('set search_path=public'); k.execute('select count(*) from pg_proc where pronamespace=\'public\'::regnamespace'); print(k.fetchall())
