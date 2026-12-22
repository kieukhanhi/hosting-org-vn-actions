import os
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile
import prepare

ENV={"ESC_DEPLOY_COMMIT":"c"*40,"GITHUB_RUN_ID":"1234","GITHUB_RUN_ATTEMPT":"2"}

class FakeResponse:
    status=200
    def __init__(self,body): self.body=body
    def __enter__(self): return self
    def __exit__(self,*args): return False
    def read(self,*args): return self.body

class SmokeTest(unittest.TestCase):
    def test_package_marks_source_and_exact_run(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{**ENV,"ZIP_PATH":"source/upload/escvn.zip","RUNNER_TEMP":tmp}):
            old=os.getcwd()
            try:
                os.chdir(tmp)
                Path("source/dist/client").mkdir(parents=True)
                Path("source/dist/server").mkdir()
                Path("source/dist/client/index.html").write_text("<html>fixture</html>")
                Path("source/dist/server/entry.mjs").write_text("export {}")
                Path("hosting-live-preflight.json").write_text(json.dumps({"epoch":"e"*32,"groups":[123],"tables":["home_00"]}))
                with patch.object(prepare.signed,"configuration",return_value={"host":"webnew.hosting.org.vn"}), \
                     patch.object(prepare.signed,"release_zip"):
                    prepare.package()
                with ZipFile("source/upload/escvn.zip") as archive:
                    data=archive.read("client/index.html")
                    live=json.loads(archive.read("client/hosting-live-release.json"))
                self.assertEqual({"commit":"c"*40,"release_id":"1234.2","live_epoch":"e"*32},live)
                self.assertIn(b"<!-- hosting-build:"+b"c"*40+b" -->",data)
                self.assertIn(b"<!-- hosting-release:1234.2 -->",data)
            finally: os.chdir(old)

    def test_same_source_old_release_does_not_pass_smoke(self):
        previous=b"<!-- hosting-build:"+b"c"*40+b" --><!-- hosting-release:1234.1 -->"
        current=b"<!-- hosting-build:"+b"c"*40+b" --><!-- hosting-release:1234.2 -->"
        from unittest.mock import Mock
        opener=Mock()
        opener.open.side_effect=[FakeResponse(previous),FakeResponse(current)]
        with patch.dict(os.environ,ENV), patch.object(prepare.signed,"build_opener",return_value=opener), patch.object(prepare.time,"sleep") as sleeper:
            prepare.smoke()
        self.assertEqual(2,opener.open.call_count)
        sleeper.assert_called_once_with(2)
        self.assertIn("1234.2",opener.open.call_args.args[0].full_url)
if __name__=="__main__":
    unittest.main()

