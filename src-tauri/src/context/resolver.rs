use crate::db::Database;
use crate::types::{CommitNode, MessageNode, Module, ModuleRevision};
use rusqlite::Result;

/// Context path from HEAD to root (or summary node)
#[derive(Debug, Clone)]
pub struct ContextPath {
    pub commits: Vec<CommitNode>,
    pub messages: Vec<MessageNode>,
    pub stopped_at_summary: Option<String>,
}

/// Resolve the context path from HEAD back to root
/// Stops at summary nodes if encountered
pub fn resolve_path(db: &Database, max_depth: Option<usize>) -> Result<ContextPath> {
    let max = max_depth.unwrap_or(100);
    
    // Get HEAD commit
    let head_commit: String = db.get_connection().query_row(
        "SELECT commit_id FROM refs WHERE name = 'HEAD'",
        [],
        |row| row.get(0),
    )?;

    let mut commits = Vec::new();
    let mut messages = Vec::new();
    let mut current = Some(head_commit);
    let mut stopped_at_summary = None;
    let mut depth = 0;

    while let Some(commit_id) = current {
        if depth >= max {
            break;
        }

        // Check if this commit has a summary (checkpoint)
        let has_summary: Result<String> = db.get_connection().query_row(
            "SELECT id FROM summaries WHERE commit_id = ?1 LIMIT 1",
            [&commit_id],
            |row| row.get(0),
        );

        if has_summary.is_ok() && depth > 0 {
            // Stop at summary node (but include it)
            stopped_at_summary = Some(commit_id.clone());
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
                    is_checkpoint: row.get::<_, Option<i32>>(7)?.unwrap_or(0) != 0,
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
                // Fetch messages for this commit
                let mut stmt = db.get_connection().prepare(
                    "SELECT id, commit_id, role, content, created_at FROM messages WHERE commit_id = ?1 ORDER BY created_at"
                )?;
                
                let commit_messages = stmt.query_map([&c.id], |row| {
                    Ok(MessageNode {
                        id: row.get(0)?,
                        commit_id: row.get(1)?,
                        role: match row.get::<_, String>(2)?.as_str() {
                            "user" => crate::types::MessageRole::User,
                            "assistant" => crate::types::MessageRole::Assistant,
                            _ => crate::types::MessageRole::System,
                        },
                        content: row.get(3)?,
                        created_at: row.get::<_, String>(4)?.parse().unwrap_or(0),
                    })
                })?;

                for msg in commit_messages {
                    if let Ok(m) = msg {
                        messages.push(m);
                    }
                }

                // Get parent commit
                let parent: Result<String> = db.get_connection().query_row(
                    "SELECT parent_id FROM commit_parents WHERE commit_id = ?1 LIMIT 1",
                    [&c.id],
                    |row| row.get(0),
                );

                commits.push(c);
                
                if stopped_at_summary.is_some() {
                    break;
                }
                
                current = parent.ok();
                depth += 1;
            }
            Err(_) => break,
        }
    }

    // Reverse to get chronological order (root → HEAD)
    commits.reverse();
    messages.reverse();

    Ok(ContextPath {
        commits,
        messages,
        stopped_at_summary,
    })
}

/// Get all pinned modules for current branch
pub fn get_pinned_modules(db: &Database) -> Result<Vec<Module>> {
    let current_branch: String = db.get_connection().query_row(
        "SELECT value FROM config WHERE key = 'current_branch'",
        [],
        |row| row.get(0),
    )?;

    let mut stmt = db.get_connection().prepare(
        "SELECT m.id, m.name, m.type, m.scope, m.created_at 
         FROM modules m 
         JOIN pinned_modules pm ON m.id = pm.module_id 
         WHERE pm.branch_name = ?1"
    )?;

    let modules = stmt.query_map([&current_branch], |row| {
        Ok(Module {
            id: row.get(0)?,
            name: row.get(1)?,
            module_type: match row.get::<_, String>(2)?.as_str() {
                "fact" => crate::types::ModuleType::Fact,
                "decision" => crate::types::ModuleType::Decision,
                "spec" => crate::types::ModuleType::Spec,
                "constraint" => crate::types::ModuleType::Constraint,
                _ => crate::types::ModuleType::Note,
            },
            scope: match row.get::<_, String>(3)?.as_str() {
                "global" => crate::types::ModuleScope::Global,
                _ => crate::types::ModuleScope::Branch,
            },
            created_at: row.get::<_, String>(4)?.parse().unwrap_or(0),
        })
    })?;

    modules.collect()
}

/// Get all global modules
pub fn get_global_modules(db: &Database) -> Result<Vec<Module>> {
    let mut stmt = db.get_connection().prepare(
        "SELECT id, name, type, scope, created_at FROM modules WHERE scope = 'global'"
    )?;

    let modules = stmt.query_map([], |row| {
        Ok(Module {
            id: row.get(0)?,
            name: row.get(1)?,
            module_type: match row.get::<_, String>(2)?.as_str() {
                "fact" => crate::types::ModuleType::Fact,
                "decision" => crate::types::ModuleType::Decision,
                "spec" => crate::types::ModuleType::Spec,
                "constraint" => crate::types::ModuleType::Constraint,
                _ => crate::types::ModuleType::Note,
            },
            scope: crate::types::ModuleScope::Global,
            created_at: row.get::<_, String>(4)?.parse().unwrap_or(0),
        })
    })?;

    modules.collect()
}

/// Get latest revision content for a module
pub fn get_module_content(db: &Database, module_id: &str) -> Result<String> {
    db.get_connection().query_row(
        "SELECT content FROM module_revisions WHERE module_id = ?1 ORDER BY created_at DESC LIMIT 1",
        [module_id],
        |row| row.get(0),
    )
}
