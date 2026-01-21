#!/usr/bin/env node
/**
 * Context Git CLI
 * 
 * Git-like commands for managing AI conversation context.
 * 
 * Usage:
 *   ctx init                    - Initialize a new context repository
 *   ctx status                  - Show current branch and HEAD
 *   ctx branch [name]           - List branches or create new branch
 *   ctx checkout <target>       - Switch to branch or commit
 *   ctx log [--limit N]         - Show commit history
 *   ctx commit -m "message"     - Create a commit with message
 *   ctx checkpoint -m "summary" - Create a summary checkpoint
 *   ctx export [--format md|json|cursorrules] - Export context
 *   ctx module list             - List all modules
 *   ctx module create <name> <type> - Create a module
 */

import Database from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';

// Colors for terminal output
const colors = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    dim: '\x1b[2m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    cyan: '\x1b[36m',
};

const c = (color: keyof typeof colors, text: string) => `${colors[color]}${text}${colors.reset}`;

// Find project root (look for .chattree folder)
function findProjectRoot(startDir: string = process.cwd()): string | null {
    let dir = startDir;
    while (dir !== path.dirname(dir)) {
        if (fs.existsSync(path.join(dir, '.chattree'))) {
            return dir;
        }
        dir = path.dirname(dir);
    }
    return null;
}

// Database helper
class ContextDB {
    private db: Database.Database;

    constructor(projectRoot: string) {
        const dbPath = path.join(projectRoot, '.chattree', 'graph.db');
        this.db = new Database(dbPath);
    }

    getCurrentBranch(): string {
        const row = this.db.prepare("SELECT value FROM config WHERE key = 'current_branch'").get() as any;
        return row?.value || 'main';
    }

    getHeadCommit(): string {
        const row = this.db.prepare("SELECT commit_id FROM refs WHERE name = 'HEAD'").get() as any;
        return row?.commit_id || '';
    }

    getBranches(): any[] {
        return this.db.prepare("SELECT name, commit_id FROM refs WHERE ref_type = 'branch'").all();
    }

    getCommitHistory(limit: number = 20): any[] {
        const head = this.getHeadCommit();
        if (!head) return [];

        const commits: any[] = [];
        let current: string | null = head;

        while (current && commits.length < limit) {
            const commit = this.db.prepare(
                "SELECT id, message, created_at FROM commits WHERE id = ?"
            ).get(current) as any;

            if (!commit) break;
            commits.push(commit);

            const parent = this.db.prepare(
                "SELECT parent_id FROM commit_parents WHERE commit_id = ? LIMIT 1"
            ).get(current) as any;

            current = parent?.parent_id || null;
        }

        return commits;
    }

    createBranch(name: string): void {
        const head = this.getHeadCommit();
        const now = Date.now();
        this.db.prepare(
            "INSERT INTO refs (name, ref_type, commit_id, created_at) VALUES (?, 'branch', ?, ?)"
        ).run(name, head, now.toString());
    }

    checkout(target: string): void {
        // Check if it's a branch
        const branch = this.db.prepare(
            "SELECT commit_id FROM refs WHERE name = ? AND ref_type = 'branch'"
        ).get(target) as any;

        if (branch) {
            this.db.prepare("UPDATE refs SET commit_id = ? WHERE name = 'HEAD'").run(branch.commit_id);
            this.db.prepare("UPDATE config SET value = ? WHERE key = 'current_branch'").run(target);
        } else {
            // Try as commit ID
            const commit = this.db.prepare("SELECT id FROM commits WHERE id LIKE ?").get(target + '%') as any;
            if (commit) {
                this.db.prepare("UPDATE refs SET commit_id = ? WHERE name = 'HEAD'").run(commit.id);
                this.db.prepare("UPDATE config SET value = 'detached' WHERE key = 'current_branch'").run();
            } else {
                throw new Error(`Branch or commit '${target}' not found`);
            }
        }
    }

    createCommit(message: string, userMessage?: string, assistantMessage?: string): string {
        const id = crypto.randomUUID();
        const now = Date.now();
        const parent = this.getHeadCommit();
        const branch = this.getCurrentBranch();

        // Create commit
        this.db.prepare(
            "INSERT INTO commits (id, message, created_at, branch_context) VALUES (?, ?, ?, ?)"
        ).run(id, message, now.toString(), branch);

        // Link to parent
        if (parent) {
            this.db.prepare(
                "INSERT INTO commit_parents (commit_id, parent_id) VALUES (?, ?)"
            ).run(id, parent);
        }

        // Add messages
        if (userMessage) {
            const msgId = crypto.randomUUID();
            this.db.prepare(
                "INSERT INTO messages (id, commit_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)"
            ).run(msgId, id, userMessage, now.toString());
        }

        if (assistantMessage) {
            const msgId = crypto.randomUUID();
            this.db.prepare(
                "INSERT INTO messages (id, commit_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)"
            ).run(msgId, id, assistantMessage, now.toString());
        }

        // Update HEAD and branch ref
        this.db.prepare("UPDATE refs SET commit_id = ? WHERE name = 'HEAD'").run(id);
        this.db.prepare("UPDATE refs SET commit_id = ? WHERE name = ? AND ref_type = 'branch'").run(id, branch);

        return id;
    }

    createCheckpoint(summary: string): string {
        const id = crypto.randomUUID();
        const head = this.getHeadCommit();
        const now = Date.now();

        this.db.prepare(
            "INSERT INTO summaries (id, commit_id, content, summarized_range, created_at) VALUES (?, ?, ?, '{}', ?)"
        ).run(id, head, summary, now.toString());

        return id;
    }

    getModules(): any[] {
        return this.db.prepare("SELECT id, name, type, scope, created_at FROM modules").all();
    }

    createModule(name: string, type: string, scope: string = 'branch'): string {
        const id = crypto.randomUUID();
        const now = Date.now();

        this.db.prepare(
            "INSERT INTO modules (id, name, type, scope, created_at) VALUES (?, ?, ?, ?, ?)"
        ).run(id, name, type, scope, now.toString());

        return id;
    }

    getModuleContent(moduleId: string): string {
        const row = this.db.prepare(
            "SELECT content FROM module_revisions WHERE module_id = ? ORDER BY created_at DESC LIMIT 1"
        ).get(moduleId) as any;
        return row?.content || '';
    }

    buildContextPack(): string {
        const branch = this.getCurrentBranch();
        const head = this.getHeadCommit();
        const commits = this.getCommitHistory(20);

        let context = `# Context Git Pack\n\n`;
        context += `Branch: ${branch}\n`;
        context += `HEAD: ${head.slice(0, 8)}\n`;
        context += `Commits: ${commits.length}\n\n`;

        const modules = this.getModules();
        if (modules.length > 0) {
            context += `## Active Modules\n\n`;
            for (const m of modules as any[]) {
                const content = this.getModuleContent(m.id);
                context += `### [${m.type.toUpperCase()}] ${m.name}\n`;
                context += content + '\n\n';
            }
        }

        context += `## Recent Conversation\n\n`;
        for (const commit of commits.slice(0, 5) as any[]) {
            const messages = this.db.prepare(
                "SELECT role, content FROM messages WHERE commit_id = ? ORDER BY created_at"
            ).all(commit.id) as any[];
            for (const msg of messages) {
                context += `**${msg.role}**: ${msg.content}\n\n`;
            }
        }

        return context;
    }

    close(): void {
        this.db.close();
    }
}

// Initialize new context repository
function cmdInit(dir: string = process.cwd()): void {
    const chattreeDir = path.join(dir, '.chattree');

    if (fs.existsSync(chattreeDir)) {
        console.log(c('yellow', 'Already initialized'));
        return;
    }

    fs.mkdirSync(chattreeDir, { recursive: true });

    const dbPath = path.join(chattreeDir, 'graph.db');
    const db = new Database(dbPath);

    // Create schema
    db.exec(`
    CREATE TABLE IF NOT EXISTS commits (
      id TEXT PRIMARY KEY,
      message TEXT,
      created_at TEXT NOT NULL,
      prompt_hash TEXT,
      model TEXT,
      branch_context TEXT
    );
    
    CREATE TABLE IF NOT EXISTS commit_parents (
      commit_id TEXT NOT NULL,
      parent_id TEXT NOT NULL,
      PRIMARY KEY (commit_id, parent_id)
    );
    
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      commit_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    
    CREATE TABLE IF NOT EXISTS summaries (
      id TEXT PRIMARY KEY,
      commit_id TEXT NOT NULL,
      content TEXT NOT NULL,
      summarized_range TEXT,
      created_at TEXT NOT NULL
    );
    
    CREATE TABLE IF NOT EXISTS modules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'branch',
      created_at TEXT NOT NULL
    );
    
    CREATE TABLE IF NOT EXISTS module_revisions (
      id TEXT PRIMARY KEY,
      module_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    
    CREATE TABLE IF NOT EXISTS refs (
      name TEXT PRIMARY KEY,
      ref_type TEXT NOT NULL,
      commit_id TEXT,
      created_at TEXT NOT NULL
    );
    
    CREATE TABLE IF NOT EXISTS pinned_modules (
      module_id TEXT NOT NULL,
      branch_name TEXT NOT NULL,
      PRIMARY KEY (module_id, branch_name)
    );
    
    CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

    // Create initial commit
    const commitId = crypto.randomUUID();
    const now = Date.now();

    db.prepare("INSERT INTO commits (id, message, created_at) VALUES (?, 'Initial commit', ?)").run(commitId, now.toString());
    db.prepare("INSERT INTO refs (name, ref_type, commit_id, created_at) VALUES ('main', 'branch', ?, ?)").run(commitId, now.toString());
    db.prepare("INSERT INTO refs (name, ref_type, commit_id, created_at) VALUES ('HEAD', 'head', ?, ?)").run(commitId, now.toString());
    db.prepare("INSERT INTO config (key, value) VALUES ('current_branch', 'main')").run();

    // Create system prompt file
    fs.writeFileSync(path.join(chattreeDir, 'system_prompt.txt'), 'You are an AI assistant.\n');

    db.close();

    console.log(c('green', `Initialized empty context repository in ${chattreeDir}`));
}

// Show status
function cmdStatus(): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository (or any of the parent directories)'));
        console.log('Run `ctx init` to create a new repository');
        return;
    }

    const db = new ContextDB(projectRoot);
    const branch = db.getCurrentBranch();
    const head = db.getHeadCommit();

    console.log(`On branch ${c('green', branch)}`);
    console.log(`HEAD: ${c('cyan', head.slice(0, 8))}`);

    db.close();
}

// List or create branches
function cmdBranch(name?: string): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository'));
        return;
    }

    const db = new ContextDB(projectRoot);

    if (name) {
        db.createBranch(name);
        console.log(c('green', `Created branch '${name}'`));
    } else {
        const branches = db.getBranches();
        const current = db.getCurrentBranch();

        for (const b of branches as any[]) {
            const prefix = b.name === current ? c('green', '* ') : '  ';
            const commitShort = b.commit_id.slice(0, 7);
            console.log(`${prefix}${b.name} ${c('dim', commitShort)}`);
        }
    }

    db.close();
}

// Checkout branch or commit
function cmdCheckout(target: string): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository'));
        return;
    }

    const db = new ContextDB(projectRoot);

    try {
        db.checkout(target);
        console.log(c('green', `Switched to '${target}'`));
    } catch (e) {
        console.log(c('red', String(e)));
    }

    db.close();
}

// Show commit log
function cmdLog(limit: number = 10): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository'));
        return;
    }

    const db = new ContextDB(projectRoot);
    const commits = db.getCommitHistory(limit);
    const head = db.getHeadCommit();

    for (const commit of commits as any[]) {
        const isHead = commit.id === head;
        const hash = c('yellow', commit.id.slice(0, 7));
        const headMarker = isHead ? c('cyan', ' (HEAD)') : '';
        const date = new Date(parseInt(commit.created_at)).toLocaleString();

        console.log(`${hash}${headMarker} ${commit.message || 'No message'}`);
        console.log(c('dim', `  ${date}`));
        console.log();
    }

    db.close();
}

// Create commit
function cmdCommit(message: string, userMessage?: string): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository'));
        return;
    }

    const db = new ContextDB(projectRoot);
    const id = db.createCommit(message, userMessage);

    console.log(`[${c('green', db.getCurrentBranch())} ${c('yellow', id.slice(0, 7))}] ${message}`);

    db.close();
}

// Create checkpoint
function cmdCheckpoint(summary: string): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository'));
        return;
    }

    const db = new ContextDB(projectRoot);
    const id = db.createCheckpoint(summary);

    console.log(c('green', `Created checkpoint ${id.slice(0, 8)}`));

    db.close();
}

// Export context
function cmdExport(format: string = 'md'): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository'));
        return;
    }

    const db = new ContextDB(projectRoot);

    if (format === 'json') {
        const data = {
            branch: db.getCurrentBranch(),
            head: db.getHeadCommit(),
            commits: db.getCommitHistory(20),
            modules: db.getModules(),
        };
        console.log(JSON.stringify(data, null, 2));
    } else {
        console.log(db.buildContextPack());
    }

    db.close();
}

// Module commands
function cmdModule(action: string, ...args: string[]): void {
    const projectRoot = findProjectRoot();
    if (!projectRoot) {
        console.log(c('red', 'Not a context repository'));
        return;
    }

    const db = new ContextDB(projectRoot);

    if (action === 'list') {
        const modules = db.getModules();
        if (modules.length === 0) {
            console.log(c('dim', 'No modules'));
        } else {
            for (const m of modules as any[]) {
                console.log(`${c('cyan', `[${m.type.toUpperCase()}]`)} ${m.name} ${c('dim', `(${m.scope})`)}`);
            }
        }
    } else if (action === 'create') {
        const [name, type = 'note'] = args;
        if (!name) {
            console.log(c('red', 'Usage: ctx module create <name> [type]'));
            return;
        }
        const id = db.createModule(name, type);
        console.log(c('green', `Created module ${id.slice(0, 8)}`));
    }

    db.close();
}

// Parse arguments and run
function main(): void {
    const args = process.argv.slice(2);
    const command = args[0];

    if (!command || command === 'help' || command === '--help') {
        console.log(`
${c('bright', 'Context Git')} - Version control for AI conversations

${c('yellow', 'Usage:')}
  ctx <command> [options]

${c('yellow', 'Commands:')}
  init                    Initialize a new context repository
  status                  Show current branch and HEAD
  branch [name]           List branches or create new branch
  checkout <target>       Switch to branch or commit
  log [--limit N]         Show commit history
  commit -m "message"     Create a commit
  checkpoint -m "summary" Create a summary checkpoint
  export [--format md|json]  Export context pack
  module list             List all modules
  module create <name> [type]  Create a module

${c('yellow', 'Examples:')}
  ctx init
  ctx branch feature/new-chat
  ctx checkout main
  ctx commit -m "Added user preferences"
  ctx export --format json > context.json
`);
        return;
    }

    switch (command) {
        case 'init':
            cmdInit(args[1]);
            break;
        case 'status':
            cmdStatus();
            break;
        case 'branch':
            cmdBranch(args[1]);
            break;
        case 'checkout':
            cmdCheckout(args[1]);
            break;
        case 'log': {
            const limitIdx = args.indexOf('--limit');
            const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1]) : 10;
            cmdLog(limit);
            break;
        }
        case 'commit': {
            const msgIdx = args.indexOf('-m');
            const message = msgIdx >= 0 ? args[msgIdx + 1] : 'No message';
            cmdCommit(message);
            break;
        }
        case 'checkpoint': {
            const msgIdx = args.indexOf('-m');
            const summary = msgIdx >= 0 ? args[msgIdx + 1] : '';
            if (!summary) {
                console.log(c('red', 'Usage: ctx checkpoint -m "summary"'));
                return;
            }
            cmdCheckpoint(summary);
            break;
        }
        case 'export': {
            const formatIdx = args.indexOf('--format');
            const format = formatIdx >= 0 ? args[formatIdx + 1] : 'md';
            cmdExport(format);
            break;
        }
        case 'module':
            cmdModule(args[1], ...args.slice(2));
            break;
        default:
            console.log(c('red', `Unknown command: ${command}`));
            console.log('Run `ctx --help` for usage');
    }
}

main();
