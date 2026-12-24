import gzip,io,json,time,urllib.request,urllib.error
from urllib.parse import urlsplit
import bootstrap as b
root='/domains/admin.hosting.org.vn/.esc-rag-index'
allowed=('webnew.hosting.org.vn','hosting.org.vn','www.hosting.org.vn')
ftp=b.transport.connect()
def snapshot():
 if not b.exists(ftp,root+'/ready.json'):return None,False
 ready=io.BytesIO();ftp.retrbinary('RETR '+root+'/ready.json',ready.write)
 return json.loads(ready.getvalue()),b.exists(ftp,root+'/build.json')
def request(url):
 try:
  with urllib.request.urlopen(urllib.request.Request(url,headers={'Cache-Control':'no-cache','User-Agent':'Hosting-RAG-Worker-QA'}),timeout=15) as res:
   res.read(1024);return str(res.status)
 except urllib.error.HTTPError as exc:return str(exc.code)
 except (urllib.error.URLError,TimeoutError):return 'timeout'
try:
 if 'SNAPSHOT_ONLY' in open('requests/hosting-chat-resource-live-qa.txt').read():
  state,active=snapshot();progress={}
  if active:
   buf=io.BytesIO();ftp.retrbinary('RETR '+root+'/build.json',buf.write)
   meta=json.loads(buf.getvalue());progress={k:int(meta.get(k,0)) for k in ('offset','indexed','skipped','started')}
  print('HOSTING_RAG_SNAPSHOT active='+str(active)+' progress='+json.dumps(progress)+' ready_origin='+str((state or {}).get('origin','missing'))+' ready_documents='+str((state or {}).get('documents',0))+' ready_at='+str((state or {}).get('indexed_at','missing')),flush=True)
  raise SystemExit(0)
 last_status=('initial','initial')
 for attempt in range(24):
  state,active=snapshot()
  origin=urlsplit((state or {}).get('origin','')).hostname
  if state is not None and origin in allowed and not active and state.get('foreign_origin_documents_ignored')==0:break
  if attempt%4==0:
   progress={}
   if active:
    buf=io.BytesIO();ftp.retrbinary('RETR '+root+'/build.json',buf.write)
    meta=json.loads(buf.getvalue())
    progress={k:int(meta.get(k,0)) for k in ('offset','indexed','skipped','started')}
   print('HOSTING_RAG_REBUILD_PENDING check='+str(attempt+1)+' progress='+json.dumps(progress)+' wp_rest_status='+last_status[0]+' wp_cron_status='+last_status[1],flush=True)
  # Use WordPress's own scheduler and cron lock, never invoke arbitrary
  # hooks directly or create a parallel index-building implementation.
  last_status=(request('https://admin.hosting.org.vn/wp-json/?hosting_rag_origin_check='+str(time.time_ns())),request('https://admin.hosting.org.vn/wp-cron.php?doing_wp_cron'))
  time.sleep(6)
 else:
  print('HOSTING_RAG_READBACK=PENDING official worker not yet complete',flush=True);raise SystemExit(2)
 hosts={};chunks=0
 for name in ftp.nlst(root):
  name=name.rsplit('/',1)[-1]
  if not name.startswith('search-') or not name.endswith('.json.gz'):continue
  data=io.BytesIO();ftp.retrbinary('RETR '+root+'/'+name,data.write)
  assert len(data.getvalue())<=25*1024*1024
  with gzip.GzipFile(fileobj=io.BytesIO(data.getvalue())) as f:raw=f.read(128*1024*1024+1)
  assert len(raw)<=128*1024*1024
  index=json.loads(raw)
  for chunk in (index.get('chunks') or {}).values():
   host=urlsplit(chunk.get('url','')).hostname
   hosts[host]=hosts.get(host,0)+1;chunks+=1
 assert chunks>0 and int(state.get('documents',0))>0,'Local published index unexpectedly empty'
 assert all(h==origin for h in hosts),'Stale or foreign RAG origin remains'
 print('HOSTING_RAG_READBACK=PASS chunks='+str(chunks)+' documents='+str(state.get('documents',0))+' origin='+str(origin)+' local_only=1',flush=True)
finally:ftp.close()
