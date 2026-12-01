import assert from "node:assert/strict";
import test from "node:test";
import {
  detectDeviceProfile,
  detectPlatformHint,
  getInstallInstructions
} from "./device-capabilities.js";

test("detects phone, tablet, and desktop profiles from viewport and touch capability", () => {
  assert.equal(detectDeviceProfile(390, 844, true), "phone");
  assert.equal(detectDeviceProfile(820, 1180, true), "tablet");
  assert.equal(detectDeviceProfile(1440, 900, false), "desktop");
  assert.equal(detectDeviceProfile(1366, 900, true), "tablet");
});

test("identifies install guidance without depending on user-agent tracking", () => {
  assert.equal(detectPlatformHint({ userAgent: "iPhone" }), "ios");
  assert.equal(detectPlatformHint({ platform: "MacIntel", maxTouchPoints: 5 }), "ios");
  assert.equal(detectPlatformHint({ userAgentDataPlatform: "Android" }), "android");
  assert.equal(detectPlatformHint({ platform: "Win32" }), "other");

  assert.match(getInstallInstructions("phone", "ios"), /Safari.*Share.*Add to Home Screen/);
  assert.match(getInstallInstructions("phone", "android"), /Android.*Install app/);
  assert.match(getInstallInstructions("desktop", "other"), /browser’s install icon or menu/i);
});
