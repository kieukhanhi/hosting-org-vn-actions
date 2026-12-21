import importlib.util
import os
from pathlib import Path
import ssl
import unittest
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location("hosting_ftps", Path(__file__).with_name("esc-ftps-upload.py"))
transport = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transport)


class VerifiedFTPSTest(unittest.TestCase):
    def test_accepted_server_formats(self):
        for raw in ("ftp.example.com", "ftp.example.com:21", "ftps://ftp.example.com:21/",
                    "ftp://ftp.example.com/", ' "ftp.example.com" '):
            with self.subTest(raw=raw):
                self.assertEqual(transport.normalize_ftps_server(raw), "ftp.example.com")

    def test_reject_ambiguous_server_formats(self):
        for raw in ("https://ftp.example.com", "ftp.example.com:2222", "ftps://ftp.example.com:990",
                    "ftp://user:password@ftp.example.com", "ftp.example.com/public_html",
                    "ftp.example.com?query=1", "ftp.example.com other", "ftp.example.com:invalid"):
            with self.subTest(raw=raw):
                with self.assertRaises(transport.FTPSConfigurationError):
                    transport.normalize_ftps_server(raw)

    def test_certificate_rejection_before_login(self):
        ftp = MagicMock()
        error = ssl.SSLCertVerificationError("simulated certificate rejection")
        error.verify_code = 62
        ftp.auth.side_effect = error
        with patch.dict(os.environ, {"FTP_SERVER": "ftp.example.com", "ESC_FTPS_CA_PEM": ""}), \
             patch.object(transport.ftplib, "FTP_TLS", return_value=ftp) as factory:
            with self.assertRaisesRegex(transport.FTPSCertificateError, "hostname_mismatch"):
                transport.open_verified_ftps()
            ctx = factory.call_args.kwargs["context"]
            self.assertTrue(ctx.check_hostname)
            self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        ftp.connect.assert_called_once_with("ftp.example.com", 21, timeout=25)
        ftp.auth.assert_called_once()
        ftp.login.assert_not_called()
        ftp.close.assert_called_once()

    def test_verified_connection_does_not_login(self):
        ftp = MagicMock()
        with patch.dict(os.environ, {"FTP_SERVER": "ftp.example.com", "ESC_FTPS_CA_PEM": ""}), \
             patch.object(transport.ftplib, "FTP_TLS", return_value=ftp):
            self.assertIs(transport.open_verified_ftps(), ftp)
        ftp.auth.assert_called_once()
        ftp.login.assert_not_called()

    def test_safe_certificate_diagnostics(self):
        self.assertEqual(transport.certificate_reason(20), "issuer_certificate_missing_or_untrusted")
        self.assertEqual(transport.certificate_reason(10), "certificate_expired")
        self.assertEqual(transport.certificate_reason(64), "ip_address_mismatch")
        self.assertEqual(transport.certificate_reason(None), "other_verification_failure")


if __name__ == "__main__":
    unittest.main()
