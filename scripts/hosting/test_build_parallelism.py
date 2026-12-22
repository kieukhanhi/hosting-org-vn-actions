import re
from pathlib import Path
import unittest

WORKFLOW = (Path(__file__).parents[2] / ".github/workflows/build-hosting.yml").read_text()

def step(name):
    match = re.search(r"^      - name: " + re.escape(name) + r"\n(.*?)(?=^      - |\Z)",
                      WORKFLOW, re.MULTILINE | re.DOTALL)
    if not match:
        raise AssertionError("Missing workflow step: " + name)
    return match.start(), match.group(1)

class ParallelBuildTest(unittest.TestCase):
    def test_read_only_preparations_overlap_and_barriers_are_ordered(self):
        signed, s = step("Preflight signed WordPress target")
        pointer, p = step("Read exact private GitHub cache pointer")
        deps, _ = step("Install locked dependencies")
        joined, j = step("Wait for exact cache pointer")
        ftps, f = step("Preflight FTPS target")
        restore, _ = step("Restore encrypted snapshot from GitHub Actions")
        decrypt, _ = step("Authenticate and decrypt incremental snapshot")
        wait, w = step("Wait for production preflight before Astro")
        astro, _ = step("Build Astro with incremental WordPress data")
        self.assertTrue(signed < pointer < deps < joined < ftps < restore < decrypt < wait < astro)
        for name, body in [("signed",s),("pointer",p),("ftps",f)]:
            self.assertIn("background: true", body, name)
            self.assertNotIn("continue-on-error: true", body, name)
        self.assertIn("wait: cache_pointer",j)
        self.assertIn("wait-all:",w)
        # The FTPS preflight begins only after the pointer session has ended.
        self.assertIn("esc-signed-unzip.py check",s)
        self.assertIn("esc-ftps-upload.py probe",f)
        for body in (s,f):
            self.assertIn("github.event_name == 'repository_dispatch'",body)
            self.assertIn("inputs.deploy == true",body)
            self.assertIn("github.event_name == 'push'",body)

    def test_refresh_skips_cache_lookup_but_always_joins_background_step(self):
        _, p = step("Read exact private GitHub cache pointer")
        self.assertNotIn("if: inputs.refresh_cache",p)
        self.assertIn("REFRESH_CACHE:",p)
        self.assertIn('if [[ "$REFRESH_CACHE" == true ]]',p)
        self.assertIn('echo "cache_key=" >> "$GITHUB_OUTPUT"',p)

    def test_delta_inventory_prefetch_is_optional_and_joined_before_selection(self):
        before,_ = step("Wait for production preflight before Astro")
        prefetch,body = step("Prefetch signed delta inventory while Astro builds")
        astro,_ = step("Build Astro with incremental WordPress data")
        package,_ = step("Package and validate full release")
        joined,wait = step("Wait for prefetched delta inventory")
        select,_ = step("Compare full ZIP with signed Hosting delta")
        self.assertTrue(before < prefetch < astro < package < joined < select)
        self.assertIn("background: true",body)
        self.assertIn("continue-on-error: true",body)
        self.assertIn("select-delta.py prefetch",body)
        self.assertIn("inputs.force_full_zip != true",body)
        self.assertIn("wait-all:",wait)

    def test_existing_release_safety_unchanged(self):
        _, cache = step("Publish verified GitHub cache pointer")
        cache_i,_ = step("Publish verified GitHub cache pointer")
        env_i,env = step("Deploy protected runtime environment")
        upload_i,upload = step("Transfer signed ZIP via verified FTPS")
        activate_i,activate = step("Activate verified release through WordPress PHP")
        smoke_i,smoke = step("Verify current public homepage")
        self.assertTrue(cache_i < env_i < upload_i < activate_i < smoke_i)
        for body in (env,upload,activate,smoke):
            self.assertIn("github.event_name == 'repository_dispatch' || inputs.deploy == true",body)
            self.assertNotIn("continue-on-error: true",body)

if __name__ == "__main__":
    unittest.main()
