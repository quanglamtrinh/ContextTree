use crate::db::Database;
use crate::types::{Ref, RefType};
use rusqlite::Result;
use std::path::Path;
use uuid::Uuid;

pub fn create_branch(db: &Database, branch_name: &str, from_commit: Option<&str>) -> Result<()> {
    let commit_id = if let Some(commit) = from_commit {
        commit.to_string()
    } else {
        // Use current HEAD
        let head: String = db.get_connection().query_row(
            "SELECT commit_id FROM refs WHERE name = 'HEAD'",
            [],
            |row| row.get(0),
        )?;
        head
    };

    // Check if branch already exists
    let exists: Result<String> = db.get_connection().query_row(
        "SELECT name FROM refs WHERE name = ?1 AND type = 'branch'",
        [branch_name],
        |row| row.get(0),
    );

    if exists.is_ok() {
        return Err(rusqlite::Error::InvalidQuery);
    }

    // Create branch
    db.get_connection().execute(
        "INSERT INTO refs (name, type, commit_id) VALUES (?1, ?2, ?3)",
        [branch_name, "branch", &commit_id],
    )?;

    Ok(())
}

pub fn list_branches(db: &Database) -> Result<Vec<Ref>> {
    let mut stmt = db.get_connection().prepare(
        "SELECT name, type, commit_id FROM refs WHERE type = 'branch' ORDER BY name",
    )?;

    let branches = stmt.query_map([], |row| {
        Ok(Ref {
            name: row.get(0)?,
            ref_type: RefType::Branch,
            commit_id: row.get(2)?,
        })
    })?;

    branches.collect()
}

pub fn delete_branch(db: &Database, branch_name: &str) -> Result<()> {
    // Can't delete current branch
    let current_branch: String = db.get_connection().query_row(
        "SELECT value FROM config WHERE key = 'current_branch'",
        [],
        |row| row.get(0),
    )?;

    if current_branch == branch_name {
        return Err(rusqlite::Error::InvalidQuery);
    }

    db.get_connection().execute(
        "DELETE FROM refs WHERE name = ?1 AND type = 'branch'",
        [branch_name],
    )?;

    Ok(())
}
