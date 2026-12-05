const mongoose = require('mongoose');

const flashcardSchema = new mongoose.Schema({
    question: { type: String, required: true },
    answer: { type: String, required: true },
    folder: { type: mongoose.Schema.Types.ObjectId, ref: 'Folder', required: true },
    user: {type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true},
    ease: { type: Number, default: 2.5 },
    interval: { type: Number, default: 0 }, // in days
    reps: { type: Number, default: 0 },
    lapses: { type: Number, default: 0 },
    due: { type: Date, default: () => new Date() },
    lastReviewedAt: { type: Date},
    firstReviewedAt: { type: Date }, // day the card left the "new" pile (daily new-card limit)
    // Clips for lines of the question, one per line (see lib/cardLines.js). `text` is the
    // line exactly as it appears in the question, trimmed.
    audio: [{
        _id: false,
        text: { type: String, required: true },
        media: { type: mongoose.Schema.Types.ObjectId, ref: 'Media', required: true },
    }],
});

flashcardSchema.index({ user: 1, due: 1 });
flashcardSchema.index({ user: 1, reps: 1 });
flashcardSchema.index({ user: 1, firstReviewedAt: 1 });
flashcardSchema.index({ user: 1, folder: 1, due: 1 });
flashcardSchema.index({ 'audio.media': 1 }); // is a clip still used? (lib/media.js)
module.exports = mongoose.model('Flashcard', flashcardSchema);

