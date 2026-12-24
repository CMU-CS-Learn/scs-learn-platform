"""Local end-to-end rehearsal using real PostgreSQL and age binaries, with a private local backup directory."""

from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import quote, urlsplit


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BACKUP = runpy.run_path(str(ROOT / "scripts/db-backup.py"))
Database = BACKUP["Database"]
BackupError = BACKUP["BackupError"]
main = BACKUP["main"]
real_run = BACKUP["run"]
disposable_database = BACKUP["disposable_database"]
keygen_command = BACKUP["keygen_command"]
PROJECT = "abcdefghijklmnopqrst"
OTHER_PROJECT = "zyxwvutsrqponmlkjihg"
RESTORE_FILES = BACKUP["RESTORE_FILES"]
VERIFIED_FILES = ("manifest.json", "application.dump", "managed.dump")


def doc_block(name):
    """Return a shell block from the recovery guide, so the documented operator steps are the tested ones."""
    text = (ROOT / "docs/database-backup-recovery.md").read_text(encoding="utf-8")
    (block,) = re.findall(rf"<!-- tested: {name} -->\n```sh\n(.*?)```", text, re.S)
    return block


def stanza_count(data):
    header = data.split(b"\n---", 1)[0]
    return sum(line.startswith(b"-> X25519 ") for line in header.splitlines())


class BackupIntegrationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture = tempfile.TemporaryDirectory(prefix="scs-backup-source-", dir="/tmp")
        cls.addClassCleanup(fixture.cleanup)
        directory = Path(fixture.name)
        cls.identity = directory / "recovery-key.txt"
        subprocess.run(keygen_command(cls.identity), check=True, stderr=subprocess.DEVNULL)
        recipient = subprocess.check_output(["age-keygen", "-y", str(cls.identity)], text=True).strip()
        cls.other_identity = directory / "other-key.txt"
        subprocess.run(keygen_command(cls.other_identity), check=True, stderr=subprocess.DEVNULL)
        cls.other_recipient = subprocess.check_output(
            ["age-keygen", "-y", str(cls.other_identity)], text=True).strip()
        cls.commit = subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip()

        # Clear inherited PostgreSQL credentials. The source is a socket-only local cluster.
        env = patch.dict(os.environ, {
            "PATH": os.environ["PATH"], "HOME": fixture.name, "LC_ALL": "C", "BACKUP_AGE_RECIPIENT": recipient,
            "BACKUP_DATABASE_URL": f"postgresql://postgres:fixture@db.{PROJECT}.supabase.co:5432/postgres",
        }, clear=True)
        env.start()
        cls.addClassCleanup(env.stop)
        source = disposable_database(directory)
        cls.source = source.__enter__()
        cls.addClassCleanup(source.__exit__, None, None, None)
        cls.source.psql(["-f", str(HERE / "platform.sql"), "-f", str(HERE / "source.sql")], "Load source fixtures")

    def setUp(self):
        backups = tempfile.TemporaryDirectory(prefix="scs-backup-store-", dir="/tmp")
        self.addCleanup(backups.cleanup)
        self.backup_dir = Path(backups.name)
        self.backup_dir.chmod(0o700)

    def stored(self):
        return sorted(self.backup_dir.iterdir())

    def cli(self, command, *arguments, project=PROJECT):
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            result = main([command, "--environment", "preview", "--project-ref", project, *arguments])
        return result, stdout.getvalue(), stderr.getvalue()

    def capture(self, source=None, backup_dir=None):
        with patch.object(Database, "supabase", return_value=source or self.source):
            return self.cli("capture", "--commit", self.commit, "--backup-dir", str(backup_dir or self.backup_dir))

    def test_capture_verify_and_rehearse_with_concurrent_writes(self):
        real_dump = self.source.dump
        wrote_later = False

        def concurrent_dump(*args):
            nonlocal wrote_later
            if not wrote_later:
                self.source.psql(["-c", """
                    INSERT INTO auth.users VALUES ('cccccccc-0000-0000-0000-000000000003', 'later@example.test');
                    INSERT INTO public.courses VALUES (2, 'Later write', 'cccccccc-0000-0000-0000-000000000003');
                    INSERT INTO supabase_migrations.schema_migrations VALUES ('20260731000001', 'later', ARRAY['select 2']);
                """], "Commit later source writes")
                wrote_later = True
            real_dump(*args)

        one_time_keys = []

        def record_run(command, stage, **options):
            if stage == "Create one-time readback key":
                one_time_keys.append(Path(command[command.index("--output") + 1]))
            if stage == "Decrypt backup":
                self.assertEqual(command[command.index("--identity") + 1], str(one_time_keys[0]))
            return real_run(command, stage, **options)

        with patch.object(self.source, "dump", side_effect=concurrent_dump), \
                patch.dict(main.__globals__, {"run": record_run}):
            status, stdout, stderr = self.capture()
        self.assertEqual((status, stderr), (0, ""), stderr)
        (backup_file,) = stdout.splitlines()
        self.assertTrue(wrote_later)
        (stored,) = self.stored()
        self.assertEqual(str(stored.resolve()), backup_file)
        self.assertEqual(stat.S_IMODE(stored.stat().st_mode), 0o600)
        (one_time_key,) = one_time_keys
        self.assertTrue(str(one_time_key).startswith("/tmp/scs-backup-"))
        self.assertFalse(one_time_key.parent.parent.exists())
        data = stored.read_bytes()
        self.assertTrue(data.startswith(b"age-encryption.org/v1\n"))
        self.assertEqual(stanza_count(data), 2)
        self.assertRegex(stored.name, rf"^preview\.{PROJECT}\.\d{{8}}T\d{{12}}Z-[a-f0-9]{{32}}\."
                                      + hashlib.sha256(data).hexdigest() + r"\.age$")
        self.assertNotIn(b"synthetic@example.test", data)
        self.assertEqual(self.cli("verify", "--backup-file", backup_file), (0, stdout, ""))
        self.assertEqual(self.cli("verify", "--backup-file", backup_file, project=OTHER_PROJECT)[0], 1)
        restored_status, restored_output, restored_error = self.cli(
            "rehearse", "--backup-file", backup_file, "--identity-file", str(self.identity),
            "--bootstrap-sql", str(HERE / "platform.sql"), "--checks-sql", str(HERE / "checks.sql"),
        )
        self.assertEqual((restored_status, restored_error), (0, ""), restored_error)
        restored = json.loads(restored_output)
        self.assertRegex(restored.pop("migration_history_sha256"), r"^[a-f0-9]{64}$")
        self.assertEqual(restored, {
            "backup_file": backup_file, "commit": self.commit, "migration_history_present": True,
            "migration_versions": ["20260731000000"],
            "row_counts": {"auth.users": 1, "auth.identities": 1, "storage.buckets": 1,
                           "storage.objects": 1, "public.courses": 1},
        })
        self.assertEqual(self.source.psql(["-Atc", "SELECT count(*) FROM public.courses"], "Check later writes").strip(), "2")

    def test_first_release_backup_preserves_absent_history(self):
        with tempfile.TemporaryDirectory(prefix="scs-backup-empty-", dir="/tmp") as temporary:
            directory = Path(temporary)
            assertions = directory / "assertions.sql"
            assertions.write_text("""
                DO $$ BEGIN
                    IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
                        RAISE EXCEPTION 'Unexpected migration history table';
                    END IF;
                END $$;
            """, encoding="utf-8")
            with disposable_database(directory) as empty_source:
                empty_source.psql(["-f", str(HERE / "platform.sql")], "Load managed schema only")
                status, stdout, stderr = self.capture(source=empty_source)
                self.assertEqual((status, stderr), (0, ""), stderr)
            status, stdout, stderr = self.cli(
                "rehearse", "--backup-file", stdout.strip(), "--identity-file", str(self.identity),
                "--bootstrap-sql", str(HERE / "platform.sql"), "--checks-sql", str(assertions),
            )
            self.assertEqual((status, stderr), (0, ""), stderr)
            restored = json.loads(stdout)
            self.assertEqual((restored["migration_history_present"], restored["migration_versions"],
                              restored["migration_history_sha256"]), (False, [], None))

    def test_capture_or_verification_failure_never_allows_migration(self):
        real_store = main.__globals__["store_backup"]

        def store_then_corrupt(*args):
            stored = real_store(*args)
            data = stored.read_bytes()
            stored.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
            return stored

        for failure, message in (
            ("capture", "Capture managed.dump failed"),
            ("corrupt", "Backup file checksum differs"),
        ):
            with self.subTest(failure=failure):
                real_dump = self.source.dump

                def dump_or_fail(snapshot, schemas, path, *args):
                    if failure == "capture" and path.name == "managed.dump":
                        snapshot = "invalid-exported-snapshot"
                    real_dump(snapshot, schemas, path, *args)

                stores = {"store_backup": store_then_corrupt} if failure == "corrupt" else {}
                with patch.object(self.source, "dump", side_effect=dump_or_fail), \
                        patch.dict(main.__globals__, stores):
                    result, stdout, stderr = self.capture()
                migration = ["called"] if result == 0 and stdout.strip() else []
                self.assertEqual((result, stdout, migration), (1, "", []))
                self.assertIn(message, stderr)
                self.assertEqual(self.stored(), [])

    def test_backup_dir_must_be_private_and_existing(self):
        dumps = []
        missing = self.backup_dir / "missing"
        link = self.backup_dir.parent / f"{self.backup_dir.name}-link"
        link.symlink_to(self.backup_dir)
        self.addCleanup(link.unlink)
        for name, backup_dir, mode in (
            ("group readable", self.backup_dir, 0o750),
            ("missing", missing, 0o700),
            ("symlink", link, 0o700),
        ):
            with self.subTest(case=name):
                self.backup_dir.chmod(mode)
                with patch.object(self.source, "dump", side_effect=lambda *args: dumps.append(args)):
                    result, stdout, stderr = self.capture(backup_dir=backup_dir)
                self.assertEqual((result, stdout, dumps), (1, "", []))
                self.assertIn("existing --backup-dir that you own with mode 0700", stderr)
        self.backup_dir.chmod(0o700)
        self.assertEqual(self.stored(), [])

    def test_existing_backup_file_is_never_replaced(self):
        store_backup = main.__globals__["store_backup"]
        name = f"preview.{PROJECT}.20260101T000000000000Z-{'0' * 32}.{'a' * 64}.age"
        existing = self.backup_dir / name
        existing.write_bytes(b"earlier backup")
        with tempfile.TemporaryDirectory(prefix="scs-backup-new-", dir="/tmp") as temporary:
            candidate = Path(temporary) / "logical-backup.age"
            candidate.write_bytes(b"new backup")
            with self.assertRaisesRegex(BackupError, "already exists. Nothing was replaced"):
                store_backup(candidate, self.backup_dir, name)
        self.assertEqual(existing.read_bytes(), b"earlier backup")
        self.assertEqual(self.stored(), [existing])

    def test_unreadable_stored_backup_never_allows_migration(self):
        """Archives and ciphertext are proven from the stored file, before the receipt. A failure removes the file."""

        def truncate_tail(path):
            data = path.read_bytes()
            path.write_bytes(data[:-8])

        def replace_with_junk(path):
            path.write_bytes(b"PGDMP" + bytes(100))

        cases = (
            ("truncated application data", "application.dump", truncate_tail, None,
             "Read application.dump data stream failed"),
            ("invalid managed archive", "managed.dump", replace_with_junk, None, "Read managed.dump index failed"),
            ("readback recipient dropped", None, None, "drop",
             "exactly the recovery and one-time readback recipients"),
            ("foreign second recipient", None, None, "foreign", "Decrypt backup failed"),
        )
        for name, archive, damage, encryption, message in cases:
            with self.subTest(case=name):
                real_dump = self.source.dump

                def damaged_dump(snapshot, schemas, path, *args):
                    real_dump(snapshot, schemas, path, *args)
                    if path.name == archive:
                        damage(path)

                def tampered_run(command, stage, **options):
                    if stage == "Encrypt backup" and encryption:
                        second = command.index("--recipient", command.index("--recipient") + 1)
                        if encryption == "drop":
                            del command[second:second + 2]
                        else:
                            command[second + 1] = self.other_recipient
                    return real_run(command, stage, **options)

                with patch.object(self.source, "dump", side_effect=damaged_dump), \
                        patch.dict(main.__globals__, {"run": tampered_run}):
                    result, stdout, stderr = self.capture()
                migration = ["called"] if result == 0 and stdout.strip() else []
                self.assertEqual((result, stdout, migration), (1, "", []))
                self.assertIn(message, stderr)
                self.assertEqual(self.stored(), [])

    def test_operator_decrypt_and_documented_restore_into_bootstrapped_target(self):
        status, stdout, stderr = self.capture()
        self.assertEqual((status, stderr), (0, ""), stderr)
        backup_file = stdout.strip()
        ciphertext = Path(backup_file).read_bytes()
        with tempfile.TemporaryDirectory(prefix="scs-backup-op-", dir="/tmp") as temporary:
            directory = Path(temporary)
            output = directory / "restore"
            decrypt = ("decrypt", "--backup-file", backup_file, "--identity-file", str(self.identity))
            status, stdout, stderr = self.cli(*decrypt, "--output-dir", str(output))
            self.assertEqual((status, stderr), (0, ""), stderr)
            result = json.loads(stdout)
            self.assertEqual((result["backup_file"], result["commit"], result["output_dir"], result["restore_files"]),
                             (backup_file, self.commit, str(output), list(RESTORE_FILES)))
            self.assertEqual(sorted(path.name for path in output.iterdir()), sorted((*VERIFIED_FILES, *RESTORE_FILES)))
            self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o700)
            self.assertTrue(all(stat.S_IMODE(path.stat().st_mode) == 0o600 for path in output.iterdir()))

            status, _, stderr = self.cli(*decrypt, "--output-dir", str(output))
            self.assertEqual(status, 1)
            self.assertIn("new --output-dir", stderr)

            # A copy kept elsewhere works as long as it keeps its name, which carries the checksum.
            copies = directory / "copies"
            copies.mkdir()
            copy = copies / Path(backup_file).name
            copy.write_bytes(ciphertext)
            copied = ("decrypt", "--backup-file", str(copy), "--identity-file", str(self.identity))
            status, _, stderr = self.cli(*copied, "--output-dir", str(directory / "local"))
            self.assertEqual((status, stderr), (0, ""), stderr)
            for name in VERIFIED_FILES:
                self.assertEqual((directory / "local" / name).read_bytes(), (output / name).read_bytes())

            renamed = copies / "renamed.age"
            renamed.write_bytes(ciphertext)
            copy.write_bytes(ciphertext[:-1] + bytes([ciphertext[-1] ^ 1]))
            for arguments, message in (
                (("--backup-file", str(copy)), "checksum differs"),
                (("--backup-file", str(renamed)), "invalid format"),
                (("--identity-file", str(self.other_identity)), "Decrypt backup failed"),
            ):
                with self.subTest(failure=message):
                    status, stdout, stderr = self.cli(*decrypt, *arguments, "--output-dir", str(directory / "failed"))
                    self.assertEqual((status, stdout), (1, ""))
                    self.assertIn(message, stderr)
                    self.assertFalse((directory / "failed").exists())

            for variable in ({"CI": "true"}, {"GITHUB_ACTIONS": "true"}):
                with patch.dict(os.environ, variable):
                    status, _, stderr = self.cli(*decrypt, "--output-dir", str(directory / "ci"))
                    self.assertEqual(status, 1)
                    self.assertIn("outside CI", stderr)

            # The documented script-independent procedure reaches the same verified files.
            manual = directory / "manual"
            completed = subprocess.run(
                ["bash", "-c", doc_block("operator-decrypt")], capture_output=True, text=True,
                env=dict(os.environ, BACKUP_FILE=backup_file,
                         RECOVERY_AGE_IDENTITY=str(self.identity), RECOVERY_DIR=str(manual)),
            )
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertTrue(completed.stdout.startswith(self.commit + " "), completed.stdout)
            self.assertEqual(sorted(path.name for path in manual.iterdir()), sorted(VERIFIED_FILES))
            for name in VERIFIED_FILES:
                self.assertEqual((manual / name).read_bytes(), (output / name).read_bytes())

            # The documented restore applies decrypt output to a target that has only the platform bootstrap.
            target_root = directory / "target"
            target_root.mkdir()
            with disposable_database(target_root) as target:
                target.psql(["-f", str(HERE / "platform.sql")], "Bootstrap target")
                completed = subprocess.run(
                    ["bash", "-c", doc_block("operator-restore")], capture_output=True, text=True,
                    env=dict(os.environ, RESTORE_DIR=str(output),
                             RECOVERY_CHECKS_SQL=str(HERE / "recovery-checks.sql"),
                             RECOVERY_DATABASE_URL="postgresql:///postgres?user=postgres&port=5432&host="
                             + quote(target.env["PGHOST"], safe="")),
                )
                self.assertEqual(completed.returncode, 0, completed.stderr)
                restored = target.psql(["-Atc", """
                    SELECT (SELECT count(*) FROM public.course_notes), (SELECT count(*) FROM auth.identities),
                           (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND policyname = 'lesson_media'),
                           (SELECT count(*) FROM pg_trigger WHERE tgname = 'scs_log_user'),
                           (SELECT version FROM auth.schema_migrations)
                """], "Inspect target")
                self.assertEqual(restored.strip(), "2|1|1|1|platform-bootstrap")

    def test_recovery_checks_reject_orphaned_managed_rows(self):
        with tempfile.TemporaryDirectory(prefix="scs-backup-orphan-", dir="/tmp") as temporary:
            with disposable_database(Path(temporary)) as source:
                source.psql([
                    "-f", str(HERE / "platform.sql"), "-f", str(HERE / "source.sql"),
                    "-c", "SET session_replication_role = replica",
                    "-c", "INSERT INTO auth.identities VALUES "
                          "('dddddddd-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000005', 'email')",
                ], "Load source with an orphaned identity")
                status, stdout, stderr = self.capture(source=source)
                self.assertEqual((status, stderr), (0, ""), stderr)
            status, _, stderr = self.cli(
                "rehearse", "--backup-file", stdout.strip(), "--identity-file", str(self.identity),
                "--bootstrap-sql", str(HERE / "platform.sql"), "--checks-sql", str(HERE / "recovery-checks.sql"),
            )
            self.assertEqual(status, 1)
            self.assertIn("Run recovery assertions failed", stderr)

    def test_project_mismatch_rejected_before_database(self):
        result, stdout, stderr = self.cli("capture", "--commit", self.commit, "--backup-dir", str(self.backup_dir),
                                          project=OTHER_PROJECT)
        self.assertEqual((result, stdout, self.stored()), (1, "", []))
        self.assertIn("expected Supabase project", stderr)


class TargetValidationTest(unittest.TestCase):
    def test_direct_and_session_pooler_bind_expected_routing(self):
        for host, user in ((f"db.{PROJECT}.supabase.co", "postgres"),
                           ("aws-0-us-east-1.pooler.supabase.com", f"postgres.{PROJECT}")):
            with patch.dict(os.environ, {"PGHOSTADDR": "127.0.0.1", "PGSERVICE": "other", "PGSSLMODE": "disable"}):
                target = Database.supabase(f"postgresql://{user}:a%40b@{host}:5432/postgres?sslmode=require", PROJECT)
            self.assertEqual((target.env["PGHOST"], target.env["PGPORT"], target.env["PGUSER"]), (host, "5432", user))
            self.assertEqual((target.env["PGSSLMODE"], target.env["PGPASSWORD"]), ("verify-full", "a@b"))
            self.assertNotIn("PGHOSTADDR", target.env)
            self.assertNotIn("PGSERVICE", target.env)

    def test_url_without_query_string_keeps_verified_tls(self):
        for suffix in ("", "?"):
            for port in ("", ":5432"):
                with self.subTest(suffix=suffix, port=port), patch.dict(os.environ, {"PGSSLMODE": "disable"}):
                    target = Database.supabase(
                        f"postgresql://postgres:p%3Fw@db.{PROJECT}.supabase.co{port}/postgres{suffix}", PROJECT)
                    self.assertEqual((target.env["PGHOST"], target.env["PGPASSWORD"]),
                                     (f"db.{PROJECT}.supabase.co", "p?w"))
                    self.assertEqual((target.env["PGSSLMODE"], target.env["PGSSLROOTCERT"]), ("verify-full", "system"))

    def test_rejects_non_session_endpoints_and_connection_overrides(self):
        for url in (
            f"postgresql://postgres:x@db.{OTHER_PROJECT}.supabase.co:5432/postgres",
            f"postgresql://postgres.{OTHER_PROJECT}:x@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
            f"postgresql://postgres.{PROJECT}:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/postgres?hostaddr=127.0.0.1",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/postgres?sslmode=disable",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/postgres?sslmode=prefer",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/postgres?sslmode=",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/postgres?hostaddr=",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/postgres?&",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/postgres?sslmode=require&sslmode=verify-full",
            f"postgresql://postgres:x@db.{PROJECT}.supabase.co:5432/other",
            "postgresql://postgres:x@127.0.0.1:5432/postgres",
        ):
            with self.subTest(url=url), self.assertRaisesRegex(BackupError, "expected Supabase project"):
                Database.supabase(url, PROJECT)


if __name__ == "__main__":
    unittest.main(verbosity=2)
