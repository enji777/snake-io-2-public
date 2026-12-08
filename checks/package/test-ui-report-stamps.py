"""Focused verification: identifiers bind to source bytes, not a document tag."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from ui_report_stamps import FILES, stamp_module, stamp_ui_modules, verify_ui_stamps


class ReportStamps(unittest.TestCase):
    def source(self, path, extra=b''):
        return FILES[path]+b"'unpublished';\n"+extra

    def test_repeatable_fingerprints_and_independent_changes(self):
        files={path:(self.source(path),0o644) for path in FILES}
        stamp_ui_modules(files)
        snapshot=files.copy()
        stamp_ui_modules(files)
        self.assertEqual(snapshot, files)
        self.assertNotEqual(snapshot['online/public/client.js'][0].split(b"'")[1],
                            snapshot['online/public/motion.js'][0].split(b"'")[1])
        for path in FILES:
            self.assertNotEqual(stamp_module(path,self.source(path,b'// change')),files[path][0])

    def test_wrong_bytes_missing_stamp_and_legacy(self):
        with TemporaryDirectory() as root:
            unpacked=Path(root)
            for path in FILES:
                dst=unpacked/path
                dst.parent.mkdir(parents=True,exist_ok=True)
                dst.write_bytes(b'// legacy module')
            verify_ui_stamps(unpacked)
            for path in FILES:
                (unpacked/path).write_bytes(stamp_module(path,self.source(path)))
            verify_ui_stamps(unpacked)
            target=unpacked/'online/public/client.js'
            specific=target.read_bytes()
            target.write_bytes(specific+b'// tampered')
            with self.assertRaisesRegex(ValueError,'UI module stamp mismatch'):
                verify_ui_stamps(unpacked)
            target.write_bytes(b'// missing stamp but other module still stamped')
            with self.assertRaisesRegex(ValueError,'Invalid UI module stamp'):
                verify_ui_stamps(unpacked)


if __name__=='__main__':
    unittest.main()
