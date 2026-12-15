import { initGlobal } from "./global.js?v=20261117-qualifying-home";
import { resumeQualifyingWalkthrough } from "./qualifying_walkthrough.js?v=20261215-qual-walk";

document.addEventListener("DOMContentLoaded", () => {
  document.body.classList.add("learning-gpsl-page");
  initGlobal();
  resumeQualifyingWalkthrough();
});
