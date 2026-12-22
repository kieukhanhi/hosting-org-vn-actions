import importlib.util, ftplib, unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("ui", Path(__file__).with_name("deploy-build-ui.py"))
ui=importlib.util.module_from_spec(spec)
spec.loader.exec_module(ui)

class FakeFTP:
    def __init__(self, files): self.data=dict(files)
    def size(self,path):
        if path not in self.data: raise ftplib.error_perm("550 missing")
        return len(self.data[path])
    def retrbinary(self,cmd,write,**kw): write(self.data[cmd[5:]])
    def storbinary(self,cmd,source,**kw): self.data[cmd[5:]]=source.read()
    def rename(self,a,b):
        if b in self.data: raise ftplib.error_perm("550 exists")
        self.data[b]=self.data.pop(a)
    def delete(self,p): del self.data[p]

class Release(unittest.TestCase):
    def setUp(self):
        self.old={p:b"old "+p.encode() for p in ui.FILES}
        self.new={p:b"new "+p.encode() for p in ui.FILES}
        self.remote={ui.LIVE+p:self.old[p] for p in ui.FILES}
        self.remote[ui.LIVE+"unrelated.php"]=b"untouched"
    def test_verified_pair_only(self):
        ftp=FakeFTP(self.remote)
        ui.promote(ftp,self.old,self.new,lambda b:self.assertEqual(b,self.new[ui.FILES[0]]))
        self.assertEqual({**self.remote,**{ui.LIVE+p:self.new[p] for p in ui.FILES}},ftp.data)
    def test_failed_http_verification_rolls_back_pair(self):
        ftp=FakeFTP(self.remote)
        def bad(_): raise RuntimeError("fixture failed")
        with self.assertRaises(RuntimeError):ui.promote(ftp,self.old,self.new,bad)
        self.assertEqual(ftp.data,self.remote)
    def test_unknown_predecessor_is_not_overwritten(self):
        ftp=FakeFTP(self.remote)
        ftp.data[ui.LIVE+ui.FILES[0]]=b"concurrent edit"
        before=dict(ftp.data)
        with self.assertRaises(RuntimeError):ui.promote(ftp,self.old,self.new,lambda b:None)
        self.assertEqual(ftp.data,before)
if __name__=="__main__": unittest.main()
