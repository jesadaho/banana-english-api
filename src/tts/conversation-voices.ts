import { conversationFilmForThisApp } from '../common/request-app';

/**
 * Conversation NPC voices. Keep these strings identical to the app's
 * GeminiTtsVoices and TtsStylePrompt so a cached clip matches live TTS.
 */
export interface ConversationVoice {
  speaker: string;
  voice: string;
  prompt: string;
}

const MAX_PROMPT =
  'Speak as Max, a cheerful boy about 10 to 13 years old. Use a lighter, higher voice than a teenager. Clear and friendly.';

const MAY_PROMPT =
  'Speak as May, a cheerful girl about 10 or 11 years old. Use a lighter, higher voice than a teenager. Clear and friendly.';

const MINNIE_PROMPT =
  'Speak as Teacher Minnie, a young English teacher in her early twenties. Use a light, bright, slightly higher voice. Warm and encouraging.';

const TEACHER_JOHN_PROMPT =
  'Speak clearly and warmly as Teacher John, a friendly native English teacher. Sound natural and encouraging.';

const TEACHER_NINA_PROMPT =
  'Speak clearly and energetically as Teacher Nina, a friendly adventure English teacher. Sound bright, warm, and encouraging.';

function characterPrompt(name: string): string {
  return (
    `Speak naturally as ${name}, a friendly character in this English ` +
    'practice conversation. Sound warm, casual, and clear.'
  );
}

/** App prompt when a mission has no speaker name yet. */
const DEFAULT_PROMPT =
  'Speak naturally as a friendly person in this English practice conversation.';

const VOICES: Record<string, Omit<ConversationVoice, 'speaker'>> = {
  Max: { voice: 'Achird', prompt: MAX_PROMPT },
  May: { voice: 'Leda', prompt: MAY_PROMPT },
  Mali: { voice: 'Callirrhoe', prompt: characterPrompt('Mali') },
  John: { voice: 'Iapetus', prompt: characterPrompt('John') },
  Minnie: { voice: 'Autonoe', prompt: MINNIE_PROMPT },
  Nina: { voice: 'Zephyr', prompt: characterPrompt('Nina') },
  Bogy: { voice: 'Puck', prompt: characterPrompt('Bogy') },
  'Teacher Bee': { voice: 'Sadachbia', prompt: characterPrompt('Teacher Bee') },
  'Uncle Boon': { voice: 'Charon', prompt: characterPrompt('Uncle Boon') },
  // Characters of the animated scenes, in the voice of the scene's own clips.
  Bogie: { voice: 'Fenrir', prompt: characterPrompt('Bogie') },
  'Teacher B': { voice: 'Sadachbia', prompt: characterPrompt('Teacher B') },
  Torto: { voice: 'Algenib', prompt: characterPrompt('Torto') },
  Ploy: { voice: 'Aoede', prompt: characterPrompt('Ploy') },
  Tim: { voice: 'Umbriel', prompt: characterPrompt('Tim') },
  Grandma: { voice: 'Gacrux', prompt: characterPrompt('Grandma') },
  'Chef Kai': { voice: 'Alnilam', prompt: characterPrompt('Chef Kai') },
  // Mission-tab partners the app names, using the voice it speaks today.
  Mia: { voice: 'Leda', prompt: characterPrompt('Mia') },
  Emma: { voice: 'Sadachbia', prompt: characterPrompt('Emma') },
  Leo: { voice: 'Sadachbia', prompt: characterPrompt('Leo') },
  Sam: { voice: 'Sadachbia', prompt: characterPrompt('Sam') },
  Riley: { voice: 'Sadachbia', prompt: characterPrompt('Riley') },
  Jamie: { voice: 'Sadachbia', prompt: characterPrompt('Jamie') },
  Carlos: { voice: 'Sadachbia', prompt: characterPrompt('Carlos') },
  Alex: { voice: 'Sadachbia', prompt: characterPrompt('Alex') },
  // Later A2 and unnamed missions still use the session default voice.
  Npc: { voice: 'Sadachbia', prompt: DEFAULT_PROMPT },
};

/** A named character's conversation voice (Max, May, Mali, John, Minnie…). */
export function characterVoice(speaker: string | null | undefined): ConversationVoice | null {
  const name = speaker?.trim();
  const voice = name ? VOICES[name] : undefined;
  return name && voice ? { speaker: name, ...voice } : null;
}

/**
 * Speaker for each conversation that can play a banked clip.
 * Later A2 nodes stay on Npc until the app names their character, so a
 * cached clip matches the voice learners hear on a live miss.
 */
const SPEAKERS: Record<string, string> = {
  foundation_first_conversation: 'Max',
  foundation_survival_help: 'Npc',
  foundation_talk_about_family: 'Npc',
  foundation_three_things_about_me: 'Npc',
  foundation_ask_for_a_place: 'Npc',
  foundation_v7_u02n04: 'John',
  foundation_v7_u03n06: 'Max',
  foundation_v7_u04n06: 'Max',
  foundation_v7_u06n08: 'Mali',
  foundation_v7_u07n07: 'Max',
  foundation_v7_u08n10: 'John',
  foundation_v7_u09n09: 'Mali',
  foundation_v7_u10n07: 'Minnie',
  foundation_v7_u11n06: 'Max',
  foundation_v7_u12n08: 'Max',
  foundation_v7_u13n06: 'May',
  foundation_v7_u14n15: 'Mali',
  foundation_v7_u14tn21: 'Mali',
  a2_c01n09: 'Nina',
  a2_c02n12: 'Nina',
  a2_c03n11: 'May',
  a2_c04n10: 'Nina',
  a2_c05n10: 'Bogy',
  a2_c06n11: 'Teacher Bee',
  a2_c07n11: 'May',
  a2_c09n10: 'Npc',
  a2_c10n10: 'Npc',
  a2_c11n10: 'Npc',
  a2_c12n11: 'Npc',
  a2_c13n10: 'Npc',
  a2_c14n11: 'Npc',
  a2_c15n10: 'Npc',
  a2_c17n10: 'Npc',
  a2_c18n10: 'Npc',
  a2_c19n10: 'Npc',
  a2_c20n10: 'Npc',
  a2_c22n11: 'Npc',
  a2_c23n12: 'Npc',
  a2_c25n11: 'Npc',
  a2_c26n11: 'Npc',
  a2_c27n11: 'Npc',
  a2_c28n11: 'Npc',
  meet_new_friend_easy: 'Max',
  small_talk_easy: 'Emma',
  join_english_club_easy: 'Leo',
  coffee_order_easy: 'Sam',
  what_were_you_doing_easy: 'Sam',
  restaurant_order_easy: 'Mia',
  movie_tickets_easy: 'Riley',
  talk_about_trip_easy: 'Jamie',
  taxi_ride_easy: 'Carlos',
  catch_up_old_friend_easy: 'Alex',
};

/** Who speaks in the animated version (film-conversations.authoring.json). */
const FILM_SPEAKERS: Record<string, string> = {
  a2_c10n10: 'Max',
  a2_c13n10: 'Nina',
  a2_c23n12: 'Uncle Boon',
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

export function conversationSimulationIds(): string[] {
  return Object.keys(SPEAKERS);
}

export function conversationVoiceFor(
  simulationId: string,
): ConversationVoice | null {
  const film = FILM_SPEAKERS[simulationId];
  const speaker =
    film && conversationFilmForThisApp(simulationId) ? film : SPEAKERS[simulationId];
  const voice = speaker ? VOICES[speaker] : undefined;
  if (!speaker || !voice) return null;
  return { speaker, voice: voice.voice, prompt: voice.prompt };
}

/**
 * Interactive-scenario tutors. Minnie matches the conversation Autonoe clip
 * so shared lines reuse the same file; John/Nina use the lesson tutor prompt.
 */
export function teacherScenarioVoice(
  id: string | null | undefined,
): ConversationVoice | null {
  switch (id?.trim()) {
    case 'john':
    case 'teacher_john':
      return { speaker: 'John', voice: 'Iapetus', prompt: TEACHER_JOHN_PROMPT };
    case 'minnie':
    case 'teacher_minnie':
      return { speaker: 'Minnie', ...VOICES.Minnie! };
    case 'nina':
    case 'teacher_nina':
      return { speaker: 'Nina', voice: 'Zephyr', prompt: TEACHER_NINA_PROMPT };
    default:
      return null;
  }
}
