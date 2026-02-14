#!/usr/bin/env npx tsx
/**
 * Test script for Tree Brain tools
 * Run: npx tsx mcp-server/test-tree-brain.ts [project-path]
 */

import { TreeStorage, ToolHandlers, generateTurnId } from './src/index';
import * as path from 'path';

const projectPath = process.argv[2] || process.cwd();

async function main() {
    console.log('=== Tree Brain Test ===');
    console.log(`Project: ${projectPath}`);

    // 1. Initialize storage
    console.log('\n1. Initializing storage...');
    const storage = new TreeStorage(projectPath);
    await storage.init();
    console.log('   ✓ Storage initialized');

    // 2. Create tool handlers
    console.log('\n2. Creating tool handlers...');
    const handlers = new ToolHandlers(storage, (event) => {
        console.log('   [WS Event]', JSON.stringify(event));
    });
    console.log('   ✓ Handlers ready');

    // 3. Test get_context_preamble
    console.log('\n3. Testing get_context_preamble...');
    const preambleResult = await handlers.getContextPreamble({});
    console.log('   Result:', JSON.stringify(preambleResult, null, 2));

    // 4. Test submit_context_packet
    console.log('\n4. Testing submit_context_packet...');
    const turnId = generateTurnId();
    const submitResult = await handlers.submitContextPacket({
        node_id: 'NODE_root',
        turn_id: turnId,
        packet: {
            parent_node_id: 'NODE_root',
            title: 'Test node created by Tree Brain',
            intent: 'Testing the submit_context_packet tool',
            decisions: ['Use file-based storage', 'Implement 2-phase events'],
            facts: ['Test ran successfully'],
            files_touched: ['mcp-server/src/storage.ts'],
            actions_taken: ['Created test script'],
            next_actions: ['Verify materialization', 'Check preamble update'],
            tags: ['test', 'tree-brain'],
            confidence: 0.95,
        },
    });
    console.log('   Result:', JSON.stringify(submitResult, null, 2));

    // Wait for worker to materialize
    console.log('\n5. Waiting for worker...');
    await new Promise(resolve => setTimeout(resolve, 500));

    // 6. Verify preamble updated
    console.log('\n6. Verifying preamble after materialization...');
    const preambleAfter = await handlers.getContextPreamble({ node_id: 'NODE_root' });
    console.log('   Preamble:', preambleAfter.preamble);
    console.log('   Rev:', preambleAfter.rev);

    // 7. Test healthcheck
    console.log('\n7. Testing healthcheck...');
    const health = await handlers.healthcheck();
    console.log('   Result:', JSON.stringify(health, null, 2));

    // 8. Test idempotency (submit same turn_id again)
    console.log('\n8. Testing idempotency (same turn_id)...');
    const resubmitResult = await handlers.submitContextPacket({
        node_id: 'NODE_root',
        turn_id: turnId, // Same turn_id
        packet: {
            parent_node_id: 'NODE_root',
            title: 'Test node - resubmit',
            intent: 'Testing idempotency',
            next_actions: ['Should skip materialization'],
            tags: ['test'],
        },
    });
    console.log('   Result:', JSON.stringify(resubmitResult, null, 2));

    // Wait for worker
    await new Promise(resolve => setTimeout(resolve, 500));

    // Check rev didn't double-increment
    const preambleFinal = await handlers.getContextPreamble({ node_id: 'NODE_root' });
    console.log('   Final rev:', preambleFinal.rev);

    // 9. Test validation error
    console.log('\n9. Testing validation error (missing required fields)...');
    const invalidResult = await handlers.submitContextPacket({
        turn_id: generateTurnId(),
        packet: {
            // Missing required fields
            title: 'Incomplete',
        } as any,
    });
    console.log('   Error result:', JSON.stringify(invalidResult, null, 2));

    console.log('\n=== All tests completed ===');
}

main().catch(err => {
    console.error('Test failed:', err);
    process.exit(1);
});
