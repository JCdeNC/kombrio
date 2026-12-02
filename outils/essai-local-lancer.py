import psycopg2,sys,pgserver,os,re
db=pgserver.get_server('/tmp/kpg_test'); u=db.get_uri().replace('/postgres?','/essai?')
def run(f):
    c=psycopg2.connect(u); c.autocommit=True; k=c.cursor()
    s=open(f).read(); s='\n'.join(l for l in s.split('\n') if not l.startswith('\\'))
    try:
        k.execute(s)
        try: r=k.fetchall()
        except Exception: r=''
        print('OK',os.path.basename(f),str(r)[:500])
    except Exception as e: print('>>',os.path.basename(f),str(e).split('CONTEXT')[0][:900].strip())
    c.close()
for f in sys.argv[1:]: run(f)
