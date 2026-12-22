import hashlib,difflib,importlib.util,pathlib,re,os,io,json
import bootstrap as b
def load(name,path):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
env=load('hostenv','scripts/hosting/with-hosting-env.py');os.environ['ENV_FILE']=env.normalize(os.environ['ENV_FILE'],os.environ['HOSTING_WP_ORIGIN'],os.environ['ASTRO_FTP_TARGET'])
signed=load('signed','scripts/hosting/esc-signed-unzip.py');c=signed.configuration();assert c['host']=='webnew.hosting.org.vn' and c['backend']=='https://admin.hosting.org.vn'
p='wp-content/themes/vibe-code-theme/inc/tablepress/endpoint.php'
f=b.transport.connect()
try:
 x=io.BytesIO();f.retrbinary('RETR /domains/admin.hosting.org.vn/public_html/'+p,x.write);live=x.getvalue();before=(pathlib.Path('backend')/p).read_bytes()
 print('HOSTING_ENDPOINT_DIFF_HASH',hashlib.sha256(live).hexdigest(),hashlib.sha256(before).hexdigest())
 diff=list(difflib.unified_diff(before.decode('utf8').splitlines(),live.decode('utf8').splitlines(),fromfile='repo',tofile='production',n=4))
 print('HOSTING_ENDPOINT_DIFF_LINES',len(diff))
 for line in diff[:260]:
  if re.search(r'password|secret|api[_-]?key|token|credential',line,re.I):print('[sensitive-looking line omitted]')
  else:print(line[:500])
finally:f.close()
