import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getSimulation } from './simulations.data';
import {
  ADVENTURE_A2_SIMULATIONS,
  FOUNDATION_V7_SIMULATIONS,
} from './foundation-v7-simulations.data';

test('conversations cost 1 banana in chapter 1, 3 in the rest of A1 and 4 in A2', () => {
  assert.equal(getSimulation('foundation_first_conversation')?.bananaCost, 1);
  for (const { simulationId } of FOUNDATION_V7_SIMULATIONS) {
    assert.equal(getSimulation(simulationId)?.bananaCost, 3, simulationId);
  }
  for (const { simulationId } of ADVENTURE_A2_SIMULATIONS) {
    assert.equal(getSimulation(simulationId)?.bananaCost, 4, simulationId);
  }
});
