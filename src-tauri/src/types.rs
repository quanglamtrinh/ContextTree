use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitNode {
    pub id: String,
    pub message: String,
    pub created_at: i64,
    pub prompt_hash: Option<String>,
    pub model: Option<String>,
    pub branch_context: Option<String>,
    // Context management fields
    pub context_summary: Option<String>,
    pub is_checkpoint: bool,
    pub tags: Vec<String>,
    pub token_count: i32,
    // Progressive Context MVP v2 fields
    pub parent_context_pack: Option<ContextPack>,
    pub agent_context_pack: Option<ContextPack>,
    pub intake_fields: Option<IntakeFields>,
    pub checkpoint_id: Option<String>,
    pub summary_text: Option<String>,
}

/// Context pack containing decisions, facts, and tags
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ContextPack {
    #[serde(default)]
    pub decisions: Vec<String>,
    #[serde(default)]
    pub facts: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

/// Parsed intake fields from user message
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct IntakeFields {
    #[serde(default)]
    pub user_goal: Option<String>,
    #[serde(default)]
    pub requirements: Vec<String>,
    #[serde(default)]
    pub constraints: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageNode {
    pub id: String,
    pub commit_id: String,
    pub role: MessageRole,
    pub content: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageRole {
    User,
    Assistant,
    System,
}

impl MessageRole {
    pub fn as_str(&self) -> &str {
        match self {
            MessageRole::User => "user",
            MessageRole::Assistant => "assistant",
            MessageRole::System => "system",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SummaryNode {
    pub id: String,
    pub commit_id: String,
    pub content: String,
    pub summarized_range: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Module {
    pub id: String,
    pub name: String,
    pub module_type: ModuleType,
    pub scope: ModuleScope,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModuleType {
    Fact,
    Decision,
    Spec,
    Constraint,
    Note,
}

impl ModuleType {
    pub fn as_str(&self) -> &str {
        match self {
            ModuleType::Fact => "fact",
            ModuleType::Decision => "decision",
            ModuleType::Spec => "spec",
            ModuleType::Constraint => "constraint",
            ModuleType::Note => "note",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModuleScope {
    Global,
    Branch,
}

impl ModuleScope {
    pub fn as_str(&self) -> &str {
        match self {
            ModuleScope::Global => "global",
            ModuleScope::Branch => "branch",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModuleRevision {
    pub id: String,
    pub module_id: String,
    pub content: String,
    pub commit_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Ref {
    pub name: String,
    pub ref_type: RefType,
    pub commit_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RefType {
    Branch,
    Tag,
    Head,
}

impl RefType {
    pub fn as_str(&self) -> &str {
        match self {
            RefType::Branch => "branch",
            RefType::Tag => "tag",
            RefType::Head => "head",
        }
    }
}
