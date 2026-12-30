import json
import os
import sqlite3
import sys
import time

A = "aaaaaaaa-0000-4000-8000-000000000001"
OC1_SID = "ses_ca7888ffce2361de710c60f2bc"
OC2_SID = "ses_22222222222222222222222222"
DEVIN_SID = "d3011111-1111-4111-8111-111111111111"
MUSE_SID = "f09f1ce1-826e-4aed-8f01-1efd6ca911b5"


def write_marker(data_dir: str, agent: str, sid: str) -> None:
    os.makedirs(data_dir, exist_ok=True)
    with open(os.path.join(data_dir, f"{agent}-{sid}"), "w", encoding="utf-8") as f:
        f.write("blue\n")


def seed_opencode(run_dir: str, project_dir: str) -> None:
    data_dir = os.path.join(run_dir, "profile", "managed-data-accounts", "opencode", A, "data")
    oc_dir = os.path.join(data_dir, "opencode")
    os.makedirs(oc_dir, exist_ok=True)

    now_ms = int(time.time() * 1000)
    db1_path = os.path.join(oc_dir, "opencode.db")
    conn1 = sqlite3.connect(db1_path)
    try:
        conn1.executescript(
            """
            CREATE TABLE session (
              id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, slug TEXT NOT NULL,
              directory TEXT NOT NULL, title TEXT NOT NULL, version TEXT NOT NULL, share_url TEXT,
              summary_additions INTEGER, summary_deletions INTEGER, summary_files INTEGER,
              summary_diffs TEXT, revert TEXT, permission TEXT,
              time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, time_compacting INTEGER,
              time_archived INTEGER, workspace_id TEXT, path TEXT, agent TEXT, model TEXT,
              cost REAL DEFAULT 0 NOT NULL, tokens_input INTEGER DEFAULT 0 NOT NULL,
              tokens_output INTEGER DEFAULT 0 NOT NULL, tokens_reasoning INTEGER DEFAULT 0 NOT NULL,
              tokens_cache_read INTEGER DEFAULT 0 NOT NULL, tokens_cache_write INTEGER DEFAULT 0 NOT NULL,
              metadata TEXT
            );
            CREATE TABLE message (
              id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,
              time_updated INTEGER NOT NULL, data TEXT NOT NULL
            );
            CREATE TABLE project (
              id TEXT PRIMARY KEY, worktree TEXT NOT NULL, vcs TEXT, name TEXT, icon_url TEXT,
              icon_color TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
              time_initialized INTEGER, sandboxes TEXT NOT NULL, commands TEXT, icon_url_override TEXT
            );
            CREATE TABLE part (
              id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
              time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
            );
            """
        )
        conn1.execute(
            "INSERT INTO project (id, worktree, name, time_created, time_updated, sandboxes) VALUES (?, ?, ?, ?, ?, '[]')",
            ("proj-1", project_dir, "project", now_ms - 120000, now_ms - 60000),
        )
        conn1.execute(
            """INSERT INTO session (id, project_id, parent_id, slug, directory, title, version,
               time_created, time_updated, agent, model, cost, tokens_input, tokens_output,
               tokens_reasoning, tokens_cache_read, tokens_cache_write)
               VALUES (?, 'proj-1', NULL, 'slug-1', ?, 'Blue opencode note', '1.0.0', ?, ?, 'build', '{"id":"m"}', 0, 1, 1, 0, 0, 0)""",
            (OC1_SID, project_dir, now_ms - 120000, now_ms - 60000),
        )
        conn1.execute(
            "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)",
            ("m-oc1-0", OC1_SID, now_ms - 110000, now_ms - 110000, json.dumps({"role": "user", "time": {"created": now_ms - 110000}})),
        )
        conn1.execute(
            "INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)",
            ("p-oc1-0", "m-oc1-0", OC1_SID, now_ms - 110000, now_ms - 110000, json.dumps({"type": "text", "text": "Blue opencode note"})),
        )
        conn1.commit()
    finally:
        conn1.close()

    db2_path = os.path.join(oc_dir, "opencode-next.db")
    conn2 = sqlite3.connect(db2_path)
    try:
        conn2.executescript(
            """
            CREATE TABLE session_v2 (
              id TEXT PRIMARY KEY, title TEXT, directory TEXT, time_created INTEGER, time_updated INTEGER
            );
            CREATE TABLE session_message (
              id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT
            );
            """
        )
        conn2.execute(
            "INSERT INTO session_v2 (id, title, directory, time_created, time_updated) VALUES (?, ?, ?, ?, ?)",
            (OC2_SID, "Blue opencode2 note", project_dir, now_ms - 90000, now_ms - 30000),
        )
        conn2.execute(
            "INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, 'user', 0, ?, ?)",
            ("m-oc2-0", OC2_SID, now_ms - 80000, json.dumps({"text": "Blue opencode2 note"})),
        )
        conn2.commit()
    finally:
        conn2.close()

    write_marker(data_dir, "opencode", OC1_SID)
    write_marker(data_dir, "opencode2", OC2_SID)


def seed_devin(run_dir: str, project_dir: str) -> None:
    data_dir = os.path.join(run_dir, "profile", "managed-data-accounts", "devin", A, "data")
    cli_dir = os.path.join(data_dir, "devin", "cli")
    os.makedirs(cli_dir, exist_ok=True)
    db_path = os.path.join(cli_dir, "sessions.db")
    now_s = int(time.time())
    conn = sqlite3.connect(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE sessions (
              id TEXT PRIMARY KEY, working_directory TEXT NOT NULL, backend_type TEXT NOT NULL,
              model TEXT NOT NULL, agent_mode TEXT NOT NULL, created_at INTEGER NOT NULL,
              last_activity_at INTEGER NOT NULL, title TEXT, main_chain_id INTEGER,
              workspace_dirs TEXT, hidden INTEGER NOT NULL DEFAULT 0, metadata TEXT
            );
            CREATE TABLE message_nodes (
              row_id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, node_id INTEGER NOT NULL,
              parent_node_id INTEGER, chat_message TEXT NOT NULL, created_at INTEGER NOT NULL, metadata TEXT,
              FOREIGN KEY (session_id) REFERENCES sessions(id), UNIQUE (session_id, node_id)
            );
            """
        )
        conn.execute(
            """INSERT INTO sessions
               (id, working_directory, backend_type, model, agent_mode, created_at, last_activity_at, title, main_chain_id, hidden)
               VALUES (?, ?, 'cloud', 'devin-model', 'smart', ?, ?, 'Blue devin note', 1, 0)""",
            (DEVIN_SID, project_dir, now_s - 60, now_s - 20),
        )
        conn.execute(
            "INSERT INTO message_nodes (session_id, node_id, parent_node_id, chat_message, created_at) VALUES (?, 0, NULL, ?, ?)",
            (DEVIN_SID, json.dumps({"role": "user", "content": "Blue devin note", "metadata": {"is_user_input": True}}), now_s - 50),
        )
        conn.execute(
            "INSERT INTO message_nodes (session_id, node_id, parent_node_id, chat_message, created_at) VALUES (?, 1, 0, ?, ?)",
            (DEVIN_SID, json.dumps({"role": "assistant", "content": [{"type": "text", "text": "Noted"}]}), now_s - 20),
        )
        conn.commit()
    finally:
        conn.close()
    write_marker(data_dir, "devin", DEVIN_SID)


def seed_muse(run_dir: str, project_dir: str) -> None:
    data_dir = os.path.join(run_dir, "profile", "managed-data-accounts", "muse", A, "data")
    sess_dir = os.path.join(data_dir, "muse", "sessions", "2026", "04", "14", MUSE_SID)
    os.makedirs(sess_dir, exist_ok=True)
    now_us = int(time.time() * 1_000_000)
    rows = [
        {
            "record_type": "event",
            "payload_type": "runtime.session.metadata",
            "recorded_at": now_us - 60_000_000,
            "payload": {"kind": "metadata", "record": {"workspace_root": project_dir}},
        },
        {
            "record_type": "event",
            "payload_type": "runtime.user_intent.accepted",
            "recorded_at": now_us - 30_000_000,
            "payload": {"intent_id": "one", "refill_blocks": [{"kind": "text", "text": "Blue muse note"}]},
        },
    ]
    with open(os.path.join(sess_dir, "session.jsonl"), "w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row) + "\n")
    write_marker(data_dir, "muse", MUSE_SID)


if __name__ == "__main__":
    run_dir = sys.argv[1]
    project_dir = sys.argv[2]
    seed_opencode(run_dir, project_dir)
    seed_devin(run_dir, project_dir)
    seed_muse(run_dir, project_dir)
