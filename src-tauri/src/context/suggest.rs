use regex::Regex;
use serde::{Deserialize, Serialize};

/// Suggested module from text analysis
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModuleSuggestion {
    pub name: String,
    pub module_type: String,
    pub content: String,
    pub confidence: f32,
}

/// Detect potential modules from message text using regex patterns
pub fn detect_modules(text: &str) -> Vec<ModuleSuggestion> {
    let mut suggestions = Vec::new();
    
    // Pattern: "We decided..." / "Decision:" / "Let's go with..."
    let decision_patterns = [
        r"(?i)we decided\s+(.+?)(?:\.|$)",
        r"(?i)decision:\s*(.+?)(?:\.|$)",
        r"(?i)let'?s go with\s+(.+?)(?:\.|$)",
        r"(?i)we'?ll use\s+(.+?)(?:\.|$)",
    ];
    
    for pattern in &decision_patterns {
        if let Ok(re) = Regex::new(pattern) {
            for cap in re.captures_iter(text) {
                if let Some(m) = cap.get(1) {
                    let content = m.as_str().trim();
                    if content.len() > 10 && content.len() < 200 {
                        suggestions.push(ModuleSuggestion {
                            name: format!("decision_{}", suggestions.len() + 1),
                            module_type: "decision".to_string(),
                            content: content.to_string(),
                            confidence: 0.7,
                        });
                    }
                }
            }
        }
    }
    
    // Pattern: "Fact:" / "Note that..." / "Important:"
    let fact_patterns = [
        r"(?i)fact:\s*(.+?)(?:\.|$)",
        r"(?i)note that\s+(.+?)(?:\.|$)",
        r"(?i)important:\s*(.+?)(?:\.|$)",
    ];
    
    for pattern in &fact_patterns {
        if let Ok(re) = Regex::new(pattern) {
            for cap in re.captures_iter(text) {
                if let Some(m) = cap.get(1) {
                    let content = m.as_str().trim();
                    if content.len() > 10 && content.len() < 200 {
                        suggestions.push(ModuleSuggestion {
                            name: format!("fact_{}", suggestions.len() + 1),
                            module_type: "fact".to_string(),
                            content: content.to_string(),
                            confidence: 0.6,
                        });
                    }
                }
            }
        }
    }
    
    // Pattern: "Constraint:" / "We cannot..." / "Must not..."
    let constraint_patterns = [
        r"(?i)constraint:\s*(.+?)(?:\.|$)",
        r"(?i)we cannot\s+(.+?)(?:\.|$)",
        r"(?i)must not\s+(.+?)(?:\.|$)",
        r"(?i)no\s+(\w+)\s+in\s+MVP",
    ];
    
    for pattern in &constraint_patterns {
        if let Ok(re) = Regex::new(pattern) {
            for cap in re.captures_iter(text) {
                if let Some(m) = cap.get(1) {
                    let content = m.as_str().trim();
                    if content.len() > 5 && content.len() < 200 {
                        suggestions.push(ModuleSuggestion {
                            name: format!("constraint_{}", suggestions.len() + 1),
                            module_type: "constraint".to_string(),
                            content: content.to_string(),
                            confidence: 0.65,
                        });
                    }
                }
            }
        }
    }
    
    // Pattern: "Spec:" / "API:" / "Schema:"
    let spec_patterns = [
        r"(?i)spec:\s*(.+?)(?:\n\n|$)",
        r"(?i)api:\s*(.+?)(?:\n\n|$)",
        r"(?i)schema:\s*(.+?)(?:\n\n|$)",
    ];
    
    for pattern in &spec_patterns {
        if let Ok(re) = Regex::new(pattern) {
            for cap in re.captures_iter(text) {
                if let Some(m) = cap.get(1) {
                    let content = m.as_str().trim();
                    if content.len() > 20 {
                        suggestions.push(ModuleSuggestion {
                            name: format!("spec_{}", suggestions.len() + 1),
                            module_type: "spec".to_string(),
                            content: content.to_string(),
                            confidence: 0.75,
                        });
                    }
                }
            }
        }
    }
    
    suggestions
}
