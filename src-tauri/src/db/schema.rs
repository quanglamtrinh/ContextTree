use rusqlite::{Connection, Result};

pub fn create_tables(conn: &Connection) -> Result<()> {
    // Commits table - stores conversation nodes with context management
    conn.execute(
        "CREATE TABLE IF NOT EXISTS commits (
            id TEXT PRIMARY KEY,
            message TEXT,
            created_at INTEGER NOT NULL,
            prompt_hash TEXT,
            model TEXT,
            branch_context TEXT,
            context_summary TEXT,
            is_checkpoint INTEGER DEFAULT 0,
            tags TEXT DEFAULT '[]',
            token_count INTEGER DEFAULT 0,
            -- Progressive Context MVP v2 fields
            parent_context_pack TEXT DEFAULT '{}',
            agent_context_pack TEXT DEFAULT '{}',
            intake_fields TEXT DEFAULT '{}',
            checkpoint_id TEXT,
            summary_text TEXT
        )",
        [],
    )?;

    // Commit parents (for DAG structure)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS commit_parents (
            commit_id TEXT NOT NULL,
            parent_id TEXT NOT NULL,
            PRIMARY KEY (commit_id, parent_id),
            FOREIGN KEY (commit_id) REFERENCES commits(id),
            FOREIGN KEY (parent_id) REFERENCES commits(id)
        )",
        [],
    )?;

    // Messages
    conn.execute(
        "CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            commit_id TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
            content TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (commit_id) REFERENCES commits(id)
        )",
        [],
    )?;

    // Summaries
    conn.execute(
        "CREATE TABLE IF NOT EXISTS summaries (
            id TEXT PRIMARY KEY,
            commit_id TEXT NOT NULL,
            content TEXT NOT NULL,
            summarized_range TEXT,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (commit_id) REFERENCES commits(id)
        )",
        [],
    )?;

    // Modules
    conn.execute(
        "CREATE TABLE IF NOT EXISTS modules (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL UNIQUE,
            type TEXT NOT NULL CHECK (type IN ('fact', 'decision', 'spec', 'constraint', 'note')),
            scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'branch')),
            created_at INTEGER NOT NULL
        )",
        [],
    )?;

    // Module revisions
    conn.execute(
        "CREATE TABLE IF NOT EXISTS module_revisions (
            id TEXT PRIMARY KEY,
            module_id TEXT NOT NULL,
            content TEXT NOT NULL,
            commit_id TEXT,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (module_id) REFERENCES modules(id),
            FOREIGN KEY (commit_id) REFERENCES commits(id)
        )",
        [],
    )?;

    // Refs (branches, tags, HEAD)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS refs (
            name TEXT PRIMARY KEY,
            type TEXT NOT NULL CHECK (type IN ('branch', 'tag', 'head')),
            commit_id TEXT NOT NULL,
            FOREIGN KEY (commit_id) REFERENCES commits(id)
        )",
        [],
    )?;

    // Pinned modules per branch
    conn.execute(
        "CREATE TABLE IF NOT EXISTS pinned_modules (
            branch_name TEXT NOT NULL,
            module_id TEXT NOT NULL,
            PRIMARY KEY (branch_name, module_id),
            FOREIGN KEY (module_id) REFERENCES modules(id)
        )",
        [],
    )?;

    // Config
    conn.execute(
        "CREATE TABLE IF NOT EXISTS config (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )",
        [],
    )?;

    Ok(())
}
