import { classifyProviderError, projectStatusLabel, retryAtForError } from "./status-matrix.js";

const SERVICE_COOLDOWN_MS = 30000;
const MAX_TRANSIENT_BACKOFF_MS = 5000;

function slotKey(target) {
  return `${target.providerId}:${target.keyId}:${target.modelName}`;
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(Object.assign(new Error("Project Mode was stopped."), { code: "REQUEST_CANCELLED" }));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(Object.assign(new Error("Project Mode was stopped."), { code: "REQUEST_CANCELLED" }));
    }
    if (signal) signal.addEventListener("abort", cancel, { once: true });
  });
}

export class ProviderRotationScheduler {
  constructor(options) {
    this.getTargets = options.getTargets;
    this.getLastRequestAt = options.getLastRequestAt;
    this.send = options.send;
    this.now = options.now || (() => Date.now());
    this.sleep = options.sleep || wait;
    this.cooldownMs = options.cooldownMs || SERVICE_COOLDOWN_MS;
    this.providerCursor = -1;
    this.keyCursors = new Map();
    this.modelCursors = new Map();
    this.cooldowns = new Map();
    this.quarantinedKeys = new Set();
    this.backoffs = new Map();
    this.failureCounts = new Map();
  }

  async request(request, options = {}) {
    const attempted = new Set();
    const errors = [];
    while (true) {
      if (options.signal && options.signal.aborted) {
        throw Object.assign(new Error("Project Mode was stopped."), { code: "REQUEST_CANCELLED" });
      }
      const providers = this.getTargets();
      const candidates = this.flatten(providers);
      if (!candidates.length) {
        throw new Error("Project Mode needs at least one provider key with a tested chat model. Set one up in Plugins.");
      }

      const selection = this.selectCandidate(providers, candidates, attempted);
      if (!selection.candidate) {
        if (!selection.waitUntil) {
          const error = new Error(
            errors.length
              ? "Every currently confirmed provider slot failed this request. Check the Project Mode status for the last recovery step."
              : "No available confirmed provider slot can run this request."
          );
          error.code = "ROTATION_EXHAUSTED";
          error.failures = errors.map(({ kind, message, providerName }) => ({ kind, message, providerName }));
          throw error;
        }
        const waitMs = Math.max(100, selection.waitUntil - this.now());
        options.onStatus?.({
          state: "cooldown",
          message: "All confirmed services are cooling down.",
          waitMs,
          providerName: selection.providerName || ""
        });
        await this.sleep(Math.min(waitMs, 1000), options.signal);
        continue;
      }

      const target = selection.candidate;
      this.providerCursor = target.providerIndex;
      this.keyCursors.set(target.providerId, target.slotIndex);
      this.modelCursors.set(
        `${target.providerId}:${target.keyId}`,
        target.modelIndex
      );
      options.onStatus?.({
        state: "requesting",
        message: "Sending one request to the next confirmed service.",
        providerName: target.providerName,
        keyLabel: target.keyLabel,
        modelName: target.modelName
      });
      try {
        const result = await this.send({
          providerId: target.providerId,
          keyId: target.keyId,
          modelName: target.modelName,
          history: request.history,
          instructions: request.instructions,
          signal: options.signal
        });
        return {
          ...result,
          providerId: target.providerId,
          providerName: target.providerName,
          keyLabel: target.keyLabel,
          modelName: target.modelName
        };
      } catch (error) {
        const classification = classifyProviderError(error);
        if (classification.kind === "cancelled" ||
          options.signal && options.signal.aborted) throw error;
        if (classification.kind === "payload") {
          const payloadError = new Error(error.message);
          payloadError.code = "ROTATION_PAYLOAD";
          payloadError.status = error.status;
          payloadError.cause = error;
          throw payloadError;
        }

        const key = `${target.providerId}:${target.keyId}`;
        const targetId = slotKey(target);
        attempted.add(targetId);
        errors.push({
          kind: classification.kind,
          message: String(error.message || "Provider request failed").slice(0, 360),
          providerName: target.providerName
        });
        if (classification.kind === "auth") {
          this.quarantinedKeys.add(key);
        } else if (classification.kind === "rate-limit" || classification.kind === "cooldown") {
          this.cooldowns.set(
            target.providerId,
            Math.max(
              this.cooldowns.get(target.providerId) || 0,
              retryAtForError(error, this.now(), this.cooldownMs)
            )
          );
        } else {
          const failureCount = (this.failureCounts.get(targetId) || 0) + 1;
          this.failureCounts.set(targetId, failureCount);
          const delay = Math.min(MAX_TRANSIENT_BACKOFF_MS, 500 * (2 ** (failureCount - 1)));
          this.backoffs.set(targetId, this.now() + delay);
        }
        options.onStatus?.({
          state: "recovery",
          message: projectStatusLabel(classification.kind),
          kind: classification.kind,
          providerName: target.providerName,
          keyLabel: target.keyLabel
        });
      }
    }
  }

  flatten(providers) {
    return providers.flatMap((provider, providerIndex) =>
      (provider.slots || []).flatMap((slot, slotIndex) =>
        (slot.models || []).map((model, modelIndex) => ({
          providerId: provider.providerId,
          providerName: provider.providerName,
          providerIndex,
          keyId: slot.keyId,
          keyLabel: slot.keyLabel,
          slotIndex,
          modelIndex,
          modelName: model.name
        }))));
  }

  selectCandidate(providers, candidates, attempted) {
    const count = providers.length;
    let waitUntil = 0;
    let waitProvider = "";
    for (let offset = 1; offset <= count; offset += 1) {
      const providerIndex = (this.providerCursor + offset) % count;
      const provider = providers[providerIndex];
      const serviceKey = provider.providerId;
      const lastRequestAt = this.getLastRequestAt(serviceKey) || 0;
      const serviceCooldown = Math.max(
        this.cooldowns.get(serviceKey) || 0,
        lastRequestAt ? lastRequestAt + this.cooldownMs : 0
      );
      const slots = provider.slots || [];
      const slotStart = this.keyCursors.has(serviceKey)
        ? (this.keyCursors.get(serviceKey) + 1) % Math.max(slots.length, 1)
        : 0;
      for (let slotOffset = 0; slotOffset < slots.length; slotOffset += 1) {
        const slotIndex = (slotStart + slotOffset) % slots.length;
        const slot = slots[slotIndex];
        const keyId = `${serviceKey}:${slot.keyId}`;
        if (this.quarantinedKeys.has(keyId)) continue;
        const models = slot.models || [];
        const cursorKey = `${serviceKey}:${slot.keyId}`;
        const modelStart = this.modelCursors.has(cursorKey)
          ? (this.modelCursors.get(cursorKey) + 1) % Math.max(models.length, 1)
          : 0;
        for (let modelOffset = 0; modelOffset < models.length; modelOffset += 1) {
          const modelIndex = (modelStart + modelOffset) % models.length;
          const model = models[modelIndex];
          const candidate = {
            providerId: serviceKey,
            providerName: provider.providerName,
            providerIndex,
            keyId: slot.keyId,
            keyLabel: slot.keyLabel,
            slotIndex,
            modelIndex,
            modelName: model.name
          };
          if (attempted.has(slotKey(candidate))) continue;
          const targetId = slotKey(candidate);
          const availableAt = Math.max(serviceCooldown, this.backoffs.get(targetId) || 0);
          if (availableAt > this.now()) {
            if (!waitUntil || availableAt < waitUntil) {
              waitUntil = availableAt;
              waitProvider = provider.providerName;
            }
            continue;
          }
          return { candidate };
        }
      }
    }
    return { waitUntil, providerName: waitProvider };
  }
}
