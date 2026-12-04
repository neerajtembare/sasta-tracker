import test from 'node:test';
import assert from 'node:assert/strict';

import { isValidVoiceBlastPayload } from '../src/platform/voiceBlast.ts';

test('isValidVoiceBlastPayload accepts quoted and unquoted audio codec MIME headers while blocking unsafe inputs', () => {
  const validB64 = 'SGVsbG8=';

  assert.equal(isValidVoiceBlastPayload(validB64, 'audio/webm'), true);
  assert.equal(isValidVoiceBlastPayload(validB64, 'audio/webm;codecs=opus'), true);
  assert.equal(isValidVoiceBlastPayload(validB64, 'audio/ogg; codecs="opus"'), true);
  assert.equal(isValidVoiceBlastPayload(validB64, 'audio/mp4; codecs="mp4a.40.2"'), true);

  assert.equal(isValidVoiceBlastPayload(validB64, 'text/html'), false);
  assert.equal(isValidVoiceBlastPayload(validB64, 'audio/webm; bad=1'), false);
  assert.equal(isValidVoiceBlastPayload('not$valid*base64!', 'audio/webm'), false);
  assert.equal(isValidVoiceBlastPayload('', 'audio/webm'), false);
});
