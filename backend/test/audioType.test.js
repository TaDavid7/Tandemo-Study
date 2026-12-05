const test = require("node:test");
const assert = require("node:assert/strict");
const { sniffAudioType } = require("../lib/audioType");

const pad = (head) => Buffer.concat([Buffer.from(head), Buffer.alloc(16)]);

test("recognises the four allowed audio types", () => {
  assert.equal(sniffAudioType(pad("ID3\x04")), "audio/mpeg");
  assert.equal(sniffAudioType(pad([0xff, 0xfb, 0x90, 0x64])), "audio/mpeg");
  assert.equal(sniffAudioType(pad("OggS")), "audio/ogg");
  assert.equal(sniffAudioType(pad("\0\0\0\x20ftypM4A ")), "audio/mp4");
  assert.equal(sniffAudioType(pad("RIFF\x24\0\0\0WAVEfmt ")), "audio/wav");
});

test("refuses anything else", () => {
  assert.equal(sniffAudioType(pad("%PDF-1.7")), null);
  assert.equal(sniffAudioType(pad("<html>")), null);
  assert.equal(sniffAudioType(pad("RIFF\0\0\0\0AVI LIST")), null);
  assert.equal(sniffAudioType(Buffer.from("ID3")), null); // too short
  assert.equal(sniffAudioType("ID3 not a buffer"), null);
});
