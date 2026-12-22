import importlib.util,ftplib,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("live",Path(__file__).with_name("deploy-live-port.py"))
live=importlib.util.module_from_spec(spec);spec.loader.exec_module(live)
class FTP:
    def __init__(self,data):self.data=dict(data)
    def size(self,path):
        if path not in self.data:raise ftplib.error_perm("550 missing")
        return len(self.data[path])
    def retrbinary(self,cmd,write,**kwargs):write(self.data[cmd[5:]])
    def storbinary(self,cmd,source,**kwargs):self.data[cmd[5:]]=source.read()
    def rename(self,a,b):
        if b in self.data:raise ftplib.error_perm("550 exists")
        self.data[b]=self.data.pop(a)
    def delete(self,path):del self.data[path]
class TestRelease(unittest.TestCase):
    def setUp(self):
        self.old={p:None if p in live.NEW else b"old"+p.encode() for p in live.FILES}
        self.new={p:b"new"+p.encode() for p in live.FILES}
        self.remote={live.LIVE+p:v for p,v in self.old.items() if v is not None}
        self.remote[live.LIVE+"unrelated.php"]=b"untouched"
    def test_pinned_release(self):
        ftp=FTP(self.remote)
        live.promote(ftp,self.old,self.new,lambda:None)
        self.assertEqual({**self.remote,**{live.LIVE+p:v for p,v in self.new.items()}},ftp.data)
    def test_rollback_removes_new_and_restores_old(self):
        ftp=FTP(self.remote)
        def fail():raise RuntimeError("failure")
        with self.assertRaises(RuntimeError):live.promote(ftp,self.old,self.new,fail)
        self.assertEqual(self.remote,ftp.data)
    def test_unknown_predecessor_rejected(self):
        ftp=FTP(self.remote)
        ftp.data[live.LIVE+live.FILES[-1]]=b"different"
        before=dict(ftp.data)
        with self.assertRaises(RuntimeError):live.promote(ftp,self.old,self.new,lambda:None)
        self.assertEqual(before,ftp.data)
if __name__=="__main__":unittest.main()
