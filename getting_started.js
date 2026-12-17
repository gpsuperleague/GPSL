import { initGlobal } from "./global.js?v=20261117-qualifying-home";
import { resumeQualifyingWalkthrough } from "./qualifying_walkthrough.js?v=20261217-qual-held";

document.addEventListener("DOMContentLoaded", () => {
  document.body.classList.add("learning-gpsl-page");
  initGlobal();
  resumeQualifyingWalkthrough();
});
