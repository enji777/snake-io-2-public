"""Integrity checks against a generated local archive; never launch test variants."""
from pathlib import Path
import tempfile
import sys
import unittest
from zipfile import ZipFile, ZipInfo
from release_manifest import CHECKSUMS, METADATA, PREFIX, checksum_table, verified_zip

BUNDLE = Path(sys.argv.pop(1))

class ReleaseManifestTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.entries, cls.manifest = verified_zip(BUNDLE)

    def verify_modified(self, change, error):
        files = self.entries.copy()
        change(files)
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp)/'test.zip'
            with ZipFile(archive,'w') as z:
                for name,(data,mode) in files.items():
                    info = ZipInfo(PREFIX+name)
                    info.create_system=3
                    info.external_attr=(0o100000|mode)<<16
                    z.writestr(info,data)
            with self.assertRaisesRegex(ValueError,error):
                verified_zip(archive)

    def test_exact_metadata(self):
        manifest=self.manifest
        self.assertEqual(manifest['sourceFileCount']+2,len(self.entries))
        self.assertEqual(manifest['protocol']['defaultSnapshots'],'json-sse')
        self.assertEqual(manifest['economy']['standardLocalProfile'],'demo-v1')
        self.assertFalse(manifest['postgresSourcesAutoApplied'])
        self.assertIn('accounts/postgres-lab/schema.sql',
                      [entry['path'] for entry in manifest['postgresSourceFiles']])
        self.assertEqual(self.entries['start-linux.sh'][1],0o755)
        self.assertRegex(manifest['sourceId'],r'^sha256:[a-f0-9]{64}$')

    def test_changed_content_fails_checksum(self):
        self.verify_modified(lambda a:a.__setitem__('README.md',(b'edited',0o644)),
                             'checksums do not match')

    def test_removed_source_fails_checksum(self):
        self.verify_modified(lambda a:a.pop('launcher.mjs'),'checksums do not match')

    def test_executable_bit_is_covered(self):
        def change(files):
            files['start-linux.sh']=(files['start-linux.sh'][0],0o644)
        self.verify_modified(change,'manifest does not match')

    def test_changed_metadata_fails_even_with_recomputed_checksums(self):
        def change(files):
            files[METADATA]=(files[METADATA][0].replace(b'json-sse',b'other-wire'),0o644)
            files[CHECKSUMS]=(checksum_table({k:v for k,v in files.items() if k != CHECKSUMS}),0o644)
        self.verify_modified(change,'manifest does not match')

if __name__ == '__main__':
    unittest.main()
