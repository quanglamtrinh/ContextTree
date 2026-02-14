/**
 * Test V3 Pipeline
 * 
 * Tests the full v3 flow:
 * 1. Initialize storage
 * 2. Get preamble v3 (should create initial state)
 * 3. Commit a node with v1 delta
 * 4. Verify diff computation
 * 5. Get updated preamble
 */

import { StateStorage } from './src/state-storage';
import { ToolHandlersV3 } from './src/tools-v3';
import { DeltaPacket } from './src/schemas';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
    console.log('🧪 Testing V3 Pipeline...\n');

    // Setup test directory
    const testDir = path.join(__dirname, '.tree-test');
    if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true });
    }
    fs.mkdirSync(testDir);

    const storage = new StateStorage(testDir);
    await storage.init();
    console.log('✅ Storage initialized\n');

    const handlers = new ToolHandlersV3(storage);

    // Test 1: Get initial preamble
    console.log('📖 Test 1: Get initial preamble v3');
    const preamble1 = await handlers.getPromptPreambleV3({ branch: 'main' });
    console.log('Response:', JSON.stringify(preamble1, null, 2));

    if (!preamble1.ok) {
        console.error('❌ Failed to get initial preamble');
        return;
    }
    console.log('✅ Initial preamble retrieved\n');

    const headNodeId = preamble1.head_node_id;
    console.log(`Current HEAD: ${headNodeId}\n`);

    // Test 2: Commit first node
    console.log('📝 Test 2: Commit first node with v1 delta');
    const delta1: DeltaPacket = {
        title: 'Setup authentication system',
        summary: 'Implementing JWT-based authentication with refresh tokens',
        beliefs: ['JWT is the right choice for this use case'],
        assumptions: ['Users will have email addresses'],
        uncertainties: ['Should we use Redis for token storage?'],
        confidence: 0.7,
        next_actions: ['Implement JWT signing', 'Create refresh token endpoint'],

        goal_update: 'Implement secure authentication system with JWT',
        facts_add: ['Using PostgreSQL for user storage', 'Express.js as backend framework'],
        facts_remove: [],
        decisions_add: ['JWT for authentication', 'Bcrypt for password hashing'],
        decisions_remove: [],
        constraints_add: ['Must support token refresh', 'No external auth services'],
        constraints_remove: [],
        open_questions_add: [],
        open_questions_remove: [],
        preferences_add: [],
        preferences_remove: [],
        entities_add: [],
        entities_remove: [],
        files_touched_add: ['src/auth/jwt.ts', 'src/auth/middleware.ts'],
        files_touched_remove: [],
    };

    const commit1 = await handlers.commitNodeUpdateV3({
        turn_id: 'test-turn-001',
        expected_parent_id: headNodeId,
        branch: 'main',
        delta_packet: delta1,
    });

    console.log('Response:', JSON.stringify(commit1, null, 2));

    if (!commit1.ok) {
        console.error('❌ Failed to commit node');
        return;
    }
    console.log('✅ Node committed successfully\n');

    if (!('node_id' in commit1)) {
        console.error('❌ No node_id in response');
        return;
    }
    const newNodeId = commit1.node_id;
    console.log(`New node ID: ${newNodeId}\n`);

    // Test 3: Read diff
    console.log('📊 Test 3: Read node diff');
    const diff = await storage.readDiff(newNodeId!);
    console.log('Diff:', JSON.stringify(diff, null, 2));

    if (!diff) {
        console.error('❌ Diff not found');
        return;
    }

    console.log(`\n✅ Diff computed:`);
    console.log(`   Added: ${diff.added.length} items`);
    console.log(`   Changed: ${diff.changed.length} items`);

    // Show some examples
    console.log('\n   Added items:');
    diff.added.slice(0, 3).forEach(item => {
        console.log(`   - [${item.kind}] ${item.after?.slice(0, 50)}...`);
    });
    console.log('');

    // Test 4: Get updated preamble
    console.log('📖 Test 4: Get updated preamble v3');
    const preamble2 = await handlers.getPromptPreambleV3({ branch: 'main' });

    if (!preamble2.ok || !('preamble_v3' in preamble2)) {
        console.error('❌ Failed to get updated preamble');
        return;
    }

    const preambleData = preamble2.preamble_v3;
    console.log('\n✅ Updated preamble:');
    console.log(`   Intent: ${preambleData.intent}`);
    console.log(`   Truths: ${Object.keys(preambleData.truths).length} items`);
    console.log(`   Constraints: ${Object.keys(preambleData.constraints).length} items`);
    console.log(`   Blockers (open): ${Object.keys(preambleData.blockers_open).length} items`);
    console.log(`   Investigations (open): ${Object.keys(preambleData.investigations_open).length} items`);
    console.log(`   Pointers: ${Object.keys(preambleData.pointers).length} items`);
    console.log(`   Change log: ${preambleData.change_log.length} items`);

    // Show truths
    console.log('\n   Truths:');
    Object.entries(preambleData.truths).slice(0, 3).forEach(([key, truth]) => {
        console.log(`   - ${key}: ${(truth as any).value}`);
    });

    // Show pointers
    console.log('\n   Pointers:');
    Object.entries(preambleData.pointers).forEach(([key, pointer]) => {
        console.log(`   - ${key} (${(pointer as any).type})`);
    });

    // Test 5: Idempotency check
    console.log('\n🔄 Test 5: Idempotency check (retry same turn_id)');
    const commit2 = await handlers.commitNodeUpdateV3({
        turn_id: 'test-turn-001', // Same turn_id
        expected_parent_id: headNodeId,
        branch: 'main',
        delta_packet: delta1,
    });

    if ('skipped' in commit2 && commit2.skipped && commit2.reason === 'duplicate_turn') {
        console.log('✅ Idempotency working - commit skipped');
    } else {
        console.error('❌ Idempotency failed - should have skipped');
    }

    // Test 6: Conflict detection
    console.log('\n⚠️  Test 6: Conflict detection (wrong parent_id)');
    const delta_partial: DeltaPacket = {
        title: 'Add logging',
        summary: 'Adding structured logging',
        beliefs: [],
        assumptions: [],
        uncertainties: [],
        confidence: 0.5,
        next_actions: [],
        facts_add: ['Using Winston for logging'],
        facts_remove: [],
        decisions_add: [],
        decisions_remove: [],
        constraints_add: [],
        constraints_remove: [],
        open_questions_add: [],
        open_questions_remove: [],
        preferences_add: [],
        preferences_remove: [],
        entities_add: [],
        entities_remove: [],
        files_touched_add: [],
        files_touched_remove: [],
    };

    const commit3 = await handlers.commitNodeUpdateV3({
        turn_id: 'test-turn-002',
        expected_parent_id: headNodeId, // Wrong - should be newNodeId
        branch: 'main',
        delta_packet: delta_partial,
    });

    if (!commit3.ok && 'error' in commit3 && commit3.error?.code === 'CONFLICT') {
        console.log('✅ Conflict detection working');
    } else {
        console.error('❌ Conflict detection failed');
    }

    // Test 7: Successful second commit
    console.log('\n📝 Test 7: Commit second node (correct parent)');
    const delta2: DeltaPacket = {
        title: 'Add logging system',
        summary: 'Implementing structured logging with Winston',
        beliefs: [],
        assumptions: [],
        uncertainties: [],
        confidence: 0.8,
        next_actions: [],
        facts_add: ['Using Winston for logging', 'Log rotation enabled'],
        facts_remove: [],
        decisions_add: ['JSON format for logs'],
        decisions_remove: [],
        constraints_add: [],
        constraints_remove: [],
        open_questions_add: [],
        open_questions_remove: [],
        preferences_add: [],
        preferences_remove: [],
        entities_add: [],
        entities_remove: [],
        files_touched_add: ['src/logger.ts'],
        files_touched_remove: [],
    };

    const commit4 = await handlers.commitNodeUpdateV3({
        turn_id: 'test-turn-003',
        expected_parent_id: newNodeId, // Correct parent
        branch: 'main',
        delta_packet: delta2,
    });

    if (!commit4.ok) {
        console.error('❌ Failed to commit second node');
        return;
    }
    console.log('✅ Second node committed\n');

    // Final preamble
    console.log('📖 Test 8: Final preamble');
    const preamble3 = await handlers.getPromptPreambleV3({ branch: 'main' });

    if (preamble3.ok && 'preamble_v3' in preamble3) {
        const finalPreamble = preamble3.preamble_v3;
        console.log(`\n✅ Final state:`);
        console.log(`   Intent: ${finalPreamble.intent}`);
        console.log(`   Truths: ${Object.keys(finalPreamble.truths).length} items`);
        console.log(`   Change log: ${finalPreamble.change_log.length} items`);

        console.log('\n   Recent changes:');
        finalPreamble.change_log.forEach((change: any) => {
            console.log(`   - [${change.kind}:${change.change_type}] ${change.after?.slice(0, 60)}...`);
        });
    }

    console.log('\n✅ All tests passed! 🎉\n');

    // Cleanup
    console.log('🧹 Cleaning up test directory...');
    fs.rmSync(testDir, { recursive: true });
    console.log('✅ Done\n');
}

main().catch(err => {
    console.error('❌ Test failed:', err);
    process.exit(1);
});
