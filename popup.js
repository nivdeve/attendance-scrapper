const STORAGE = {
  attendance: "bunkmateAttendance",
  timetable: "bunkmateTimetable",
  status: "bunkmateSyncStatus",
  cancelled: "bunkmateCancelledDates",
};

const startInput = document.getElementById("start-date");
const endInput = document.getElementById("end-date");
const syncButton = document.getElementById("sync-button");
const exportButton = document.getElementById("export-button");
const statusElement = document.getElementById("status");
const dataTimes = document.getElementById("data-times");
const attendanceSummary = document.getElementById("attendance-summary");
const planner = document.getElementById("planner");
const normalize = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function localIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateList(start, end) {
  const dates = [];
  const current = new Date(`${start}T12:00:00`);
  const last = new Date(`${end}T12:00:00`);
  while (current <= last && dates.length < 366) {
    dates.push(localIsoDate(current));
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

function readableDate(isoDate) {
  return new Date(`${isoDate}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function courseTokens(text) {
  const ignored = new Set([
    "and", "of", "for", "the", "using", "course", "cse", "2026", "2027",
    "practical", "lecture", "lab", "group", "class",
  ]);
  return new Set(
    normalize(text)
      .split(" ")
      .filter((token) => token && !ignored.has(token) && !/^\d+$/.test(token)),
  );
}

function canonicalCourse(text) {
  const value = normalize(text)
    .replace(/\b(?:cse|group|20\d{2}|lecture|practical|laboratory|lab)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/\bprogramming using c\b|\bc programming\b/.test(value)) return "programming-c";
  if (/\bphysics\b/.test(value)) return "physics-information-science";
  if (/\bbeee\b/.test(value) || /\bbasic electrical\b/.test(value)) {
    return "basic-electrical-electronics";
  }
  if (
    /\bengineering practices?\b|\belectrical practices?\b/.test(value) ||
    (/\belectrical\b/.test(value) && /\belectronics\b/.test(value) && /\bpractice\b/.test(value))
  ) {
    return "engineering-practices-electrical-electronics";
  }
  if (/\bindian constitution\b/.test(value)) return "indian-constitution";
  if (/\bheritage of tamils\b|\btamil heritage\b|\bதமிழ் மரபு\b/.test(value)) {
    return "heritage-of-tamils";
  }
  if (/\btechnical communication\b/.test(value)) return "technical-communication";
  if (/\blinear algebra\b|\bcalculus\b/.test(value)) return "linear-algebra-calculus";
  return "";
}

function inferEventType(event, records) {
  if (event.type === "lecture" || event.type === "practical") return event.type;
  const course = canonicalCourse(event.title);
  if (!course) return "";
  const matchingTypes = new Set(
    records
      .filter(
        (record) =>
          canonicalCourse(record.course || record.subject) === course,
      )
      .map((record) => record.type),
  );
  return matchingTypes.size === 1 ? [...matchingTypes][0] : "";
}

function matchAttendance(event, records) {
  const eventType = inferEventType(event, records);
  const eventCourse = canonicalCourse(event.title);
  if (eventCourse && eventType) {
    const exact = records.find(
      (record) =>
        record.type === eventType &&
        canonicalCourse(record.course || record.subject) === eventCourse,
    );
    if (exact) return exact;
  }

  const titleTokens = courseTokens(event.title);
  let best = null;
  let bestScore = 0;
  for (const record of records) {
    if (record.type !== eventType) continue;
    const recordTokens = courseTokens(record.course || record.subject);
    const overlap = [...recordTokens].filter((token) => titleTokens.has(token)).length;
    const score =
      overlap / Math.max(1, Math.min(recordTokens.size, titleTokens.size));
    if (overlap >= 1 && score > bestScore) {
      best = record;
      bestScore = score;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

function isHighPriorityLab(event, record) {
  if (event.type !== "practical") return false;
  const subject = normalize(`${event.title} ${record?.course || ""}`);
  if (subject.includes("programming using c")) return false;
  return (
    subject.includes("physics") ||
    /\bbeee\b/.test(subject) ||
    (subject.includes("basic electrical") && subject.includes("electronics")) ||
    (subject.includes("electrical") && subject.includes("practices"))
  );
}

function buildPlan(attendance, timetable, cancelledDates) {
  const records = attendance?.records || [];
  const events = timetable?.events || [];
  const dates = dateList(startInput.value, endInput.value);
  const byDate = new Map(dates.map((date) => [date, []]));
  const activeEvents = [];
  const matchedSlots = new Map();

  for (const event of events) {
    if (!byDate.has(event.date)) continue;
    const plannerEvent = {
      ...event,
      type: inferEventType(event, records),
    };
    const record = matchAttendance(plannerEvent, records);
    if (record) {
      const key = `${normalize(record.course || record.subject)}|${record.type}`;
      matchedSlots.set(key, record);
    }
    const matchedEvent = {
      ...plannerEvent,
      record,
      slotKey: record
        ? `${normalize(record.course || record.subject)}|${record.type}`
        : "",
      highRisk: isHighPriorityLab(plannerEvent, record),
    };
    byDate.get(event.date).push(matchedEvent);
    if (!cancelledDates.has(event.date)) activeEvents.push(matchedEvent);
  }

  const futurePeriods = new Map();
  for (const [date, dayEvents] of byDate) {
    if (cancelledDates.has(date)) continue;
    for (const event of dayEvents) {
      if (event.slotKey) {
        futurePeriods.set(
          event.slotKey,
          (futurePeriods.get(event.slotKey) || 0) + 1,
        );
      }
    }
  }
  const leaveBudgets = new Map();
  for (const [key, record] of matchedSlots) {
    const plannedPeriods = futurePeriods.get(key) || 0;
    // Future classes not missed add both one present and one total session.
    // Solve present + planned - leave >= 75% of total + planned.
    const safeLeaveCount = Math.floor(
      record.present -
        0.75 * record.totalSessions +
        0.25 * plannedPeriods +
        1e-9,
    );
    leaveBudgets.set(key, Math.max(0, Math.min(plannedPeriods, safeLeaveCount)));
  }

  const candidates = dates
    .map((date) => {
      const dayEvents = byDate.get(date);
      const counts = new Map();
      for (const event of dayEvents) {
        if (event.slotKey) counts.set(event.slotKey, (counts.get(event.slotKey) || 0) + 1);
      }
      return {
        date,
        events: dayEvents,
        counts,
        highRisk: dayEvents.some((event) => event.highRisk),
      };
    })
    .filter((day) => day.events.length && !cancelledDates.has(day.date))
    .sort(
      (a, b) =>
        Number(a.highRisk) - Number(b.highRisk) ||
        a.events.length - b.events.length ||
        a.date.localeCompare(b.date),
    );

  const usedBySlot = new Map();
  const recommendedDates = new Set();
  for (const day of candidates) {
    const hasUnknownSlot = day.events.some((event) => !event.slotKey);
    const canMissAll = !hasUnknownSlot && [...day.counts].every(([key, count]) => {
      return (usedBySlot.get(key) || 0) + count <= (leaveBudgets.get(key) || 0);
    });
    if (!canMissAll) continue;
    recommendedDates.add(day.date);
    for (const [key, count] of day.counts) {
      usedBySlot.set(key, (usedBySlot.get(key) || 0) + count);
    }
  }

  return {
    dates,
    byDate,
    recommendedDates,
    recommendedCount: recommendedDates.size,
    eventsInRange: [...byDate.values()].reduce(
      (count, dayEvents) => count + dayEvents.length,
      0,
    ),
    unmatchedEvents: activeEvents.filter((event) => !matchAttendance(event, records)),
    leaveBudgets,
    futurePeriods,
  };
}

function addText(parent, tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  parent.appendChild(element);
  return element;
}

function renderAttendanceSummary(records) {
  attendanceSummary.replaceChildren();
  if (!records?.length) return;

  const section = document.createElement("section");
  section.className = "attendance-summary";
  addText(section, "h2", "Your attendance so far");
  addText(
    section,
    "p",
    "These figures are from classes already recorded by the portal. The planner uses them as the starting point for future classes.",
    "muted",
  );
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headingRow = document.createElement("tr");
  for (const label of [
    "Subject / class type",
    "Attended",
    "Attendance",
    "Safe skips now",
    "Classes to attend to reach 75%",
  ]) {
    addText(headingRow, "th", label);
  }
  head.appendChild(headingRow);
  table.appendChild(head);

  const body = document.createElement("tbody");
  for (const record of records) {
    const total = Number(record.totalSessions);
    const present = Number(record.present);
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(present)) continue;
    const percentage = (present / total) * 100;
    const safeSkips = Number.isFinite(record.maxSkippablePeriods)
      ? record.maxSkippablePeriods
      : Math.max(0, Math.floor((present - 0.75 * total) / 0.75));
    const recoveryClasses =
      percentage < 75
        ? Number.isFinite(record.requiredRecoveryPeriods)
          ? record.requiredRecoveryPeriods
          : Math.ceil((0.75 * total - present) / 0.25)
        : 0;
    const row = document.createElement("tr");
    addText(row, "th", `${record.course || record.subject} — ${record.type}`);
    addText(row, "td", `${present}/${total}`);
    addText(row, "td", `${percentage.toFixed(2).replace(/\.?0+$/, "")}%`);
    addText(row, "td", String(safeSkips));
    addText(row, "td", recoveryClasses ? String(recoveryClasses) : "—");
    body.appendChild(row);
  }
  table.appendChild(body);
  section.appendChild(table);
  attendanceSummary.appendChild(section);
}

async function render() {
  const stored = await chrome.storage.local.get([
    STORAGE.attendance,
    STORAGE.timetable,
    STORAGE.status,
    STORAGE.cancelled,
  ]);
  const attendance = stored[STORAGE.attendance];
  const timetable = stored[STORAGE.timetable];
  const cancelledDates = new Set(stored[STORAGE.cancelled] || []);
  const status = stored[STORAGE.status];

  statusElement.textContent = status?.message || "Sync the portal to collect attendance and timetable data.";
  dataTimes.textContent = [
    attendance?.collectedAt
      ? `Attendance updated ${new Date(attendance.collectedAt).toLocaleString()}`
      : "",
    timetable?.collectedAt
      ? `Timetable updated ${new Date(timetable.collectedAt).toLocaleString()}`
      : "",
  ].filter(Boolean).join(" · ");

  renderAttendanceSummary(attendance?.records);
  planner.replaceChildren();
  if (status?.mode === "attendance-only") {
    addText(
      planner,
      "div",
      "Attendance-only mode is active. Timetable sync and leave recommendations are temporarily paused.",
      "empty",
    );
    return;
  }
  if (!attendance?.records?.length || !timetable?.events) {
    addText(planner, "div", "Sync the portal to build your leave plan.", "empty");
    return;
  }
  if (!startInput.value || !endInput.value || startInput.value > endInput.value) {
    addText(planner, "div", "Choose a valid date range.", "empty");
    return;
  }
  if (!timetable.events.length) {
    addText(
      planner,
      "div",
      "No timetable events were collected. Recommendations are disabled; run Sync portal data again from the Calendar week view.",
      "empty",
    );
    return;
  }
  if (
    status?.phase === "error" &&
    (!timetable.collectedAt || status.updatedAt > timetable.collectedAt)
  ) {
    addText(
      planner,
      "div",
      `The latest sync failed: ${status.message} Recommendations are disabled until Calendar sync succeeds.`,
      "empty",
    );
    return;
  }
  if (
    timetable.startDate > startInput.value ||
    timetable.endDate < endInput.value
  ) {
    addText(
      planner,
      "div",
      `The saved timetable covers ${timetable.startDate} through ${timetable.endDate}, not the whole selected range. Sync again for this date range before using recommendations.`,
      "empty",
    );
    return;
  }
  if (timetable.incompleteMetadata) {
    addText(
      planner,
      "div",
      `${timetable.incompleteMetadata} calendar event(s) could not be assigned a date. Recommendations are disabled because a class may be missing from the wrong day.`,
      "empty",
    );
    return;
  }

  const plan = buildPlan(attendance, timetable, cancelledDates);
  if (!plan.eventsInRange) {
    addText(
      planner,
      "div",
      "No timetable events were found in this date range. Verify the Calendar sync before relying on a leave recommendation.",
      "empty",
    );
    return;
  }
  if (plan.unmatchedEvents.length) {
    addText(
      planner,
      "div",
      `${plan.unmatchedEvents.length} class event(s) could not be matched to an attendance slot. Recommendations are disabled until the subject/type matching is corrected.`,
      "empty",
    );
    for (const event of plan.unmatchedEvents.slice(0, 5)) {
      const reason = !canonicalCourse(event.title)
        ? "subject name not recognized"
        : inferEventType(event, attendance.records)
          ? "matching attendance slot not found"
          : "lecture/practical type missing or ambiguous";
      addText(
        planner,
        "div",
        `Unmatched: ${event.title} (${reason})`,
        "muted",
      );
    }
    return;
  }
  const summary = document.createElement("section");
  summary.className = "plan-summary";
  addText(
    summary,
    "strong",
    `${plan.recommendedCount} recommended leave day${plan.recommendedCount === 1 ? "" : "s"} in this range`,
  );
  addText(
    summary,
    "div",
    "If you take a recommended day off, the planner assumes you attend every other listed class and that classes are not cancelled.",
  );
  for (const [key, budget] of plan.leaveBudgets) {
    const record = (attendance.records || []).find(
      (item) => `${normalize(item.course || item.subject)}|${item.type}` === key,
    );
    if (!record) continue;
    const budgetLine = document.createElement("div");
    budgetLine.textContent =
      `${record.course} — ${record.type}: You can miss up to ${budget} of the ${plan.futurePeriods.get(key) || 0} scheduled class(es) in these dates and still stay at or above 75%, if you attend the others.`;
    summary.appendChild(budgetLine);
  }
  planner.appendChild(summary);

  for (const date of plan.dates) {
    const events = plan.byDate.get(date) || [];
    const cancelled = cancelledDates.has(date);
    const recommended = plan.recommendedDates.has(date);
    const hasRisk = !cancelled && events.some((event) => event.highRisk);
    const day = document.createElement("section");
    day.className = [
      "day",
      recommended ? "" : "not-recommended",
      cancelled ? "cancelled" : "",
      hasRisk ? "high-risk" : "",
    ].filter(Boolean).join(" ");

    const heading = document.createElement("div");
    heading.className = "day-heading";
    const recommendation = cancelled
      ? "Marked no class"
      : !events.length
        ? "No timetable events"
        : recommended
          ? "Recommended leave"
          : "Not recommended";
    addText(heading, "span", `${readableDate(date)} — ${recommendation}`);

    const cancelLabel = document.createElement("label");
    cancelLabel.className = "cancel-toggle";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = cancelled;
    checkbox.addEventListener("change", async () => {
      const next = new Set(cancelledDates);
      if (checkbox.checked) next.add(date);
      else next.delete(date);
      await chrome.storage.local.set({
        [STORAGE.cancelled]: Array.from(next),
      });
      await render();
    });
    cancelLabel.append(checkbox, document.createTextNode("No class"));
    heading.appendChild(cancelLabel);
    day.appendChild(heading);

    if (events.length) {
      const list = document.createElement("ul");
      list.className = "day-items";
      for (const event of events) {
        const rangeBudget = event.slotKey
          ? plan.leaveBudgets.get(event.slotKey) || 0
          : 0;
        const plannedPeriods = event.slotKey
          ? plan.futurePeriods.get(event.slotKey) || 0
          : 0;
        const detail = event.record
          ? `${event.record.present}/${event.record.totalSessions} attended so far · You can miss up to ${rangeBudget} of ${plannedPeriods} ${event.type} class(es) in these dates`
          : "No matching attendance slot";
        const item = document.createElement("li");
        item.textContent = `${event.record?.course || event.title} — ${event.type || "type unknown"} ${event.time ? `(${event.time})` : ""} · ${detail}`;
        if (event.highRisk) {
          item.classList.add("risk-label");
          item.textContent += " · HIGH-PRIORITY LAB";
        }
        list.appendChild(item);
      }
      day.appendChild(list);
    }
    planner.appendChild(day);
  }
}

syncButton.addEventListener("click", async () => {
  syncButton.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab was found.");
    const activeUrl = new URL(tab.url || "about:blank");
    if (activeUrl.hostname !== "rajalakshmi.digiicampus.com") {
      throw new Error("Open your DigiCampus tab and click Sync attendance again.");
    }

    await chrome.storage.local.remove([STORAGE.attendance, STORAGE.status]);
    await chrome.storage.local.set({
      [STORAGE.status]: {
        phase: "starting",
        mode: "attendance-only",
        message: "Sync requested. Reading attendance from the active DigiCampus tab…",
        updatedAt: new Date().toISOString(),
      },
    });
    await render();

    let response;
    try {
      response = await chrome.tabs.sendMessage(tab.id, {
        type: "BUNKMATE_SYNC",
      });
    } catch (error) {
      if (
        !/receiving end does not exist|could not establish connection/i.test(
          error.message || "",
        )
      ) {
        throw error;
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"],
      });
      response = await chrome.tabs.sendMessage(tab.id, {
        type: "BUNKMATE_SYNC",
      });
    }
    if (!response?.ok) {
      throw new Error(response?.error || "The portal tab did not start the sync.");
    }
    statusElement.textContent = "Sync started. Reading attendance from the page open in the active tab…";
  } catch (error) {
    const message = /receiving end does not exist|could not establish connection/i.test(
      error.message || "",
    )
      ? "Could not connect to DigiCampus. Reload the extension and refresh the portal tab, then retry."
      : `Could not start sync: ${error.message}`;
    statusElement.textContent = message;
    try {
      await chrome.storage.local.set({
        [STORAGE.status]: {
          phase: "error",
          mode: "attendance-only",
          message: `Could not start attendance sync: ${message}`,
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (statusError) {
      console.error("Could not save attendance sync start error:", statusError);
    }
  } finally {
    syncButton.disabled = false;
    await render();
  }
});

exportButton.addEventListener("click", async () => {
  exportButton.disabled = true;
  try {
    const data = await chrome.storage.local.get([
      STORAGE.attendance,
      STORAGE.timetable,
      STORAGE.status,
      STORAGE.cancelled,
    ]);
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `bunkmate-sync-${localIsoDate(new Date())}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    statusElement.textContent =
      "Saved data exported to a JSON file on this device. Review it before sharing because it contains attendance information.";
  } catch (error) {
    statusElement.textContent = `Could not export saved data: ${error.message}`;
  } finally {
    exportButton.disabled = false;
  }
});

for (const input of [startInput, endInput]) {
  input.addEventListener("change", () => void render());
}

const today = new Date();
startInput.value = localIsoDate(today);
endInput.value = "2026-12-04";
render();
setInterval(() => void render(), 1200);
