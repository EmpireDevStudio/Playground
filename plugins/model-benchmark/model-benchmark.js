import { runBenchmarkSuite } from "../benchmark-engine.js";
import { insertSettingsMarkup } from "../provider-host.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function modelCount(count) {
  return `${count} ${count === 1 ? "model" : "models"}`;
}

export function mount(context) {
  const root = document.createElement("section");
  root.className = "model-benchmark";
  insertSettingsMarkup(root, context.settingsMarkup);
  context.root.append(root);

  const runButton = root.querySelector("[data-benchmark-run]");
  const status = root.querySelector("[data-benchmark-status]");
  const recheck = root.querySelector("[data-benchmark-recheck]");
  const progress = root.querySelector("[data-benchmark-progress]");
  const list = root.querySelector("[data-benchmark-list]");
  let controller = null;
  let disposed = false;

  function getProviders() {
    return context.getBenchmarkProviders().filter((provider) =>
      provider.benchmarkProvider &&
      typeof provider.benchmarkProvider.getKeys === "function" &&
      typeof provider.benchmarkProvider.getModels === "function" &&
      typeof provider.benchmarkProvider.refreshModels === "function" &&
      typeof provider.benchmarkProvider.verifyModel === "function");
  }

  function renderProviders() {
    if (disposed || controller) return;
    list.replaceChildren();
    const providers = getProviders();
    if (!providers.length) {
      list.append(element("p", "field-help", "Enable a provider and add an API key in its settings to get started."));
      return;
    }

    providers.forEach((provider) => {
      const card = element("article", "model-benchmark-provider");
      card.append(element("h5", "", provider.name));
      const keys = provider.benchmarkProvider.getKeys();
      if (!keys.length) {
        card.append(element("p", "field-help", "No API keys added in this tab."));
      } else {
        keys.forEach((key) => {
          const models = provider.benchmarkProvider.getModels(key.id);
          const verified = models.filter((model) => model.chatSupported && model.status === "passed");
          const line = element("p", "field-help",
            `${key.label}${key.active ? " · active" : ""}: ${verified.length} of ${models.filter((model => model.chatSupported)).length} chat models confirmed`);
          card.append(line);
          verified.slice(0, 5).forEach((model) => {
            card.append(element("p", "field-help",
              `✓ ${model.displayName || model.name}${Number.isFinite(model.latencyMs) ? ` · ${model.latencyMs} ms` : ""}`));
          });
          if (verified.length > 5) {
            card.append(element("p", "field-help", `and ${verified.length - 5} more confirmed models`));
          }
        });
      }
      list.append(card);
    });
  }

  function addProgressLine(text) {
    const line = element("p", "field-help", text);
    progress.append(line);
    while (progress.childElementCount > 8) progress.firstElementChild.remove();
  }

  async function run() {
    if (controller) {
      controller.abort();
      status.textContent = "Stopping after the current request...";
      runButton.disabled = true;
      return;
    }
    const providers = getProviders();
    if (!providers.length) {
      status.textContent = "Add an API key to at least one provider first.";
      return;
    }
    controller = new AbortController();
    runButton.textContent = "Stop benchmark";
    progress.replaceChildren();
    const targets = [];
    const providerMap = new Map(providers.map((provider) => [provider.id, provider]));
    let chatModelCount = 0;
    let catalogFailures = 0;
    try {
      for (const provider of providers) {
        for (const key of provider.benchmarkProvider.getKeys()) {
          if (controller.signal.aborted) throw Object.assign(new Error("Benchmarking was cancelled."), { code: "REQUEST_CANCELLED" });
          status.textContent = `Refreshing ${provider.name} model catalog for ${key.label}...`;
          try {
            const models = await provider.benchmarkProvider.refreshModels(key.id);
            const chatModels = models.filter((model) => model.chatSupported);
            chatModelCount += chatModels.length;
            chatModels.filter((model) => recheck.checked || model.status !== "passed").forEach((model) => targets.push({
              providerId: provider.id,
              providerName: provider.name,
              keyId: key.id,
              keyLabel: key.label,
              modelName: model.name,
              modelDisplayName: model.displayName || model.name
            }));
          } catch (error) {
            catalogFailures += 1;
            addProgressLine(`${provider.name} · ${key.label}: catalog refresh failed — ${error.message}`);
          }
        }
      }

      if (!targets.length) {
        const catalogFailureMessage = catalogFailures
          ? ` ${catalogFailures} key catalog${catalogFailures === 1 ? "" : "s"} failed to refresh; see provider settings.`
          : "";
        status.textContent = chatModelCount
          ? `All loaded chat models have a successful check. Enable rechecking to verify them again.${catalogFailureMessage}`
          : `No chat models were available to test.${catalogFailureMessage || " Check provider keys and catalog settings."}`;
        return;
      }
      if (!window.confirm(
        `Send one short reply request to each of ${modelCount(targets.length)} across the configured provider keys? ` +
        `Transient failures may be retried up to two times. Requests can use quota or incur charges. Continue?`
      )) {
        status.textContent = "Benchmark cancelled before sending generation requests.";
        return;
      }

      let completed = 0;
      const results = await runBenchmarkSuite({
        targets,
        signal: controller.signal,
        verify(target, options) {
          const provider = providerMap.get(target.providerId);
          return provider.benchmarkProvider.verifyModel(target.keyId, target.modelName, options);
        },
        onProgress(event) {
          const target = event.target;
          if (event.state === "testing") {
            status.textContent = `Testing ${target.providerName} · ${target.modelDisplayName} (${completed + 1} of ${targets.length})`;
          } else if (event.state === "waiting") {
            status.textContent = `Rate-aware wait: ${event.seconds}s before retrying ${target.modelDisplayName}.`;
          } else if (event.state === "retrying") {
            status.textContent = `Retry ${event.attempt} after a transient error · ${target.providerName} · ${target.modelDisplayName}`;
          } else if (event.state === "result") {
            completed += 1;
            const result = event.result;
            const label = result.status === "passed"
              ? `Confirmed · ${result.latencyMs} ms`
              : `${result.status === "skipped" ? "Skipped" : result.status === "inconclusive" ? "Inconclusive" : "Unavailable"} · ${result.error}`;
            addProgressLine(`${target.providerName} · ${target.keyLabel} · ${target.modelDisplayName}: ${label}`);
          }
        }
      });
      const passed = results.filter((result) => result.status === "passed").length;
      const failed = results.filter((result) => result.status === "failed").length;
      const inconclusive = results.filter((result) => result.status === "inconclusive").length;
      const skipped = results.filter((result) => result.status === "skipped").length;
      status.textContent = `Finished: ${passed} confirmed, ${failed} unavailable, ${inconclusive} inconclusive, ${skipped} skipped out of ${modelCount(results.length)}.` +
        (catalogFailures ? ` ${catalogFailures} key catalog${catalogFailures === 1 ? "" : "s"} failed to refresh.` : "");
    } catch (error) {
      status.textContent = error.code === "REQUEST_CANCELLED"
        ? "Benchmark stopped. Completed results remain available for this tab."
        : `Benchmark failed: ${error.message}`;
    } finally {
      controller = null;
      runButton.disabled = false;
      runButton.textContent = "Benchmark available models";
      renderProviders();
    }
  }

  function onProviderChange() {
    renderProviders();
  }

  runButton.addEventListener("click", run);
  document.addEventListener("patchwork:provider-change", onProviderChange);
  renderProviders();

  return {
    dispose() {
      disposed = true;
      if (controller) controller.abort();
      document.removeEventListener("patchwork:provider-change", onProviderChange);
      root.remove();
    }
  };
}
