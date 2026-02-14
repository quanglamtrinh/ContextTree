mod db;
mod types;
mod git_ops;
mod context;
mod commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::ctx_init,
            commands::ctx_branch_create,
            commands::ctx_branch_list,
            commands::ctx_checkout,
            commands::ctx_commit,
            commands::ctx_log,
            commands::ctx_status,
            commands::ctx_pack,
            commands::ctx_export,
            commands::ctx_checkpoint,
            commands::ctx_suggest_modules,
            // GUI-specific commands
            commands::ctx_branch_from_node,
            commands::ctx_update_context,
            commands::ctx_get_context_pack,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
