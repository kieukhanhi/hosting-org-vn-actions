import hashlib,difflib,importlib.util,pathlib,re,os,io,json
import bootstrap as b
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
env=load('env','scripts/hosting/with-hosting-env.py');os.environ['ENV_FILE']=env.normalize(os.environ['ENV_FILE'],os.environ['HOSTING_WP_ORIGIN'],os.environ['ASTRO_FTP_TARGET'])
signed=load('signed','scripts/hosting/esc-signed-unzip.py');cfg=signed.configuration();assert cfg['host']=='webnew.hosting.org.vn'
ftp=b.transport.connect()
try:
 for p in ["wp-content/plugins/esc-table/esc-table.php","wp-content/plugins/esc-table/controllers/controller-admin_ajax.php","wp-content/themes/vibe-code-theme/inc/tablepress/index.php"]:
  x=io.BytesIO();ftp.retrbinary('RETR /domains/admin.hosting.org.vn/public_html/'+p,x.write)
  actual=x.getvalue();source=(pathlib.Path('backend')/p).read_bytes()
  print('HOSTING_CONTRACT_FILE',json.dumps({'path':p,'live':hashlib.sha256(actual).hexdigest(),'repo':hashlib.sha256(source).hexdigest(),'equal':actual==source}),flush=True)
  if actual==source:continue
  diff=list(difflib.unified_diff(source.decode('utf8').splitlines(),actual.decode('utf8').splitlines(),fromfile='repo',tofile='production',n=3))
  print('HOSTING_CONTRACT_DIFF_LINES',len(diff),flush=True)
  for line in diff[:200]:
   if re.search(r'password|secret|credential|access_token',line,re.I):print('[sensitive-looking line omitted]')
   else:print(line[:600])
finally:ftp.close()
