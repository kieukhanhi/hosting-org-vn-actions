import importlib.util,os,hashlib,subprocess,json,pathlib,io,urllib.request
import bootstrap as b
def load(name,path):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
hostenv=load('hostenv','scripts/hosting/with-hosting-env.py')
os.environ['ENV_FILE']=hostenv.normalize(os.environ['ENV_FILE'],os.environ['HOSTING_WP_ORIGIN'],os.environ['ASTRO_FTP_TARGET'])
signed=load('signed','scripts/hosting/esc-signed-unzip.py')
paths=["wp-content/plugins/esc-visual-builder/esc-visual-builder.php","wp-content/plugins/esc-visual-builder/includes/site-config.php","wp-content/plugins/esc-visual-builder/includes/item-section-ui.php","wp-content/mu-plugins/esc-multilingual-admin.php","wp-content/themes/vibe-code-theme/mce.css","wp-content/themes/vibe-code-theme/inc/tablepress/html.php","wp-content/themes/vibe-code-theme/inc/tablepress/wysiwyg.php","wp-content/themes/vibe-code-theme/inc/page/vanbanphaply.php","wp-content/themes/vibe-code-theme/inc/tablepress/endpoint.php","wp-content/plugins/github-trigger/hosting-live-worker.php","wp-content/plugins/github-trigger/hosting-live-scope.php","wp-content/plugins/github-trigger/vcs-mini-events.php","wp-content/plugins/github-trigger/vcs-hook.php"]
cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
state=signed.post(cfg,{'action':'check','host':cfg['host'],'target':cfg['target'],'probe_builder_origin':True})
print('HOSTING_PORT_LIVE_STATE',json.dumps({k:state.get(k) for k in ('hosting_live_enabled','live_enabled','esc_live_enabled','builder_origin','builder_parent','live_epoch','release_id')},sort_keys=True))
print('HOSTING_PORT_ADMIN_LOGIN_AVAILABLE',bool(os.environ.get('WP_ADMIN_USERNAME') and os.environ.get('WP_ADMIN_PASSWORD')))
ftp=b.transport.connect()
try:
 for p in paths:
  remote='/domains/admin.hosting.org.vn/public_html/'+p
  if not b.exists(ftp,remote):print('HOSTING_PORT_FILE',json.dumps({'path':p,'installed':False}));continue
  bb=io.BytesIO();ftp.retrbinary('RETR '+remote,bb.write);raw=bb.getvalue()
  digest=hashlib.sha256(raw).hexdigest();local=(pathlib.Path('backend')/p).read_bytes();match='main' if raw==local else None
  if not match:
   revisions=subprocess.check_output(['git','-C','backend','log','-50','--format=%H','--',p],text=True).splitlines()
   if revisions:
    for rev in list(dict.fromkeys(revisions+[revisions[-1]+'^'])):
     v=subprocess.run(['git','-C','backend','show',rev+':'+p],capture_output=True)
     if v.returncode==0 and v.stdout==raw:match=rev;break
  print('HOSTING_PORT_FILE',json.dumps({'path':p,'sha256':digest,'matches':match,'installed':True}),flush=True)
finally:ftp.close()
def get(url):
 with urllib.request.urlopen(urllib.request.Request(url,headers={'Cache-Control':'no-cache'}),timeout=25) as r:return json.load(r)
marker=get('https://webnew.hosting.org.vn/hosting-live-release.json?qa=port')
print('HOSTING_PORT_PUBLIC_RELEASE',json.dumps({k:marker.get(k) for k in ('commit','release_id','epoch')},sort_keys=True))
common=get('https://webnew.hosting.org.vn/data/cms-common.json?qa=port')
pages=common.get('pages',[])
print('HOSTING_PORT_PAGES',json.dumps([{'id':p.get('id'),'slug':p.get('slug'),'key':p.get('key'),'lang':p.get('lang'),'idP':p.get('idP'),'action':p.get('action')} for p in pages if p.get('key')=='home' or p.get('idP') or p.get('lang')!='vi'][:100],ensure_ascii=False))
print('HOSTING_PORT_BASELINE_READONLY_PASS')
