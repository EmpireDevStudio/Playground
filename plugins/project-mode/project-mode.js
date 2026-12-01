import { createProjectModeEngine } from "./project-mode-engine.js";

export async function mount(context) {
  const { root, settingsMarkup } = context;
  root.innerHTML = settingsMarkup || "";
  const capability = root.querySelector("#projectModeCapability");
  const projectMode = createProjectModeEngine(context);

  if (capability) {
    capability.textContent = projectMode.supportsFolders()
      ? "Folder access is available in this browser. Project Mode asks before connecting a folder."
      : "Folder access needs a recent Chromium-based browser and HTTPS or localhost.";
  }
  try {
    const recovered = await projectMode.recoverInterruptedProjects();
    if (recovered.length && capability) {
      capability.textContent = `Recovered ${recovered.length} interrupted project${recovered.length === 1 ? "" : "s"} from this browser.`;
    }
  } catch (error) {
    if (capability) capability.textContent = `Project recovery storage is unavailable: ${error.message}`;
  }

  return {
    projectMode,
    dispose() {
      projectMode.stopAll();
      root.replaceChildren();
    }
  };
}
