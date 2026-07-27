const { Interview } = require('../models/sequelize');
const { InterviewSession } = require('../services/interviewOrchestrator');

// ---------------------------------------------------------------------------
// Realtime transport for the in-app AI interview, mounted on the `/interview`
// namespace of the existing socket.io server (the default namespace is used
// elsewhere for apiResponseUpdated broadcasts, so we isolate interview traffic).
//
// Client → server:  interview:join {roomToken}, interview:audio <PCM16>,
//                   interview:barge-in, interview:leave
// Server → client:  interview:state {phase}, interview:question {text},
//                   interview:caption {partial,text}, interview:bot-audio <PCM>,
//                   interview:bot-audio-end, interview:stop-playback,
//                   interview:ended {summaryReady}, interview:error {message}
// ---------------------------------------------------------------------------
// Interview ids with a live session right now, so the same link can't run in two
// windows at once (single-use enforcement while in progress).
const activeInterviews = new Set();

function registerInterviewSocket(io) {
  const nsp = io.of('/interview');

  nsp.on('connection', (socket) => {
    let session = null;
    let joinedInterviewId = null;

    const release = () => {
      if (joinedInterviewId) { activeInterviews.delete(joinedInterviewId); joinedInterviewId = null; }
    };

    socket.on('interview:join', async (payload = {}) => {
      const { roomToken } = payload;
      try {
        if (session) return; // already joined on this socket

        const interview = roomToken ? await Interview.findOne({ where: { roomToken } }) : null;
        if (!interview) {
          return socket.emit('interview:error', { message: 'Invalid interview link.', code: 'INVALID_TOKEN' });
        }

        const now = new Date();
        if (interview.status === 'completed') {
          return socket.emit('interview:error', { message: 'This interview has already been completed.', code: 'ALREADY_COMPLETED' });
        }
        if (interview.status === 'cancelled') {
          return socket.emit('interview:error', { message: 'This interview was cancelled.', code: 'CANCELLED' });
        }
        if (interview.roomExpiresAt && now > interview.roomExpiresAt) {
          return socket.emit('interview:error', { message: 'This interview link has expired.', code: 'EXPIRED' });
        }
        if (interview.interviewDateTime && now < interview.interviewDateTime) {
          return socket.emit('interview:error', { message: 'This interview is not active yet.', code: 'NOT_YET_ACTIVE' });
        }
        if (activeInterviews.has(interview.id)) {
          return socket.emit('interview:error', { message: 'This interview is already in progress in another window.', code: 'ALREADY_ACTIVE' });
        }

        activeInterviews.add(interview.id);
        joinedInterviewId = interview.id;
        session = new InterviewSession({ interview, socket });
        await session.start();
      } catch (err) {
        console.error('[InterviewSocket] join failed:', err?.message || err);
        if (session) await session.fail(err?.message);
        else socket.emit('interview:error', { message: 'Could not start the interview. Please try again.' });
        release();
      }
    });

    socket.on('interview:audio', (chunk) => {
      if (!session || !chunk) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      session.onAudio(buf);
    });

    // Optional client-driven barge-in (VAD on the server handles the common case).
    socket.on('interview:barge-in', () => {
      if (session) session._onSpeechStart();
    });

    socket.on('interview:leave', async () => {
      if (session) { await session.stop('ended-by-candidate'); session = null; }
      release();
    });

    socket.on('disconnect', async () => {
      if (session) { await session.stop('disconnect'); session = null; }
      release();
    });
  });

  console.log('[InterviewSocket] registered on /interview namespace');
}

module.exports = { registerInterviewSocket };
