import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SCENARIO_INTRO_EN,
  scenarioIntroNarration,
} from './scenario-intro';
import {
  FINAL_INTERVIEW_JOHN,
  FINAL_INTERVIEW_MINNIE,
  ONBOARDING_INTERVIEW_JOHN,
  getInteractiveScenario,
} from './interactive-scenario.data';
import { NINA_INTERVIEW } from './nina-interview.data';

describe('scenario intro narration', () => {
  it('uses each interview teacher on the hero screen', () => {
    assert.deepEqual(
      scenarioIntroNarration(FINAL_INTERVIEW_JOHN.id, FINAL_INTERVIEW_JOHN),
      {
        teacher: 'john',
        profile: 'teacher_john',
        text: SCENARIO_INTRO_EN.john,
      },
    );
    assert.deepEqual(
      scenarioIntroNarration(FINAL_INTERVIEW_MINNIE.id, FINAL_INTERVIEW_MINNIE),
      {
        teacher: 'minnie',
        profile: 'teacher_minnie',
        text: SCENARIO_INTRO_EN.minnie,
      },
    );
    assert.deepEqual(
      scenarioIntroNarration(NINA_INTERVIEW.id, NINA_INTERVIEW),
      {
        teacher: 'nina',
        profile: 'teacher_nina',
        text: SCENARIO_INTRO_EN.nina,
      },
    );
    assert.equal(
      scenarioIntroNarration(
        ONBOARDING_INTERVIEW_JOHN.id,
        ONBOARDING_INTERVIEW_JOHN,
      )?.profile,
      'teacher_john',
    );
  });

  it('keeps unpublished A2 checkpoints on Nina and skips placement Bee', () => {
    assert.deepEqual(scenarioIntroNarration('a2_c16n10'), {
      teacher: 'nina',
      profile: 'teacher_nina',
      text: SCENARIO_INTRO_EN.checkpoint,
    });
    assert.equal(getInteractiveScenario('a2_c16n10'), undefined);
    assert.equal(scenarioIntroNarration('onboarding_placement_bee'), null);
  });
});
