// Combined AI-interview score formula (EXACT weights, do not change without
// updating the corresponding rule in KT_DOCUMENTATION.md section 7.3):
//   voiceComponent = audioAverage*0.10 + textAverage*0.80 + videoScore*0.10
//   combinedScore  = round(mcqScore*0.40 + voiceComponent*0.60)
// Extracted out of server.js's calculateAndStoreScores() so the pure math
// can be unit-tested without a live database.
function computeCombinedScore({ voiceQuestions = [], answers = [], videoScore = 0, mcqScore = 0 } = {}) {
  const totalQuestions = voiceQuestions.length;

  const audioScores = voiceQuestions.map((q) => {
    const answer = answers.find((a) => a.questionId === q.id);
    return answer?.audioAnalysis?.grading?.['Total Score'] || 0;
  });

  const textScores = voiceQuestions.map((q) => {
    const answer = answers.find((a) => a.questionId === q.id);
    return answer?.textEvaluation?.metrics?.total_average || 0;
  });

  const audioAverage = totalQuestions ? audioScores.reduce((a, b) => a + b, 0) / totalQuestions : 0;
  const textAverage = totalQuestions ? textScores.reduce((a, b) => a + b, 0) / totalQuestions : 0;

  const voiceComponent = (audioAverage * 0.1) + (textAverage * 0.8) + (videoScore * 0.1);
  const combinedScore = Math.round((mcqScore * 0.4) + (voiceComponent * 0.6));

  const num = (v) => (Number.isFinite(v) ? v : 0);

  return {
    audioAverage: num(audioAverage),
    textAverage: num(textAverage),
    videoScore: num(videoScore),
    combinedScore: num(combinedScore),
  };
}

module.exports = { computeCombinedScore };
