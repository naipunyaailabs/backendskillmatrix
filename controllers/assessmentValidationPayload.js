// Pure assembly of the candidate-facing validate-assessment payload. Kept
// separate so it is unit-testable without a DB. aiBot + interviewRoomToken tell
// the candidate whether to run the conversational interview phase and which
// /interview room to join.
//
// otpVerified gates the actual exam content: a link is a bearer token, so
// nothing before OTP verification proves the person who opened it is the
// scheduled candidate. Until verified, questions/voiceQuestions/
// interviewRoomToken are withheld — knowing a session exists is fine to
// reveal, being able to read or attempt its content is not.
function buildValidationData(session, scheduledTest, interview, otpVerified = false) {
  const aiBot = !!(scheduledTest && scheduledTest.interviewMode && scheduledTest.interviewMode.aiBot);
  return {
    candidateEmail: session.candidateEmail,
    jobTitle: session.jobTitle,
    testLink: session.testLink,
    status: session.status,
    currentPhase: session.currentPhase,
    questions: otpVerified ? session.questions : [],
    voiceQuestions: otpVerified ? session.voiceQuestions : [],
    sessionId: session.id,
    aiBot,
    interviewRoomToken: otpVerified && aiBot && interview ? interview.roomToken : null,
    otpVerified,
  };
}

module.exports = { buildValidationData };
