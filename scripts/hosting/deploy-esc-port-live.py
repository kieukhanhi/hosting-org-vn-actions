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

def main():
 if os.environ.get('HOSTING_WP_ORIGIN')!='https://admin.hosting.org.vn':raise RuntimeError('Wrong Hosting origin')
 req=json.load(open('releases/hosting-esc-port-live.json'))
 if req.get('mode')=='nested_builder':return nested_builder_main(req)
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
