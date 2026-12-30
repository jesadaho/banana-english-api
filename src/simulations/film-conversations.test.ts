import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runWithAppVersion } from '../common/request-app';
import { conversationVoiceFor } from '../tts/conversation-voices';
import { FILM_CONVERSATIONS } from './foundation-v7-simulations.data';
import { clearFilmAnswers, followFilmScript } from './film-script';
import { finalizeSimulationTurnState, getAllSimulations, getSimulation } from './simulations.data';

const CAST = { a2_c10n10: 'Max', a2_c13n10: 'Nina', a2_c23n12: 'Uncle Boon' };

describe('animated A2 conversations', () => {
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
        assert.equal(sim.bananaCost, 4);
        assert.ok(sim.goalHints?.every((h) => h?.cueTh));
        assert.equal(conversationVoiceFor(id)?.speaker, who);
        assert.equal(getAllSimulations().find((s) => s.simulationId === id), sim);
      });
    });
  }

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
  });
});
