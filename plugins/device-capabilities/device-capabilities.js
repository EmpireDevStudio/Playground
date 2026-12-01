const PROFILE_LABELS = {
  phone: "Phone",
  tablet: "Tablet",
  desktop: "Desktop"
};

export function detectDeviceProfile(width, height, touch) {
  if (width < 700 || (touch && width < 1000 && height < 520)) return "phone";
  if (width < 1200 || (touch && width < 1440)) return "tablet";
  return "desktop";
}

export function detectPlatformHint({ platform = "", userAgent = "", userAgentDataPlatform = "", maxTouchPoints = 0 } = {}) {
  const platformText = `${userAgentDataPlatform} ${platform} ${userAgent}`;
  if (/iPhone|iPad|iPod/i.test(platformText) || (/Mac/i.test(platformText) && maxTouchPoints > 1)) {
    return "ios";
  }
  if (/Android/i.test(platformText)) return "android";
  return "other";
}

export function getInstallInstructions(profile, platform) {
  if (platform === "ios") return "On iPhone or iPad, open this page in Safari, tap Share, then choose Add to Home Screen.";
  if (platform === "android") return "On Android, open the browser menu and choose Install app or Add to Home screen.";
  if (profile === "desktop") return "On desktop, use the browser’s install icon or menu if it offers Install Patchwork.";
  return "Open the browser’s Share or menu control and look for Add to Home Screen or Install app.";
}

function isInstalledAsApp() {
  const standaloneDisplay = typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  return standaloneDisplay || navigator.standalone === true;
}

export async function mount(context) {
  const root = context.root;
  root.innerHTML = context.settingsMarkup;
  const elements = {
    profile: root.querySelector("#device-capabilities-profile"),
    appMode: root.querySelector("#device-capabilities-app-mode"),
    offline: root.querySelector("#device-capabilities-offline"),
    wakeSupport: root.querySelector("#device-capabilities-wake-support"),
    installInstructions: root.querySelector("#device-capabilities-install-instructions"),
    installButton: root.querySelector("#device-capabilities-install"),
    installStatus: root.querySelector("#device-capabilities-install-status"),
    wakeDescription: root.querySelector("#device-capabilities-wake-description"),
    wakeButton: root.querySelector("#device-capabilities-wake"),
    wakeStatus: root.querySelector("#device-capabilities-wake-status")
  };
  if (Object.values(elements).some((element) => !element)) {
    throw new Error("The Device Capabilities settings page is incomplete.");
  }

  let deferredInstallPrompt = null;
  let wakeLockRequested = false;
  let wakeLockSentinel = null;
  let disposed = false;
  const platform = detectPlatformHint({
    userAgentDataPlatform: navigator.userAgentData && navigator.userAgentData.platform,
    platform: navigator.platform,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints || 0
  });
  const hasWakeLock = Boolean(
    window.isSecureContext &&
    navigator.wakeLock &&
    typeof navigator.wakeLock.request === "function"
  );

  function isTouchFirst() {
    const coarsePointer = typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: coarse)").matches;
    return coarsePointer || (navigator.maxTouchPoints || 0) > 0;
  }

  function renderDeviceState() {
    const width = window.innerWidth || document.documentElement.clientWidth;
    const height = window.innerHeight || document.documentElement.clientHeight;
    const touch = isTouchFirst();
    const profile = detectDeviceProfile(width, height, touch);
    elements.profile.textContent = `${PROFILE_LABELS[profile]} profile · ${touch ? "touch-capable" : "pointer-first"} · ${width > height ? "landscape" : "portrait"}`;
    elements.appMode.textContent = isInstalledAsApp() ? "Installed web app" : "Open in a browser";
    elements.installInstructions.textContent = isInstalledAsApp()
      ? "Patchwork is already running in its installed app window."
      : deferredInstallPrompt
        ? "Your browser offers an install prompt. Patchwork will open it only when you choose Install."
        : getInstallInstructions(profile, platform);
    elements.installButton.hidden = isInstalledAsApp() || !deferredInstallPrompt;
    elements.installButton.disabled = isInstalledAsApp() || !deferredInstallPrompt;
    elements.wakeSupport.textContent = hasWakeLock
      ? "Available while this page is visible"
      : "Unavailable in this browser or page context";
    elements.wakeButton.disabled = !hasWakeLock;
    elements.wakeDescription.textContent = hasWakeLock
      ? "This temporary request prevents the display from dimming while Patchwork is visible. It is not saved and ends when the app is closed."
      : "This browser does not expose Screen Wake Lock here. Patchwork will not use background workarounds.";
  }

  function setWakeButtonState() {
    elements.wakeButton.setAttribute("aria-pressed", String(wakeLockRequested));
    elements.wakeButton.textContent = wakeLockRequested ? "Stop keeping the screen awake" : "Keep screen awake";
  }

  function handleWakeLockRelease() {
    wakeLockSentinel = null;
    if (disposed || !wakeLockRequested) return;
    if (document.visibilityState !== "visible") {
      elements.wakeStatus.textContent = "Paused while Patchwork is hidden. Return to the app to resume.";
      return;
    }
    wakeLockRequested = false;
    setWakeButtonState();
    elements.wakeStatus.textContent = "The browser or operating system released the wake lock. Tap to try again.";
  }

  async function acquireWakeLock() {
    if (!wakeLockRequested || !hasWakeLock || document.visibilityState !== "visible" || wakeLockSentinel) return;
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      if (disposed || !wakeLockRequested) {
        await sentinel.release();
        return;
      }
      wakeLockSentinel = sentinel;
      sentinel.addEventListener("release", handleWakeLockRelease, { once: true });
      elements.wakeStatus.textContent = "Screen awake while Patchwork is visible.";
    } catch (error) {
      if (disposed || !wakeLockRequested) return;
      wakeLockRequested = false;
      setWakeButtonState();
      const message = error instanceof Error ? error.message : "The browser refused the screen-wake request.";
      elements.wakeStatus.textContent = `Screen Wake Lock could not be enabled: ${message}`;
      elements.wakeStatus.dataset.state = "error";
      context.report(`Screen Wake Lock could not be enabled: ${message}`, true);
    }
  }

  async function releaseWakeLock() {
    wakeLockRequested = false;
    setWakeButtonState();
    const sentinel = wakeLockSentinel;
    wakeLockSentinel = null;
    elements.wakeStatus.textContent = "Screen can dim normally.";
    elements.wakeStatus.dataset.state = "";
    if (!sentinel) return;
    try {
      await sentinel.release();
    } catch (error) {
      const message = error instanceof Error ? error.message : "The wake lock could not be released.";
      elements.wakeStatus.textContent = `Wake Lock release failed: ${message}`;
      elements.wakeStatus.dataset.state = "error";
      context.report(`Wake Lock release failed: ${message}`, true);
    }
  }

  async function handleVisibilityChange() {
    if (document.visibilityState === "visible") {
      if (wakeLockRequested) await acquireWakeLock();
      return;
    }
    const sentinel = wakeLockSentinel;
    wakeLockSentinel = null;
    if (sentinel) {
      try {
        await sentinel.release();
      } catch (error) {
        const message = error instanceof Error ? error.message : "The wake lock could not be paused.";
        elements.wakeStatus.textContent = `Wake Lock could not be paused: ${message}`;
        elements.wakeStatus.dataset.state = "error";
        context.report(`Wake Lock could not be paused: ${message}`, true);
      }
    }
    if (wakeLockRequested) elements.wakeStatus.textContent = "Paused while Patchwork is hidden. Return to the app to resume.";
  }

  function handleBeforeInstallPrompt(event) {
    event.preventDefault();
    deferredInstallPrompt = event;
    renderDeviceState();
  }

  function handleAppInstalled() {
    deferredInstallPrompt = null;
    elements.installStatus.textContent = "Patchwork was installed. Open it from your device’s app launcher.";
    renderDeviceState();
  }

  async function updateOfflineStatus() {
    if (!("serviceWorker" in navigator)) {
      elements.offline.textContent = "Unavailable; this browser does not support offline app caching.";
      return;
    }
    if (!window.isSecureContext) {
      elements.offline.textContent = "Unavailable on this connection; open Patchwork on HTTPS.";
      return;
    }
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (disposed) return;
      elements.offline.textContent = registration && registration.active
        ? "App shell cached; reopen once online to refresh it."
        : registration
          ? "Offline setup is starting; keep this page open until the service worker activates."
          : "Offline setup starts on HTTPS or localhost; the first visit needs a connection.";
    } catch (error) {
      const message = error instanceof Error ? error.message : "The service worker status could not be read.";
      elements.offline.textContent = `Could not check offline setup: ${message}`;
      context.report(`Offline app status could not be checked: ${message}`, true);
    }
  }

  async function handleInstallClick() {
    const prompt = deferredInstallPrompt;
    if (!prompt) {
      renderDeviceState();
      return;
    }
    deferredInstallPrompt = null;
    renderDeviceState();
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      elements.installStatus.textContent = choice && choice.outcome === "accepted"
        ? "Install accepted. Follow any final confirmation shown by your browser."
        : "Install dismissed. You can use the browser menu to install Patchwork later.";
    } catch (error) {
      const message = error instanceof Error ? error.message : "The browser could not open its install prompt.";
      elements.installStatus.textContent = `Install prompt failed: ${message}`;
      elements.installStatus.dataset.state = "error";
      context.report(`Patchwork install prompt failed: ${message}`, true);
    }
  }

  async function handleWakeClick() {
    if (wakeLockRequested) {
      await releaseWakeLock();
      return;
    }
    wakeLockRequested = true;
    elements.wakeStatus.dataset.state = "";
    setWakeButtonState();
    await acquireWakeLock();
  }

  function handleResize() {
    renderDeviceState();
  }

  function handleServiceWorkerChange() {
    updateOfflineStatus();
  }

  elements.installButton.addEventListener("click", handleInstallClick);
  elements.wakeButton.addEventListener("click", handleWakeClick);
  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);
  window.addEventListener("resize", handleResize, { passive: true });
  window.addEventListener("orientationchange", handleResize, { passive: true });
  document.addEventListener("visibilitychange", handleVisibilityChange);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", handleServiceWorkerChange);
  }

  renderDeviceState();
  updateOfflineStatus();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      wakeLockRequested = false;
      const sentinel = wakeLockSentinel;
      wakeLockSentinel = null;
      if (sentinel) {
        sentinel.release().catch((error) => {
          const message = error instanceof Error ? error.message : "The wake lock could not be released.";
          context.report(`Wake Lock release failed: ${message}`, true);
        });
      }
      elements.installButton.removeEventListener("click", handleInstallClick);
      elements.wakeButton.removeEventListener("click", handleWakeClick);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("orientationchange", handleResize);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", handleServiceWorkerChange);
      }
    }
  };
}
