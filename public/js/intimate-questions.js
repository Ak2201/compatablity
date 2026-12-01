// Intimate bank for couples: DRAFT for psychologist and sexual-health review. Not final.
//
// Adults only (18+). Each person answers privately. Answers are shared only when both people choose
// to share, the same as every other couple answer. "Prefer not to say" skips an item and it is never
// shown to the other person.
//
// Scoring is in psychology.js (rule 'intimate'). These items do not change the overall couple score.
// They are reported in their own areas, so a clear mismatch becomes a conversation, not a verdict.
//
// Response scale for activity items:
//   love   Love it
//   like   Like it
//   maybe  Open to trying
//   no     Not for me
//   limit  Hard limit (I will not do this)
//   skip   Prefer not to say (the item is not scored)

export const INTIMATE_NOTE =
  'Adults only (18+). Answer what you are comfortable with. Prefer not to say skips any item, and it is never shown to your partner.';

export const INTIMATE_RESPONSE = [
  { value: 'love', label: 'Love it' },
  { value: 'like', label: 'Like it' },
  { value: 'maybe', label: 'Open to trying' },
  { value: 'no', label: 'Not for me' },
  { value: 'limit', label: 'Hard limit' },
  { value: 'skip', label: 'Prefer not to say' },
];

export const INTIMATE_DIMENSIONS = {
  in_desire: {
    title: 'Intimate: desire',
    area: 'Intimate: desire',
    rule: 'intimate',
    blurb: `How you want closeness to feel, and how you start it. ${INTIMATE_NOTE}`,
  },
  in_touch: {
    title: 'Intimate: touch and kissing',
    area: 'Intimate: touch',
    rule: 'intimate',
    blurb: `What feels good to you, from slow touch to kissing and teasing. ${INTIMATE_NOTE}`,
  },
  in_oral: {
    title: 'Intimate: oral sex',
    area: 'Intimate: oral',
    rule: 'intimate',
    blurb: `Oral sex, from giving and receiving to pace and what you like. ${INTIMATE_NOTE}`,
  },
  in_sex: {
    title: 'Intimate: sex and positions',
    area: 'Intimate: sex',
    rule: 'intimate',
    blurb: `Sex itself: positions, pace, length and the things you enjoy. ${INTIMATE_NOTE}`,
  },
  in_kink: {
    title: 'Intimate: adventure and fantasy',
    area: 'Intimate: adventure',
    rule: 'intimate',
    blurb: `Things you might like to explore together. Only as far as you both agree. ${INTIMATE_NOTE}`,
  },
  in_safety: {
    title: 'Intimate: boundaries and care',
    area: 'Intimate: boundaries',
    rule: 'intimate',
    blurb: `How you keep things safe, how you check in, and how you look after each other. ${INTIMATE_NOTE}`,
  },
};

const withSkip = (options) => [...options, { value: 'skip', label: 'Prefer not to say' }];

const resp = (id, dimension, text) => ({
  id, dimension, type: 'choice', text, options: INTIMATE_RESPONSE, source: 'draft',
});
const pick = (id, dimension, text, options) => ({
  id, dimension, type: 'choice', text, options: withSkip(options), source: 'draft',
});
const likertIntimate = (id, dimension, text) => ({
  id, dimension, type: 'likert', text, source: 'draft',
});

export const INTIMATE_QUESTIONS = [
  // ---- Desire (6) ----
  pick('in.desire.spontaneous', 'in_desire', 'Which do you enjoy more?', [
    { value: 'spontaneous', label: 'Spontaneous, in the moment' },
    { value: 'planned', label: 'Planned, so we can look forward to it' },
    { value: 'mix', label: 'A mix of both' },
    { value: 'depends', label: 'It depends on the day' },
  ]),
  pick('in.desire.ask', 'in_desire', 'When you want sex, how do you usually let your partner know?', [
    { value: 'words', label: 'Directly, with words' },
    { value: 'touch', label: 'With touch and body language' },
    { value: 'hints', label: 'With subtle hints' },
    { value: 'wait', label: 'I wait to be asked' },
  ]),
  pick('in.desire.decline', 'in_desire', 'If you do not want sex and your partner does, what helps you most?', [
    { value: 'kind', label: 'A kind no, and something else together' },
    { value: 'plain', label: 'A plain no, and no more discussion' },
    { value: 'sometimes', label: 'Going along with it sometimes, to keep the peace' },
    { value: 'talk', label: 'Talking about what is behind it' },
  ]),
  pick('in.desire.mood', 'in_desire', 'What gets you in the mood most?', [
    { value: 'slow', label: 'Slow kissing and touch' },
    { value: 'flirt', label: 'Flirting and talking' },
    { value: 'wanted', label: 'Feeling wanted and admired' },
    { value: 'relax', label: 'Time to relax, a shower or a massage' },
  ]),
  pick('in.desire.light', 'in_desire', 'How much light do you like during intimacy?', [
    { value: 'on', label: 'Lights on' },
    { value: 'dim', label: 'Dim light' },
    { value: 'dark', label: 'Dark' },
    { value: 'mood', label: 'It depends on my mood' },
  ]),
  likertIntimate('in.desire.initiate_fine', 'in_desire', 'I am comfortable starting intimacy even when I am not sure of the reaction.'),

  // ---- Touch and kissing (14) ----
  resp('in.touch.kiss_long', 'in_touch', 'Long, slow kissing'),
  resp('in.touch.kiss_neck', 'in_touch', 'Kissing or gently biting the neck'),
  resp('in.touch.massage_receive', 'in_touch', 'Being massaged, slowly and sensually'),
  resp('in.touch.massage_give', 'in_touch', 'Massaging my partner, slowly and sensually'),
  resp('in.touch.tease', 'in_touch', 'Being teased and kept waiting before anything more happens'),
  resp('in.touch.nails', 'in_touch', 'Light scratching with fingernails'),
  resp('in.touch.hair', 'in_touch', 'Gentle pulling of the hair'),
  resp('in.touch.bite', 'in_touch', 'Light biting on the body'),
  resp('in.touch.hands_give', 'in_touch', 'Touching my partner\'s genitals with my hands'),
  resp('in.touch.hands_receive', 'in_touch', 'Having my genitals touched by my partner\'s hands'),
  resp('in.touch.undress', 'in_touch', 'Undressing each other slowly'),
  resp('in.touch.dirty_talk', 'in_touch', 'Saying what I want, out loud, during sex'),
  resp('in.touch.eye_contact', 'in_touch', 'Keeping eye contact during sex'),
  resp('in.touch.body_praise', 'in_touch', 'Hearing my partner tell me what they love about my body'),

  // ---- Oral sex (13) ----
  resp('in.oral.give', 'in_oral', 'Giving oral sex'),
  resp('in.oral.receive', 'in_oral', 'Receiving oral sex'),
  resp('in.oral.mutual', 'in_oral', 'Oral sex for both of us at the same time'),
  resp('in.oral.deep', 'in_oral', 'Deep throat, meaning taking a partner fully into my mouth'),
  resp('in.oral.gag', 'in_oral', 'A rougher throat, with a gag reflex, if we both agree'),
  resp('in.oral.finish_mouth', 'in_oral', 'Finishing in my partner\'s mouth'),
  resp('in.oral.swallow', 'in_oral', 'Swallowing, when a partner finishes in my mouth'),
  resp('in.oral.sit', 'in_oral', 'Sitting on my partner\'s face'),
  resp('in.oral.slow', 'in_oral', 'Oral sex at a slow pace, with breaks'),
  resp('in.oral.fast', 'in_oral', 'Oral sex at an intense, fast pace'),
  resp('in.oral.toy', 'in_oral', 'A vibrator or toy used during oral sex'),
  resp('in.oral.rim_give', 'in_oral', 'Oral play on my partner\'s anus, giving'),
  resp('in.oral.rim_receive', 'in_oral', 'Oral play on my anus, receiving'),

  // ---- Sex and positions (14) ----
  resp('in.sex.vaginal', 'in_sex', 'Vaginal intercourse'),
  resp('in.sex.anal_receive', 'in_sex', 'Anal sex, as the partner being penetrated'),
  resp('in.sex.anal_give', 'in_sex', 'Anal sex, as the partner penetrating'),
  resp('in.sex.anal_finger', 'in_sex', 'A finger or toy in the anus during sex'),
  resp('in.sex.face_to_face', 'in_sex', 'Face to face, lying down'),
  resp('in.sex.behind', 'in_sex', 'From behind'),
  resp('in.sex.riding', 'in_sex', 'On top, riding'),
  resp('in.sex.standing', 'in_sex', 'Standing up'),
  resp('in.sex.strapon', 'in_sex', 'Using a strap-on on my partner'),
  resp('in.sex.toys_joint', 'in_sex', 'Using sex toys together'),
  resp('in.sex.long', 'in_sex', 'Long sessions, lasting an hour or more'),
  resp('in.sex.quick', 'in_sex', 'Quick sex when we only have a few minutes'),
  resp('in.sex.multi', 'in_sex', 'Going for more than one orgasm, one after another'),
  resp('in.sex.after_touch', 'in_sex', 'Stopping straight after orgasm, with no more touch'),

  // ---- Adventure and fantasy (15) ----
  resp('in.kink.roleplay', 'in_kink', 'Roleplay, or taking on a character'),
  resp('in.kink.lead', 'in_kink', 'One partner taking the lead and the other following'),
  resp('in.kink.command', 'in_kink', 'Being given instructions during sex'),
  resp('in.kink.give_command', 'in_kink', 'Giving instructions during sex'),
  resp('in.kink.spank', 'in_kink', 'Spanking'),
  resp('in.kink.ties', 'in_kink', 'Light restraints, such as soft ties'),
  resp('in.kink.blindfold', 'in_kink', 'A blindfold, to heighten the other senses'),
  resp('in.kink.watched', 'in_kink', 'Being watched by my partner'),
  resp('in.kink.watch', 'in_kink', 'Watching my partner, with their agreement'),
  resp('in.kink.photos', 'in_kink', 'Taking private photos or videos of us, kept only by us'),
  resp('in.kink.messages', 'in_kink', 'Sending each other explicit messages'),
  resp('in.kink.third', 'in_kink', 'Including a third person'),
  resp('in.kink.open', 'in_kink', 'Opening the relationship to other partners, if we both agree'),
  resp('in.kink.costume', 'in_kink', 'Costumes or dressing up'),
  resp('in.kink.sting', 'in_kink', 'A little pain or sting, as part of sex'),

  // ---- Boundaries and care (9) ----
  pick('in.safety.safeword', 'in_safety', 'Do you want a safe word or signal, agreed in advance?', [
    { value: 'always', label: 'Yes, always' },
    { value: 'new', label: 'Yes, for anything new' },
    { value: 'sometimes', label: 'Sometimes' },
    { value: 'notneeded', label: 'Not needed' },
  ]),
  pick('in.safety.check_in', 'in_safety', 'How often would you like to check in during sex?', [
    { value: 'often', label: 'Often, out loud' },
    { value: 'few', label: 'A few times' },
    { value: 'unsure', label: 'Only when I am unsure' },
    { value: 'rare', label: 'Rarely' },
  ]),
  pick('in.safety.alcohol', 'in_safety', 'How do you feel about drinking before sex?', [
    { value: 'none', label: 'No drinks beforehand' },
    { value: 'one', label: 'One drink is fine' },
    { value: 'agree', label: 'Fine, if we both agree' },
    { value: 'unthought', label: 'I do not think about it much' },
  ]),
  likertIntimate('in.safety.stop', 'in_safety', 'If either of us wants to stop, the other stops straight away, without argument.'),
  likertIntimate('in.safety.hurt', 'in_safety', 'If something hurts, I say so straight away.'),
  likertIntimate('in.safety.pressure', 'in_safety', 'Pressure to try something I have said no to would be a red flag for me.'),
  likertIntimate('in.safety.rough_say', 'in_safety', 'I can tell my partner how firm or gentle I like things.'),
  likertIntimate('in.safety.body', 'in_safety', 'I feel relaxed about my body during sex.'),
  likertIntimate('in.safety.orgasm_talk', 'in_safety', 'I can talk about orgasm with my partner, including when I do not have one.'),
];
