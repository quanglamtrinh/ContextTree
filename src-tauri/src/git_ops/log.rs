use crate::db::Database;
use crate::types::CommitNode;
use rusqlite::Result;

pub fn get_commit_history(db: &Database, from_commit: Option<&str>, limit: usize) -> Result<Vec<CommitNode>> {
    let start_commit = if let Some(commit) = from_commit {
        commit.to_string()
    } else {
        // Start from HEAD
        db.get_connection().query_row(
            "SELECT commit_id FROM refs WHERE name = 'HEAD'",
            [],
            |row| row.get(0),
        )?
    };

    let mut commits = Vec::new();
    let mut current = Some(start_commit);
    let mut count = 0;

    while let Some(commit_id) = current {
        if count >= limit {
            break;
        }

        // Fetch commit with context management fields
        let commit: Result<CommitNode> = db.get_connection().query_row(
            "SELECT id, message, created_at, prompt_hash, model, branch_context, 
                    context_summary, is_checkpoint, tags, token_count 
             FROM commits WHERE id = ?1",
            [&commit_id],
            |row| {
                let tags_json: String = row.get::<_, Option<String>>(8)?.unwrap_or_else(|| "[]".to_string());
                let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
                
                Ok(CommitNode {
                    id: row.get(0)?,
                    message: row.get(1)?,
                    created_at: row.get::<_, String>(2)?.parse().unwrap_or(0),
                    prompt_hash: row.get(3)?,
                    model: row.get(4)?,
                    branch_context: row.get(5)?,
                    context_summary: row.get(6)?,
                    is_checkpoint: row.get::<_, i32>(7)? != 0,
                    tags,
                    token_count: row.get::<_, Option<i32>>(9)?.unwrap_or(0),
                    // MVP v2 fields - defaults
                    parent_context_pack: None,
                    agent_context_pack: None,
                    intake_fields: None,
                    checkpoint_id: None,
                    summary_text: None,
                })
            },
        );

        match commit {
            Ok(c) => {
                // Get parent
                let parent: Result<String> = db.get_connection().query_row(
                    "SELECT parent_id FROM commit_parents WHERE commit_id = ?1 LIMIT 1",
                    [&c.id],
                    |row| row.get(0),
                );

                commits.push(c);
                current = parent.ok();
                count += 1;
            }
            Err(_) => break,
        }
    }

    Ok(commits)
}

pub fn get_dag_structure(db: &Database) -> Result<Vec<(String, String)>> {
    let mut stmt = db.get_connection().prepare(
        "SELECT commit_id, parent_id FROM commit_parents",
    )?;

    let edges = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;

    edges.collect()
}
