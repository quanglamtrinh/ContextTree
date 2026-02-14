use crate::db::Database;
use crate::git_ops;
use crate::context::{packer, checkpoint, suggest};
use crate::types::{CommitNode, Ref};
use std::path::PathBuf;
use tauri::command;

#[command]
pub fn ctx_init(project_root: String) -> Result<String, String> {
    let root_path = PathBuf::from(project_root);
    git_ops::init::init(&root_path)
        .map(|_| "Initialized .chattree repository".to_string())
        .map_err(|e| format!("Failed to initialize: {}", e))
}

#[command]
pub fn ctx_branch_create(project_root: String, branch_name: String) -> Result<String, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    git_ops::branch::create_branch(&db, &branch_name, None)
        .map(|_| format!("Created branch '{}'", branch_name))
        .map_err(|e| format!("Failed to create branch: {}", e))
}

#[command]
pub fn ctx_branch_list(project_root: String) -> Result<Vec<Ref>, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    git_ops::branch::list_branches(&db)
        .map_err(|e| format!("Failed to list branches: {}", e))
}

#[command]
pub fn ctx_checkout(project_root: String, target: String) -> Result<String, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    git_ops::checkout::checkout(&db, &target)
        .map(|_| format!("Switched to '{}'", target))
        .map_err(|e| format!("Failed to checkout: {}", e))
}

#[command]
pub fn ctx_commit(
    project_root: String,
    message: String,
    user_message: String,
    assistant_message: Option<String>,
) -> Result<String, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    git_ops::commit::create_commit(
        &db,
        &message,
        &user_message,
        assistant_message.as_deref(),
        None,
    )
    .map(|commit_id| format!("Created commit {}", &commit_id[..8]))
    .map_err(|e| format!("Failed to commit: {}", e))
}

#[command]
pub fn ctx_log(project_root: String, limit: usize) -> Result<Vec<CommitNode>, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    git_ops::log::get_commit_history(&db, None, limit)
        .map_err(|e| format!("Failed to get log: {}", e))
}

#[command]
pub fn ctx_status(project_root: String) -> Result<serde_json::Value, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    let current_branch = git_ops::checkout::get_current_branch(&db)
        .map_err(|e| format!("Failed to get current branch: {}", e))?;
    
    let head_commit = git_ops::checkout::get_head_commit(&db)
        .map_err(|e| format!("Failed to get HEAD: {}", e))?;
    
    Ok(serde_json::json!({
        "currentBranch": current_branch,
        "headCommit": head_commit,
    }))
}

// ===== Context Engine Commands =====

#[command]
pub fn ctx_pack(project_root: String) -> Result<packer::PromptPack, String> {
    let root_path = PathBuf::from(&project_root);
    let db_path = root_path.join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    packer::build_prompt_pack(&db, &root_path)
}

#[command]
pub fn ctx_export(project_root: String, format: String) -> Result<String, String> {
    let root_path = PathBuf::from(&project_root);
    let db_path = root_path.join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    let pack = packer::build_prompt_pack(&db, &root_path)?;
    
    match format.as_str() {
        "md" | "markdown" => Ok(packer::format_as_markdown(&pack)),
        "cursorrules" => Ok(packer::format_as_cursorrules(&pack)),
        "json" => serde_json::to_string_pretty(&pack).map_err(|e| e.to_string()),
        _ => Err(format!("Unknown format: {}", format)),
    }
}

#[command]
pub fn ctx_checkpoint(project_root: String, summary: String) -> Result<String, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    checkpoint::create_checkpoint(&db, &summary, 0)
        .map(|id| format!("Created checkpoint {}", &id[..8]))
        .map_err(|e| format!("Failed to create checkpoint: {}", e))
}

#[command]
pub fn ctx_suggest_modules(text: String) -> Vec<suggest::ModuleSuggestion> {
    suggest::detect_modules(&text)
}

// ===== GUI-specific Commands =====

/// Create a branch from a specific node (not just HEAD)
#[command]
pub fn ctx_branch_from_node(project_root: String, node_id: String, branch_name: String) -> Result<String, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    git_ops::branch::create_branch(&db, &branch_name, Some(&node_id))
        .map(|_| format!("Created branch '{}' from node {}", branch_name, &node_id[..8]))
        .map_err(|e| format!("Failed to create branch: {}", e))
}

/// Update a node's context summary and tags
#[command]
pub fn ctx_update_context(
    project_root: String,
    node_id: String,
    context_summary: Option<String>,
    tags: Vec<String>,
) -> Result<String, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    
    db.get_connection()
        .execute(
            "UPDATE commits SET context_summary = ?1, tags = ?2 WHERE id = ?3",
            [&context_summary.unwrap_or_default(), &tags_json, &node_id],
        )
        .map(|_| format!("Updated context for node {}", &node_id[..8]))
        .map_err(|e| format!("Failed to update context: {}", e))
}

/// Get context pack for a node with specified mode
#[derive(serde::Serialize)]
pub struct ContextPack {
    pub node_id: String,
    pub mode: String,
    pub context_summary: Option<String>,
    pub parent_context: Option<String>,
    pub tags: Vec<String>,
    pub token_count: i32,
}

#[command]
pub fn ctx_get_context_pack(
    project_root: String,
    node_id: String,
    mode: String,  // "light" or "heavy"
) -> Result<ContextPack, String> {
    let db_path = PathBuf::from(&project_root).join(".chattree/graph.db");
    let db = Database::new(&db_path).map_err(|e| e.to_string())?;
    
    // Get the node itself
    let node: (Option<String>, String, i32) = db.get_connection()
        .query_row(
            "SELECT context_summary, tags, token_count FROM commits WHERE id = ?1",
            [&node_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get::<_, Option<i32>>(2)?.unwrap_or(0))),
        )
        .map_err(|e| format!("Failed to get node: {}", e))?;
    
    let tags: Vec<String> = serde_json::from_str(&node.1).unwrap_or_default();
    
    // For heavy mode, get parent's context
    let parent_context = if mode == "heavy" {
        let parent_id: Result<String, _> = db.get_connection().query_row(
            "SELECT parent_id FROM commit_parents WHERE commit_id = ?1 LIMIT 1",
            [&node_id],
            |row| row.get(0),
        );
        
        if let Ok(pid) = parent_id {
            let parent_summary: Result<Option<String>, _> = db.get_connection().query_row(
                "SELECT context_summary FROM commits WHERE id = ?1",
                [&pid],
                |row| row.get(0),
            );
            parent_summary.ok().flatten()
        } else {
            None
        }
    } else {
        None
    };
    
    Ok(ContextPack {
        node_id,
        mode,
        context_summary: node.0,
        parent_context,
        tags,
        token_count: node.2,
    })
}
