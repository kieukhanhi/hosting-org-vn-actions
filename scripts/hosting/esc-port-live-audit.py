import hashlib,importlib.util,pathlib,os,io,json
import bootstrap as b
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
env=load('hostenv','scripts/hosting/with-hosting-env.py');os.environ['ENV_FILE']=env.normalize(os.environ['ENV_FILE'],os.environ['HOSTING_WP_ORIGIN'],os.environ['ASTRO_FTP_TARGET'])
signed=load('signed','scripts/hosting/esc-signed-unzip.py');c=signed.configuration();assert c['host']=='webnew.hosting.org.vn' and c['backend']=='https://admin.hosting.org.vn'
state=signed.post(c,{'action':'check','host':c['host'],'target':c['target']})
print('HOSTING_PRE_LIVE_RECEIPT',json.dumps({k:state.get(k) for k in ['hosting_live_epoch_version','hosting_live_epoch','hosting_live_groups','hosting_live_tables','hosting_live_posts','hosting_live_enabled','hosting_live_diagnostics']},sort_keys=True))
paths=['unzip-v2.php','wp-content/plugins/esc-table/esc-table.php','wp-content/plugins/esc-table/includes/esc-mini-dependency-contracts.php','wp-content/plugins/esc-visual-builder/includes/section-visibility.php']
f=b.transport.connect()
try:
 for p in paths:
  remote='/domains/admin.hosting.org.vn/public_html/'+p
  if not b.exists(f,remote):print('HOSTING_PRE_LIVE_FILE',json.dumps({'path':p,'installed':False}));continue
  bb=io.BytesIO();f.retrbinary('RETR '+remote,bb.write);raw=bb.getvalue();local=pathlib.Path('backend')/p
  print('HOSTING_PRE_LIVE_FILE',json.dumps({'path':p,'installed':True,'sha256':hashlib.sha256(raw).hexdigest(),'main_equal':local.is_file() and raw==local.read_bytes()}))
finally:f.close()
