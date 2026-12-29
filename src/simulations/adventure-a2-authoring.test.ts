import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import specs from './adventure-a2-simulations.authoring.json';
import catalog from '../learn-path/adventure-a2-path.catalog.json';
import { ADVENTURE_A2_SIMULATIONS } from './foundation-v7-simulations.data';

describe('A2 Conversation authoring release', () => {
  it('preserves the original seven Zone 1 scripts exactly', () => {
    assert.equal(createHash('sha256').update(JSON.stringify(specs.slice(0,7))).digest('hex'),
      '585a1ee962bdf7f1860d500de23cc1cbd97d847243144e4e15c3bd339071871b');
  });
  it('resolves all 28 catalog conversations without creating scenario conversations', () => {
    const ids = catalog.chapters.flatMap(c => c.items.filter(n => n.type === 'conversation').map(n => (n.contentRef as {simulationId?:string}).simulationId));
    assert.equal(ids.length,28);
    assert.equal(new Set(specs.map(s => s.simulationId)).size,28);
    assert.deepEqual([...specs.map(s=>s.simulationId)].sort(), [...ids].sort());
    for (const id of ids) assert(ADVENTURE_A2_SIMULATIONS.find(s=>s.simulationId===id));
  });
  it('keeps the generator source and generated scripts in sync', () => {
    const source = JSON.parse(readFileSync('scripts/a2/content/zone2-4-conversations.json','utf8')).conversations;
    assert.equal(Object.keys(source).length,21);
    for (const s of specs.slice(7)) {
      const m=s.nodeId.match(/c(\d+)n(\d+)/)!;
      const {simulationId,nodeId,...rest}=s;
      assert.deepEqual(rest, source[Number(m[1])+'.'+Number(m[2])]);
    }
  });
  it('provides bounded adaptive turns and semantic goals for every new script', () => {
    for (const s of specs.slice(7)) {
      assert.equal(s.minTurns,3);
      assert.equal(s.maxTurns,7);
      assert.equal(s.aiClosing,true);
      assert.equal(s.goals.length,3);
      assert.equal(new Set(s.goals.map(g=>g.id)).size,3);
      assert(s.role.includes('skip already answered questions'));
      assert(s.role.includes('not exclusive or mandatory'));
      assert(!/^(Driver|NPC):/.test(s.openingEn));
      for(const g of s.goals) assert(g.en && g.example && g.hints?.intentTh && g.hints?.starterEn && g.hints?.modelEn);
      const runtime=ADVENTURE_A2_SIMULATIONS.find(c=>c.simulationId===s.simulationId)!;
      assert(runtime.foundationMission);
      assert(runtime.aiClosing);
      assert.deepEqual(runtime.successCriteria,s.goals.map(g=>g.id));
    }
  });
  it('guards CH.15 tense scope, CH.26 never branch and fictional CH.22 labels', () => {
    const get=(n:number)=>specs.find(s=>s.simulationId.startsWith('a2_c'+n+'n'))!;
    assert(get(15).role.includes('Do not require went/ate/bought or did questions'));
    assert(get(15).goals.some(g=>g.en.includes('TWO past activities')));
    assert(get(26).role.includes('Never fabricate a past visit'));
    assert(get(22).role.includes('Do not invent any medicine, dose or clinical recommendation'));
  });
});

