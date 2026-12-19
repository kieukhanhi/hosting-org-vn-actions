import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("hosting_env", Path(__file__).with_name("with-hosting-env.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class HostingEnvTest(unittest.TestCase):
    def test_overrides_only_public_frontend(self):
        raw = "WC_URL=https://admin.hosting.org.vn\r\nWC_URL_CLIENT=https://old.example.com\r\nPRIVATE_KEY=a=b\r\n"
        result = module.normalize(raw, module.BACKEND, module.TARGET)
        self.assertEqual(result, raw.replace("https://old.example.com", module.FRONTEND))
        self.assertEqual(module.normalize(result, module.BACKEND, module.TARGET), result)

    def test_wrong_backend_rejected(self):
        raw = "WC_URL=https://admin.example.com\nWC_URL_CLIENT=https://old.example.com"
        with self.assertRaises(ValueError):
            module.normalize(raw, module.BACKEND, module.TARGET)

    def test_wrong_target_rejected(self):
        raw = "WC_URL=https://admin.hosting.org.vn\nWC_URL_CLIENT=https://old.example.com"
        with self.assertRaises(ValueError):
            module.normalize(raw, module.BACKEND, "/domains/other.example.com/public_html/")

    def test_duplicate_frontend_rejected(self):
        raw = "WC_URL=https://admin.hosting.org.vn\nWC_URL_CLIENT=https://old.example.com\nWC_URL_CLIENT=https://second.example.com"
        with self.assertRaises(ValueError):
            module.normalize(raw, module.BACKEND, module.TARGET)

    def test_invalid_frontend_rejected(self):
        raw = "WC_URL=https://admin.hosting.org.vn\nWC_URL_CLIENT=not-a-url"
        with self.assertRaises(ValueError):
            module.normalize(raw, module.BACKEND, module.TARGET)


if __name__ == "__main__":
    unittest.main()
