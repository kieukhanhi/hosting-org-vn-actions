import hashlib
import importlib.util
import pathlib
import unittest
import ftplib
from unittest.mock import patch

p=pathlib.Path(__file__).resolve().parents[1]/"scripts/esc-scope-stage.py"
s=importlib.util.spec_from_file_location("stage",p)
stage=importlib.util.module_from_spec(s);s.loader.exec_module(stage)
name="esc-mini-v6-scope.json"


class MemoryFTPS:
    def __init__(self, old=None, mode="dir"):
        self.dir=""
        self.mode=mode
        self.files={} if old is None else {name:old}
    def cwd(self,d): self.dir=d
    def pwd(self): return self.dir
    def mlsd(self,p,facts): return [("private",{"type":self.mode})]
    def voidcmd(self,a): pass
    def size(self,p):
        if p not in self.files: raise ftplib.error_perm("550 not found")
        return len(self.files[p])
    def storbinary(self,command,f): self.files[command.split()[1]]=f.read()
    def retrbinary(self,command,consume): consume(self.files[command.split()[1]])
    def sendcmd(self,cmd): pass
    def rename(self,a,b): self.files[b]=self.files.pop(a)
    def delete(self,n): del self.files[n]


class StageOnly(unittest.TestCase):
    def test_preserve_private_existing_bytes_when_late_live_proof_rejects(self):
        f=MemoryFTPS(b"original")
        n=0
        def verify():
            nonlocal n
            n+=1
            if n==2: raise ValueError("baseline changed")
        with self.assertRaisesRegex(ValueError,"baseline changed"):
            stage.stage(f,b"candidate",hashlib.sha256(b"candidate").hexdigest(),verify)
        self.assertEqual(f.files,{name:b"original"})

    def test_stage_exact_bytes(self):
        f=MemoryFTPS()
        stage.stage(f,b"candidate",hashlib.sha256(b"candidate").hexdigest(),lambda:None)
        self.assertEqual(f.files,{name:b"candidate"})

    def test_reject_non_directory(self):
        f=MemoryFTPS(mode="OS.unix=slink")
        with self.assertRaisesRegex(ValueError,"ordinary private"):
            stage.stage(f,b"x",hashlib.sha256(b"x").hexdigest(),lambda:None)
        self.assertEqual(f.files,{})
