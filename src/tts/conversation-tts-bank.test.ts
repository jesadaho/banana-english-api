import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  audioClipsForConversationReply,
  audioClipsForTeacherSplit,
  audioUrlForConversationLine,
  collectConversationBankJobs,
  collectTeacherScenarioBankJobs,
  conversationClipHash,
  type ConversationTtsBank,
} from './conversation-tts-bank';
import { conversationVoiceFor, teacherScenarioVoice } from './conversation-voices';
import { ttsBankObjectPath } from './tts-bank';

describe('conversation voice bank', () => {
  it('gives Max and May a lighter child voice than the other characters', () => {
    const max = conversationVoiceFor('foundation_v7_u03n06');
    const may = conversationVoiceFor('foundation_v7_u13n06');
    const mali = conversationVoiceFor('foundation_v7_u09n09');
    assert.equal(max?.voice, 'Achird');
    assert.match(max?.prompt ?? '', /10 to 13/);
    assert.equal(may?.voice, 'Leda');
    assert.match(may?.prompt ?? '', /10 or 11/);
    assert.equal(mali?.voice, 'Callirrhoe');
    assert.doesNotMatch(mali?.prompt ?? '', /10 or 11|10 to 13/);
  });

  it('does not reuse the Teacher B clip for a conversation line', () => {
    const line = 'Hello! How can I help?';
    const voice = conversationVoiceFor('foundation_v7_u09n09');
    assert.ok(voice);
    const teacherPath = ttsBankObjectPath(line);
    const characterPath = conversationClipHash(voice, line);
    assert.equal(teacherPath.includes(characterPath), false);
    assert.equal(
      audioUrlForConversationLine('foundation_v7_u09n09', line, {
        model: 'gemini-2.5-flash-tts',
        clips: {},
      }),
      null,
    );
  });

  it('records a shared sentence once per character voice', () => {
    const jobs = collectConversationBankJobs();
    const help = jobs.filter((job) => job.text === 'Hi! Can I help you?');
    const voices = new Set(help.map((job) => job.voice.voice));
    const hashes = new Set(help.map((job) => job.hash));
    assert.ok(voices.has('Callirrhoe'));
    assert.equal(help.length, hashes.size);
    assert.ok(jobs.length > 40);
  });

  it('banks Max name, country, and short reactions', () => {
    const maxLines = new Set(
      collectConversationBankJobs()
        .filter((job) => job.voice.voice === 'Achird')
        .map((job) => job.text),
    );
    assert.ok(maxLines.has('What is your name?'));
    assert.ok(maxLines.has('Where are you from?'));
    assert.ok(maxLines.has('That is cool!'));
    assert.ok(maxLines.has('Do you like English?'));
  });

  it('banks live extras in the speaker who actually says them', () => {
    const jobs = collectConversationBankJobs();
    const texts = (speaker: string) =>
      new Set(
        jobs.filter((job) => job.voice.speaker === speaker).map((job) => job.text),
      );
    const max = texts('Max');
    const mali = texts('Mali');
    const john = texts('John');
    const minnie = texts('Minnie');
    const nina = texts('Nina');
    const emma = texts('Emma');
    const npc = texts('Npc');
    assert.ok(max.has('Who is this?'));
    assert.equal(mali.has('Who is this?'), false);
    assert.ok(mali.has('Which bag?'));
    assert.equal(max.has('Which bag?'), false);
    assert.ok(john.has('Great! And your age?'));
    assert.equal(max.has('Great! And your age?'), false);
    assert.ok(minnie.has('Hi there! What can I get for you today?'));
    assert.ok(nina.has('Okay. How often do you exercise?'));
    assert.ok(emma.has("Hi! I'm Emma."));
    assert.equal(max.has("Hi! I'm Emma."), false);
    assert.ok(npc.has('Hi! What would you like?'));
    assert.equal(max.has('Hi! What would you like?'), false);
  });

  it('uses the voice the app speaks for missions that were missing a bank', () => {
    assert.equal(conversationVoiceFor('meet_new_friend_easy')?.voice, 'Achird');
    assert.equal(conversationVoiceFor('small_talk_easy')?.voice, 'Sadachbia');
    assert.equal(conversationVoiceFor('small_talk_easy')?.speaker, 'Emma');
    assert.equal(conversationVoiceFor('a2_c09n10')?.speaker, 'Npc');
    assert.equal(conversationVoiceFor('a2_c09n10')?.voice, 'Sadachbia');
    assert.match(
      conversationVoiceFor('a2_c09n10')?.prompt ?? '',
      /friendly person/,
    );
  });

  describe('two-part replies', () => {
    const sim = 'foundation_first_conversation';
    const voice = conversationVoiceFor(sim);
    const bankWith = (lines: string[]): ConversationTtsBank => ({
      model: 'gemini-2.5-flash-tts',
      clips: Object.fromEntries(
        lines.map((text) => [
          conversationClipHash(voice!, text),
          { voice: voice!.voice, text, url: `url:${text}` },
        ]),
      ),
    });

    it('prefers the whole-line clip', () => {
      const bank = bankWith(['That is cool! Do you like English?', 'That is cool!']);
      assert.deepEqual(
        audioClipsForConversationReply(sim, 'That is cool! Do you like English?', bank),
        { praiseAudioUrl: null, audioUrl: 'url:That is cool! Do you like English?' },
      );
    });

    it('plays a banked reaction then a banked question', () => {
      const bank = bankWith(['That is cool!', 'Do you like English?']);
      assert.deepEqual(
        audioClipsForConversationReply(sim, 'That is cool!  Do you like English?', bank),
        { praiseAudioUrl: 'url:That is cool!', audioUrl: 'url:Do you like English?' },
      );
    });

    it('falls back to live TTS when either half is missing', () => {
      const bank = bankWith(['Do you like English?']);
      assert.deepEqual(
        audioClipsForConversationReply(sim, 'So fun! Do you like English?', bank),
        { praiseAudioUrl: null, audioUrl: null },
      );
    });
  });
});

describe('teacher scenario voice bank', () => {
  it('records Minnie interview lines in Autonoe, not Teacher B', () => {
    const jobs = collectTeacherScenarioBankJobs();
    const minnie = jobs.filter((job) => job.voice.speaker === 'Minnie');
    const texts = new Set(minnie.map((job) => job.text));
    assert.ok(minnie.length > 20);
    assert.ok(minnie.every((job) => job.voice.voice === 'Autonoe'));
    assert.ok(texts.has("Hello! I am Teacher Minnie. What's your name?"));
    assert.ok(texts.has('Can you spell your name?'));
    assert.ok(texts.has("What's this?"));
    assert.equal(
      minnie.some((job) => job.hash === ttsBankObjectPath(job.text)),
      false,
    );
  });

  it('plays cache halves for a Minnie reaction then question', () => {
    const voice = teacherScenarioVoice('teacher_minnie');
    assert.ok(voice);
    const bank: ConversationTtsBank = {
      model: 'gemini-2.5-flash-tts',
      clips: {
        [conversationClipHash(voice, 'Great spelling!')]: {
          voice: voice.voice,
          text: 'Great spelling!',
          url: 'url:Great spelling!',
        },
        [conversationClipHash(voice, 'How do you ask me to say that again?')]: {
          voice: voice.voice,
          text: 'How do you ask me to say that again?',
          url: 'url:How do you ask me to say that again?',
        },
      },
    };
    assert.deepEqual(
      audioClipsForTeacherSplit(
        'teacher_minnie',
        'Great spelling! How do you ask me to say that again?',
        {
          lead: 'Great spelling!',
          body: 'How do you ask me to say that again?',
        },
        bank,
      ),
      {
        praiseAudioUrl: 'url:Great spelling!',
        audioUrl: 'url:How do you ask me to say that again?',
      },
    );
  });
});
