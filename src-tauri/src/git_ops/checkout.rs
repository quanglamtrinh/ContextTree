use crate::db::Database;
use rusqlite::Result;

pub fn checkout(db: &Database, target: &str) -> Result<()> {
    // Check if target is a branch
    let commit_id: Result<String> = db.get_connection().query_row(
        "SELECT commit_id FROM refs WHERE name = ?1 AND type = 'branch'",
        [target],
        |row| row.get(0),
    );

    let (commit, branch_name) = if let Ok(cid) = commit_id {
        (cid, Some(target.to_string()))
    } else {
        // Assume target is a commit ID
        (target.to_string(), None)
    };

    // Update HEAD
    db.get_connection().execute(
        "UPDATE refs SET commit_id = ?1 WHERE name = 'HEAD'",
        [&commit],
    )?;

    // Update current_branch config
    if let Some(branch) = branch_name {
        db.get_connection().execute(
            "UPDATE config SET value = ?1 WHERE key = 'current_branch'",
            [&branch],
        )?;
    } else {
        // Detached HEAD state
        db.get_connection().execute(
            "UPDATE config SET value = ?1 WHERE key = 'current_branch'",
            ["<detached>"],
        )?;
    }

    Ok(())
}

pub fn get_current_branch(db: &Database) -> Result<String> {
    db.get_connection().query_row(
        "SELECT value FROM config WHERE key = 'current_branch'",
        [],
        |row| row.get(0),
    )
}

pub fn get_head_commit(db: &Database) -> Result<String> {
    db.get_connection().query_row(
        "SELECT commit_id FROM refs WHERE name = 'HEAD'",
        [],
        |row| row.get(0),
    )
}
