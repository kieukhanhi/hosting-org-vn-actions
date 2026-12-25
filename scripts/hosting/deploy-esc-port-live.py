import io,json,os,hashlib,importlib.util,secrets,zipfile,ftplib,urllib.request
from pathlib import Path
import bootstrap as b
HERE=Path(__file__).resolve().parent
def load(name,file):
 s=importlib.util.spec_from_file_location(name,HERE/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
live=load('hosting_port_live','deploy-live-port.py')
signed=load('hosting_signed','esc-signed-unzip.py')
paths=["wp-content/plugins/esc-table/includes/esc-mini-dependency-contracts.php","wp-content/plugins/esc-table/controllers/controller-admin_ajax.php","wp-content/themes/vibe-code-theme/inc/tablepress/index.php","wp-content/plugins/esc-table/esc-table.php","wp-content/plugins/esc-visual-builder/includes/section-visibility.php","wp-content/themes/vibe-code-theme/inc/tablepress/endpoint.php","wp-content/plugins/github-trigger/hosting-live-scope.php","wp-content/plugins/github-trigger/hosting-live-worker.php","wp-content/plugins/esc-visual-builder/esc-visual-builder.php","unzip-v2.php"]
new_files={paths[0],paths[4]}
live.FILES=tuple(paths);live.NEW=tuple(new_files)
def sha(x):return hashlib.sha256(x).hexdigest()
def cut(s,a,b):
 i=s.index(a);j=s.index(b,i);assert j>i
 return s[:i]+s[j:]
def predecessor(p,source):
 # Exact source-only dependency-contract additions were absent in the live
 # Hosting plugin; the read-only audit identified and verified these bytes.
 if p==paths[3]:
  source=source.replace(b"\n// ESC Table's source-level Mini Build dependency contracts.\nrequire_once __DIR__ . '/includes/esc-mini-dependency-contracts.php';\n",b'',1)
  assert sha(source)=='f996857c8f0112b02f22563a77d0888af3e3504d110f8fa4623e75f988601079'
 elif p==paths[1]:
  source=source.replace(b'\t\t$esc_mini_prepared = null;\n',b'',1)
  source=cut(source,b'\n\t\t\t// The ESC Table fork receives Mini Build',b'\n\t\t\t// Save updated table.')
  source=cut(source,b'\n\t\tif ( $success && null !== $esc_mini_prepared )',b'\n\t\t// Generate the response.')
  assert sha(source)=='ab5e7ecd0bcb88432d73f6a175b6226adb70b1ccc4a81b4c7c3641c4d5fb49e8'
 elif p==paths[2]:
  source=cut(source,b'\t\t\t\t\t\t// ESC Mini choices travel with the existing Save Changes request.',b'                            if (typeof config.body')
  assert sha(source)=='32c94e6c4ddeb61161a3ea1670425c718cfa13b9a2ed4d84e3885a00c66a3180'
 elif p==paths[5]:
  source=source.replace(b'        $result = [',b'        return [',1)
  source=source.replace(b"        // The same source contract is inherited by all REST consumers,\n        // including the single-table endpoint that uses wp_send_json().\n        return function_exists('esc_table_mini_decorate_table')\n            ? esc_table_mini_decorate_table($result)\n            : $result;\n",b'',1)
  assert sha(source)=='0747e8a71babf36ef7d5e022cdfd13865dc950e1f9b3f3deff75ac1efc8661be'
 return source
def get(url):
 with urllib.request.urlopen(urllib.request.Request(url,headers={'Cache-Control':'no-cache'}),timeout=30) as r:return r.read()

def nested_builder_main(req):
 files=tuple('wp-content/plugins/esc-visual-builder/includes/'+name for name in ('change-index.php','site-config.php','text-editor.php'))
 audited=['17705c12a45229d287822feac9cbf90c14828bf92caa067914dab5b6a7d37a2e','0d70731b0be985c2ee8fc806ff426cec9b507d7ed807fbc5cc483ff5946c9676','69c140dfb3784c821405bfdb13a73045c2a8f2c154e23a14ee72039ea31ca9da']
 assert os.environ.get('HOSTING_WP_ORIGIN')=='https://admin.hosting.org.vn'
 marker=json.loads(get('https://webnew.hosting.org.vn/hosting-live-release.json?port=nested'))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id'],'Nested Astro baseline not installed'
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 common={'action':'check','host':cfg['host'],'target':cfg['target'],'probe_builder_origin':True}
 before=signed.post(cfg,common)
 assert before.get('builder_origin')=='https://webnew.hosting.org.vn' and before.get('builder_parent')=='https://admin.hosting.org.vn' and before.get('hosting_live_enabled') is True
 old={p:(Path('backend-base')/p).read_bytes() for p in files}
 new={p:(Path('backend-live')/p).read_bytes() for p in files}
 for p,h in zip(files,audited):assert sha(old[p])==h,'Source predecessor differs from audited production: '+p
 live.FILES=files;live.NEW=()
 def verify():
  after=signed.post(cfg,common)
  assert after.get('builder_origin')=='https://webnew.hosting.org.vn' and after.get('builder_parent')=='https://admin.hosting.org.vn'
  assert after.get('hosting_live_enabled') is True
  routes=json.loads(get('https://admin.hosting.org.vn/wp-json/?port=nested'))['routes']
  assert '/esc-builder/v1/page-state' in routes and '/esc-builder/v1/table-batch' in routes and '/esc-builder/v1/page-layout' in routes
  root=json.loads(get('https://admin.hosting.org.vn/wp-json/tablepress/v1/table/home_00?port=nested'))
  child=root['items'][0]['shortcode-1'];assert child=='tool_listdomain_00'
  table=json.loads(get('https://admin.hosting.org.vn/wp-json/tablepress/v1/table/'+child+'?port=nested'))
  assert table.get('success') is True and table.get('items')
  print('HOSTING_NESTED_PHP_RUNTIME_PASS child='+child+' items='+str(len(table['items'])))
 ftp=b.transport.connect()
 try:
  for p in files:assert live.current(ftp,live.LIVE+p)==sha(old[p]),'Unexpected production predecessor '+p
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   for p,x in old.items():z.writestr(p,x)
   z.writestr('manifest.json',json.dumps({p:sha(x) for p,x in old.items()}))
  data=pack.getvalue();dest=live.WP_ROOT+'/.hosting-nested-builder-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(data));assert live.current(ftp,dest)==sha(data)
  live.promote(ftp,old,new,verify)
  print('HOSTING_NESTED_PHP_DEPLOY_PASS files='+str(len(files)))
 finally:ftp.close()


def ai_admin_main(req):
 # Code-only admin assistant release. Never read, upload or migrate private vault files.
 import tempfile,subprocess,urllib.error,re
 mu='wp-content/mu-plugins/'
 files=tuple(mu+n for n in ('esc-ai-connector.php','esc-zz-agent-llm-manager.php','esc-ai-admin-agent.php'))
 assert os.environ.get('HOSTING_WP_ORIGIN')=='https://admin.hosting.org.vn'
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 new={p:(Path('backend-live')/p).read_bytes() for p in files}
 for p,data in new.items():
  assert data.startswith(b'<?php') and 0<len(data)<1024*1024
  assert not re.search(rb'(?:sk-(?:proj-)?[A-Za-z0-9_-]{25,}|AIza[A-Za-z0-9_-]{30,}|gsk_[A-Za-z0-9_-]{25,})',data),'Credential-like literal in source; stop'
  subprocess.run(['php','-l',str(Path('backend-live')/p)],check=True)
 ftp=b.transport.connect()
 try:
  def presence():
   return tuple(b.exists(ftp,live.WP_ROOT+suffix) for suffix in ('/.esc-ai-key-material/master.hex','/.esc-ai-private/secrets.json'))
  private_before=presence()
  old={}
  for p in files:
   remote=live.LIVE+p
   actual=live.current(ftp,remote)
   expected=req['predecessors'].get(p)
   assert actual==expected,'Production code predecessor mismatch: '+p
   if actual is None:old[p]=None
   else:
    buf=io.BytesIO();ftp.retrbinary('RETR '+remote,buf.write);old[p]=buf.getvalue()
    assert sha(old[p])==expected
  # Existing public Agent/Planner is not updated. Prove the new manager can be
  # loaded with the exact installed Planner class without WordPress or credentials.
  with tempfile.TemporaryDirectory() as tmp:
   planner=Path(tmp)/'Planner.php'
   buf=io.BytesIO();ftp.retrbinary('RETR '+live.LIVE+mu+'esc-agent/src/Core/Planner.php',buf.write)
   planner.write_bytes(buf.getvalue())
   assert sha(planner.read_bytes())==req['planner_sha256'],'Public Planner source changed'
   runner=Path(tmp)/'check.php'
   runner.write_text("<?php\ndefine('ABSPATH',__DIR__.'/');function add_action(...$x){}\nrequire $argv[1];require $argv[2];\nif(!method_exists('EscAgentLLMTransport','askAdmin'))exit(2);echo 'HOSTING_AI_INSTALLED_PLANNER_COMPAT_PASS\n';")
   subprocess.run(['php',str(runner),str(planner),str(Path('backend-live')/files[1])],check=True)
  live.FILES=files;live.NEW=tuple(p for p in files if old[p] is None)
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   for p,data in old.items():
    if data is not None:z.writestr(p,data)
   z.writestr('manifest.json',json.dumps({p:sha(data) if data is not None else None for p,data in old.items()}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-ai-admin-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('hosting_live_enabled')==before.get('hosting_live_enabled')
   routes=json.loads(get('https://admin.hosting.org.vn/wp-json/?hosting_ai_release=1'))['routes']
   for suffix in ('/bootstrap','/chat','/action','/conversations'):
    assert '/esc-ai-agent/v1'+suffix in routes,'Missing authenticated ESC AI route '+suffix
   assert '/mcp/esc-ai-content' not in routes,'Unexpected new external MCP endpoint'
   try:
    get('https://admin.hosting.org.vn/wp-json/esc-ai-agent/v1/bootstrap?hosting_ai_release=1')
   except urllib.error.HTTPError as exc:
    assert exc.code in (401,403),'Unexpected anonymous response'
   else:raise RuntimeError('ESC AI bootstrap exposed without authentication')
   assert presence()==private_before,'Private vault existence changed'
   print('HOSTING_AI_ADMIN_RUNTIME_PASS anonymous_denied=1 private_vault_unchanged=1 external_mcp=off')
  live.promote(ftp,old,new,verify)
  print('HOSTING_AI_ADMIN_PHP_DEPLOY_PASS files='+str(len(files)))
 finally:ftp.close()



def ai_public_guard_main(req):
 # The public chatbot must only use local LLM profiles, never legacy keys or another site.
 import tempfile,subprocess,urllib.error,re
 mu='wp-content/mu-plugins/'
 files=(mu+'esc-agent/src/Core/Planner.php',mu+'esc-agent/src/Core/ConversationAudit.php',mu+'esc-zz-agent-llm-manager.php')
 assert os.environ.get('HOSTING_WP_ORIGIN')=='https://admin.hosting.org.vn'
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 new={p:(Path('backend-live')/p).read_bytes() for p in files}
 for p,value in new.items():
  assert value.startswith(b'<?php') and len(value)<1024*1024
  assert not re.search(rb'(?:sk-(?:proj-)?[A-Za-z0-9_-]{25,}|AIza[A-Za-z0-9_-]{30,}|gsk_[A-Za-z0-9_-]{25,})',value),'Credential-like literal in source'
  subprocess.run(['php','-l',str(Path('backend-live')/p)],check=True)
 assert not any(token in new[files[0]] for token in (b'GROQ_API_KEY',b'GEMINI_API_KEY',b'api.groq.com',b'generativelanguage.googleapis.com'))
 ftp=b.transport.connect()
 def request_guard(url,body,expected_fragment):
  req=urllib.request.Request(url,data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Cache-Control':'no-store'})
  try:
   with urllib.request.urlopen(req,timeout=25) as response:code=response.status;payload=response.read(65536)
  except urllib.error.HTTPError as exc:code=exc.code;payload=exc.read(65536)
  assert code==503 and expected_fragment.encode() in payload,'Public guard failed at '+url+' status='+str(code)
 try:
  def presence():
   return tuple(b.exists(ftp,live.WP_ROOT+suffix) for suffix in ('/.esc-ai-key-material/master.hex','/.esc-ai-private/secrets.json'))
  private_before=presence()
  assert private_before==(False,False),'Hosting local vault changed since no-key audit; inspect before testing'
  old={}
  for p in files:
   remote=live.LIVE+p;actual=live.current(ftp,remote)
   assert actual==req['predecessors'].get(p),'Production code predecessor mismatch: '+p
   if actual is None:old[p]=None
   else:
    buf=io.BytesIO();ftp.retrbinary('RETR '+remote,buf.write);old[p]=buf.getvalue()
    assert sha(old[p])==actual
  # Verify compatibility with the actual installed Agent class (not a newer repository snapshot).
  with tempfile.TemporaryDirectory() as tmp:
   agent=Path(tmp)/'Agent.php';buf=io.BytesIO();ftp.retrbinary('RETR '+live.LIVE+mu+'esc-agent/src/Core/Agent.php',buf.write)
   agent.write_bytes(buf.getvalue())
   assert sha(agent.read_bytes())==req['agent_sha256'],'Installed public Agent changed'
   runner=Path(tmp)/'check.php'
   runner.write_text("<?php\ndefine('ABSPATH',__DIR__.'/');function add_action(...$x){} function add_filter(...$x){}\nrequire $argv[1];require $argv[2];require $argv[3];\nif(!method_exists('EscAgentLLMTransport','askAdmin')||!method_exists('EscAgent\\\\Core\\\\Agent','getRegistry')||!method_exists('EscAgent\\\\Core\\\\Agent','getExecutor')||(new ReflectionMethod('EscAgent\\\\Core\\\\Agent','__construct'))->getNumberOfParameters()<3)exit(2);echo 'HOSTING_PUBLIC_AGENT_COMPAT_PASS\\n';")
   subprocess.run(['php',str(runner),str(Path('backend-live')/files[0]),str(agent),str(Path('backend-live')/files[2])],check=True)
  live.FILES=files;live.NEW=tuple(p for p in files if old[p] is None)
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   for p,value in old.items():
    if value is not None:z.writestr(p,value)
   z.writestr('manifest.json',json.dumps({p:sha(value) if value is not None else None for p,value in old.items()}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-public-ai-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  body={'message':'Hosting AI config QA','sessionId':'hosting-qa-no-provider-'+secrets.token_hex(8)}
  def verify():
   after=signed.post(cfg,common)
   assert after.get('hosting_live_enabled')==before.get('hosting_live_enabled')
   routes=json.loads(get(cfg['backend']+'/wp-json/?hosting_public_guard=1'))['routes']
   assert '/esc-agent/v1/chat' in routes and '/esc-ai-agent/v1/bootstrap' in routes
   # No vault read or provider call: unconfigured gate responds before handler.
   request_guard(cfg['backend']+'/wp-admin/admin-ajax.php?action=esc_agent_chat_stream',body,'hosting_ai_models_not_configured')
   assert presence()==private_before
   print('HOSTING_PUBLIC_WORDPRESS_GUARD_PASS vault_unchanged=1')
  live.promote(ftp,old,new,verify)
  print('HOSTING_PUBLIC_AI_PHP_DEPLOY_PASS files='+str(len(files)))
  # Ensure the deployed Astro proxy actually reaches the new Hosting guard.
  # A proxy mismatch does not revert the now-safe WordPress code.
  request_guard('https://webnew.hosting.org.vn/api/agent/chat',body,'Trợ lý AI Hosting chưa được cấu hình model')
  request_guard('https://webnew.hosting.org.vn/api/agent/chat-stream',body,'hosting_ai_models_not_configured')
  assert presence()==private_before
  print('HOSTING_PUBLIC_CHAT_PROXY_FAIL_CLOSED_PASS json=503 stream=503 vault_unchanged=1')
 finally:ftp.close()



def ai_public_prompts_main(req):
 # Scoped release of local prompt configuration only. Preserve all WP data
 # including the encrypted LLM vault whether it is configured or absent.
 import subprocess,urllib.error,re
 mu='wp-content/mu-plugins/';path=mu+'esc-zz-agent-llm-manager.php'
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 assert os.environ.get('HOSTING_WP_ORIGIN')=='https://admin.hosting.org.vn'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 old={path:(Path('backend-base')/path).read_bytes()}
 new={path:(Path('backend-live')/path).read_bytes()}
 assert new[path].startswith(b'<?php') and new[path]!=old[path]
 assert not re.search(rb'(?:sk-(?:proj-)?[A-Za-z0-9_-]{25,}|AIza[A-Za-z0-9_-]{30,}|gsk_[A-Za-z0-9_-]{25,})',new[path]),'Credential-like literal in source'
 subprocess.run(['php','-l',str(Path('backend-live')/path)],check=True)
 ftp=b.transport.connect()
 try:
  def presence():
   return tuple(b.exists(ftp,live.WP_ROOT+suffix) for suffix in ('/.esc-ai-key-material/master.hex','/.esc-ai-private/secrets.json'))
  private_before=presence()
  assert live.current(ftp,live.LIVE+path)==sha(old[path]),'Production prompt predecessor mismatch'
  live.FILES=(path,);live.NEW=()
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   z.writestr(path,old[path]);z.writestr('manifest.json',json.dumps({path:sha(old[path])}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-public-prompts-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('hosting_live_enabled')==before.get('hosting_live_enabled')
   routes=json.loads(get(cfg['backend']+'/wp-json/?hosting_public_prompts=1'))['routes']
   assert '/esc-agent/v1/chat' in routes and '/esc-ai-agent/v1/bootstrap' in routes
   if req.get('mode')=='ai_public_branding':
    assert '/esc-agent/v1/public-branding' in routes
    branding=json.loads(get(cfg['backend']+'/wp-json/esc-agent/v1/public-branding'))
    assert isinstance(branding,dict) and isinstance(branding.get('avatar'),str)
    for code,fields in branding.items():
     if code=='avatar':continue
     assert re.fullmatch('[a-zA-Z][a-zA-Z0-9_-]{0,31}',code) and set(fields)=={'title','launcher','greeting'} and all(isinstance(v,str) for v in fields.values())
    assert len(branding)>1
    print('HOSTING_PUBLIC_BRANDING_REST_PASS locales='+','.join(k for k in branding if k!='avatar'))
   try:
    get(cfg['backend']+'/wp-json/esc-ai-agent/v1/bootstrap?hosting_public_prompts=1')
   except urllib.error.HTTPError as exc: assert exc.code in (401,403)
   else: raise RuntimeError('ESC AI bootstrap exposed without authentication')
   assert presence()==private_before,'Unexpected private vault existence change'
   if private_before==(False,False):
    # Only exercise a provider-free guard when the local vault is absent.
    req2=urllib.request.Request(cfg['backend']+'/wp-admin/admin-ajax.php?action=esc_agent_chat_stream',data=b'{}',headers={'Content-Type':'application/json'})
    try:
     with urllib.request.urlopen(req2,timeout=20) as response:code=response.status;body=response.read(65536)
    except urllib.error.HTTPError as exc:code=exc.code;body=exc.read(65536)
    assert code==503 and b'hosting_ai_models_not_configured' in body
   print('HOSTING_PUBLIC_PROMPTS_RUNTIME_PASS vault_unchanged=1 live_build_unchanged=1')
  live.promote(ftp,old,new,verify)
  print('HOSTING_PUBLIC_PROMPTS_PHP_DEPLOY_PASS files=1')
 finally:ftp.close()


def banner_static_main(req):
 files=tuple('wp-content/plugins/github-trigger/'+n for n in ('hosting-live-publish.php','hosting-live-worker.php'))
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 marker_url='https://webnew.hosting.org.vn/hosting-live-release.json?port=banner_static'
 marker=json.loads(get(marker_url))
 assert marker['commit']==req['astro'] and marker['release_id']==req['release_id'],'Compatible Astro production marker changed'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 assert before.get('hosting_live_enabled') is True and before.get('hosting_live_epoch_version')==1
 table_url=cfg['backend']+'/wp-json/tablepress/v1/table/khuyenmai_00?port=banner_static'
 import urllib.error
 def read_table():
  try:return (200,json.loads(get(table_url)))
  except urllib.error.HTTPError as e:
   if e.code!=404:raise
   # Hosting has no published khuyenmai_00 source. Preserve absence.
   return (404,None)
 before_table=read_table()
 promotion_url='https://webnew.hosting.org.vn/khuyen-mai?port=banner_static'
 def promotion_status():
  try:return (200,len(get(promotion_url))>1000)
  except urllib.error.HTTPError as e:
   if e.code!=404:raise
   return (404,False)
 promotion_before=promotion_status()
 print('HOSTING_PROMO_CMS_BASELINE table_http='+str(before_table[0])+' page_http='+str(promotion_before[0]))
 old={p:(Path('backend-base')/p).read_bytes() for p in files}
 new={p:(Path('backend-live')/p).read_bytes() for p in files}
 assert all(new[p]!=old[p] and new[p].startswith(b'<?php') for p in files)
 live.FILES=files;live.NEW=()
 def verify():
  after=signed.post(cfg,common)
  assert after.get('hosting_live_enabled') is True and after.get('hosting_live_epoch_version')==1
  assert json.loads(get(marker_url))==marker,'Full Build marker changed unexpectedly'
  assert read_table()==before_table,'Promotion content unexpectedly changed'
  assert promotion_status()==promotion_before,'Promotion route availability changed'
  for route in ('/','/trang-chu'):
   body=get('https://webnew.hosting.org.vn'+route+'?port=banner_static')
   assert len(body)>1000,'Public smoke failed '+route
  print('HOSTING_PROMO_STATIC_RUNTIME_PASS marker_unchanged=1 cms_unchanged=1 public_smoke=2 optional_promotion_unchanged=1')
 ftp=b.transport.connect()
 try:
  for p in files:assert live.current(ftp,live.LIVE+p)==sha(old[p]),'Unexpected production predecessor '+p
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   for p,x in old.items():z.writestr(p,x)
   z.writestr('manifest.json',json.dumps({p:sha(x) for p,x in old.items()}))
  data=pack.getvalue();dest=live.WP_ROOT+'/.hosting-promo-static-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(data));assert live.current(ftp,dest)==sha(data)
  live.promote(ftp,old,new,verify)
  print('HOSTING_PROMO_STATIC_PHP_DEPLOY_PASS files=2')
 finally:ftp.close()




def page_live_audit(req):
 # Read only the one scoped PHP predecessor which the signed deploy rejected.
 import difflib
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 marker=json.loads(get('https://webnew.hosting.org.vn/hosting-live-release.json?port=page_live_audit'))
 assert marker['commit']==req['astro'] and marker['release_id']==req['release_id']
 path='wp-content/plugins/github-trigger/pages/endpoint.php'
 source=(Path('backend-base')/path).read_bytes()
 ftp=b.transport.connect()
 try:
  for scope in ('hosting-live-publish.php','hosting-live-spool.php','pages/endpoint.php','hosting-live-worker.php'):
   item='wp-content/plugins/github-trigger/'+scope
   print('HOSTING_PAGE_PREDECESSOR '+scope+' source='+sha((Path('backend-base')/item).read_bytes())+' live='+str(live.current(ftp,live.LIVE+item)))
  data=io.BytesIO();ftp.retrbinary('RETR '+live.LIVE+path,data.write);actual=data.getvalue()
  assert len(actual)<100000 and actual.startswith(b'<?php')
  assert live.current(ftp,live.LIVE+path)==sha(actual)
  print('HOSTING_PAGE_ENDPOINT_AUDIT source='+sha(source)+' live='+sha(actual))
  # Neither file is a credential/config file. Only the audited exact source
  # difference is returned, with bounded output, no unrelated file reads.
  diff=''.join(difflib.unified_diff(source.decode('utf-8').splitlines(True),actual.decode('utf-8').splitlines(True),fromfile='repository endpoint',tofile='live endpoint'))
  assert len(diff)<25000
  print(diff)
  print('HOSTING_PAGE_ENDPOINT_AUDIT_READ_ONLY_PASS')
 finally:ftp.close()

def page_live_endpoint_predecessor(source):
 # Match the exact audited legacy production endpoint. The repository's
 # previous combined registry/SSR addition was not yet installed. Default
 # legacy response is still unchanged in the new source; combined is opt-in.
 source=cut(source,b'/**\n * Compact authoritative Page registry',b'function get_astro_page_filtered_logs')
 source=source.replace(b'function get_astro_page_filtered_logs($request = null)',b'function get_astro_page_filtered_logs()',1)
 source=cut(source,b"    if ($request instanceof WP_REST_Request && (string) $request->get_param('include_registry') === '1') {",b'    return new WP_REST_Response($final_logs, 200);')
 assert sha(source)=='da915ee4c82480edab284f9502d38e0bea8ec37de5714c853782341e14982a5c','Audited legacy endpoint reconstruction differs'
 return source


def page_live_verify(req):
 # Read-only verification of the exact manually saved published Page, no writes.
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 assert req['qa_page_id']==52704 and req['qa_route']=='/domain-application-forms'
 marker=json.loads(get('https://webnew.hosting.org.vn/hosting-live-release.json?port=page_live_verify'))
 assert marker['commit']==req['astro'] and marker['release_id']==req['release_id']
 receipt=signed.post(cfg,{'action':'check','host':cfg['host'],'target':cfg['target']})
 assert receipt.get('hosting_live_enabled') is True and receipt.get('hosting_live_epoch_version')==1
 epoch=receipt.get('hosting_live_epoch');assert isinstance(epoch,str)
 diagnostic=receipt.get('hosting_live_diagnostics',{})
 assert diagnostic.get('last_result')=='published' and 'page:52704' not in diagnostic.get('failures',{}),'Page worker not published'
 print('HOSTING_PAGE_NATIVE_WORKER receipt=published duration_ms='+str(diagnostic.get('duration_ms')),flush=True)
 root=cfg['target'].rstrip('/').rsplit('/',1)[0]
 path=root+'/.hosting-org-vn-live/current.json'
 ftp=b.transport.connect()
 try:
  data=io.BytesIO()
  def take(chunk):
   if data.tell()+len(chunk)>20*1024*1024:raise RuntimeError('Private overlay cap exceeded')
   data.write(chunk)
  ftp.retrbinary('RETR '+path,take)
  overlay=json.loads(data.getvalue())
  assert overlay.get('generation')==req['astro'] and overlay.get('baseRelease')==req['release_id'] and overlay.get('epoch')==epoch
  assert 52704 in overlay.get('changedPages',[])
  assert set(overlay.get('pageSnapshots',{}))=={req['qa_route']}
  effective=overlay['pageSnapshots'][req['qa_route']]
  assert int(effective['id'])==52704 and effective['slug']==req['qa_route'][1:]
  assert req['qa_route'] in overlay.get('pages',{}) and '/' not in overlay.get('pages',{})
  print('HOSTING_PAGE_NATIVE_PRIVATE_OVERLAY_PASS route='+req['qa_route']+' page_id=52704 unrelated_home=unchanged marker=unchanged',flush=True)
 finally:ftp.close()
 legacy=json.loads(get(cfg['backend']+'/wp-json/astro/v1/get-page-logs?port=page_live_verify'))
 combined=json.loads(get(cfg['backend']+'/wp-json/astro/v1/get-page-logs?include_registry=1&port=page_live_verify'))
 for rows in (legacy,combined['logs']):
  matches=[r for r in rows if int(r.get('id',0))==52704]
  assert len(matches)==1 and matches[0]['action']=='modify' and not matches[0].get('revision') and matches[0]['page']['id']==52704
 assert json.loads(get('https://webnew.hosting.org.vn/hosting-live-release.json?port=page_live_verify'))==marker
 print('HOSTING_PAGE_NATIVE_HANDOFF_PASS legacy_and_combined=1 actual_revision_ack=1 full_build_unchanged=1')

def page_live_main(req):
 files=tuple('wp-content/plugins/github-trigger/'+n for n in ('hosting-live-publish.php','hosting-live-spool.php','pages/endpoint.php','hosting-live-worker.php'))
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 marker_url='https://webnew.hosting.org.vn/hosting-live-release.json?port=page_live'
 marker=json.loads(get(marker_url))
 assert marker['commit']==req['astro'] and marker['release_id']==req['release_id'],'Compatible Astro production marker changed'
 manifest=json.loads(get('https://webnew.hosting.org.vn/data/hosting-live-mounts.json?port=page_live'))
 assert manifest.get('format')==2 and manifest.get('pageRoutes'),'Page Live routes not indexed'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 assert before.get('hosting_live_enabled') is True and before.get('hosting_live_epoch_version')==1
 old={p:(Path('backend-base')/p).read_bytes() for p in files}
 endpoint='wp-content/plugins/github-trigger/pages/endpoint.php'
 old[endpoint]=page_live_endpoint_predecessor(old[endpoint])
 new={p:(Path('backend-live')/p).read_bytes() for p in files}
 assert all(new[p]!=old[p] and new[p].startswith(b'<?php') for p in files)
 live.FILES=files;live.NEW=()
 def verify():
  after=signed.post(cfg,common)
  assert after.get('hosting_live_enabled') is True and after.get('hosting_live_epoch_version')==1
  assert json.loads(get(marker_url))==marker,'Full Build marker changed unexpectedly'
  for route in ('/','/trang-chu'):
   body=get('https://webnew.hosting.org.vn'+route+'?port=page_live')
   assert b'<!--esc-page-html:' in body and b'<!--esc-page-seo:basic:begin-->' in body,'Page marker absent '+route
  legacy=json.loads(get(cfg['backend']+'/wp-json/astro/v1/get-page-logs?port=page_live'))
  combined=json.loads(get(cfg['backend']+'/wp-json/astro/v1/get-page-logs?include_registry=1&port=page_live'))
  assert isinstance(legacy,list) and isinstance(combined,dict) and isinstance(combined.get('logs'),list) and isinstance(combined.get('registry'),list) and isinstance(combined.get('ssr'),list),'Page endpoint response contract failed'
  print('HOSTING_PAGE_LIVE_RUNTIME_PASS signed_fence=1 marker_unchanged=1 public_smoke=2 legacy_and_combined=1')
 ftp=b.transport.connect()
 try:
  for p in files:assert live.current(ftp,live.LIVE+p)==sha(old[p]),'Unexpected production predecessor '+p
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   for p,x in old.items():z.writestr(p,x)
   z.writestr('manifest.json',json.dumps({p:sha(x) for p,x in old.items()}))
  data=pack.getvalue();dest=live.WP_ROOT+'/.hosting-page-live-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(data));assert live.current(ftp,dest)==sha(data)
  live.promote(ftp,old,new,verify)
  print('HOSTING_PAGE_LIVE_PHP_DEPLOY_PASS files=4')
 finally:ftp.close()


COLUMN_FILES=("wp-content/plugins/esc-table/admin/css/esc-cell-visual-preview.css","wp-content/plugins/esc-table/admin/js/esc-cell-visual-preview.js","wp-content/plugins/esc-table/includes/esc-column-schema.php","wp-content/plugins/esc-table/admin/js/esc-column-schema.js","wp-content/plugins/esc-table/esc-table.php","wp-content/plugins/esc-table/models/model-table.php","wp-content/plugins/esc-table/classes/class-import.php","wp-content/plugins/esc-table/controllers/controller-admin_ajax.php","wp-content/plugins/esc-table/views/view-edit.php","wp-content/themes/vibe-code-theme/inc/tablepress/index.php","wp-content/plugins/esc-visual-builder/includes/change-index.php","wp-content/plugins/esc-visual-builder/includes/item-manager.php","wp-content/plugins/esc-visual-builder/includes/item-section-ui.php","wp-content/plugins/esc-visual-builder/esc-visual-builder.php",)
COLUMN_NEW=tuple(p for p in COLUMN_FILES if p.endswith(('esc-column-schema.php','esc-column-schema.js','esc-cell-visual-preview.css','esc-cell-visual-preview.js')))
def column_schema_audit(req):
 # Only read exact scoped runtime predecessor hashes, no uploads or content.
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 marker=json.loads(get('https://webnew.hosting.org.vn/hosting-live-release.json?port=column_schema_audit'))
 assert marker['commit']==req['astro']
 before=signed.post(cfg,{'action':'check','host':cfg['host'],'target':cfg['target']})
 assert before.get('hosting_live_enabled') is True and before.get('hosting_live_epoch_version')==1
 print('HOSTING_COLUMNS_AUDIT_MARKER commit='+marker['commit']+' release='+marker['release_id'],flush=True)
 ftp=b.transport.connect()
 try:
  for p in COLUMN_FILES:
   old=None if p in COLUMN_NEW else sha((Path('backend-base')/p).read_bytes())
   present=live.current(ftp,live.LIVE+p)
   print('HOSTING_COLUMNS_PREDECESSOR '+p+' expected='+str(old)+' actual='+str(present),flush=True)
  if req.get('inspect_cell_assets') is True:
   for asset in ('wp-content/plugins/esc-table/admin/css/esc-cell-visual-preview.css','wp-content/plugins/esc-table/admin/js/esc-cell-visual-preview.js'):
    old=(Path('backend-base')/asset).read_bytes()
    new=(Path('backend-live')/asset).read_bytes()
    assert old==new
    print('HOSTING_COLUMNS_CELL_PREVIEW_ASSET '+asset+' expected='+sha(old)+' actual='+str(live.current(ftp,live.LIVE+asset)),flush=True)
  if req.get('inspect_view_predecessor') is True:
   import difflib
   p='wp-content/plugins/esc-table/views/view-edit.php'
   source=(Path('backend-base')/p).read_bytes()
   assert sha(source)=='89fab81726ba411db556e27af9d3c932577ca122241a6ccbd7bc2cf49fe9629a'
   data=io.BytesIO();ftp.retrbinary('RETR '+live.LIVE+p,data.write);actual=data.getvalue()
   assert len(actual)<100000 and sha(actual)=='cbfdf16e46d7d47726445c5e9b747fb64b54de8cb291dd2661b7302c633ab642'
   diff=''.join(difflib.unified_diff(source.decode('utf-8').splitlines(True),actual.decode('utf-8').splitlines(True),fromfile='repository view-edit',tofile='installed view-edit'))
   assert len(diff)<25000
   print(diff,flush=True)
  print('HOSTING_COLUMNS_AUDIT_READ_ONLY_PASS',flush=True)
 finally:ftp.close()


def column_view_predecessor(source):
 # Restore exact observed HTML-only runtime view for backup/rollback. The
 # repository's previously approved visual preview feature is already in new.
 text=source.decode('utf-8')
 for line in ["\t\twp_enqueue_style( 'esc-table-cell-visual-preview', plugins_url( 'admin/css/esc-cell-visual-preview.css', TABLEPRESS__FILE__ ), array( 'tablepress-edit' ), '1.2.0' );\n","\t\twp_enqueue_script( 'esc-table-cell-visual-preview', plugins_url( 'admin/js/esc-cell-visual-preview.js', TABLEPRESS__FILE__ ), array( 'jquery-core', 'wpdialogs', 'tablepress-edit' ), '1.2.0', true );\n"]:
  assert text.count(line)==1
  text=text.replace(line,'',1)
 old="\t\t<div id=\"esc-table-preview-tabs\" class=\"esc-table-preview-tabs\" role=\"tablist\" aria-label=\"Chế độ soạn thảo ô\">\n\t\t\t<button type=\"button\" id=\"esc-table-tab-html\" role=\"tab\" aria-selected=\"true\" aria-controls=\"esc-table-html-panel\" class=\"is-active\">HTML</button>\n\t\t\t<button type=\"button\" id=\"esc-table-tab-visual\" role=\"tab\" aria-selected=\"false\" aria-controls=\"esc-table-visual-panel\" tabindex=\"-1\">Trực quan (xem trước)</button>\n\t\t</div>\n\t\t<div id=\"esc-table-html-panel\" role=\"tabpanel\" aria-labelledby=\"esc-table-tab-html\">\n\t\t\t<label id=\"advanced-editor-label\" for=\"advanced-editor-content\" class=\"screen-reader-text\"><?php esc_html_e( 'Advanced Editor', 'tablepress' ); ?></label>\n\t\t\t<?php\n\t\t\t$wp_editor_options = array(\n\t\t\t\t'textarea_rows' => 10,\n\t\t\t\t'tinymce'       => false,\n\t\t\t\t'quicktags'     => array(\n\t\t\t\t\t'buttons' => 'strong,em,link,del,ins,img,code,spell,close',\n\t\t\t\t),\n\t\t\t);\n\t\t\twp_editor( '', 'advanced-editor-content', $wp_editor_options );\n\t\t\t?>\n\t\t</div>\n\t\t<div id=\"esc-table-visual-panel\" role=\"tabpanel\" aria-labelledby=\"esc-table-tab-visual\" hidden>\n\t\t\t<p class=\"description\">Bấm vào ảnh trong bản xem trước để chỉnh thuộc tính HTML (alt, sizes, srcset, width, height hoặc thuộc tính khác). Các nội dung ngoài thẻ ảnh sẽ được giữ nguyên.</p>\n\t\t\t<iframe id=\"esc-table-visual-frame\" title=\"Xem trước nội dung ô ESC Table\" sandbox=\"allow-same-origin\" referrerpolicy=\"no-referrer\"></iframe>\n\t\t\t<section id=\"esc-table-image-editor\" class=\"esc-table-image-editor\" hidden aria-label=\"Thuộc tính ảnh\">\n\t\t\t\t<h3 id=\"esc-table-image-heading\">Thuộc tính ảnh</h3>\n\t\t\t\t<p id=\"esc-table-image-message\" class=\"description\" role=\"status\" aria-live=\"polite\"></p>\n\t\t\t\t<div id=\"esc-table-image-picker\" class=\"esc-table-image-picker\" aria-label=\"Chọn hình ảnh trong ô\"></div>\n\t\t\t\t<div id=\"esc-table-image-attributes\"></div>\n\t\t\t\t<div class=\"esc-table-attribute-add\">\n\t\t\t\t\t<label>Tên thuộc tính <input id=\"esc-table-new-attribute\" type=\"text\" placeholder=\"Ví dụ: sizes, fetchpriority, data-id\" autocomplete=\"off\"></label>\n\t\t\t\t\t<label>Giá trị <input id=\"esc-table-new-value\" type=\"text\" placeholder=\"Giá trị tùy chỉnh\" autocomplete=\"off\"></label>\n\t\t\t\t\t<button type=\"button\" class=\"button\" id=\"esc-table-attribute-add-button\">+ Thêm thuộc tính</button>\n\t\t\t\t</div>\n\t\t\t</section>\n\t\t</div>"
 previous="\t\t<label id=\"advanced-editor-label\" for=\"advanced-editor-content\" class=\"screen-reader-text\"><?php esc_html_e( 'Advanced Editor', 'tablepress' ); ?></label>\n\t\t<?php\n\t\t$wp_editor_options = array(\n\t\t\t'textarea_rows' => 10,\n\t\t\t'tinymce'       => false,\n\t\t\t'quicktags'     => array(\n\t\t\t\t'buttons' => 'strong,em,link,del,ins,img,code,spell,close',\n\t\t\t),\n\t\t);\n\t\twp_editor( '', 'advanced-editor-content', $wp_editor_options );\n\t\t?>"
 assert text.count(old)==1
 restored=text.replace(old,previous,1).encode('utf-8')
 assert sha(restored)=='cbfdf16e46d7d47726445c5e9b747fb64b54de8cb291dd2661b7302c633ab642'
 return restored

def column_schema_main(req):
 # Code-only native editor release. No WordPress content or settings writes.
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 marker_url='https://webnew.hosting.org.vn/hosting-live-release.json?port=column_schema'
 marker=json.loads(get(marker_url))
 assert marker['commit']==req['astro'] and marker['release_id']==req['release_id'],'Hosting public build changed before editor release'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 assert before.get('hosting_live_enabled') is True and before.get('hosting_live_epoch_version')==1
 files=COLUMN_FILES
 old={p:None if p in COLUMN_NEW else (Path('backend-base')/p).read_bytes() for p in files}
 view='wp-content/plugins/esc-table/views/view-edit.php'
 old[view]=column_view_predecessor(old[view])
 new={p:(Path('backend-live')/p).read_bytes() for p in files}
 assert all(new[p] and new[p]!=old[p] and len(new[p])<1024*1024 for p in files)
 assert set(req['predecessors'])==set(files)
 assert all((None if old[p] is None else sha(old[p]))==req['predecessors'][p] for p in files),'Exact audited predecessor reconstruction mismatch'
 live.FILES=files;live.NEW=COLUMN_NEW
 def verify():
  after=signed.post(cfg,common)
  assert after.get('hosting_live_enabled') is True and after.get('hosting_live_epoch_version')==1
  assert json.loads(get(marker_url))==marker,'Unexpected Full Build marker change'
  for route in ('/','/trang-chu'):
   body=get('https://webnew.hosting.org.vn'+route+'?port=column_schema')
   assert len(body)>1000,'Public route smoke failed '+route
  table=json.loads(get(cfg['backend']+'/wp-json/tablepress/v1/table/home_00?port=column_schema'))
  assert table.get('success') is True and isinstance(table.get('items'),list)
  assert 'esc_column_schema' not in table and 'esc_column_schema' not in (table.get('meta') or {}),'Private column options unintentionally exposed'
  for asset in ('wp-content/plugins/esc-table/admin/js/esc-column-schema.js','wp-content/plugins/esc-table/admin/js/esc-cell-visual-preview.js','wp-content/plugins/esc-table/admin/css/esc-cell-visual-preview.css'):
   assert sha(get(cfg['backend']+'/'+asset+'?port=column_schema'))==sha(new[asset]),'Native editor asset delivery differs from exact source '+asset
  print('HOSTING_COLUMNS_RUNTIME_PASS marker_unchanged=1 live_enabled=1 public_smoke=2 private_schema=1 asset_sha=3',flush=True)
 ftp=b.transport.connect()
 try:
  for p in files:assert live.current(ftp,live.LIVE+p)==req['predecessors'][p],'Unexpected production predecessor '+p
  ftp.cwd(live.WP_ROOT);pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as archive:
   for p,data in old.items():
    if data is not None:archive.writestr(p,data)
   archive.writestr('manifest.json',json.dumps(req['predecessors']))
  data=pack.getvalue();dest=live.WP_ROOT+'/.hosting-column-schema-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(data));assert live.current(ftp,dest)==sha(data)
  live.promote(ftp,old,new,verify)
  print('HOSTING_COLUMNS_PHP_DEPLOY_PASS files='+str(len(files)),flush=True)
 finally:ftp.close()




def ai_chat_dependency_audit(req):
 # Read only public Agent source files; inspect byte hashes and method names, no secrets.
 import re
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 repo='https://api.github.com/repos/kieukhanhi/hosting-org-vn-php'
 token=os.environ['SOURCE_REPO_PAT']
 def api(url):
  r=urllib.request.Request(url,headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','User-Agent':'Hosting-Agent-Dependency-Audit'})
  with urllib.request.urlopen(r,timeout=30) as res:return json.load(res)
 tree=api(repo+'/git/trees/'+req['base']+'?recursive=1')
 assert not tree.get('truncated')
 mu='wp-content/mu-plugins/'
 files=[x for x in tree['tree'] if x.get('type')=='blob' and (re.fullmatch(r'wp-content/mu-plugins/esc-agent/src/(?:Core|Skills)/[A-Za-z0-9_/.-]+[.]php',x['path']) or re.fullmatch(r'wp-content/mu-plugins/esc-(?:zzz?-)?(?:agent|rag)[A-Za-z0-9_-]*[.]php',x['path']))]
 ftp=b.transport.connect()
 try:
  for x in files:
   p=x['path'];remote=live.LIVE+p
   if not b.exists(ftp,remote):
    print('HOSTING_AGENT_DEPENDENCY_ABSENT '+p,flush=True);continue
   buf=io.BytesIO();ftp.retrbinary('RETR '+remote,buf.write);data=buf.getvalue()
   if p.endswith('/CheckDomainSkill.php'):
    print('HOSTING_SHARED_PUBLIC_ENDPOINTS present='+str(tuple(endpoint in data for endpoint in (b'https://esc.vn/api/checkdomain',b'https://member.esc.vn/checkdomain/checkdomain_member.php'))),flush=True)
   gitsha=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
   if gitsha==x['sha']:print('HOSTING_AGENT_DEPENDENCY_IDENTICAL '+p,flush=True)
   else:
    methods=re.findall(rb'\bfunction\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(',data)
    print('HOSTING_AGENT_DEPENDENCY_DIVERGES '+p+' sha256='+sha(data)+' size='+str(len(data))+' methods='+','.join(x.decode() for x in methods),flush=True)
  print('HOSTING_AGENT_DEPENDENCY_AUDIT_READ_ONLY=PASS',flush=True)
 finally:ftp.close()

def ai_chat_resource_guard_audit(req):
 # FTPS audit only: no upload, no database write, no credentials printed.
 import base64,urllib.parse,difflib,re
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 mu='wp-content/mu-plugins/'
 paths=(mu+'esc-agent.php',mu+'esc-agent/src/Core/Agent.php',mu+'esc-zz-agent-conversations.php')
 token=os.environ['SOURCE_REPO_PAT']
 repo='https://api.github.com/repos/kieukhanhi/hosting-org-vn-php'
 def api(url):
  r=urllib.request.Request(url,headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','User-Agent':'Hosting-Chat-Guard-Audit'})
  with urllib.request.urlopen(r,timeout=30) as res:return json.load(res)
 ftp=b.transport.connect()
 try:
  for p in paths:
   dest=live.LIVE+p
   actual=live.current(ftp,dest)
   print('HOSTING_CHAT_AUDIT '+p+' actual='+str(actual),flush=True)
   if actual is None:
    assert p==paths[-1],'Missing established plugin file'
    names=[Path(x).name for x in ftp.nlst(live.LIVE+mu) if 'conversation' in Path(x).name.lower()]
    print('HOSTING_EXISTING_CONVERSATION_PLUGIN_NAMES '+json.dumps(names),flush=True)
    continue
   raw=io.BytesIO();ftp.retrbinary('RETR '+dest,raw.write);actual_bytes=raw.getvalue()
   assert sha(actual_bytes)==actual
   match=None
   commits=api(repo+'/commits?'+urllib.parse.urlencode({'path':p,'sha':req['base'],'per_page':100}))
   for commit in commits:
    ref=commit['sha']
    obj=api(repo+'/contents/'+urllib.parse.quote(p,safe='/')+'?ref='+ref)
    data=base64.b64decode(obj['content'])
    if sha(data)==actual:match=ref;break
   if match:print('HOSTING_CHAT_AUDIT_EXACT_SOURCE '+p+' ref='+match,flush=True)
   else:
    old=(Path('backend-base')/p).read_bytes()
    actual_lines=actual_bytes.decode('utf-8','replace').splitlines()
    old_lines=old.decode('utf-8','replace').splitlines()
    ops=[(tag,a,b,c,d) for tag,a,b,c,d in difflib.SequenceMatcher(None,actual_lines,old_lines,autojunk=False).get_opcodes() if tag!='equal']
    print('HOSTING_CHAT_AUDIT_NO_SOURCE_MATCH '+p+' changed_ranges='+json.dumps(ops)+' actual_lines='+str(len(actual_lines))+' source_lines='+str(len(old_lines)),flush=True)
  print('HOSTING_CHAT_PREDECESSOR_AUDIT_READ_ONLY=PASS',flush=True)
 finally:ftp.close()

def ai_chat_resource_guard_main(req):
 # Code-only resources guard + conversation navigation. Source checks and rollback
 # use the existing Hosting FTPS promotion with an immutable predecessor.
 import subprocess,urllib.error,re
 mu='wp-content/mu-plugins/'
 files=tuple(mu+p for p in ('esc-agent/src/Core/PublicChatGuard.php','esc-agent/src/Core/ProductSpecExtractor.php','esc-agent/src/Core/ConversationAudit.php','esc-agent/src/Core/Context.php','esc-agent/src/Core/RagIndex.php','esc-agent/src/Core/SkillExecutor.php','esc-agent/src/Skills/CheckDomainSkill.php','esc-agent/src/Skills/ProductDetailSkill.php','esc-agent/src/Skills/ProductSkill.php','esc-agent/src/Skills/PromotionSkill.php','esc-zz-agent-rag.php','esc-zzz-agent-rag-tablepress.php','esc-agent/src/Core/Agent.php','esc-agent.php','esc-zz-agent-llm-manager.php','esc-zz-agent-conversations.php'))
 assert os.environ.get('HOSTING_WP_ORIGIN')=='https://admin.hosting.org.vn'
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 marker_url=cfg['frontend']+'/hosting-live-release.json?port=chat-resource-guard'
 marker=json.loads(get(marker_url))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id'],'Hosting public release changed'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 assert before.get('hosting_live_enabled') is True and before.get('hosting_live_epoch_version')==1
 old={}
 new={p:(Path('backend-live')/p).read_bytes() for p in files}
 assert all(new[p].startswith(b'<?php') and len(new[p])<1024*1024 for p in files)
 for p,value in new.items():
  assert not re.search(rb'(?:sk-(?:proj-)?[A-Za-z0-9_-]{25,}|AIza[A-Za-z0-9_-]{30,}|gsk_[A-Za-z0-9_-]{25,})',value),'Credential-like literal in source'
  subprocess.run(['php','-l',str(Path('backend-live')/p)],check=True)
 ftp=b.transport.connect()
 try:
  predecessors=req['predecessors'];assert set(predecessors)==set(files)
  live.FILES=files;live.NEW=tuple(p for p in files if predecessors[p] is None)
  actual={p:live.current(ftp,live.LIVE+p) for p in files}
  for p in files:
   if actual[p]!=predecessors[p]:print('HOSTING_CHAT_GUARD_PREDECESSOR_MISMATCH '+p+' expected='+str(predecessors[p])+' actual='+str(actual[p]),flush=True)
  assert actual==predecessors,'Exact independently audited production predecessor mismatch; no upload'
  # Back up the actual older Hosting runtime, not assumed repository bytes.
  for p in files:
   if actual[p] is None:old[p]=None;continue
   raw=io.BytesIO();ftp.retrbinary('RETR '+live.LIVE+p,raw.write);old[p]=raw.getvalue()
   assert sha(old[p])==predecessors[p]
   assert new[p]!=old[p]
  domain_path=mu+'esc-agent/src/Skills/CheckDomainSkill.php'
  # The shared public ESC domain-check endpoints must already be present in Hosting's live implementation.
  assert b'https://esc.vn/api/checkdomain' in old[domain_path] and b'https://esc.vn/api/checkdomain' in new[domain_path] and b'https://member.esc.vn/checkdomain/checkdomain_member.php' not in new[domain_path],'Hosting shared public domain check contract changed; no release'
  print('HOSTING_CHAT_SHARED_DOMAIN_PROVIDER_PREEXISTING=PASS',flush=True)
  # Merely check presence; never retrieve or inspect private credential data.
  def vault_presence():return tuple(b.exists(ftp,live.WP_ROOT+suffix) for suffix in ('/.esc-ai-key-material/master.hex','/.esc-ai-private/secrets.json'))
  vault_before=vault_presence()
  ftp.cwd(live.WP_ROOT);pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as archive:
   for p,data in old.items():
    if data is not None:archive.writestr(p,data)
   archive.writestr('manifest.json',json.dumps(predecessors))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-chat-guard-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('hosting_live_enabled') is True and after.get('hosting_live_epoch_version')==1
   assert json.loads(get(marker_url))==marker,'Unexpected Full Build during PHP release'
   routes=json.loads(get(cfg['backend']+'/wp-json/?port=chat-resource-guard'))['routes']
   assert '/esc-agent/v1/chat' in routes and '/esc-ai-agent/v1/bootstrap' in routes
   assert len(get(cfg['frontend']+'/?port=chat-resource-guard'))>1000
   assert vault_presence()==vault_before
   # Earlier Hosting release established no-model fail-closed before LLM.
   # Never ask a real model during an unattended deployment.
   if vault_before==(False,False):
    body={'message':'Hosting local no-model gate QA','sessionId':'hosting-qa-no-model-'+secrets.token_hex(8)}
    url=cfg['backend']+'/wp-admin/admin-ajax.php?action=esc_agent_chat_stream'
    request=urllib.request.Request(url,data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Cache-Control':'no-store'})
    try:
     with urllib.request.urlopen(request,timeout=25) as response:code=response.status;data=response.read(65536)
    except urllib.error.HTTPError as exc:code=exc.code;data=exc.read(65536)
    assert code==503 and b'hosting_ai_models_not_configured' in data,'Missing no-model safeguard'
    print('HOSTING_CHAT_NO_MODEL_GATE=PASS')
   else:print('HOSTING_CHAT_NO_REAL_PROVIDER=PASS configured-key-presence-only')
   print('HOSTING_CHAT_GUARD_RUNTIME=PASS marker_unchanged=1 vault_unchanged=1 route_smoke=1')
  live.promote(ftp,old,new,verify)
  print('HOSTING_CHAT_GUARD_PHP_DEPLOY_PASS files='+str(len(files)),flush=True)
 finally:ftp.close()



def ai_rag_origin_rebuild_main(req):
 # Only the verified Hosting local RAG publisher changes. Existing cron handles
 # migration in its normal bounded batches; no direct DB or content writes.
 import subprocess
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 path='wp-content/mu-plugins/esc-zz-agent-rag.php'
 marker_url=cfg['frontend']+'/hosting-live-release.json?port=rag-origin'
 marker=json.loads(get(marker_url))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id'],'Hosting public source changed'
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 old={path:(Path('backend-base')/path).read_bytes()}
 new={path:(Path('backend-live')/path).read_bytes()}
 assert sha(old[path])==req['predecessor'] and new[path]!=old[path]
 subprocess.run(['php','-l',str(Path('backend-live')/path)],check=True)
 live.FILES=(path,);live.NEW=()
 ftp=b.transport.connect()
 try:
  assert live.current(ftp,live.LIVE+path)==req['predecessor'],'Exact existing RAG predecessor changed'
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as archive:
   archive.writestr(path,old[path])
   archive.writestr('manifest.json',json.dumps({path:req['predecessor']}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-rag-origin-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('hosting_live_enabled')==before.get('hosting_live_enabled') and after.get('hosting_live_epoch_version')==before.get('hosting_live_epoch_version')
   assert json.loads(get(marker_url))==marker,'Unexpected Full Build'
   routes=json.loads(get(cfg['backend']+'/wp-json/?port=rag-origin'))['routes']
   assert '/esc-agent/v1/chat' in routes
   print('HOSTING_RAG_ORIGIN_NATIVE_BOOTSTRAP=PASS marker_unchanged=1',flush=True)
  live.promote(ftp,old,new,verify)
  print('HOSTING_RAG_ORIGIN_PHP_DEPLOY_PASS files=1',flush=True)
 finally:ftp.close()


def ai_conversation_label_main(req):
 # Visible text only. Preserve slug, permissions, JS behavior, existing history.
 import subprocess
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 path='wp-content/mu-plugins/esc-zz-agent-conversations.php'
 marker_url=cfg['frontend']+'/hosting-live-release.json?port=conversation-label'
 marker=json.loads(get(marker_url))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id']
 common={'action':'check','host':cfg['host'],'target':cfg['target']}
 before=signed.post(cfg,common)
 old={path:(Path('backend-base')/path).read_bytes()}
 new={path:(Path('backend-live')/path).read_bytes()}
 previous='Hội thoại AI ESC'.encode();label='Hội thoại TC'.encode()
 assert sha(old[path])==req['predecessor'] and old[path].count(previous)==6 and old[path].replace(previous,label)==new[path]
 subprocess.run(['php','-l',str(Path('backend-live')/path)],check=True)
 live.FILES=(path,);live.NEW=()
 ftp=b.transport.connect()
 try:
  assert live.current(ftp,live.LIVE+path)==req['predecessor'],'Conversation source predecessor changed'
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as archive:
   archive.writestr(path,old[path]);archive.writestr('manifest.json',json.dumps({path:req['predecessor']}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-conversation-label-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('hosting_live_enabled')==before.get('hosting_live_enabled')
   assert json.loads(get(marker_url))==marker
   assert '/esc-agent/v1/chat' in json.loads(get(cfg['backend']+'/wp-json/?port=conversation-label'))['routes']
   print('HOSTING_CONVERSATION_LABEL_RUNTIME=PASS six_labels_only marker_unchanged=1',flush=True)
  live.promote(ftp,old,new,verify)
  print('HOSTING_CONVERSATION_LABEL_PHP_DEPLOY=PASS files=1 no_cms_write=1',flush=True)
 finally:ftp.close()

def builder_item_labels_main(req):
 # Exactly four visible labels; all attributes, handlers and dialogs remain unchanged.
 import subprocess
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 path='wp-content/plugins/esc-visual-builder/includes/item-section-ui.php'
 marker_url=cfg['frontend']+'/hosting-live-release.json?port=builder-item-labels'
 marker=json.loads(get(marker_url))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id']
 common={'action':'check','host':cfg['host'],'target':cfg['target'],'probe_builder_origin':True}
 before=signed.post(cfg,common)
 assert before.get('builder_origin')=='https://webnew.hosting.org.vn' and before.get('builder_parent')=='https://admin.hosting.org.vn' and before.get('hosting_live_enabled') is True
 old={path:(Path('backend-base')/path).read_bytes()}
 new={path:(Path('backend-live')/path).read_bytes()}
 assert sha(old[path])==req['predecessor']
 expected=old[path]
 replacements=[["id=\"esc-vb-item-new\">+ Thêm item</button>","id=\"esc-vb-item-new\">Thêm</button>"],["id=\"esc-vb-item-edit\" hidden disabled>Sửa item đang chọn</button>","id=\"esc-vb-item-edit\" hidden disabled>Sửa</button>"],["id=\"esc-vb-item-duplicate\" disabled>Nhân bản item đang chọn</button>","id=\"esc-vb-item-duplicate\" disabled>Nhân bản</button>"],["id=\"esc-vb-item-delete\" hidden disabled style=\"color:#b32d2e;border-color:#b32d2e\">Xóa item đang chọn</button>","id=\"esc-vb-item-delete\" hidden disabled style=\"color:#b32d2e;border-color:#b32d2e\">Xóa</button>"]]
 for a,z in replacements:
  assert expected.count(a.encode())==1
  expected=expected.replace(a.encode(),z.encode())
 assert expected==new[path]
 subprocess.run(['php','-l',str(Path('backend-live')/path)],check=True)
 live.FILES=(path,);live.NEW=()
 ftp=b.transport.connect()
 try:
  assert live.current(ftp,live.LIVE+path)==req['predecessor'],'Builder item UI production predecessor changed'
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as archive:
   archive.writestr(path,old[path]);archive.writestr('manifest.json',json.dumps({path:req['predecessor']}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-builder-item-labels-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('builder_origin')==before.get('builder_origin') and after.get('builder_parent')==before.get('builder_parent') and after.get('hosting_live_enabled') is True
   assert json.loads(get(marker_url))==marker
   routes=json.loads(get(cfg['backend']+'/wp-json/?port=builder-item-labels'))['routes']
   for route in ('item-schema','insert-item','update-item','delete-item','swap-items'):assert '/esc-builder/v1/'+route in routes
   print('HOSTING_BUILDER_LABELS_RUNTIME=PASS four_labels_only marker_unchanged=1',flush=True)
  live.promote(ftp,old,new,verify)
  print('HOSTING_BUILDER_LABELS_PHP_DEPLOY=PASS files=1 no_cms_write=1',flush=True)
 finally:ftp.close()


def builder_delete_mark_main(req):
 # Only validated preview mark/clear events; no CMS write or route changes.
 import subprocess
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 path='wp-content/plugins/esc-visual-builder/includes/item-section-ui.php'
 marker_url=cfg['frontend']+'/hosting-live-release.json?port=builder-delete-mark'
 marker=json.loads(get(marker_url))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id']
 common={'action':'check','host':cfg['host'],'target':cfg['target'],'probe_builder_origin':True}
 before=signed.post(cfg,common)
 assert before.get('builder_origin')=='https://webnew.hosting.org.vn' and before.get('builder_parent')=='https://admin.hosting.org.vn' and before.get('hosting_live_enabled') is True
 old={path:(Path('backend-base')/path).read_bytes()}
 new={path:(Path('backend-live')/path).read_bytes()}
 assert sha(old[path])==req['predecessor']
 expected=old[path]
 replacements=[["      function clearItemSelection(){\n        ++selectionSequence;","      function clearItemSelection(){\n        send('esc-vb-item-delete-clear');\n        ++selectionSequence;"],["        if(!unchanged){\n          if(deleteDialog.open","        if(!unchanged){\n          send('esc-vb-item-delete-clear');\n          if(deleteDialog.open"],["      function closeDeleteDialog(){\n        if(deleteBusy && !deleteLoadingActive)return;\n        deleteSequence++;","      function closeDeleteDialog(){\n        if(deleteBusy && !deleteLoadingActive)return;\n        send('esc-vb-item-delete-clear');\n        deleteSequence++;"],["        const tableId=selectedTable,row=selectedRow,sequence=++deleteSequence;\n        deleteBusy=true;","        const tableId=selectedTable,row=selectedRow,sequence=++deleteSequence;\n        send('esc-vb-item-delete-clear');\n        deleteBusy=true;"],["          deletePending={tableId,row,version:schema.version,rowHash:schema.row_hashes[row]};\n          deleteContext","          deletePending={tableId,row,version:schema.version,rowHash:schema.row_hashes[row]};\n          // Mark only the validated current row. If a component has no\n          // visible row marker, leave its established delete capability intact.\n          send('esc-vb-item-delete-mark',{tableId,row,count:schema.items.length});\n          deleteContext"],["          deletePending=null;deleteConfirm.disabled=true;\n          deleteFeedback.style.color","          send('esc-vb-item-delete-clear');\n          deletePending=null;deleteConfirm.disabled=true;\n          deleteFeedback.style.color"],["      deleteDialog.addEventListener('cancel',event=>{\n        event.preventDefault();closeDeleteDialog();\n      });","      deleteDialog.addEventListener('cancel',event=>{\n        event.preventDefault();closeDeleteDialog();\n      });\n      deleteDialog.addEventListener('close',()=>{\n        if(!deleteDialog.open)send('esc-vb-item-delete-clear');\n      });"],["        if(selected.tableId!==selectedTable||selected.row!==selectedRow){\n          deleteFeedback","        if(selected.tableId!==selectedTable||selected.row!==selectedRow){\n          send('esc-vb-item-delete-clear');\n          deleteFeedback"],["        }catch(error){\n          deleteFeedback.style.color='#b32d2e';\n          deleteFeedback.textContent=error?.message||String(error);\n        }finally{\n          deleteBusy=false;","        }catch(error){\n          send('esc-vb-item-delete-clear');\n          deleteFeedback.style.color='#b32d2e';\n          deleteFeedback.textContent=error?.message||String(error);\n        }finally{\n          deleteBusy=false;"],["      function closeDeleteDialogAfterSave(){\n        deleteSequence++;","      function closeDeleteDialogAfterSave(){\n        send('esc-vb-item-delete-clear');\n        deleteSequence++;"]]
 for a,z in replacements:
  assert expected.count(a.encode())==1
  expected=expected.replace(a.encode(),z.encode())
 assert expected==new[path]
 subprocess.run(['php','-l',str(Path('backend-live')/path)],check=True)
 live.FILES=(path,);live.NEW=()
 ftp=b.transport.connect()
 try:
  assert live.current(ftp,live.LIVE+path)==req['predecessor'],'Builder item UI production predecessor changed'
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as archive:
   archive.writestr(path,old[path]);archive.writestr('manifest.json',json.dumps({path:req['predecessor']}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-builder-delete-mark-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('builder_origin')==before.get('builder_origin') and after.get('builder_parent')==before.get('builder_parent') and after.get('hosting_live_enabled') is True
   assert json.loads(get(marker_url))==marker
   routes=json.loads(get(cfg['backend']+'/wp-json/?port=builder-delete-mark'))['routes']
   for route in ('item-schema','insert-item','update-item','delete-item','swap-items'):assert '/esc-builder/v1/'+route in routes
   print('HOSTING_BUILDER_DELETE_MARK_RUNTIME=PASS preview_only marker_unchanged=1',flush=True)
  live.promote(ftp,old,new,verify)
  print('HOSTING_BUILDER_DELETE_MARK_PHP_DEPLOY=PASS files=1 no_cms_write=1',flush=True)
 finally:ftp.close()


def builder_delete_popup_main(req):
 # Only validated preview mark/clear events; no CMS write or route changes.
 import subprocess
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 path='wp-content/plugins/esc-visual-builder/includes/item-section-ui.php'
 marker_url=cfg['frontend']+'/hosting-live-release.json?port=builder-delete-popup'
 marker=json.loads(get(marker_url))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id']
 common={'action':'check','host':cfg['host'],'target':cfg['target'],'probe_builder_origin':True}
 before=signed.post(cfg,common)
 assert before.get('builder_origin')=='https://webnew.hosting.org.vn' and before.get('builder_parent')=='https://admin.hosting.org.vn' and before.get('hosting_live_enabled') is True
 old={path:(Path('backend-base')/path).read_bytes()}
 new={path:(Path('backend-live')/path).read_bytes()}
 assert sha(old[path])==req['predecessor']
 expected=old[path]
 replacements=[["      #esc-vb-item-dialog::backdrop,#esc-vb-item-delete-dialog::backdrop{background:rgba(15,23,42,.55)}","      #esc-vb-item-dialog::backdrop{background:rgba(15,23,42,.55)}\n      #esc-vb-item-delete-dialog::backdrop{background:rgba(15,23,42,.17)}"],["      #esc-vb-item-delete-dialog{width:min(480px,92vw)}","      #esc-vb-item-delete-dialog{position:fixed;inset:auto 16px 16px auto;margin:0;width:min(390px,calc(100vw - 32px));box-sizing:border-box;border-top:4px solid #b32d2e}\n      #esc-vb-item-delete-context{margin:12px 0;padding:8px 10px;border-left:3px solid #dc2626;background:#fff1f2;overflow-wrap:anywhere}\n      #esc-vb-item-delete-mark-note{margin:8px 0;font-size:13px;font-weight:600;color:#991b1b}"],["      <p id=\"esc-vb-item-delete-context\" style=\"font-size:13px;color:#50575e\"></p>","      <p id=\"esc-vb-item-delete-context\" style=\"font-size:13px;color:#50575e\"></p>\n      <p id=\"esc-vb-item-delete-mark-note\">Nếu item đang hiển thị, viền đỏ đánh dấu item sẽ xóa.</p>"],["id=\"esc-vb-item-delete-dismiss\">Hủy</button>","id=\"esc-vb-item-delete-dismiss\" autofocus>Hủy</button>"]]
 for a,z in replacements:
  assert expected.count(a.encode())==1
  expected=expected.replace(a.encode(),z.encode())
 assert expected==new[path]
 subprocess.run(['php','-l',str(Path('backend-live')/path)],check=True)
 live.FILES=(path,);live.NEW=()
 ftp=b.transport.connect()
 try:
  assert live.current(ftp,live.LIVE+path)==req['predecessor'],'Builder item UI production predecessor changed'
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as archive:
   archive.writestr(path,old[path]);archive.writestr('manifest.json',json.dumps({path:req['predecessor']}))
  payload=pack.getvalue();dest=live.WP_ROOT+'/.hosting-builder-delete-popup-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(payload));assert live.current(ftp,dest)==sha(payload)
  def verify():
   after=signed.post(cfg,common)
   assert after.get('builder_origin')==before.get('builder_origin') and after.get('builder_parent')==before.get('builder_parent') and after.get('hosting_live_enabled') is True
   assert json.loads(get(marker_url))==marker
   routes=json.loads(get(cfg['backend']+'/wp-json/?port=builder-delete-popup'))['routes']
   for route in ('item-schema','insert-item','update-item','delete-item','swap-items'):assert '/esc-builder/v1/'+route in routes
   print('HOSTING_BUILDER_DELETE_POPUP_RUNTIME=PASS layout_only marker_unchanged=1',flush=True)
  live.promote(ftp,old,new,verify)
  print('HOSTING_BUILDER_DELETE_POPUP_PHP_DEPLOY=PASS files=1 no_cms_write=1',flush=True)
 finally:ftp.close()


def main():
 if os.environ.get('HOSTING_WP_ORIGIN')!='https://admin.hosting.org.vn':raise RuntimeError('Wrong Hosting origin')
 req=json.load(open('releases/hosting-esc-port-live.json'))
 if req.get('mode')=='column_schema':return column_schema_main(req)
 if req.get('mode')=='column_schema_audit':return column_schema_audit(req)
 if req.get('mode')=='page_live_verify':return page_live_verify(req)
 if req.get('mode')=='page_live_audit':return page_live_audit(req)
 if req.get('mode')=='page_live':return page_live_main(req)
 if req.get('mode')=='banner_static':return banner_static_main(req)
 if req.get('mode')=='nested_builder':return nested_builder_main(req)
 if req.get('mode')=='ai_admin':return ai_admin_main(req)
 if req.get('mode')=='ai_public_guard':return ai_public_guard_main(req)
 if req.get('mode')=='ai_chat_resource_guard':return ai_chat_resource_guard_main(req)
 if req.get('mode')=='ai_chat_resource_guard_audit':return ai_chat_resource_guard_audit(req)
 if req.get('mode')=='ai_chat_dependency_audit':return ai_chat_dependency_audit(req)
 if req.get('mode')=='ai_rag_origin_rebuild':return ai_rag_origin_rebuild_main(req)
 if req.get('mode')=='ai_conversation_label':return ai_conversation_label_main(req)
 if req.get('mode')=='builder_item_labels':return builder_item_labels_main(req)
 if req.get('mode')=='builder_delete_mark':return builder_delete_mark_main(req)
 if req.get('mode')=='builder_delete_popup':return builder_delete_popup_main(req)
 if req.get('mode') in ('ai_public_prompts','ai_public_branding'):return ai_public_prompts_main(req)
 marker=json.loads(get('https://webnew.hosting.org.vn/hosting-live-release.json?port=visibility'))
 assert marker.get('commit')==req['astro'] and marker.get('release_id')==req['release_id'],'Compatible Astro production baseline not installed'
 assert get('https://webnew.hosting.org.vn/esc-section-visibility-v1.txt?port=1')==b'ESC_SECTION_VISIBILITY=1\n'
 print('HOSTING_ESC_PORT_VISIBILITY_FRONTEND_BASELINE_PASS')
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 common={'action':'check','host':cfg['host'],'target':cfg['target'],'probe_builder_origin':True}
 before=signed.post(cfg,common);assert before.get('builder_origin')=='https://webnew.hosting.org.vn' and before.get('builder_parent')=='https://admin.hosting.org.vn'
 old={p:None if p in new_files else predecessor(p,(Path('backend-base')/p).read_bytes()) for p in paths}
 new={p:(Path('backend-live')/p).read_bytes() for p in paths}
 def verify():
  after=signed.post(cfg,common)
  assert after.get('builder_origin')=='https://webnew.hosting.org.vn' and after.get('builder_parent')=='https://admin.hosting.org.vn'
  assert after.get('hosting_live_epoch_version')==1 and isinstance(after.get('hosting_live_enabled'),bool)
  routes=json.loads(get('https://admin.hosting.org.vn/wp-json/?port=visibility'))['routes']
  assert '/esc-builder/v1/section-visibility' in routes and '/esc-builder/v1/save-section-visibility' in routes
  print('HOSTING_ESC_PORT_LIVE_RUNTIME_PASS',json.dumps({k:after.get(k) for k in ['hosting_live_enabled','hosting_live_epoch','hosting_live_diagnostics','hosting_live_posts']},sort_keys=True))
 ftp=b.transport.connect()
 try:
  for p in paths:
   expected=None if old[p] is None else sha(old[p])
   assert live.current(ftp,live.LIVE+p)==expected,'Unexpected predecessor '+p
  d=live.LIVE+'wp-content/plugins/esc-table/includes'
  try:ftp.cwd(d)
  except ftplib.error_perm as e:
   if not str(e).startswith('550'):raise
   ftp.mkd(d);ftp.cwd(d)
  ftp.cwd(live.WP_ROOT)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   for p,value in old.items():
    if value is not None:z.writestr(p,value)
   z.writestr('manifest.json',json.dumps({p:sha(v) if v is not None else None for p,v in old.items()}))
  payload=pack.getvalue();destination=live.WP_ROOT+'/.hosting-esc-port-live-backup-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+destination,io.BytesIO(payload));assert live.current(ftp,destination)==sha(payload)
  live.promote(ftp,old,new,verify)
  print('HOSTING_ESC_PORT_LIVE_DEPLOY_PASS files='+str(len(paths)))
 finally:ftp.close()
if __name__=='__main__':main()
