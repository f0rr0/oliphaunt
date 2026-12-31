use std::future::Future;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};
use std::time::{SystemTime, UNIX_EPOCH};

use oliphaunt::{
    AsyncOliphauntServer, DatabaseStorage, ErrorKind, IntoParameter, Oliphaunt as DirectOliphaunt,
    ServerListen,
};

mod support;

const DIRECT_CHILD_ACTION: &str = "OLIPHAUNT_NATIVE_SMOKE_DIRECT_CHILD";
const DIRECT_CHILD_ROOT: &str = "OLIPHAUNT_NATIVE_SMOKE_DIRECT_ROOT";
const DIRECT_CHILD_BACKUP: &str = "OLIPHAUNT_NATIVE_SMOKE_DIRECT_BACKUP";

#[test]
#[ignore = "requires built broker/runtime and explicit standard seed carrier"]
fn broker_initializes_explicit_cargo_seed_and_reopens_without_seed() {
    let seed = PathBuf::from(
        std::env::var_os("OLIPHAUNT_TEST_STANDARD_SEED")
            .expect("OLIPHAUNT_TEST_STANDARD_SEED is required"),
    );
    let broker =
        PathBuf::from(std::env::var_os("OLIPHAUNT_BROKER").expect("OLIPHAUNT_BROKER is required"));
    let root = unique_root("explicit-broker-seed");
    let result = std::panic::catch_unwind(|| {
        let mut database = DirectOliphaunt::builder()
            .broker()
            .broker_executable(&broker)
            .storage(DatabaseStorage::Directory(root.clone()))
            .seed(oliphaunt::NativeClusterSeed::new(
                std::fs::read(seed.join("seed.tar.zst")).unwrap(),
                std::fs::read(seed.join("manifest.json")).unwrap(),
            ))
            .open()
            .unwrap();
        database.exec("CREATE TABLE selected_seed_probe(value integer); INSERT INTO selected_seed_probe VALUES (42)").unwrap();
        database.close().unwrap();
        let mut reopened = DirectOliphaunt::builder()
            .broker()
            .broker_executable(&broker)
            .storage(DatabaseStorage::Directory(root.clone()))
            .seed(oliphaunt::NativeClusterSeed::new(vec![0], b"invalid"))
            .open()
            .unwrap();
        let result = reopened
            .query("SELECT value::text AS value FROM selected_seed_probe")
            .unwrap();
        assert_eq!(result.get_text(0, "value").unwrap(), Some("42"));
        reopened.close().unwrap();
    });
    let _ = std::fs::remove_dir_all(&root);
    if let Err(panic) = result {
        std::panic::resume_unwind(panic);
    }
}

#[test]
fn server_supports_external_psql_and_pg_basebackup_when_available() {
    if std::env::var_os("LIBOLIPHAUNT_PATH").is_none() {
        eprintln!("skipping native server/tool smoke: LIBOLIPHAUNT_PATH is unset");
        return;
    }

    let psql = required_native_tool("psql");
    let pg_basebackup = required_native_tool("pg_basebackup");
    let pg_ctl = required_native_runtime_tool("pg_ctl");
    let root = unique_root("native-server-smoke");
    let backup = unique_root("native-server-basebackup");
    let copied_log = backup.with_extension("log");
    let result = std::panic::catch_unwind(|| {
        let server = block_on(
            AsyncOliphauntServer::builder()
                .storage(DatabaseStorage::Directory(root.clone()))
                .listen(ServerListen::tcp())
                .start(),
        )
        .unwrap();
        let seed_output = Command::new(&psql)
            .args([
                "--no-psqlrc",
                "--no-password",
                "--set=ON_ERROR_STOP=1",
                "--dbname",
                server.connection_string(),
                "--command",
                "CREATE SEQUENCE external_client_seq START 40; \
                 CREATE TABLE external_client_items(\
                   id bigint PRIMARY KEY DEFAULT nextval('external_client_seq'),\
                   value text NOT NULL, payload bytea NOT NULL, optional_value text NULL\
                 ); \
                 CREATE UNIQUE INDEX external_client_items_value_idx ON external_client_items(value); \
                 INSERT INTO external_client_items(value, payload, optional_value) VALUES\
                   ('café 🐘', decode('00ff10', 'hex'), NULL),\
                   ('東京', decode('deadbeef', 'hex'), 'present');",
            ])
            .env("PGCONNECT_TIMEOUT", "5")
            .output()
            .expect("seed native server through packaged psql");
        assert_command_succeeded("psql seed", &seed_output);

        let psql_output = Command::new(&psql)
            .args([
                "--no-psqlrc",
                "--no-align",
                "--tuples-only",
                "--quiet",
                "--no-password",
                "--dbname",
                server.connection_string(),
                "--command",
                "SELECT count(*)::text FROM external_client_items",
            ])
            .env("PGCONNECT_TIMEOUT", "5")
            .output()
            .expect("run packaged psql");
        assert_command_succeeded("psql", &psql_output);
        assert_eq!(
            String::from_utf8(psql_output.stdout)
                .expect("psql output is UTF-8")
                .trim(),
            "2"
        );

        let backup_output = Command::new(&pg_basebackup)
            .arg("--dbname")
            .arg(server.connection_string())
            .arg("--pgdata")
            .arg(&backup)
            .args([
                "--format=plain",
                "--wal-method=stream",
                "--checkpoint=fast",
                "--no-password",
            ])
            .env("PGCONNECT_TIMEOUT", "5")
            .output()
            .expect("run packaged pg_basebackup");
        assert_command_succeeded("pg_basebackup", &backup_output);
        assert_eq!(
            std::fs::read_to_string(backup.join("PG_VERSION"))
                .expect("base backup includes PG_VERSION")
                .trim(),
            "18"
        );
        assert!(backup.join("backup_label").is_file());
        assert!(backup.join("global/pg_control").is_file());
        assert!(backup.join("base").is_dir());

        block_on(server.close()).expect("native server closes after external backup");

        let port_probe = TcpListener::bind(("127.0.0.1", 0)).expect("reserve copied server port");
        let port = port_probe
            .local_addr()
            .expect("read copied server port")
            .port();
        drop(port_probe);
        let start_output = Command::new(&pg_ctl)
            .arg("--pgdata")
            .arg(&backup)
            .arg("--log")
            .arg(&copied_log)
            .args(["--wait", "--timeout=60", "start", "--options"])
            .arg(format!("-c listen_addresses=127.0.0.1 -c port={port}"))
            .output()
            .expect("start copied PGDATA with packaged pg_ctl");
        assert_command_succeeded("pg_ctl start copied PGDATA", &start_output);
        let mut copied = PgCtlGuard::new(pg_ctl.clone(), backup.clone());
        let copied_uri = format!("postgresql://postgres@127.0.0.1:{port}/postgres?sslmode=disable");
        let copied_output = Command::new(&psql)
            .args([
                "--no-psqlrc",
                "--no-align",
                "--tuples-only",
                "--quiet",
                "--no-password",
                "--dbname",
                &copied_uri,
                "--command",
                "SELECT string_agg(value || ':' || encode(payload, 'hex') || ':' || \
                   coalesce(optional_value, 'NULL'), '|' ORDER BY value COLLATE \"C\") \
                 FROM external_client_items; \
                 SELECT to_regclass('external_client_items_value_idx')::text; \
                 SELECT nextval('external_client_seq')::text;",
            ])
            .env("PGCONNECT_TIMEOUT", "10")
            .output()
            .expect("query copied PGDATA through packaged psql");
        assert_command_succeeded("psql copied PGDATA", &copied_output);
        assert_eq!(
            String::from_utf8(copied_output.stdout)
                .expect("copied psql output is UTF-8")
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .collect::<Vec<_>>(),
            vec![
                "café 🐘:00ff10:NULL|東京:deadbeef:present",
                "external_client_items_value_idx",
                "42",
            ]
        );
        copied.stop();
    });
    let _ = std::fs::remove_dir_all(root);
    let _ = std::fs::remove_dir_all(backup);
    let _ = std::fs::remove_file(copied_log);
    if let Err(payload) = result {
        std::panic::resume_unwind(payload);
    }
}

#[test]
fn fresh_server_roots_have_distinct_postgres_system_identifiers_when_available() {
    if std::env::var_os("LIBOLIPHAUNT_PATH").is_none() {
        eprintln!("skipping native server system-ID smoke: LIBOLIPHAUNT_PATH is unset");
        return;
    }

    let first_root = unique_root("native-server-system-id-first");
    let second_root = unique_root("native-server-system-id-second");
    let result = std::panic::catch_unwind(|| {
        let first = fresh_server_system_identifier(&first_root);
        let second = fresh_server_system_identifier(&second_root);
        assert_ne!(
            first, second,
            "independent fresh server roots must not clone one PostgreSQL system identifier"
        );
    });
    let _ = std::fs::remove_dir_all(first_root);
    let _ = std::fs::remove_dir_all(second_root);
    if let Err(payload) = result {
        std::panic::resume_unwind(payload);
    }
}

fn fresh_server_system_identifier(root: &Path) -> String {
    let server = block_on(
        AsyncOliphauntServer::builder()
            .storage(DatabaseStorage::Directory(root.to_path_buf()))
            .listen(ServerListen::tcp())
            .start(),
    )
    .expect("open fresh native server root");
    let response = support::external_raw_query(
        server.connection_string(),
        simple_query_request(
            "SELECT system_identifier::text AS system_identifier FROM pg_control_system()",
        ),
    )
    .expect("query PostgreSQL system identifier through external pgwire client");
    let identifier = support::first_data_row_text_values(&response)
        .into_iter()
        .next()
        .expect("PostgreSQL system identifier is not null");
    identifier
        .parse::<u64>()
        .expect("PostgreSQL system identifier is an unsigned integer");
    block_on(server.close()).expect("close native server after system identifier query");
    identifier
}

struct PgCtlGuard {
    pg_ctl: PathBuf,
    pgdata: PathBuf,
    active: bool,
}

impl PgCtlGuard {
    fn new(pg_ctl: PathBuf, pgdata: PathBuf) -> Self {
        Self {
            pg_ctl,
            pgdata,
            active: true,
        }
    }

    fn stop(&mut self) {
        if !self.active {
            return;
        }
        let output = Command::new(&self.pg_ctl)
            .arg("--pgdata")
            .arg(&self.pgdata)
            .args(["--wait", "--timeout=60", "stop", "--mode=fast"])
            .output()
            .expect("stop copied PGDATA");
        assert_command_succeeded("pg_ctl stop copied PGDATA", &output);
        self.active = false;
    }
}

impl Drop for PgCtlGuard {
    fn drop(&mut self) {
        if self.active {
            let _ = Command::new(&self.pg_ctl)
                .arg("--pgdata")
                .arg(&self.pgdata)
                .args(["--wait", "--timeout=60", "stop", "--mode=immediate"])
                .output();
        }
    }
}

fn required_native_tool(name: &str) -> PathBuf {
    let filename = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };
    let mut candidates = Vec::new();
    if let Some(root) = std::env::var_os("OLIPHAUNT_TOOLS_DIR") {
        candidates.push(PathBuf::from(root).join("bin").join(&filename));
    }
    if let Some(root) = std::env::var_os("OLIPHAUNT_RESOURCES_DIR") {
        candidates.push(
            PathBuf::from(root)
                .join("native-tools/oliphaunt-tools/runtime/bin")
                .join(&filename),
        );
    }
    if let Some(root) = std::env::var_os("OLIPHAUNT_INSTALL_DIR") {
        candidates.push(PathBuf::from(root).join("bin").join(&filename));
    }
    candidates
        .iter()
        .find(|path| path.is_file())
        .cloned()
        .unwrap_or_else(|| {
            panic!(
                "native smoke requires packaged {name}; checked {}",
                candidates
                    .iter()
                    .map(|path| path.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })
}

fn required_native_runtime_tool(name: &str) -> PathBuf {
    let filename = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };
    let mut candidates = Vec::new();
    if let Some(root) = std::env::var_os("OLIPHAUNT_INSTALL_DIR") {
        candidates.push(PathBuf::from(root).join("bin").join(&filename));
    }
    if let Some(root) = std::env::var_os("OLIPHAUNT_RESOURCES_DIR") {
        candidates.push(
            PathBuf::from(root)
                .join("native-runtime/liboliphaunt-native/runtime/bin")
                .join(&filename),
        );
    }
    candidates
        .iter()
        .find(|path| path.is_file())
        .cloned()
        .unwrap_or_else(|| {
            panic!(
                "native smoke requires packaged {name}; checked {}",
                candidates
                    .iter()
                    .map(|path| path.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })
}

fn assert_command_succeeded(name: &str, output: &Output) {
    assert!(
        output.status.success(),
        "{name} failed with {}\nstdout:\n{}\nstderr:\n{}",
        output.status,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn direct_query_transaction_backup_restore_and_process_ownership_when_available() {
    if std::env::var_os("LIBOLIPHAUNT_PATH").is_none() {
        eprintln!("skipping native smoke: LIBOLIPHAUNT_PATH is unset");
        return;
    }
    if let Some(action) = std::env::var_os(DIRECT_CHILD_ACTION) {
        let root = PathBuf::from(
            std::env::var_os(DIRECT_CHILD_ROOT).expect("direct smoke child root is missing"),
        );
        match action.to_str() {
            Some("seed") => seed_direct_database(
                &root,
                &PathBuf::from(
                    std::env::var_os(DIRECT_CHILD_BACKUP)
                        .expect("direct smoke child backup path is missing"),
                ),
            ),
            Some("verify") => verify_direct_database(&root),
            Some("checkpoint") => verify_direct_checkpoint_pressure(&root),
            _ => panic!("direct smoke child action is invalid"),
        }
        .unwrap();
        return;
    }

    let root = unique_root("native-smoke");
    let restored = unique_root("native-smoke-restored");
    let backup = unique_root("native-smoke-backup.tar");
    let checkpoint_root = unique_root("native-smoke-checkpoint");
    let result = std::panic::catch_unwind(|| {
        run_direct_child("seed", &root, Some(&backup));
        DirectOliphaunt::restore(&restored, std::fs::read(&backup).unwrap()).unwrap();
        run_direct_child("verify", &restored, None);
        run_direct_child("checkpoint", &checkpoint_root, None);
    });
    let _ = std::fs::remove_dir_all(root);
    let _ = std::fs::remove_dir_all(restored);
    let _ = std::fs::remove_file(backup);
    let _ = std::fs::remove_dir_all(checkpoint_root);
    if let Err(payload) = result {
        std::panic::resume_unwind(payload);
    }
}

fn run_direct_child(action: &str, root: &Path, backup: Option<&Path>) {
    let mut command =
        Command::new(std::env::current_exe().expect("current test executable missing"));
    command
        .arg("direct_query_transaction_backup_restore_and_process_ownership_when_available")
        .arg("--exact")
        .arg("--nocapture")
        .env(DIRECT_CHILD_ACTION, action)
        .env(DIRECT_CHILD_ROOT, root);
    if let Some(backup) = backup {
        command.env(DIRECT_CHILD_BACKUP, backup);
    }
    let output = command
        .output()
        .expect("failed to spawn direct smoke child");
    assert!(
        output.status.success(),
        "direct smoke child {action} failed with {}\nstdout:\n{}\nstderr:\n{}",
        output.status,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

fn verify_direct_checkpoint_pressure(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let mut database = DirectOliphaunt::builder()
        .storage(DatabaseStorage::Directory(root.to_path_buf()))
        .startup_guc("max_wal_size", "64MB")
        .startup_guc("min_wal_size", "32MB")
        .open()?;
    let pressure = support::fixture_text("postgres/checkpoint-pressure.sql");
    let checkpoint = "SELECT checkpoint_lsn::text AS lsn FROM pg_control_checkpoint()";
    // Keep both normal pressure cycles on Windows, where open handles can block renames.
    for inject_failure in [false, cfg!(unix)] {
        let before = database.query(checkpoint)?;
        if inject_failure {
            // Hide the commit log only after the writes in this disposable cluster.
            // A watchdog restores it even if recovery loops before ReadyForQuery.
            let xact = root.join("pgdata/pg_xact");
            let saved = root.join("pg_xact");
            let (restore, watchdog) = std::sync::mpsc::channel::<()>();
            let guard = database.transaction(|tx| {
                tx.execute(&pressure)?;
                std::fs::rename(&xact, &saved).unwrap();
                Ok::<_, oliphaunt::Error>(std::thread::spawn(move || {
                    let _ = watchdog.recv_timeout(std::time::Duration::from_secs(30));
                    std::fs::rename(saved, xact).unwrap();
                }))
            })?;
            let blocked = database.query(checkpoint)?;
            assert_eq!(blocked.get_text(0, "lsn")?, before.get_text(0, "lsn")?);
            assert_eq!(blocked.notices().len(), 1);
            assert_eq!(blocked.notices()[0].severity.as_deref(), Some("WARNING"));
            assert!(database.execute("CHECKPOINT").is_err());
            restore.send(())?;
            guard.join().unwrap();
            // The first SELECT still sees the old LSN. Its idle boundary runs the retry.
            let retry = database.query(checkpoint)?;
            assert_eq!(retry.get_text(0, "lsn")?, before.get_text(0, "lsn")?);
        } else {
            database.execute(&pressure)?;
        }
        let after = database.query(checkpoint)?;
        assert_ne!(before.get_text(0, "lsn")?, after.get_text(0, "lsn")?);
        database.execute("DELETE FROM checkpoint_pressure")?;
        database.execute("VACUUM (FREEZE, ANALYZE) checkpoint_pressure")?;
    }
    let wal = database.query(
        "SELECT count(*)::text AS segments FROM pg_ls_waldir() WHERE name ~ '^[0-9A-F]{24}$'",
    )?;
    assert!(wal.get_text(0, "segments")?.unwrap().parse::<usize>()? <= 12);
    database.close()?;
    Ok(())
}

fn seed_direct_database(root: &Path, backup: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let mut database = DirectOliphaunt::builder()
        .storage(DatabaseStorage::Directory(root.to_path_buf()))
        .open()?;
    verify_protocol_batches(&mut database)?;
    database.execute("CREATE TABLE items(id integer PRIMARY KEY, value text)")?;
    let multiple = database
        .execute("CREATE TABLE must_not_exist(id integer); INSERT INTO must_not_exist VALUES (1)")
        .expect_err("high-level execute must represent exactly one statement");
    assert!(
        multiple.to_string().contains("multiple commands"),
        "{multiple}"
    );
    assert_eq!(
        database
            .query("SELECT (to_regclass('public.must_not_exist') IS NULL)::text AS absent")?
            .get_text(0, "absent")?,
        Some("true")
    );
    database.execute_with_params(
        "INSERT INTO items VALUES ($1, $2)",
        [1_i32.into_parameter(), "one".into_parameter()],
    )?;
    database.transaction(|transaction| {
        transaction.execute("INSERT INTO items VALUES (2, 'two')")?;
        transaction.execute("SAVEPOINT one_statement_probe")?;
        let multiple = transaction
            .execute(
                "CREATE TABLE transaction_must_not_exist(id integer); INSERT INTO transaction_must_not_exist VALUES (1)",
            )
            .expect_err("transaction execute must represent exactly one statement");
        assert!(multiple.to_string().contains("multiple commands"));
        transaction.execute("ROLLBACK TO SAVEPOINT one_statement_probe")?;
        Ok::<(), oliphaunt::Error>(())
    })?;
    let rows = database.query("SELECT value FROM items ORDER BY id")?;
    assert_eq!(rows.row_count(), Some(2));

    let duplicate = match DirectOliphaunt::builder()
        .storage(DatabaseStorage::Directory(root.to_path_buf()))
        .open()
    {
        Ok(_) => panic!("second direct instance unexpectedly opened"),
        Err(error) => error,
    };
    assert!(
        duplicate
            .to_string()
            .contains("active process-wide instance"),
        "{duplicate}"
    );

    verify_backup_streaming(&mut database, root)?;
    std::fs::write(backup, database.backup()?)?;
    Ok(database.close()?)
}

fn verify_direct_database(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let mut database = DirectOliphaunt::builder()
        .storage(DatabaseStorage::Directory(root.to_path_buf()))
        .open()?;
    let result = database.query("SELECT value FROM items ORDER BY id")?;
    assert_eq!(result.row_count(), Some(2));
    assert_eq!(result.get_text(0, "value")?, Some("one"));
    assert_eq!(result.get_text(1, "value")?, Some("two"));
    Ok(database.close()?)
}

#[test]
fn broker_preserves_configured_identity_and_session_policy_when_available() {
    if std::env::var_os("LIBOLIPHAUNT_PATH").is_none()
        || std::env::var_os("OLIPHAUNT_BROKER").is_none()
    {
        eprintln!("skipping installed broker identity smoke: native library/broker is unset");
        return;
    }
    let root = unique_root("native-broker-identity");
    let result = std::panic::catch_unwind(|| {
        let mut bootstrap = DirectOliphaunt::builder()
            .broker()
            .storage(DatabaseStorage::Directory(root.clone()))
            .open()
            .unwrap();
        bootstrap
            .execute("CREATE DATABASE broker_identity")
            .unwrap();
        bootstrap.close().unwrap();
        let open = |username: &str| {
            DirectOliphaunt::builder()
                .broker()
                .storage(DatabaseStorage::Directory(root.clone()))
                .username(username)
                .database("broker_identity")
                .open()
        };
        let mut admin = open("postgres").unwrap();
        verify_protocol_batches(&mut admin).unwrap();
        // Reject the entire batch before its valid prefix can run. Both raw
        // paths must preserve the same session for the next operation.
        admin
            .execute("CREATE TEMP TABLE prefix_probe(i int)")
            .unwrap();
        let mut malformed = simple_query_request("INSERT INTO prefix_probe VALUES (1)");
        malformed.extend([b'Q', 0]);
        assert!(admin.exec_protocol_raw(&malformed).is_err());
        assert!(admin.exec_protocol_raw_stream(&malformed, |_| ()).is_err());
        assert_eq!(
            admin
                .query("SELECT count(*) AS total FROM prefix_probe")
                .unwrap()
                .get_text(0, "total")
                .unwrap(),
            Some("0")
        );
        verify_backup_streaming(&mut admin, &root).unwrap();
        for sql in [
            "CREATE ROLE broker_reader LOGIN",
            "CREATE ROLE broker_no_login NOLOGIN",
            "ALTER ROLE broker_reader SET application_name = 'configured-broker-role'",
            "ALTER DATABASE broker_identity SET default_statistics_target = 137",
            "CREATE TABLE broker_login_events(who name)",
            "CREATE FUNCTION broker_login_event() RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN INSERT INTO public.broker_login_events VALUES (session_user); END $$",
            "CREATE EVENT TRIGGER broker_login ON login EXECUTE FUNCTION broker_login_event()",
            "GRANT SELECT ON broker_login_events TO broker_reader",
        ] {
            admin.execute(sql).unwrap();
        }
        admin.close().unwrap();

        for expected_logins in ["1", "2"] {
            let mut database = open("broker_reader").unwrap();
            let row = database.query("SELECT current_user::text AS current_role, session_user::text AS session_role, current_database() AS database, (system_user IS NULL)::text AS no_auth_identity, current_setting('application_name') AS application_name, current_setting('default_statistics_target') AS statistics_target, (SELECT count(*)::text FROM broker_login_events WHERE who = session_user) AS logins").unwrap();
            assert_eq!(
                row.get_text(0, "current_role").unwrap(),
                Some("broker_reader")
            );
            assert_eq!(
                row.get_text(0, "session_role").unwrap(),
                Some("broker_reader")
            );
            assert_eq!(row.get_text(0, "no_auth_identity").unwrap(), Some("true"));
            assert_eq!(
                row.get_text(0, "database").unwrap(),
                Some("broker_identity")
            );
            assert_eq!(row.get_text(0, "statistics_target").unwrap(), Some("137"));
            assert_eq!(
                row.get_text(0, "application_name").unwrap(),
                Some("configured-broker-role")
            );
            assert_eq!(row.get_text(0, "logins").unwrap(), Some(expected_logins));
            database
                .execute("SET ROLE postgres")
                .expect_err("configured role must not acquire superuser rights");
            database
                .execute("SET application_name = 'session-local-change'")
                .unwrap();
            database.execute("DISCARD ALL").unwrap();
            assert_eq!(
                database
                    .query("SELECT current_setting('application_name') AS value")
                    .unwrap()
                    .get_text(0, "value")
                    .unwrap(),
                Some("configured-broker-role")
            );
            database.close().unwrap();
        }

        for username in ["broker_no_login", "broker_missing_role"] {
            assert!(
                open(username).is_err(),
                "broker accepted invalid startup role {username}"
            );
        }
        let mut opted_out = DirectOliphaunt::builder()
            .broker()
            .storage(DatabaseStorage::Directory(root.clone()))
            .startup_guc("fsync", "off")
            .open()
            .unwrap();
        assert_eq!(
            opted_out
                .query("SELECT current_setting('fsync') AS value")
                .unwrap()
                .get_text(0, "value")
                .unwrap(),
            Some("off")
        );
        opted_out.close().unwrap();
    });
    let _ = std::fs::remove_dir_all(root);
    if let Err(payload) = result {
        std::panic::resume_unwind(payload);
    }
}

#[test]
fn descriptorless_nonempty_root_is_rejected_without_mutation_when_available() {
    if std::env::var_os("LIBOLIPHAUNT_PATH").is_none() {
        return;
    }
    let root = unique_root("native-invalid-root");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("user-file"), b"keep").unwrap();
    let error = match DirectOliphaunt::builder()
        .storage(DatabaseStorage::Directory(root.clone()))
        .open()
    {
        Ok(_) => panic!("descriptorless nonempty root unexpectedly opened"),
        Err(error) => error,
    };
    assert_eq!(error.kind(), ErrorKind::Other);
    let message = error.to_string();
    assert!(message.contains("is nonempty"), "{message}");
    assert!(
        message.contains("has no .oliphaunt.json descriptor"),
        "{message}"
    );
    assert_eq!(std::fs::read(root.join("user-file")).unwrap(), b"keep");
    assert!(!root.join("pgdata").exists());
    assert!(!root.join(".oliphaunt.json").exists());
    let _ = std::fs::remove_dir_all(root);
}

fn verify_backup_streaming(
    database: &mut DirectOliphaunt,
    root: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    struct Counter {
        bytes: usize,
        largest: usize,
    }
    impl std::io::Write for Counter {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.bytes += bytes.len();
            self.largest = self.largest.max(bytes.len());
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let payload = root.join("pgdata/archive-stream-probe");
    std::fs::File::create(&payload)?.set_len(129 * 1024 * 1024)?;
    let mut counter = Counter {
        bytes: 0,
        largest: 0,
    };
    database.backup_to(&mut counter)?;
    assert!(counter.bytes > 128 * 1024 * 1024);
    assert!(counter.largest <= 64 * 1024);
    std::fs::remove_file(payload)?;
    let mut full = [];
    database
        .backup_to(&mut std::io::Cursor::new(full.as_mut_slice()))
        .expect_err("destination failure must not report a successful archive");
    assert_eq!(
        database
            .query("SELECT 45 AS after_backup")?
            .get_text(0, "after_backup")?,
        Some("45")
    );
    Ok(())
}

fn verify_protocol_batches(
    database: &mut DirectOliphaunt,
) -> Result<(), Box<dyn std::error::Error>> {
    for extended in [false, true] {
        let encode = |sql: &str| {
            if extended {
                oliphaunt_query::extended_statement(sql, &[], 0)
            } else {
                oliphaunt_query::simple_query(sql)
            }
        };
        let mut request = encode("SELECT 1 / 0")?;
        request.extend(encode("SELECT 42 AS pipeline_value")?);
        for streaming in [false, true] {
            let response = if streaming {
                let mut bytes = Vec::new();
                database.exec_protocol_raw_stream(&request, |chunk: &[u8]| {
                    bytes.extend_from_slice(chunk);
                })?;
                bytes
            } else {
                database.exec_protocol_raw(&request)?
            };
            let mut remaining = response.as_slice();
            let mut ready = 0;
            let mut errors = 0;
            while !remaining.is_empty() {
                let (tag, body, rest) = oliphaunt_query::read_backend_message(remaining)?;
                if tag == b'Z' {
                    assert_eq!(body, b"I");
                    ready += 1;
                } else if tag == b'E' {
                    errors += 1;
                }
                remaining = rest;
            }
            assert_eq!(ready, 2);
            assert_eq!(errors, 1);
            assert_eq!(
                database.query("SELECT 43 AS value")?.get_text(0, "value")?,
                Some("43")
            );
        }
        let error = database
            .exec_protocol_raw_stream(&request, |_| Err::<(), _>("sink failed"))
            .unwrap_err();
        assert!(matches!(
            error,
            oliphaunt::RawStreamError::Callback("sink failed")
        ));
        assert_eq!(
            database.query("SELECT 44 AS value")?.get_text(0, "value")?,
            Some("44")
        );
    }
    Ok(())
}

fn simple_query_request(sql: &str) -> Vec<u8> {
    let mut body = sql.as_bytes().to_vec();
    body.push(0);
    let mut request = Vec::with_capacity(body.len() + 5);
    request.push(b'Q');
    request.extend_from_slice(&i32::try_from(body.len() + 4).unwrap().to_be_bytes());
    request.extend_from_slice(&body);
    request
}

fn unique_root(label: &str) -> PathBuf {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!("oliphaunt-{label}-{}-{nonce}", std::process::id()))
}

fn block_on<F: Future>(future: F) -> F::Output {
    struct ThreadWake(std::thread::Thread);
    impl Wake for ThreadWake {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Waker::from(Arc::new(ThreadWake(std::thread::current())));
    let mut context = Context::from_waker(&waker);
    let mut future = Box::pin(future);
    loop {
        match future.as_mut().poll(&mut context) {
            Poll::Ready(value) => return value,
            Poll::Pending => std::thread::park(),
        }
    }
}
