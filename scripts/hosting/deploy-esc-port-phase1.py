import io,json,os,pathlib,hashlib,importlib.util,secrets,zipfile
from pathlib import Path
import bootstrap as b
HERE=Path(__file__).resolve().parent
def load(name,file):
 s=importlib.util.spec_from_file_location(name,HERE/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
live=load("hosting_port_live","deploy-live-port.py")
signed=load("hosting_signed","esc-signed-unzip.py")
paths=["wp-content/themes/vibe-code-theme/mce.css","wp-content/themes/vibe-code-theme/inc/tablepress/html.php","wp-content/themes/vibe-code-theme/inc/tablepress/wysiwyg.php","wp-content/themes/vibe-code-theme/inc/page/vanbanphaply.php","wp-content/plugins/esc-visual-builder/includes/site-config.php","wp-content/mu-plugins/esc-multilingual-admin.php","wp-content/plugins/esc-visual-builder/esc-visual-builder.php"]
live.FILES=tuple(paths);live.NEW=()
def sha(x):return hashlib.sha256(x).hexdigest()
def main():
 if os.environ.get('HOSTING_WP_ORIGIN')!='https://admin.hosting.org.vn':raise RuntimeError('Wrong Hosting origin')
 cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn' and cfg['backend']=='https://admin.hosting.org.vn'
 old={p:(Path('backend-base')/p).read_bytes() for p in paths}
 new={p:(Path('backend-phase1')/p).read_bytes() for p in paths}
 # Audit 51072203671 proves that the old live language module never
 # received the source-only Product duplicate hooks. Preserve that fact.
 p='wp-content/mu-plugins/esc-multilingual-admin.php'
 a=old[p].index(b'/**\n * Copying a product');e=old[p].index(b'function esc_ml_admin_config')
 old[p]=old[p][:a]+old[p][e:]
 assert sha(old[p])=='7e566538c546076bc0d49e540762c99f92230b8bb8e21c181c23d56aaebf4a56'
 assert b'esc_ml_admin_woocommerce_duplicate_without_translation' not in new[p]
 common={'action':'check','host':cfg['host'],'target':cfg['target'],'probe_builder_origin':True}
 before=signed.post(cfg,common);assert before.get('builder_origin')=='https://webnew.hosting.org.vn' and before.get('builder_parent')=='https://admin.hosting.org.vn'
 def verify():
  after=signed.post(cfg,common)
  assert after.get('builder_origin')=='https://webnew.hosting.org.vn' and after.get('builder_parent')=='https://admin.hosting.org.vn'
  assert after.get('hosting_live_epoch_version')==before.get('hosting_live_epoch_version')
  print('HOSTING_ESC_PORT_PHASE1_RUNTIME_PASS')
 ftp=b.transport.connect()
 try:
  for p in paths:
   if live.current(ftp,live.LIVE+p)!=sha(old[p]):raise RuntimeError('Unexpected predecessor '+p)
  pack=io.BytesIO()
  with zipfile.ZipFile(pack,'w',zipfile.ZIP_DEFLATED) as z:
   for p,value in old.items():z.writestr(p,value)
   z.writestr('manifest.json',json.dumps({p:sha(v) for p,v in old.items()}))
  data=pack.getvalue();dest=live.WP_ROOT+'/.hosting-esc-port-phase1-'+secrets.token_hex(10)+'.zip'
  ftp.storbinary('STOR '+dest,io.BytesIO(data));assert live.current(ftp,dest)==sha(data)
  live.promote(ftp,old,new,verify)
  print('HOSTING_ESC_PORT_PHASE1_DEPLOY_PASS files='+str(len(paths)))
 finally:ftp.close()
if __name__=='__main__':main()
