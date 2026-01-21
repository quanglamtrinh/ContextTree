use crate::db::Database;
use crate::types::{CommitNode, Ref, RefType};
use rusqlite::Result;
use std::path::Path;
use uuid::Uuid;

pub fn init(project_root: &Path) -> Result<()> {
    let chattree_path = project_root.join(".chattree");
    std::fs::create_dir_all(&chattree_path).map_err(|e| {
        rusqlite::Error::ToSqlConversionFailure(Box::new(e))
    })?;

    let db_path = chattree_path.join("graph.db");
    let db = Database::new(&db_path)?;
    db.initialize()?;

    // Create initial commit
    let initial_commit_id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();
    
    db.get_connection().execute(
        "INSERT INTO commits (id, message, created_at) VALUES (?1, ?2, ?3)",
        [&initial_commit_id, &"Initial commit".to_string(), &now.to_string()],
    )?;

    // Create main branch pointing to initial commit
    db.get_connection().execute(
        "INSERT INTO refs (name, type, commit_id) VALUES (?1, ?2, ?3)",
        ["main", "branch", &initial_commit_id],
    )?;

    // Set HEAD to main
    db.get_connection().execute(
        "INSERT INTO refs (name, type, commit_id) VALUES (?1, ?2, ?3)",
        ["HEAD", "head", &initial_commit_id],
    )?;

    // Create config entries
    db.get_connection().execute(
        "INSERT INTO config (key, value) VALUES (?1, ?2)",
        ["version", "1"],
    )?;

    db.get_connection().execute(
        "INSERT INTO config (key, value) VALUES (?1, ?2)",
        ["current_branch", "main"],
    )?;

    // Create system_prompt.txt placeholder
    let system_prompt_path = chattree_path.join("system_prompt.txt");
    std::fs::write(
        system_prompt_path,
        "You are an AI assistant helping with this project.",
    )
    .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;

    Ok(())
}
