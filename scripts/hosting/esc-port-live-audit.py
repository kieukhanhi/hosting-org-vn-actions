import hashlib,importlib.util,pathlib,os,io,json
import bootstrap as b
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
env=load('hostenv','scripts/hosting/with-hosting-env.py');os.environ['ENV_FILE']=env.normalize(os.environ['ENV_FILE'],os.environ['HOSTING_WP_ORIGIN'],os.environ['ASTRO_FTP_TARGET'])
signed=load('signed','scripts/hosting/esc-signed-unzip.py');c=signed.configuration();assert c['host']=='webnew.hosting.org.vn' and c['backend']=='https://admin.hosting.org.vn'
state=signed.post(c,{'action':'check','host':c['host'],'target':c['target']})
print('HOSTING_PRE_LIVE_RECEIPT',json.dumps({k:state.get(k) for k in ['hosting_live_epoch_version','hosting_live_epoch','hosting_live_groups','hosting_live_tables','hosting_live_posts','hosting_live_enabled','hosting_live_diagnostics']},sort_keys=True))

# ESC AI admin deployment audit: code files only; no reads of vault data.
if pathlib.Path('requests/hosting-esc-port-live-audit.txt').read_text().strip().startswith('mode=ai_admin'):
 paths=[pathlib.Path('wp-content/mu-plugins')/n for n in ('esc-agent.php','esc-ai-admin-agent.php','esc-ai-connector.php','esc-ai-key-manager.php','esc-zz-agent-llm-manager.php')]
 paths += [p.relative_to('backend') for p in sorted(pathlib.Path('backend/wp-content/mu-plugins/esc-agent/src').rglob('*.php'))]
 f=b.transport.connect()
 try:
  for p in paths:
   remote='/domains/admin.hosting.org.vn/public_html/'+str(p)
   if not b.exists(f,remote):
    print('HOSTING_AI_CODE',json.dumps({'path':str(p),'installed':False}));continue
   buf=io.BytesIO();f.retrbinary('RETR '+remote,buf.write);local=pathlib.Path('backend')/p;data=buf.getvalue()
   print('HOSTING_AI_CODE',json.dumps({'path':str(p),'installed':True,'sha256':hashlib.sha256(data).hexdigest(),'source_equal':local.is_file() and data==local.read_bytes()}))
   if p.name=='esc-zz-agent-llm-manager.php':
    body=data.decode('utf-8');start=body.index("add_action('plugins_loaded'");end=body.index('}, 20);',start)+len('}, 20);');fragment=body[start:end];assert len(fragment)<2500 and 'API_KEY' not in fragment and 'sk-' not in fragment
    print('HOSTING_AI_PUBLIC_HOOK',json.dumps(fragment))
    print('HOSTING_AI_LLM_CAPABILITIES',json.dumps({k:v in data for k,v in {'admin_transport':b'function askAdmin(', 'admin_lane':b"'admin' =>",'configuration_page':b'function esc_llm_admin_page(', 'global_context':b'function esc_llm_global_context(', 'user_context':b'function esc_llm_user_context('}.items()}))
   if p.name not in ('esc-ai-key-manager.php','esc-zz-agent-llm-manager.php'):
    legacy=[k for k,v in {'groq_constant':b'GROQ_API_KEY','gemini_constant':b'GEMINI_API_KEY','groq_provider':b'api.groq.com','gemini_provider':b'generativelanguage.googleapis.com'}.items() if v in data]
    if legacy:print('HOSTING_AI_LEGACY_PROVIDER_PATH',json.dumps({'path':str(p),'flags':legacy}))
   if p.name=='Planner.php':
    print('HOSTING_AI_PUBLIC_LEGACY_PATH',json.dumps({k:v in data for k,v in {'groq_constant':b'GROQ_API_KEY','gemini_constant':b'GEMINI_API_KEY','groq_provider':b'api.groq.com','gemini_provider':b'generativelanguage.googleapis.com'}.items()}))
   if p.name=='esc-agent.php':
    print('HOSTING_AI_PUBLIC_ENTRY',json.dumps({k:v in data for k,v in {'rest_chat':b"'/chat'",'stream_ajax':b'esc_agent_chat_stream'}.items()}))
   if p.name=='esc-ai-connector.php':
    print('HOSTING_AI_CONNECTOR_CAPABILITIES',json.dumps({n:('function '+n+'(').encode() in data for n in ['esc_ai_connector_audit','esc_ai_connector_update_post','esc_ai_connector_with_internal_actor','esc_ai_connector_create_post_draft','esc_ai_connector_set_taxonomy_seo','esc_ai_connector_publish_post']}))
  # Existence only. Never download, print, decrypt or copy any secret material.
  for suffix,name in (('/.esc-ai-key-material/master.hex','master'),('/.esc-ai-private/secrets.json','vault')):
   print('HOSTING_AI_PRIVATE_PRESENCE',json.dumps({'kind':name,'exists':b.exists(f,'/domains/admin.hosting.org.vn'+suffix)}))
 finally:f.close()
 import urllib.request
 with urllib.request.urlopen('https://admin.hosting.org.vn/wp-json/?hosting_ai_audit=1',timeout=25) as r:
  routes=json.load(r).get('routes',{})
 print('HOSTING_AI_ADMIN_ROUTES',json.dumps([p for p in routes if p.startswith('/esc-ai-agent/v1/')]))
 raise SystemExit(0)

paths=['unzip-v2.php','wp-content/plugins/esc-table/esc-table.php','wp-content/plugins/esc-table/includes/esc-mini-dependency-contracts.php','wp-content/plugins/esc-visual-builder/includes/section-visibility.php']
f=b.transport.connect()
try:
 for p in paths:
  remote='/domains/admin.hosting.org.vn/public_html/'+p
  if not b.exists(f,remote):print('HOSTING_PRE_LIVE_FILE',json.dumps({'path':p,'installed':False}));continue
  bb=io.BytesIO();f.retrbinary('RETR '+remote,bb.write);raw=bb.getvalue();local=pathlib.Path('backend')/p
  print('HOSTING_PRE_LIVE_FILE',json.dumps({'path':p,'installed':True,'sha256':hashlib.sha256(raw).hexdigest(),'main_equal':local.is_file() and raw==local.read_bytes()}))
finally:f.close()

# Read-only nested-table diagnosis: print identities/counts only, never content.
import urllib.request,re
root='https://admin.hosting.org.vn'
def fetch_json(url):
 with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Hosting-QA','Cache-Control':'no-cache'}),timeout=25) as response:return json.load(response)
parent=fetch_json(root+'/wp-json/tablepress/v1/table/home_00')
children=sorted({v for item in parent.get('items',[]) for k,v in item.items() if k.startswith('shortcode-') and isinstance(v,str) and re.fullmatch('[a-zA-Z0-9_-]{1,80}',v)})
for child in children:
 t=fetch_json(root+'/wp-json/tablepress/v1/table/'+child);print('HOSTING_NESTED_CMS',json.dumps({'parent':'home_00','child':child,'exists':t.get('success'),'items':len(t.get('items',[])),'api':t.get('meta',{}).get('api',''),'fields':[field.get('key') for field in t.get('fields',[])]}))
for route in ('/data/page-default.json','/data/page-trang-chu.json'):
 try:
  page=fetch_json('https://webnew.hosting.org.vn'+route)
  print('HOSTING_NESTED_PUBLISHED',json.dumps({'page':page.get('id'),'slug':page.get('slug'),'shortcodes':[i.get('shortcode') for i in page.get('contents',[]) if i.get('shortcode')],'child_direct_in_html':[c for c in children if '[table id='+c+' /]' in page.get('content','')]}));break
 except Exception as e:print('HOSTING_NESTED_SNAPSHOT_UNAVAILABLE',type(e).__name__)

# Exact predecessor hashes of the three Builder files needed for scoped release.
f=b.transport.connect()
try:
 for name in ('change-index.php','site-config.php','text-editor.php'):
  p='wp-content/plugins/esc-visual-builder/includes/'+name;bb=io.BytesIO();f.retrbinary('RETR /domains/admin.hosting.org.vn/public_html/'+p,bb.write)
  print('HOSTING_NESTED_PREDECESSOR',json.dumps({'path':p,'sha256':hashlib.sha256(bb.getvalue()).hexdigest()}))
finally:f.close()
