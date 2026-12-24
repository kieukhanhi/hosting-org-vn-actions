import gzip,io,json
from urllib.parse import urlsplit
import bootstrap as b
root='/domains/admin.hosting.org.vn/.esc-rag-index'
ftp=b.transport.connect()
try:
  if not b.exists(ftp,root+'/ready.json'):
    print('HOSTING_RAG_READBACK=PENDING no_ready_index');raise SystemExit(0)
  ready=io.BytesIO();ftp.retrbinary('RETR '+root+'/ready.json',ready.write)
  state=json.loads(ready.getvalue())
  hosts={};chunks=0
  for name in ftp.nlst(root):
    name=name.rsplit('/',1)[-1]
    if not name.startswith('search-') or not name.endswith('.json.gz'):continue
    data=io.BytesIO();ftp.retrbinary('RETR '+root+'/'+name,data.write)
    assert len(data.getvalue())<=25*1024*1024
    with gzip.GzipFile(fileobj=io.BytesIO(data.getvalue())) as f: raw=f.read(128*1024*1024+1)
    assert len(raw)<=128*1024*1024
    index=json.loads(raw)
    for chunk in (index.get('chunks') or {}).values():
      host=urlsplit(chunk.get('url','')).hostname
      hosts[host]=hosts.get(host,0)+1;chunks+=1
  if b.exists(ftp,root+'/build.json'):
    print('HOSTING_RAG_READBACK=PENDING rebuild_active')
  elif chunks==0:
    print('HOSTING_RAG_READBACK=EMPTY published_documents='+str(state.get('documents',0)))
  else:
    assert all(h in ('webnew.hosting.org.vn','hosting.org.vn','www.hosting.org.vn') for h in hosts),'Stale cross-site index origins remain'
    print('HOSTING_RAG_READBACK=PASS chunks='+str(chunks)+' documents='+str(state.get('documents',0))+' local_only=1')
finally:ftp.close()
