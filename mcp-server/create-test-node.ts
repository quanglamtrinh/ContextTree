/**
 * Manual test: Create a node and broadcast to frontend
 * Run: npx tsx mcp-server/create-test-node.ts
 */
import { WebSocket } from 'ws';
import Database from 'better-sqlite3';
import * as path from 'path';
import * as crypto from 'crypto';

const projectPath = 'D:\\ContextTree';
const dbPath = path.join(projectPath, '.chattree', 'graph.db');
const WS_URL = 'ws://localhost:9876';

// Message for the test node
const userMessage = process.argv[2] || 'Test prompt from manual script';
const responseText = process.argv[3] || 'This is a test response to verify real-time sync';

async function createNode() {
    console.log('📝 Creating test node...');
    console.log(`   User: ${userMessage}`);
    console.log(`   Response: ${responseText.slice(0, 50)}...`);

    // Connect to WebSocket to broadcast
    const ws = new WebSocket(WS_URL);

    ws.on('open', () => {
        // Create node in database
        const db = new Database(dbPath);

        // Get current HEAD
        const headRow = db.prepare("SELECT commit_id FROM refs WHERE name = 'HEAD'").get() as { commit_id: string } | undefined;
        const parentId = headRow?.commit_id || null;

        // Get current branch
        const branchRow = db.prepare("SELECT value FROM config WHERE key = 'current_branch'").get() as { value: string } | undefined;
        const branch = branchRow?.value || 'main';

        // Create new node
        const nodeId = crypto.randomUUID();
        const now = Date.now();

        db.prepare(`
            INSERT INTO commits (id, message, created_at)
            VALUES (?, ?, ?)
        `).run(nodeId, userMessage.slice(0, 100), now.toString());

        // Create parent relationship
        if (parentId) {
            db.prepare(
                "INSERT INTO commit_parents (commit_id, parent_id) VALUES (?, ?)"
            ).run(nodeId, parentId);
        }

        // Save messages
        const userMsgId = crypto.randomUUID();
        db.prepare(
            "INSERT INTO messages (id, commit_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)"
        ).run(userMsgId, nodeId, 'user', userMessage, now.toString());

        const assistantMsgId = crypto.randomUUID();
        db.prepare(
            "INSERT INTO messages (id, commit_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)"
        ).run(assistantMsgId, nodeId, 'assistant', responseText, (now + 1).toString());

        // Update HEAD
        db.prepare("UPDATE refs SET commit_id = ? WHERE name = 'HEAD'").run(nodeId);

        // Update branch ref
        const updateBranch = db.prepare(
            "UPDATE refs SET commit_id = ? WHERE name = ? AND ref_type = 'branch'"
        );
        const result = updateBranch.run(nodeId, branch);

        // If branch doesn't exist, create it
        if (result.changes === 0) {
            db.prepare(
                "INSERT INTO refs (name, ref_type, commit_id) VALUES (?, 'branch', ?)"
            ).run(branch, nodeId);
        }

        db.close();

        // Broadcast to frontend
        const event = {
            type: 'node_created',
            node_id: nodeId,
            parent_id: parentId,
            message: userMessage.slice(0, 100),
            branch,
        };

        ws.send(JSON.stringify(event));
        console.log('\n✅ Node created:', nodeId.slice(0, 8));
        console.log('📡 Broadcast sent to frontend');
        console.log('\n👀 Check your Tauri app - tree should update!');

        setTimeout(() => {
            ws.close();
            process.exit(0);
        }, 500);
    });

    ws.on('error', (err) => {
        console.error('❌ WebSocket error:', err.message);
        console.log('💡 Make sure MCP server is running');
        process.exit(1);
    });
}

createNode();
