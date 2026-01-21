use crate::db::Database;
use crate::context::resolver::{self, ContextPath};
use crate::types::{MessageNode, Module};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// A packed prompt ready to send to LLM or export
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptPack {
    pub system_prompt: String,
    pub modules: Vec<ModuleContent>,
    pub messages: Vec<MessageContent>,
    pub token_estimate: usize,
    pub metadata: PackMetadata,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModuleContent {
    pub name: String,
    pub module_type: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageContent {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackMetadata {
    pub head_commit: String,
    pub branch: String,
    pub commit_count: usize,
    pub stopped_at_summary: Option<String>,
}

/// Build a prompt pack from current context
pub fn build_prompt_pack(db: &Database, project_root: &Path) -> Result<PromptPack, String> {
    // Load system prompt
    let system_prompt_path = project_root.join(".chattree/system_prompt.txt");
    let system_prompt = std::fs::read_to_string(&system_prompt_path)
        .unwrap_or_else(|_| "You are an AI assistant.".to_string());

    // Resolve context path
    let context_path = resolver::resolve_path(db, Some(50))
        .map_err(|e| format!("Failed to resolve path: {}", e))?;

    // Get modules
    let pinned = resolver::get_pinned_modules(db).unwrap_or_default();
    let global = resolver::get_global_modules(db).unwrap_or_default();

    // Combine modules (pinned first, then global, deduplicated)
    let mut module_ids = std::collections::HashSet::new();
    let mut all_modules = Vec::new();
    
    for m in pinned.into_iter().chain(global.into_iter()) {
        if module_ids.insert(m.id.clone()) {
            if let Ok(content) = resolver::get_module_content(db, &m.id) {
                all_modules.push(ModuleContent {
                    name: m.name,
                    module_type: m.module_type.as_str().to_string(),
                    content,
                });
            }
        }
    }

    // Convert messages
    let messages: Vec<MessageContent> = context_path.messages.iter().map(|m| {
        MessageContent {
            role: m.role.as_str().to_string(),
            content: m.content.clone(),
        }
    }).collect();

    // Get metadata
    let head_commit = db.get_connection()
        .query_row("SELECT commit_id FROM refs WHERE name = 'HEAD'", [], |row| row.get(0))
        .unwrap_or_else(|_| "unknown".to_string());
    
    let branch = db.get_connection()
        .query_row("SELECT value FROM config WHERE key = 'current_branch'", [], |row| row.get(0))
        .unwrap_or_else(|_| "main".to_string());

    // Estimate tokens (simple: chars / 4)
    let total_chars = system_prompt.len() 
        + all_modules.iter().map(|m| m.content.len()).sum::<usize>()
        + messages.iter().map(|m| m.content.len()).sum::<usize>();
    let token_estimate = total_chars / 4;

    Ok(PromptPack {
        system_prompt,
        modules: all_modules,
        messages,
        token_estimate,
        metadata: PackMetadata {
            head_commit,
            branch,
            commit_count: context_path.commits.len(),
            stopped_at_summary: context_path.stopped_at_summary,
        },
    })
}

/// Format prompt pack as markdown for export
pub fn format_as_markdown(pack: &PromptPack) -> String {
    let mut output = String::new();
    
    output.push_str(&format!("# Context Pack\n"));
    output.push_str(&format!("Branch: {} | HEAD: {} | Commits: {}\n", 
        pack.metadata.branch, 
        &pack.metadata.head_commit[..8.min(pack.metadata.head_commit.len())],
        pack.metadata.commit_count
    ));
    output.push_str(&format!("Estimated tokens: ~{}\n\n", pack.token_estimate));
    
    output.push_str("---\n\n## System Prompt\n");
    output.push_str(&pack.system_prompt);
    output.push_str("\n\n");
    
    if !pack.modules.is_empty() {
        output.push_str("---\n\n## Active Modules\n\n");
        for m in &pack.modules {
            output.push_str(&format!("### [{}] {}\n", m.module_type.to_uppercase(), m.name));
            output.push_str(&m.content);
            output.push_str("\n\n");
        }
    }
    
    if !pack.messages.is_empty() {
        output.push_str("---\n\n## Conversation\n\n");
        for m in &pack.messages {
            output.push_str(&format!("**{}**: {}\n\n", 
                m.role.chars().next().unwrap_or('?').to_uppercase().to_string() + &m.role[1..],
                m.content
            ));
        }
    }
    
    if let Some(summary_id) = &pack.metadata.stopped_at_summary {
        output.push_str(&format!("\n---\n\n> Context stopped at checkpoint: {}\n", summary_id));
    }
    
    output
}

/// Format as .cursorrules
pub fn format_as_cursorrules(pack: &PromptPack) -> String {
    let mut output = String::new();
    
    output.push_str(&format!("# Auto-generated by Context Git\n"));
    output.push_str(&format!("# Branch: {} | HEAD: {}\n\n", 
        pack.metadata.branch,
        &pack.metadata.head_commit[..8.min(pack.metadata.head_commit.len())]
    ));
    
    output.push_str("## Project Context\n");
    output.push_str(&pack.system_prompt);
    output.push_str("\n\n");
    
    if !pack.modules.is_empty() {
        for m in &pack.modules {
            output.push_str(&format!("## {}: {}\n", m.module_type.to_uppercase(), m.name));
            output.push_str(&m.content);
            output.push_str("\n\n");
        }
    }
    
    output
}
