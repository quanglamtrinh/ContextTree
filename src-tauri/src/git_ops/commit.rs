use crate::db::Database;
use crate::types::{CommitNode, MessageNode, MessageRole};
use rusqlite::Result;
use uuid::Uuid;

pub fn create_commit(
    db: &Database,
    message: &str,
    user_message: &str,
    assistant_message: Option<&str>,
    model: Option<&str>,
) -> Result<String> {
    let commit_id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();

    // Get current HEAD
    let parent_commit: String = db.get_connection().query_row(
        "SELECT commit_id FROM refs WHERE name = 'HEAD'",
        [],
        |row| row.get(0),
    )?;

    // Insert commit
    db.get_connection().execute(
        "INSERT INTO commits (id, message, created_at, model) VALUES (?1, ?2, ?3, ?4)",
        [&commit_id, &message.to_string(), &now.to_string(), &model.unwrap_or("").to_string()],
    )?;

    // Link to parent
    db.get_connection().execute(
        "INSERT INTO commit_parents (commit_id, parent_id) VALUES (?1, ?2)",
        [&commit_id, &parent_commit],
    )?;

    // Create user message
    let user_msg_id = Uuid::new_v4().to_string();
    db.get_connection().execute(
        "INSERT INTO messages (id, commit_id, role, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        [&user_msg_id, &commit_id, "user", user_message, &now.to_string()],
    )?;

    // Create assistant message if provided
    if let Some(assistant_msg) = assistant_message {
        let assistant_msg_id = Uuid::new_v4().to_string();
        db.get_connection().execute(
            "INSERT INTO messages (id, commit_id, role, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            [&assistant_msg_id, &commit_id, "assistant", assistant_msg, &now.to_string()],
        )?;
    }

    // Update HEAD
    db.get_connection().execute(
        "UPDATE refs SET commit_id = ?1 WHERE name = 'HEAD'",
        [&commit_id],
    )?;

    // Update current branch ref
    let current_branch: String = db.get_connection().query_row(
        "SELECT value FROM config WHERE key = 'current_branch'",
        [],
        |row| row.get(0),
    )?;

    if current_branch != "<detached>" {
        db.get_connection().execute(
            "UPDATE refs SET commit_id = ?1 WHERE name = ?2 AND type = 'branch'",
            [&commit_id, &current_branch],
        )?;
    }

    Ok(commit_id)
}
