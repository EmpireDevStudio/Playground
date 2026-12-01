const STORAGE_KEY = "patchwork.adaptive-layout.v1";
const PROFILE_CLASSES = [
  "adaptive-phone-layout",
  "adaptive-tablet-layout",
  "adaptive-desktop-layout"
];
const ACCESSIBILITY_CLASSES = [
  "adaptive-large-controls",
  "adaptive-high-contrast",
  "adaptive-strong-focus",
  "adaptive-reduced-motion"
];

function defaultPreferences() {
  return {
    largeText: false,
    largeControls: null,
    highContrast: null,
    strongFocus: true,
    reducedMotion: false
  };
}

function readPreferences(report) {
  let stored;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultPreferences();
    stored = JSON.parse(raw);
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
      throw new Error("Saved accessibility preferences must be an object.");
    }
    const readBoolean = (key, fallback) => {
      if (stored[key] === undefined) return fallback;
      if (typeof stored[key] !== "boolean") {
        throw new Error(`Saved preference "${key}" must be true or false.`);
      }
      return stored[key];
    };
    let largeControls = null;
    if (stored.largeControls !== undefined && stored.largeControls !== null) {
      if (typeof stored.largeControls !== "boolean") {
        throw new Error('Saved preference "largeControls" must be true or false.');
      }
      largeControls = stored.largeControls;
    }
    let highContrast = null;
    if (stored.highContrast !== undefined && stored.highContrast !== null) {
      if (typeof stored.highContrast !== "boolean") {
        throw new Error('Saved preference "highContrast" must be true or false.');
      }
      highContrast = stored.highContrast;
    }
    return {
      largeText: readBoolean("largeText", false),
      largeControls,
      highContrast,
      strongFocus: readBoolean("strongFocus", true),
      reducedMotion: readBoolean("reducedMotion", false)
    };
  } catch (error) {
    report(`Couldn't load layout preferences: ${error.message}`, true);
    return defaultPreferences();
  }
}

function isTouchFirst() {
  return window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
}

function detectProfile() {
  const width = window.innerWidth || document.documentElement.clientWidth;
  const height = window.innerHeight;
  const touch = isTouchFirst();
  if (width < 700 || (touch && width < 1000 && height < 520)) return "phone";
  if (width < 1200 || (touch && width < 1440)) return "tablet";
  return "desktop";
}

export async function mount(context) {
  const root = document.createElement("section");
  root.className = "adaptive-layout-plugin";
  root.innerHTML = context.settingsMarkup;
  context.root.append(root);

  const status = root.querySelector("#adaptive-layout-status");
  const controls = {
    largeText: root.querySelector("#adaptive-large-text"),
    largeControls: root.querySelector("#adaptive-large-controls"),
    highContrast: root.querySelector("#adaptive-high-contrast"),
    strongFocus: root.querySelector("#adaptive-strong-focus"),
    reducedMotion: root.querySelector("#adaptive-reduced-motion")
  };
  if (!status || Object.values(controls).some((control) => !control)) {
    throw new Error("The Device-adaptive layout settings are incomplete.");
  }

  const preferences = readPreferences(context.report);
  let resizeFrame = 0;
  let lastStatus = "";

  function applyPreferences() {
    const profile = detectProfile();
    const touch = isTouchFirst();
    const orientation = window.innerWidth > window.innerHeight ? "landscape" : "portrait";
    const labels = { phone: "Phone", tablet: "Tablet", desktop: "Desktop" };
    const body = document.body;
    const html = document.documentElement;
    body.classList.remove(...PROFILE_CLASSES);
    body.classList.add(`adaptive-${profile}-layout`);
    body.dataset.deviceProfile = profile;
    html.classList.toggle("adaptive-large-text", preferences.largeText);
    body.classList.toggle(
      "adaptive-large-controls",
      preferences.largeControls === null ? touch : preferences.largeControls
    );
    body.classList.toggle(
      "adaptive-high-contrast",
      preferences.highContrast === null ? contrastPreference.matches : preferences.highContrast
    );
    body.classList.toggle("adaptive-strong-focus", preferences.strongFocus);
    body.classList.toggle("adaptive-reduced-motion", preferences.reducedMotion);

    controls.largeText.checked = preferences.largeText;
    controls.largeControls.checked = preferences.largeControls === null ? touch : preferences.largeControls;
    controls.highContrast.checked = preferences.highContrast === null
      ? contrastPreference.matches
      : preferences.highContrast;
    controls.strongFocus.checked = preferences.strongFocus;
    controls.reducedMotion.checked = preferences.reducedMotion;

    const nextStatus = `${labels[profile]} layout · ${orientation} · ${touch ? "touch-first" : "pointer-first"}`;
    if (nextStatus !== lastStatus) {
      status.textContent = nextStatus;
      lastStatus = nextStatus;
    }
  }

  function savePreferences() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch (error) {
      context.report(`Couldn't save layout preferences: ${error.message}`, true);
    }
  }

  const preferenceKeys = Object.keys(controls);
  const handlePreferenceChange = (event) => {
    const key = preferenceKeys.find((name) => controls[name] === event.currentTarget);
    if (!key) return;
    preferences[key] = event.currentTarget.checked;
    applyPreferences();
    savePreferences();
  };
  Object.values(controls).forEach((control) => {
    control.addEventListener("change", handlePreferenceChange);
  });

  const scheduleProfileUpdate = () => {
    if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
    resizeFrame = window.requestAnimationFrame(() => {
      resizeFrame = 0;
      applyPreferences();
    });
  };
  const coarsePointer = window.matchMedia("(pointer: coarse)");
  const contrastPreference = window.matchMedia("(prefers-contrast: more)");
  window.addEventListener("resize", scheduleProfileUpdate, { passive: true });
  window.addEventListener("orientationchange", scheduleProfileUpdate, { passive: true });
  if (typeof coarsePointer.addEventListener === "function") {
    coarsePointer.addEventListener("change", scheduleProfileUpdate);
  } else {
    coarsePointer.addListener(scheduleProfileUpdate);
  }
  if (typeof contrastPreference.addEventListener === "function") {
    contrastPreference.addEventListener("change", scheduleProfileUpdate);
  } else {
    contrastPreference.addListener(scheduleProfileUpdate);
  }

  applyPreferences();

  return {
    dispose() {
      window.removeEventListener("resize", scheduleProfileUpdate);
      window.removeEventListener("orientationchange", scheduleProfileUpdate);
      if (typeof coarsePointer.removeEventListener === "function") {
        coarsePointer.removeEventListener("change", scheduleProfileUpdate);
      } else {
        coarsePointer.removeListener(scheduleProfileUpdate);
      }
      if (typeof contrastPreference.removeEventListener === "function") {
        contrastPreference.removeEventListener("change", scheduleProfileUpdate);
      } else {
        contrastPreference.removeListener(scheduleProfileUpdate);
      }
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
      Object.values(controls).forEach((control) => {
        control.removeEventListener("change", handlePreferenceChange);
      });
      document.body.classList.remove(...PROFILE_CLASSES, ...ACCESSIBILITY_CLASSES);
      delete document.body.dataset.deviceProfile;
      document.documentElement.classList.remove("adaptive-large-text");
    }
  };
}
