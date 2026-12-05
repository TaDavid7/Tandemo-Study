// Works out an uploaded file's audio type from its first bytes, so the declared type
// (which the browser takes from the file name) can't smuggle in something else.

const startsWith = (buf, text, at = 0) =>
  buf.length >= at + text.length && buf.toString("latin1", at, at + text.length) === text;

/** "audio/mpeg", "audio/ogg", "audio/mp4" or "audio/wav", or null if it's none of them. */
function sniffAudioType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (startsWith(buf, "ID3")) return "audio/mpeg";
  // An MP3 without an ID3 tag starts with a frame sync: 11 set bits.
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return "audio/mpeg";
  if (startsWith(buf, "OggS")) return "audio/ogg";
  if (startsWith(buf, "ftyp", 4)) return "audio/mp4";
  if (startsWith(buf, "RIFF") && startsWith(buf, "WAVE", 8)) return "audio/wav";
  return null;
}

/** The file extension for an audio type sniffAudioType returns. */
const AUDIO_EXTENSIONS = { "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav" };

module.exports = { sniffAudioType, AUDIO_EXTENSIONS };
