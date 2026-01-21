use crate::db::Database;
use crate::types::SummaryNode;
use rusqlite::Result;
use uuid::Uuid;

/// Create a checkpoint (summary) at the current HEAD
/// This summarizes recent messages so future context resolution can stop here
pub fn create_checkpoint(
    db: &Database, 
    summary_content: &str,
    messages_summarized: usize,
) -> Result<String> {
    let checkpoint_id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();
    
    // Get HEAD commit
    let head_commit: String = db.get_connection().query_row(
        "SELECT commit_id FROM refs WHERE name = 'HEAD'",
        [],
        |row| row.get(0),
    )?;
    
    // Create summary node
    db.get_connection().execute(
        "INSERT INTO summaries (id, commit_id, content, summarized_range, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        [
            &checkpoint_id,
            &head_commit,
            &summary_content.to_string(),
            &format!("{{\"messages_count\": {}}}", messages_summarized),
            &now.to_string(),
        ],
    )?;
    
    Ok(checkpoint_id)
}

/// Get summary content for a commit if it exists
pub fn get_summary(db: &Database, commit_id: &str) -> Result<Option<SummaryNode>> {
    let result = db.get_connection().query_row(
        "SELECT id, commit_id, content, summarized_range, created_at FROM summaries WHERE commit_id = ?1",
        [commit_id],
        |row| {
            Ok(SummaryNode {
                id: row.get(0)?,
                commit_id: row.get(1)?,
                content: row.get(2)?,
                summarized_range: row.get(3)?,
                created_at: row.get::<_, String>(4)?.parse().unwrap_or(0),
            })
        },
    );
    
    match result {
        Ok(summary) => Ok(Some(summary)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e),
    }
}

/// List all checkpoints
pub fn list_checkpoints(db: &Database) -> Result<Vec<SummaryNode>> {
    let mut stmt = db.get_connection().prepare(
        "SELECT id, commit_id, content, summarized_range, created_at FROM summaries ORDER BY created_at DESC"
    )?;
    
    let summaries = stmt.query_map([], |row| {
        Ok(SummaryNode {
            id: row.get(0)?,
            commit_id: row.get(1)?,
            content: row.get(2)?,
            summarized_range: row.get(3)?,
            created_at: row.get::<_, String>(4)?.parse().unwrap_or(0),
        })
    })?;
    
    summaries.collect()
}
