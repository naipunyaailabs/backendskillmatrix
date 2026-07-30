const axios = require('axios');
const { Interview, InterviewBotSession, InterviewTurn } = require('../models/sequelize');
const { SarvamStt } = require('./sarvamSttService');
const { SarvamTts } = require('./sarvamTtsService');
const { resolveContext } = require('./interviewContext');

// ---------------------------------------------------------------------------
// One live AI interview. Bridges the candidate's socket.io connection to the
// Sarvam voice services and the skillmatrix-apis adaptive engine.
//
// Phase machine:
//   connecting → speaking (greet) → thinking → speaking (question)
//              → listening → (speech-end) → thinking → ... → concluding → done
//
// Barge-in: Sarvam STT 'speech-start' while the bot is speaking aborts the TTS
// and flips to listening. 'speech-end' finalizes the candidate's turn.
// ---------------------------------------------------------------------------

const AI_BASE = () => process.env.AI_SERVICE_BASE_URL || 'http://localhost:3001';
const MAX_Q = () => Number(process.env.INTERVIEW_MAX_QUESTIONS) || 12;

class InterviewSession {
  constructor({ interview, socket }) {
    this.interview = interview;
    this.socket = socket;
    this.botSession = null;
    this.stt = null;
    this.tts = null;
    this.context = null;          // { jobDescription, resume }
    this.turnHistory = [];        // [{ question, answer, isFollowUp }]
    this.summarizerTurns = [];    // [{ question, transcript, isFollowUp, scores }]
    this.currentQuestion = null;  // { question, isFollowUp, shouldConclude }
    this.currentAnswer = '';
    this.turnIndex = 0;
    this.phase = 'idle';
    this.botSpeaking = false;
    this.advancing = false;
    this.ended = false;
  }

  async start() {
    this.botSession = await InterviewBotSession.create({
      interviewId: this.interview.id,
      status: 'in-progress',
      botMode: 'live-adaptive',
      socketSessionId: this.socket.id,
      joinedAt: new Date(),
      sessionState: { turnIndex: 0 },
    });

    this.interview.botSessionId = this.botSession.id;
    if (this.interview.status === 'scheduled') this.interview.status = 'active';
    await this.interview.save();

    this._emitState('connecting');
    this.context = await resolveContext(this.interview);
    await this._initStt();

    await this._greet();
    await this._askNextQuestion();
  }

  async _initStt() {
    this.stt = new SarvamStt();
    this.stt.on('partial', ({ text }) => {
      if (this.phase === 'listening' || this.botSpeaking) {
        this.socket.emit('interview:caption', { partial: true, text });
      }
    });
    this.stt.on('final', ({ text }) => {
      this.currentAnswer = (this.currentAnswer ? this.currentAnswer + ' ' : '') + text;
      this.socket.emit('interview:caption', { partial: false, text: this.currentAnswer });
    });
    this.stt.on('speech-start', () => this._onSpeechStart());
    this.stt.on('speech-end', () => this._onSpeechEnd());
    this.stt.on('error', (err) => console.error('[Interview][STT]', err?.message || err));
    this.stt.on('close', (info) => {
      // Log the close code/reason — a bare "closed mid-session" hid a hard
      // protocol rejection from Sarvam for a long time.
      if (!this.ended) console.warn(`[Interview][STT] closed mid-session (code=${info?.code ?? '?'} reason=${info?.reason || 'none'})`);
    });

    await this.stt.connect();
    if (this.botSession) { this.botSession.sttSessionId = this.socket.id; }
  }

  _onSpeechStart() {
    // Barge-in: candidate speaks while the bot is talking → stop the bot.
    if (this.botSpeaking && this.tts) {
      this.tts.abort();
      this.botSpeaking = false;
      this.socket.emit('interview:stop-playback');
      this._emitState('listening');
    }
  }

  async _onSpeechEnd() {
    // Advance only when we're actually collecting an answer (not mid-greeting).
    if (this.phase !== 'listening' || this.advancing || this.ended) return;
    await this._completeTurnAndAdvance();
  }

  async _greet() {
    const first = (this.interview.candidateName || '').split(' ')[0] || 'there';
    const greeting = `Hi ${first}, welcome, and thank you for joining. I'm your AI interviewer for the ${this.interview.jobTitle} position. I'll ask you a few questions — please just answer naturally out loud, and feel free to take your time. Let's get started.`;
    await this._say(greeting);
  }

  async _askNextQuestion() {
    if (this.ended) return;
    this._emitState('thinking');

    let next;
    try {
      next = await this._nextQuestionFromEngine();
    } catch (err) {
      console.error('[Interview] next-question failed:', err?.message || err);
      next = {
        question: 'Thank you — that concludes our interview today. The team will review your responses and follow up with next steps.',
        isFollowUp: false,
        shouldConclude: true,
      };
    }

    this.currentQuestion = next;
    this.currentAnswer = '';
    this.socket.emit('interview:question', { text: next.question, isFollowUp: !!next.isFollowUp });
    await this._say(next.question);

    if (next.shouldConclude) {
      await this._conclude();
    } else {
      this._emitState('listening');
    }
  }

  async _nextQuestionFromEngine() {
    const lastAnswer = this.turnHistory.length ? this.turnHistory[this.turnHistory.length - 1].answer : undefined;
    const resp = await axios.post(`${AI_BASE()}/interview/next-question`, {
      jobDescription: this.context.jobDescription,
      resume: this.context.resume,
      turnHistory: this.turnHistory,
      lastAnswer,
      maxQuestions: MAX_Q(),
    }, { timeout: 30000 });
    return resp.data; // { question, isFollowUp, shouldConclude, rationale }
  }

  async _completeTurnAndAdvance() {
    if (!this.currentQuestion || this.advancing) return;
    this.advancing = true;
    try {
      const answer = (this.currentAnswer || '').trim();

      const turn = await InterviewTurn.create({
        interviewBotSessionId: this.botSession.id,
        turnIndex: this.turnIndex,
        question: this.currentQuestion.question,
        isFollowUp: !!this.currentQuestion.isFollowUp,
        transcript: answer,
        processingStatus: answer ? 'completed' : 'skipped',
      });

      this.turnHistory.push({
        question: this.currentQuestion.question,
        answer,
        isFollowUp: !!this.currentQuestion.isFollowUp,
      });
      const summarizerTurn = {
        question: this.currentQuestion.question,
        transcript: answer,
        isFollowUp: !!this.currentQuestion.isFollowUp,
        scores: null,
      };
      this.summarizerTurns.push(summarizerTurn);
      this.turnIndex += 1;

      // Per-turn evaluation is best-effort and must not block the live loop.
      this._evaluateTurnAsync(turn, summarizerTurn, answer);

      this.botSession.sessionState = { turnIndex: this.turnIndex };
      await this.botSession.save();
    } catch (err) {
      console.error('[Interview] completeTurn failed:', err?.message || err);
    } finally {
      this.advancing = false;
    }

    await this._askNextQuestion();
  }

  async _evaluateTurnAsync(turn, summarizerTurn, answer) {
    if (!answer) return;
    try {
      const resp = await axios.post(`${AI_BASE()}/interview/evaluate-turn`, {
        question: turn.question,
        transcript: answer,
      }, { timeout: 30000 });
      const result = resp.data; // { scores, evaluated }
      turn.evaluation = result;
      turn.processingStatus = result?.evaluated ? 'completed' : 'skipped';
      await turn.save();
      if (result?.scores) summarizerTurn.scores = result.scores;
    } catch (err) {
      console.error('[Interview] evaluate-turn failed:', err?.message || err);
    }
  }

  // Speak `text` via Sarvam TTS, streaming audio frames to the client.
  _say(text) {
    return new Promise((resolve) => {
      this._emitState('speaking');
      this.botSpeaking = true;

      const tts = new SarvamTts();
      this.tts = tts;

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this.botSpeaking = false;
        clearTimeout(guard);
        this.socket.emit('interview:bot-audio-end');
        resolve();
      };

      tts.on('audio', (buf) => this.socket.emit('interview:bot-audio', buf));
      tts.on('done', finish);
      tts.on('aborted', finish);
      tts.on('error', (err) => { console.error('[Interview][TTS]', err?.message || err); finish(); });

      // Never hang the loop if a completion event is missed.
      const guard = setTimeout(finish, 25000);

      tts.connect()
        .then(() => tts.speak(text))
        .catch((err) => { console.error('[Interview][TTS connect]', err?.message || err); finish(); });
    });
  }

  async _conclude() {
    if (this.ended) return;
    this.ended = true;
    this._emitState('concluding');

    let summary = null;
    if (this.summarizerTurns.length) {
      try {
        const resp = await axios.post(`${AI_BASE()}/interview/summarize`, {
          jobDescription: this.context.jobDescription,
          resume: this.context.resume,
          turns: this.summarizerTurns,
        }, { timeout: 60000 });
        summary = resp.data; // { summary, rating, strengths, areasForImprovement, recommendation }
      } catch (err) {
        console.error('[Interview] summarize failed:', err?.message || err);
      }
    }

    const transcript = this.turnHistory
      .map((t, i) => `Q${i + 1}${t.isFollowUp ? ' (follow-up)' : ''}: ${t.question}\nA${i + 1}: ${t.answer || '(no answer)'}`)
      .join('\n\n');

    this.interview.fullTranscript = transcript;
    if (summary) {
      this.interview.feedbackSummary = summary.summary || null;
      if (typeof summary.rating === 'number') this.interview.rating = Math.round(summary.rating);
      const parts = [];
      if (Array.isArray(summary.strengths) && summary.strengths.length) parts.push(`Strengths: ${summary.strengths.join('; ')}.`);
      if (Array.isArray(summary.areasForImprovement) && summary.areasForImprovement.length) parts.push(`Areas: ${summary.areasForImprovement.join('; ')}.`);
      if (summary.recommendation) parts.push(`Recommendation: ${summary.recommendation}.`);
      if (parts.length) this.interview.feedback = parts.join(' ');
    }
    this.interview.status = 'completed';
    await this.interview.save();

    this.botSession.status = 'completed';
    this.botSession.endedAt = new Date();
    await this.botSession.save();

    this.socket.emit('interview:ended', { summaryReady: !!summary });
    this._cleanup();
  }

  // Candidate audio chunk (PCM16 mono 16 kHz Buffer) from the client. Always
  // forwarded so Sarvam VAD can catch barge-in even while the bot is speaking.
  onAudio(chunk) {
    if (this.ended || !this.stt) return;
    this.stt.sendAudio(chunk);
  }

  // Candidate ended the interview early, or the socket dropped.
  async stop(reason = 'ended-by-candidate') {
    if (this.ended) { this._cleanup(); return; }
    this.ended = true;
    try {
      if (this.botSession) {
        this.botSession.status = 'cancelled';
        this.botSession.errorDetail = String(reason);
        this.botSession.endedAt = new Date();
        await this.botSession.save();
      }
    } catch (_) {}
    this._cleanup();
  }

  async fail(reason) {
    if (this.ended) { this._cleanup(); return; }
    this.ended = true;
    try {
      if (this.botSession) {
        this.botSession.status = 'failed';
        this.botSession.errorDetail = String(reason || 'unknown');
        this.botSession.endedAt = new Date();
        await this.botSession.save();
      }
    } catch (_) {}
    this.socket.emit('interview:error', { message: 'The interview hit a problem. Please contact the recruiter to reschedule.' });
    this._cleanup();
  }

  _cleanup() {
    try { this.stt && this.stt.close(); } catch (_) {}
    try { this.tts && this.tts.close(); } catch (_) {}
  }

  _emitState(phase) {
    this.phase = phase;
    this.socket.emit('interview:state', { phase });
  }
}

module.exports = { InterviewSession };
