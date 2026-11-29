import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import {
  getVoiceCalloutsEnabled,
  setVoiceCalloutsEnabledPref,
  getStopIntentEnabled,
  setStopIntentEnabledPref,
  getBackgroundTrackingMode,
  setBackgroundTrackingMode,
  hasCompletedPermissionsSetup,
  markPermissionsSetupCompleted,
} from '../src/features/garage/riderProfile.ts';

test('audio callout & stop intent preferences preserve defaults and legacy voice fallback', () => {
  resetTestEnvironment();
  assert.equal(getVoiceCalloutsEnabled(), true);
  assert.equal(getStopIntentEnabled(), true);

  // Legacy voice opt-out ('sasta_voice_feedback' = 'false') respected when v1 is absent
  localStorage.setItem('sasta_voice_feedback', 'false');
  assert.equal(getVoiceCalloutsEnabled(), false);

  setVoiceCalloutsEnabledPref(true);
  assert.equal(getVoiceCalloutsEnabled(), true);

  setStopIntentEnabledPref(false);
  assert.equal(getStopIntentEnabled(), false);
});

test('background tracking mode and permissions completion helpers persist safely', () => {
  resetTestEnvironment();
  assert.equal(getBackgroundTrackingMode(), 'keep_running');
  assert.equal(hasCompletedPermissionsSetup(), false);

  setBackgroundTrackingMode('stop_on_exit');
  assert.equal(getBackgroundTrackingMode(), 'stop_on_exit');

  // Invalid stored values fall back safely to keep_running
  localStorage.setItem('throttlelog_background_mode', 'unexpected_value');
  assert.equal(getBackgroundTrackingMode(), 'keep_running');

  markPermissionsSetupCompleted();
  assert.equal(hasCompletedPermissionsSetup(), true);
});
