import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runWithAppVersion } from '../common/request-app';
import { conversationVoiceFor } from '../tts/conversation-voices';
import { FILM_CONVERSATIONS } from './foundation-v7-simulations.data';
import { clearFilmAnswers, followFilmScript } from './film-script';
import { finalizeSimulationTurnState, getAllSimulations, getSimulation } from './simulations.data';

const CAST = { a2_c10n10: 'Max', a2_c13n10: 'Nina', a2_c23n12: 'Uncle Boon' };

const LATER_CAST: Record<string, string> = {
  foundation_v7_u03n06: 'Max',
  foundation_v7_u04n06: 'May',
  foundation_v7_u06n08: 'Minnie',
  foundation_v7_u07n07: 'Max',
  foundation_v7_u09n09: 'John',
  foundation_v7_u10n07: 'Bogie',
  foundation_v7_u11n06: 'Max',
  foundation_v7_u12n08: 'Bogie',
  foundation_v7_u13n06: 'May',
  foundation_v7_u14n15: 'Minnie',
  foundation_v7_u14tn21: 'Teacher B',
  a2_c01n09: 'Nina',
  a2_c02n12: 'Max',
  a2_c03n11: 'May',
  a2_c04n10: 'Nina',
  a2_c05n10: 'Bogie',
  a2_c06n11: 'Teacher B',
  a2_c07n11: 'May',
  a2_c09n10: 'Minnie',
  a2_c11n10: 'John',
  a2_c12n11: 'May',
  a2_c14n11: 'May',
  a2_c15n10: 'Nina',
  a2_c17n10: 'Ploy',
  a2_c18n10: 'Tim',
  a2_c19n10: 'Uncle Boon',
  a2_c20n10: 'Torto',
  a2_c21n12: 'May',
  a2_c22n11: 'Teacher B',
  a2_c25n11: 'Grandma',
  a2_c26n11: 'Torto',
  a2_c27n11: 'John',
  a2_c28n11: 'Tim',
  a2_c29n11: 'May',
  a2_c30n11: 'Chef Kai',
  a2_c31n11: 'Bogie',
};

describe('animated conversations', () => {
  for (const [id, who] of Object.entries(CAST)) {
    it(`${id} is ${who} only in apps that have the scene`, () => {
      for (const old of ['1.0.395', undefined]) {
        runWithAppVersion(old, () => {
          assert.equal(getSimulation(id)?.goalsTh.length, 3);
          assert.equal(conversationVoiceFor(id)?.speaker, 'Npc');
        });
      }
      runWithAppVersion('1.0.396', () => {
        const sim = getSimulation(id)!;
        assert.equal(sim, FILM_CONVERSATIONS.get(id));
        assert.equal(sim.goalsTh.length, 5);
        assert.equal(sim.bananaCost, 3);
        assert.ok(sim.goalHints?.every((h) => h?.cueTh));
        assert.equal(conversationVoiceFor(id)?.speaker, who);
        assert.equal(getAllSimulations().find((s) => s.simulationId === id), sim);
      });
    });
  }

  it('knows who speaks in every scene', () => {
    assert.deepEqual(
      [...FILM_CONVERSATIONS.keys()].sort(),
      Object.keys({ ...CAST, ...LATER_CAST }).sort(),
    );
  });

  for (const [id, who] of Object.entries(LATER_CAST)) {
    it(`${id} is ${who} from 1.0.397, and the old conversation before`, () => {
      const oldVoice = conversationVoiceFor(id);
      const old = getSimulation(id)!;
      assert.equal(old.filmSteps, undefined);
      runWithAppVersion('1.0.396', () => {
        assert.equal(getSimulation(id), old);
        assert.deepEqual(conversationVoiceFor(id), oldVoice);
        assert.equal(getAllSimulations().find((s) => s.simulationId === id), old);
      });
      runWithAppVersion('1.0.397', () => {
        const sim = getSimulation(id)!;
        assert.equal(sim, FILM_CONVERSATIONS.get(id));
        assert.equal(sim.bananaCost, old.bananaCost);
        assert.equal(sim.missionNumber, old.missionNumber);
        assert.equal(sim.title, old.title);
        assert.ok(sim.maxTurns >= sim.goalsTh.length);
        assert.ok(!sim.completionReplyEn?.includes('?'));
        assert.equal(conversationVoiceFor(id)?.speaker, who);
        assert.equal(getAllSimulations().find((s) => s.simulationId === id), sim);
      });
    });
  }

  it('walks through every scene with its own model answers', () => {
    for (const c of FILM_CONVERSATIONS.values()) {
      let done = Object.fromEntries(c.successCriteria.map((k) => [k, false]));
      c.goalExamples!.forEach((said, i) => {
        // The model misses it: the words alone move the story, one step at a time.
        const r = followFilmScript(c, done, done, { aiResponse: 'Hm?', textTh: '' }, said);
        done = r.checkpoints;
        const reached = c.successCriteria.filter((k) => done[k]).length;
        assert.equal(reached, i + 1, `${c.simulationId}: "${said}"`);
        const next = c.filmSteps![i + 1];
        if (next) assert.equal(r.reply.aiResponse, next.en, c.simulationId);
      });
    }
  });

  it('does not take unrelated words for an answer', () => {
    for (const c of FILM_CONVERSATIONS.values()) {
      const none = Object.fromEntries(c.successCriteria.map((k) => [k, false]));
      assert.deepEqual(clearFilmAnswers(c, none, 'banana'), [], c.simulationId);
      assert.deepEqual(clearFilmAnswers(c, none, "I don't know"), [], c.simulationId);
    }
  });

  describe('the story keeps its order', () => {
    const curry = FILM_CONVERSATIONS.get('a2_c10n10')!;
    const none = Object.fromEntries(curry.successCriteria.map((k) => [k, false]));
    const all = Object.fromEntries(curry.successCriteria.map((k) => [k, true]));
    const says = (aiResponse: string) => ({ aiResponse, textTh: '' });

    it('opens with the first line', () => {
      for (const c of FILM_CONVERSATIONS.values()) {
        assert.ok(c.openingPrompt?.includes(c.filmSteps![0]!.en));
        assert.equal(c.filmSteps!.length, c.successCriteria.length);
      }
    });
    it('says the next line even when the model repeats itself', () => {
      const before = { ...none, order: true };
      const r = followFilmScript(curry, before, { ...before, mild: true }, says('Good choice! Is spicy food okay?'));
      assert.equal(r.reply.aiResponse, 'Here you are! One hot curry!');
    });
    it('skips a question already answered, but never the wrong dish', () => {
      const r = followFilmScript(curry, none, all, says('Bye!'));
      assert.deepEqual(r.checkpoints, { ...none, order: true, mild: true });
      assert.equal(r.reply.aiResponse, 'Here you are! One hot curry!');
    });
    it('keeps a kind retry, and does not run ahead on one', () => {
      const r = (t: string) => followFilmScript(curry, none, none, says(t)).reply.aiResponse;
      assert.equal(r('We have fried rice and curry. What would you like to eat?'), 'We have fried rice and curry. What would you like to eat?');
      assert.equal(r('Here you are! One hot curry!'), 'Almost! Try again. Hi! What would you like?');
      assert.equal(r(''), 'Almost! Try again. Hi! What would you like?');
      assert.equal(r('Almost! Try again.'), 'Almost! Try again. Hi! What would you like?');
    });
    it('counts clear words the model missed, only when asked for', () => {
      const lost = FILM_CONVERSATIONS.get('a2_c23n12')!;
      const before = { event: true, description: true, place: true, time: true, not_mine: false };
      assert.equal(followFilmScript(lost, before, before, says('Almost!'), "No, it's not my bag").checkpoints.not_mine, true);
      assert.equal(followFilmScript(lost, before, before, says('Almost!'), 'Yes').checkpoints.not_mine, false);
      assert.equal(followFilmScript(curry, none, none, says('Hm?'), 'the bill please').checkpoints.bill, false);
    });
    it('every model answer reaches its own goal', () => {
      for (const c of FILM_CONVERSATIONS.values()) {
        c.filmSteps!.forEach((s, i) => assert.match(c.goalExamples![i]!, s.accept!));
      }
    });
    it('reads several answers in one reply, and not the opposite ones', () => {
      const lost = FILM_CONVERSATIONS.get('a2_c23n12')!;
      const shirt = FILM_CONVERSATIONS.get('a2_c13n10')!;
      const at = (c: typeof curry, n: number) =>
        Object.fromEntries(c.successCriteria.map((k, i) => [k, i < n]));
      assert.deepEqual(clearFilmAnswers(lost, at(lost, 2), 'On the bus this morning'), ['place', 'time']);
      assert.deepEqual(clearFilmAnswers(curry, at(curry, 0), 'Can I have fried rice without chilli?'), ['order', 'mild']);
      assert.deepEqual(clearFilmAnswers(curry, at(curry, 0), 'I like football'), []);
      assert.deepEqual(clearFilmAnswers(curry, at(curry, 1), 'Yes, spicy please'), []);
      assert.deepEqual(clearFilmAnswers(shirt, at(shirt, 3), 'It is good'), []);
      assert.deepEqual(clearFilmAnswers(shirt, at(shirt, 4), "No, it isn't better"), []);
    });
    it('closes with a sentence, not a question', () => {
      const before = { ...all, bill: false };
      const s = followFilmScript(curry, before, all, says('Anything else?'));
      const end = finalizeSimulationTurnState(curry, 5, s.checkpoints, s.reply);
      assert.equal(end.isTaskComplete, true);
      assert.equal(end.reply.aiResponse, 'Thank you! See you again!');
    });
    it('leaves other conversations alone', () => {
      const other = getSimulation('a2_c01n09')!;
      const reply = says('Hello!');
      assert.equal(followFilmScript(other, {}, all, reply).reply, reply);
    });
  });

  it('keeps every other conversation the same', () => {
    const ids = (v: string) =>
      runWithAppVersion(v, () => getAllSimulations().map((s) => s.simulationId));
    assert.deepEqual(ids('1.0.396'), ids('1.0.395'));
    assert.deepEqual(ids('1.0.397'), ids('1.0.395'));
  });
});
