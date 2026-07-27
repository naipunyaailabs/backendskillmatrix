// Pure assembly of the candidate-facing validate-assessment payload. Kept
// separate so it is unit-testable without a DB. aiBot + interviewRoomToken tell
// the candidate whether to run the conversational interview phase and which
// /interview room to join.
function buildValidationData(session, scheduledTest, interview) {
  const aiBot = !!(scheduledTest && scheduledTest.interviewMode && scheduledTest.interviewMode.aiBot);
  return {
    candidateEmail: session.candidateEmail,
    jobTitle: session.jobTitle,
    testLink: session.testLink,
    status: session.status,
    currentPhase: session.currentPhase,
    questions: session.questions,
    voiceQuestions: session.voiceQuestions,
    sessionId: session.id,
    aiBot,
    interviewRoomToken: aiBot && interview ? interview.roomToken : null,
  };
}

module.exports = { buildValidationData };
