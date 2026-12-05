const mongoose = require('mongoose');

// Google Text-to-Speech calls per user per day (lib/tts.js). The same shape as
// UsageLog, which counts PDF imports, but its own collection so the two limits
// don't share a counter. Cache hits aren't counted.
const ttsUsageLogSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: Date, required: true }, // local midnight, see lib/usage.js
  count: { type: Number, default: 1 },
});

ttsUsageLogSchema.index({ userId: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('TtsUsageLog', ttsUsageLogSchema);
