#!/usr/bin/env node
/**
 * Quick helper to broadcast a node_created event
 * Usage: npx tsx mcp-server/broadcast-node.ts "User message" "AI response summary"
 */
import { WebSocket } from 'ws';

const WS_URL = 'ws://localhost:9876';
const userMessage = process.argv[2] || 'User prompt';
const responseMessage = process.argv[3] || 'AI response';

const ws = new WebSocket(WS_URL);

ws.on('open', () => {
    const event = {
        type: 'node_created',
        node_id: `node-${Date.now()}`,
        parent_id: 'demo-005', // TODO: Get actual HEAD from state
        message: userMessage.slice(0, 100),
        branch: 'main',
    };

    ws.send(JSON.stringify(event));
    console.log('✅ Broadcast:', event.node_id);
    setTimeout(() => ws.close(), 500);
});

ws.on('error', (err) => {
    console.error('❌ Error:', err.message);
    process.exit(1);
});

ws.on('close', () => process.exit(0));
