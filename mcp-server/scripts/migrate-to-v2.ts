#!/usr/bin/env npx tsx
/**
 * Migration Script: V1 → V2 Schema
 * 
 * Converts existing .tree/ data from V1 (PromptState) to V2 (RuntimeStateV2).
 * 
 * Changes:
 * - goal → intent
 * - facts → truths (keyed)
 * - decisions → truths (keyed, architecture domain)
 * - constraints → constraints (keyed)
 * - open_questions → investigations
 * - files_touched → pointers.files
 * - Creates BranchStore from existing branch structure
 * - Preserves original files in .tree/v1-backup/
 * 
 * Usage: npx tsx mcp-server/scripts/migrate-to-v2.ts [project-path]
 */

import * as fs from 'fs';
import * as path from 'path';

// Types
interface V1State {
    node_id: string;
    goal?: string | null;
    constraints: string[];
    decisions: string[];
    facts: string[];
    open_questions: string[];
    preferences?: string[];
    entities?: string[];
    files_touched: string[];
    created_at: string;
    updated_at: string;
}

interface V1Node {
    node_id: string;
    parent_node_id: string | null;
    branch: string;
    rev: number;
    created_at: string;
}

interface Truth {
    key: string;
    value: string;
    domain: 'architecture' | 'user-pref' | 'technical' | 'business' | 'general';
    source: 'model' | 'user';
    confirmed_at?: string;
}

interface Constraint {
    key: string;
    value: string;
    type: 'technical' | 'user' | 'performance' | 'security';
    source: 'model' | 'user';
}

interface Investigation {
    id: string;
    question: string;
    priority: 'low' | 'medium' | 'high';
    status: 'open' | 'closed';
}

interface V2State {
    node_id: string;
    schema_version: 2;
    intent: string | null;
    truths: Truth[];
    constraints: Constraint[];
    blockers: any[];
    investigations: Investigation[];
    implementation_map: any[];
    pointers: {
        files: string[];
        nodes: string[];
        urls: string[];
    };
    created_at: string;
    updated_at: string;
}

interface V2Node {
    node_id: string;
    parent_node_id: string | null;
    type: 'model_commit' | 'user_correction' | 'system_init';
    rev: number;
    created_at: string;
    created_on_branch?: string;
}

interface BranchRef {
    name: string;
    head_node_id: string;
    created_at: string;
    updated_at: string;
}

interface BranchStore {
    branches: BranchRef[];
    current_branch: string;
    detached_head: string | null;
}

// =============================================================================
// Migration Functions
// =============================================================================

function convertV1StateToV2(v1: V1State): V2State {
    const now = new Date().toISOString();
    
    // Convert facts to truths
    const truths: Truth[] = v1.facts.map((fact, i) => ({
        key: `fact.${i}`,
        value: fact,
        domain: 'general' as const,
        source: 'model' as const,
    }));
    
    // Add decisions as truths (architecture domain)
    v1.decisions.forEach((decision, i) => {
        truths.push({
            key: `decision.${i}`,
            value: decision,
            domain: 'architecture' as const,
            source: 'model' as const,
        });
    });
    
    // Convert constraints
    const constraints: Constraint[] = v1.constraints.map((c, i) => ({
        key: `constraint.${i}`,
        value: c,
        type: 'user' as const,
        source: 'model' as const,
    }));
    
    // Convert open_questions to investigations
    const investigations: Investigation[] = v1.open_questions.map((q, i) => ({
        id: `inv.${i}`,
        question: q,
        priority: 'medium' as const,
        status: 'open' as const,
    }));
    
    return {
        node_id: v1.node_id,
        schema_version: 2,
        intent: v1.goal || null,
        truths,
        constraints,
        blockers: [],
        investigations,
        implementation_map: [],
        pointers: {
            files: v1.files_touched || [],
            nodes: [],
            urls: [],
        },
        created_at: v1.created_at,
        updated_at: now,
    };
}

function convertV1NodeToV2(v1: V1Node): V2Node {
    return {
        node_id: v1.node_id,
        parent_node_id: v1.parent_node_id,
        type: v1.node_id === 'NODE_root' ? 'system_init' : 'model_commit',
        rev: v1.rev,
        created_at: v1.created_at,
        created_on_branch: v1.branch,
    };
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
    try {
        const content = await fs.promises.readFile(filePath, 'utf-8');
        return JSON.parse(content) as T;
    } catch {
        return null;
    }
}

async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

async function copyDir(src: string, dest: string): Promise<void> {
    await fs.promises.mkdir(dest, { recursive: true });
    const entries = await fs.promises.readdir(src, { withFileTypes: true });
    
    for (const entry of entries) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);
        
        if (entry.isDirectory()) {
            await copyDir(srcPath, destPath);
        } else {
            await fs.promises.copyFile(srcPath, destPath);
        }
    }
}

// =============================================================================
// Main Migration
// =============================================================================

async function migrate(projectPath: string): Promise<void> {
    const treeDir = path.join(projectPath, '.tree');
    const backupDir = path.join(treeDir, 'v1-backup');
    
    console.log('='.repeat(60));
    console.log('Tree Brain Migration: V1 → V2');
    console.log('='.repeat(60));
    console.log(`Project: ${projectPath}`);
    console.log(`Tree dir: ${treeDir}`);
    console.log('');
    
    // Check if .tree exists
    if (!fs.existsSync(treeDir)) {
        console.log('No .tree directory found. Nothing to migrate.');
        return;
    }
    
    // Check if already migrated
    const refsDir = path.join(treeDir, 'refs');
    if (fs.existsSync(path.join(refsDir, 'branches.json'))) {
        console.log('Already migrated (branches.json exists). Skipping.');
        return;
    }
    
    // Backup existing data
    console.log('1. Creating backup...');
    if (!fs.existsSync(backupDir)) {
        await copyDir(path.join(treeDir, 'states'), path.join(backupDir, 'states'));
        await copyDir(path.join(treeDir, 'nodes'), path.join(backupDir, 'nodes'));
        console.log(`   Backup created at: ${backupDir}`);
    } else {
        console.log('   Backup already exists, skipping...');
    }
    
    // Read all nodes
    console.log('2. Reading existing nodes...');
    const nodesDir = path.join(treeDir, 'nodes');
    const nodeFiles = await fs.promises.readdir(nodesDir);
    const nodes: V1Node[] = [];
    
    for (const file of nodeFiles) {
        if (!file.endsWith('.json')) continue;
        const node = await readJsonFile<V1Node>(path.join(nodesDir, file));
        if (node) nodes.push(node);
    }
    console.log(`   Found ${nodes.length} nodes`);
    
    // Collect branches from nodes
    const branchHeads = new Map<string, { nodeId: string; rev: number }>();
    for (const node of nodes) {
        const current = branchHeads.get(node.branch);
        if (!current || node.rev > current.rev) {
            branchHeads.set(node.branch, { nodeId: node.node_id, rev: node.rev });
        }
    }
    
    // Create BranchStore
    console.log('3. Creating branch store...');
    const now = new Date().toISOString();
    const branchStore: BranchStore = {
        branches: Array.from(branchHeads.entries()).map(([name, { nodeId }]) => ({
            name,
            head_node_id: nodeId,
            created_at: now,
            updated_at: now,
        })),
        current_branch: 'main',
        detached_head: null,
    };
    
    await fs.promises.mkdir(refsDir, { recursive: true });
    await writeJsonFile(path.join(refsDir, 'branches.json'), branchStore);
    console.log(`   Created branches.json with ${branchStore.branches.length} branches`);
    
    // Migrate states
    console.log('4. Migrating states to V2...');
    const statesDir = path.join(treeDir, 'states');
    let migratedCount = 0;
    
    for (const node of nodes) {
        const v1StatePath = path.join(statesDir, `${node.node_id}.json`);
        const v2StatePath = path.join(statesDir, `${node.node_id}.v2.json`);
        
        // Skip if already migrated
        if (fs.existsSync(v2StatePath)) continue;
        
        const v1State = await readJsonFile<V1State>(v1StatePath);
        if (v1State) {
            const v2State = convertV1StateToV2(v1State);
            await writeJsonFile(v2StatePath, v2State);
            migratedCount++;
        }
    }
    console.log(`   Migrated ${migratedCount} states`);
    
    // Create UI debug states (empty for existing nodes)
    console.log('5. Creating UI debug states...');
    const uiDebugDir = path.join(treeDir, 'ui_debug');
    await fs.promises.mkdir(uiDebugDir, { recursive: true });
    
    for (const node of nodes) {
        const uiDebugPath = path.join(uiDebugDir, `${node.node_id}.json`);
        if (!fs.existsSync(uiDebugPath)) {
            await writeJsonFile(uiDebugPath, {
                node_id: node.node_id,
                assumptions_candidates: [],
                verbose_notes: [],
                confidence: 0.5,
            });
        }
    }
    console.log(`   Created ${nodes.length} UI debug states`);
    
    // Update nodes with type field (keep V1 format too for compatibility)
    console.log('6. Updating node metadata...');
    // Note: We don't modify existing node files to maintain backward compatibility
    // The V2 type is inferred: root = system_init, others = model_commit
    
    console.log('');
    console.log('='.repeat(60));
    console.log('Migration complete!');
    console.log('='.repeat(60));
    console.log('');
    console.log('Summary:');
    console.log(`  - Backup: ${backupDir}`);
    console.log(`  - Branches: ${branchStore.branches.map(b => b.name).join(', ')}`);
    console.log(`  - States migrated: ${migratedCount}`);
    console.log(`  - UI debug states: ${nodes.length}`);
    console.log('');
    console.log('Note: Original V1 files are preserved. V2 files use .v2.json suffix.');
}

// Run migration
const projectPath = process.argv[2] || process.cwd();
migrate(projectPath).catch(err => {
    console.error('Migration failed:', err);
    process.exit(1);
});
