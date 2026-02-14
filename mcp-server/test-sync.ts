/**
 * Test script to verify real-time tree sync
 * Run: npx tsx mcp-server/test-sync.ts
 */
import { WebSocket } from 'ws';
import Database from 'better-sqlite3';
import * as path from 'path';
import * as crypto from 'crypto';

const projectPath = process.argv[2] || 'D:\\ContextTree';
const dbPath = path.join(projectPath, '.chattree', 'graph.db');
const WS_URL = 'ws://localhost:9876';

async function testSync() {
    console.log('🔗 Connecting to WebSocket server...');

    const ws = new WebSocket(WS_URL);

    ws.on('open', () => {
        console.log('✅ Connected to WebSocket server!');
        console.log('📤 Broadcasting node_created event...');

        // Send a test event (simulating what MCP server would broadcast)
        const testEvent = {
            type: 'node_created',
            node_id: `test-${Date.now()}`,
            parent_id: 'demo-005',
            message: 'Test node from sync test',
            branch: 'main',
        };

        // Actually send the event!
        ws.send(JSON.stringify(testEvent));
        console.log('📨 Sent event:', testEvent);
        console.log('\n✅ Event broadcast! Check Tauri app for new node.');

        setTimeout(() => ws.close(), 1000);
    });

    ws.on('message', (data) => {
        console.log('📥 Received:', JSON.parse(data.toString()));
    });

    ws.on('error', (err) => {
        console.error('❌ Connection failed:', err.message);
        console.log('\n💡 Make sure MCP server is running:');
        console.log('   npx tsx mcp-server/index.ts D:\\ContextTree');
    });

    ws.on('close', () => {
        process.exit(0);
    });
}

testSync();
