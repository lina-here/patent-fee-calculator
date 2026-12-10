import { anyOfficeApproved } from "./offices";

// Notice is visible in the HTML by default (fail-safe): hidden only once data shows an approved office.
async function start(): Promise<void> {
  const notice = document.getElementById("preparation-notice");
  let approved = false;
  try {
    const response = await fetch("data/offices.json");
    if (response.ok) approved = anyOfficeApproved(await response.json());
  } catch {
    approved = false;
  }
  if (notice) notice.hidden = approved;
  document.body.dataset.state = "ready";
}

void start();
