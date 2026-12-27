export const COMPACT_REPORT_SCHEMA = {
  type: 'object',
  properties: {
    feedbackEn: { type: 'string' }, feedbackTh: { type: 'string' },
    bestSentenceEn: { type: 'string' }, bestSentenceNoteTh: { type: 'string' },
    grammarTip: { type: 'string' }, grammarTipTh: { type: 'string' },
    pronunciationIssues: { type: 'array', items: {
      type: 'object', properties: { word: { type: 'string' }, scorePercent: { type: 'integer' } },
      required: ['word', 'scorePercent'],
    } },
    vocab: { type: 'array', items: {
      type: 'object', properties: { word: { type: 'string' }, meaningTh: { type: 'string' }, exampleEn: { type: 'string' } },
      required: ['word', 'meaningTh', 'exampleEn'],
    } },
    turnFeedback: { type: 'array', items: {
      type: 'object', properties: {
        userTurnIndex: { type: 'integer' },
        status: { type: 'string', enum: ['great', 'good', 'needs_improvement'] },
        suggestionEn: { type: 'string' }, suggestionReasonTh: { type: 'string' },
      },
      required: ['userTurnIndex', 'status', 'suggestionEn', 'suggestionReasonTh'],
    } },
  },
  required: ['feedbackEn','feedbackTh','bestSentenceEn','bestSentenceNoteTh','grammarTip','grammarTipTh','pronunciationIssues','vocab','turnFeedback'],
};

export const COMPACT_REPORT_PROMPT = `You are Teacher B, a friendly English teacher for Thai learners. Return only JSON.
Summarize the session in short English and Thai encouragement. Thai uses ครับ.
Quote one exact learner sentence as bestSentenceEn and briefly praise it in Thai.
Give one short relevant grammar tip in English and Thai. List up to 3 useful vocabulary items with Thai meanings and short examples.
Do not infer pronunciation from text. pronunciationIssues is empty unless explicit pronunciation evidence is provided.
For every learner turn give its zero-based index and status great, good, or needs_improvement.
Only for a clear error give a natural corrected sentence and a short Thai reason. Otherwise use empty strings.
If the learner never spoke, use empty strings and empty arrays for learner-specific fields. Never invent speech.`;

export const COMBINED_STATS_SCHEMA = {
  type: 'object',
  properties: {
    grammar_errors: { type: 'integer' }, sentence_count: { type: 'integer' },
    content_word_count: { type: 'integer' }, relevant_content_word_count: { type: 'integer' },
    specific_content_word_count: { type: 'integer' }, repetition_count: { type: 'integer' },
  },
  required: ['grammar_errors','sentence_count','content_word_count','relevant_content_word_count','specific_content_word_count','repetition_count'],
};

export const COMBINED_STATS_PROMPT = `Count grammar and vocabulary features in learner English transcripts. Return only JSON integer counts, never scores.
Count each distinct grammar mistake once, ignoring spelling and STT artifacts unless they change grammar meaning.
sentence_count counts complete or partial sentences attempted.
Count only content words (nouns, verbs, adjectives, adverbs) for content_word_count. Exclude function words including pronouns, articles, auxiliaries, prepositions and common function verbs.
relevant_content_word_count counts content words suited to the scenario and goals.
specific_content_word_count counts precise domain words rather than generic words.
repetition_count counts redundant repeats of the same content word across the session.`;
