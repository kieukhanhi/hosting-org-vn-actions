import json
import importlib.util
from pathlib import Path
import unittest
from urllib.error import HTTPError
from unittest.mock import MagicMock, patch
import dispatch_permission as probe

spec = importlib.util.spec_from_file_location('signed', Path(__file__).with_name('esc-signed-unzip.py'))
signed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signed)


class DispatchPermissionTest(unittest.TestCase):
    def test_rejects_failed_wordpress_dispatch_receipt(self):
        with self.assertRaisesRegex(RuntimeError, "stage=repository_dispatch HTTP=403 reason=permission_denied"):
            signed.validate_wordpress_dispatch_receipt({"dispatch_probe": {
                "ok": False, "stage": "repository_dispatch", "status": 403, "reason": "permission_denied"}})
        with self.assertRaisesRegex(RuntimeError, "not installed"):
            signed.validate_wordpress_dispatch_receipt({})
        signed.validate_wordpress_dispatch_receipt({"dispatch_probe": {
            "ok": True, "stage": "repository_dispatch", "status": 204}})

    def test_probes_without_requesting_a_build(self):
        opener = MagicMock()
        read = MagicMock()
        read.__enter__.return_value.status = 200
        dispatch = MagicMock()
        dispatch.__enter__.return_value.status = 204
        opener.open.side_effect = [read, dispatch]
        with patch.object(probe, "build_opener", return_value=opener):
            probe.verify("test-token-placeholder-with-enough-length")
        first, second = (item.args[0] for item in opener.open.call_args_list)
        self.assertEqual(first.get_method(), "GET")
        self.assertEqual(second.get_method(), "POST")
        self.assertEqual(json.loads(second.data), {"event_type": "hosting_wp_dispatch_permission_probe"})
        self.assertEqual(second.full_url, probe.BASE + "/dispatches")

    def test_reports_dispatch_denied(self):
        opener = MagicMock()
        read = MagicMock()
        read.__enter__.return_value.status = 200
        opener.open.side_effect = [read, HTTPError(probe.BASE + "/dispatches", 403, "Forbidden", {}, None)]
        with patch.object(probe, "build_opener", return_value=opener):
            with self.assertRaisesRegex(probe.DispatchPermissionError, "repository_dispatch HTTP 403: requires Contents"):
                probe.verify("test-token-placeholder-with-enough-length")


if __name__ == "__main__":
    unittest.main()
