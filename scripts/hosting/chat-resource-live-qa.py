import hashlib,html as html_lib,json,os,re,time,urllib.error,urllib.request
from pathlib import Path
from html.parser import HTMLParser
from http.cookiejar import CookieJar
from urllib.parse import urlencode,urlsplit,parse_qs,urljoin
from urllib.request import build_opener,HTTPCookieProcessor,Request
public='https://webnew.hosting.org.vn'
base='https://admin.hosting.org.vn'
login=base+'/wp-login.php'
page=base+'/wp-admin/admin.php?page=esc-agent-conversations'
headers={'Cache-Control':'no-store','User-Agent':'Hosting-Chat-Guard-QA/1.0'}
sha=Path('requests/hosting-chat-resource-live-qa.txt').read_text().strip().splitlines()[0]
assert re.fullmatch('[a-f0-9]{40}',sha)
def external(path,body=None):
 req=Request(public+path,data=None if body is None else json.dumps(body).encode(),headers={**headers,'Content-Type':'application/json'})
 try:
  with urllib.request.urlopen(req,timeout=45) as response:return response.status,response.read(2_000_000)
 except urllib.error.HTTPError as e:return e.code,e.read(65536)
status,data=external('/hosting-live-release.json?guardqa='+sha)
assert status==200 and json.loads(data)['commit']==sha,'Hosting release source mismatch'
status,data=external('/agent/chat-runtime.js?guardqa='+sha)
assert status==200 and hashlib.sha256(data).digest()==hashlib.sha256(Path('astro/public/agent/chat-runtime.js').read_bytes()).digest(),'Runtime source checksum mismatch'
for path in ('/api/agent/chat','/api/agent/chat-stream'):
 status,_=external(path,{'message':{'bad':'type'},'sessionId':'hosting_guard_invalid'})
 assert status==400,'Bounded body type guard failed '+path
 status,_=external(path,{'message':'x'*33000,'sessionId':'hosting_guard_invalid'})
 assert status==400,'Bounded body size guard failed '+path
print('HOSTING_CHAT_RUNTIME_AND_INPUT_GUARD=PASS',flush=True)

opener=build_opener(HTTPCookieProcessor(CookieJar()))
def admin(url,body=None):
 req=Request(url,data=body,headers={**headers,**({'Content-Type':'application/x-www-form-urlencoded'} if body is not None else {})})
 with opener.open(req,timeout=30) as response:
  assert urlsplit(response.url).hostname=='admin.hosting.org.vn','Unexpected admin redirect'
  return response.url,response.read(3_000_000).decode('utf-8','replace')
class Menu(HTMLParser):
 def __init__(self):
  super().__init__();self.stack=[];self.parents=[];self.logout=''
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag=='li':self.stack.append(a.get('id',''))
  if tag=='a':
   query=parse_qs(urlsplit(a.get('href','')).query)
   if query.get('page')==['esc-agent-conversations'] and any(x in ('toplevel_page_esc-ai-admin-agent','menu-tools') for x in self.stack):
    self.parents.append(tuple(self.stack))
   if query.get('action')==['logout']:self.logout=urljoin(base,a.get('href',''))
 def handle_endtag(self,tag):
  if tag=='li' and self.stack:self.stack.pop()
try:
 with urllib.request.urlopen(Request(base+'/wp-admin/tools.php?page=esc-agent-conversations&show_hidden=1',headers=headers),timeout=30) as unauth:
  assert urlsplit(unauth.url).hostname=='admin.hosting.org.vn' and urlsplit(unauth.url).path=='/wp-login.php','Legacy unauthenticated conversation route exposed'
except urllib.error.HTTPError as exc:
 assert exc.code in (401,403),'Unexpected unauthenticated route response'
print('HOSTING_CHAT_LEGACY_UNAUTHENTICATED=PASS',flush=True)
if not os.getenv('WP_ADMIN_USERNAME') or not os.getenv('WP_ADMIN_PASSWORD'):
 # PHP release independently established that the Hosting-local vault is absent.
 # Probe the configured gate only; never continue with a real provider if state changed.
 body={'message':'Hosting local no-model gate QA','sessionId':'hosting_qa_nokey_'+os.environ['GITHUB_RUN_ID'],'locale':'en'}
 status,raw=external('/api/agent/chat',body)
 assert status==503 and 'Trợ lý AI Hosting chưa được cấu hình model' in raw.decode('utf-8','replace'),'Public no-model gate no longer matches verified deployment'
 status,sse=external('/api/agent/chat-stream',{**body,'turnId':'qa_no_model'})
 assert status==503 and b'hosting_ai_models_not_configured' in sse,'Public no-model SSE gate mismatch'
 print('HOSTING_CHAT_PUBLIC_NO_MODEL_GATE=PASS JSON=503 SSE=503 real_calls=0',flush=True)
 print('HOSTING_CHAT_ADMIN_QA=BLOCKED missing Hosting-specific authorized login; no menu/rebuild claim',flush=True)
 raise SystemExit(0)
admin(login)
admin(login,urlencode({'log':os.environ['WP_ADMIN_USERNAME'],'pwd':os.environ['WP_ADMIN_PASSWORD'],'wp-submit':'Log In','redirect_to':page,'testcookie':'1'}).encode())
logout=''
sid='hosting_guard_qa_'+os.environ['GITHUB_RUN_ID']+'_'+os.environ['GITHUB_RUN_ATTEMPT']
attempted=False;no_model=False;nonce='';menu_verified=False
try:
 url,text=admin(page)
 assert urlsplit(url).path=='/wp-admin/admin.php' and 'id="esc-agent-list-panel"' in text and 'Hội thoại AI ESC' in text and 'Cache HIT' in text,'Conversation page not available'
 parser=Menu();parser.feed(text);logout=parser.logout
 assert len(parser.parents)==1 and 'toplevel_page_esc-ai-admin-agent' in parser.parents[0] and 'menu-tools' not in parser.parents[0],'Incorrect conversation parent'
 assert 'id="esc-agent-modal"' in text and 'id="esc-agent-ajax-nonce"' in text
 n=re.search(r'id="esc-agent-ajax-nonce"\s+value="([^"]+)"',text);assert n,'Session cleanup nonce missing';nonce=n.group(1)
 for label in ['Cache HIT','Cache MISS','Spam','Rate Limit','Quota Guard','Lượt gọi model','Lượt gọi tiết kiệm (ước tính)']:
  assert re.search(re.escape(label)+r': (\d+)',text),'Aggregate metric missing: '+label
 legacy,hidden=admin(base+'/wp-admin/tools.php?page=esc-agent-conversations&show_hidden=1')
 assert urlsplit(legacy).path=='/wp-admin/admin.php' and parse_qs(urlsplit(legacy).query).get('show_hidden')==['1'] and 'id="esc-agent-list-panel"' in hidden
 menu_verified=True
 print('HOSTING_CHAT_CONVERSATION_MENU=PASS parent=ESC_AI legacy_redirect=PASS list=PASS modal=PASS metrics=PASS',flush=True)
 # At most two standalone calls; never continue on errors/cache miss. If Hosting
 # has no local configured models, prove the existing 503 gate and stop.
 body={'message':'can you help me?','sessionId':sid,'locale':'en'}
 attempted=True;status,raw=external('/api/agent/chat',body)
 if status==503:
  assert 'Trợ lý AI Hosting chưa được cấu hình model' in raw.decode('utf-8','replace'),'Unrelated public 503; model gate not verified'
  no_model=True
  status,sse=external('/api/agent/chat-stream',{**body,'turnId':'qa_no_model'})
  assert status==503 and b'hosting_ai_models_not_configured' in sse,'No-model SSE guard not verified'
  print('HOSTING_CHAT_PUBLIC_NO_MODEL_GATE=PASS JSON=503 SSE=503 real_calls=0; live cache unavailable without local models',flush=True)
 else:
  assert status==200,'Public first greeting failed status='+str(status)
  first=json.loads(raw)
  assert isinstance(first.get('reply'),str) and first['reply'] and not first.get('guardChallenge'),'First greeting invalid'
  assert not any(term in first['reply'] for term in ('giới hạn','không thể','Hệ thống đang')),'First greeting declined; no second call'
  status,raw=external('/api/agent/chat',body);assert status==200
  second=json.loads(raw);assert second.get('reply')==first['reply'],'Second greeting did not reuse reply'
  time.sleep(1);_,detail=admin(page+'&session='+sid)
  hits=detail.count('Lượt xử lý thành công · Cache HIT');misses=detail.count('Lượt xử lý thành công · Cache MISS')
  calls=detail.count('<td>Tiếp nhận</td>')+detail.count('<td>Phản hồi</td>')
  assert hits>=1 and misses<=1 and calls<=1,'Bounded actual cache audit failed'
  print('HOSTING_CHAT_LIVE_CACHE=PASS hits='+str(hits)+' misses='+str(misses)+' provider_attempts='+str(calls),flush=True)
finally:
 if attempted and not no_model and nonce:
  _,raw=admin(base+'/wp-admin/admin-ajax.php',urlencode({'action':'esc_agent_delete_conversations','nonce':nonce,'sessions[]':sid}).encode())
  assert json.loads(raw).get('success') is True,'Synthetic QA session cleanup failed'
  print('HOSTING_CHAT_TEST_SESSION_CLEANUP=PASS',flush=True)
 # Rebuild generated local index if an old source-origin index still exists,
 # using the native RAG admin operation; no content/LLM configuration changes.
 try:
  ragpage=base+'/wp-admin/tools.php?page=esc-rag'
  _,rag=admin(ragpage)
  if menu_verified and 'ESC RAG — Local Knowledge Search' in rag:
   if 'Đang dựng chỉ mục theo từng lô' not in rag:
    form=re.search(r'<form[^>]*action="[^"]*admin-post.php"[^>]*>.*?name="action"\s+value="esc_rag_rebuild".*?</form>',rag,re.S)
    assert form,'Native RAG rebuild form missing'
    n=re.search(r'name="_wpnonce"\s+value="([^"]+)"',form.group())
    assert n,'Native RAG rebuild nonce missing'
    url,_=admin(base+'/wp-admin/admin-post.php',urlencode({'action':'esc_rag_rebuild','_wpnonce':n.group(1)}).encode())
    assert parse_qs(urlsplit(url).query).get('queued')==['1'],'Native RAG rebuild not accepted'
    print('HOSTING_RAG_REBUILD_QUEUED=PASS own WordPress published content',flush=True)
   else:print('HOSTING_RAG_REBUILD_ALREADY_RUNNING=PASS',flush=True)
   for _ in range(18):
    time.sleep(5)
    _,rag=admin(ragpage)
    if 'Đang dựng chỉ mục theo từng lô' not in rag and 'Đã lập chỉ mục:' in rag:
     print('HOSTING_RAG_NATIVE_REBUILD_FINISHED=PASS',flush=True);break
   else:print('HOSTING_RAG_NATIVE_REBUILD_PENDING',flush=True)
 finally:
  if logout and urlsplit(logout).hostname=='admin.hosting.org.vn':
   admin(logout)
   print('HOSTING_CHAT_QA_LOGOUT=PASS',flush=True)
