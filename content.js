// Attendance-only content script. Portal navigation and calendar sync are disabled.
(function () {
  const ATTENDANCE_KEY = "bunkmateAttendance";
  const STATUS_KEY = "bunkmateSyncStatus";
  let syncRunning = false;

  const normalize = (value) =>
    String(value || "").replace(/\s+/g, " ").trim().toLowerCase();

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function visibleTextLeaves(root) {
    return Array.from(root.querySelectorAll("*"))
      .filter(
        (element) =>
          element.children.length === 0 &&
          isVisible(element) &&
          !element.closest("#bunkmate-attendance-summary"),
      )
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const text = (element.innerText || element.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        const numeric = text.replace(/,/g, "");
        return {
          element,
          text,
          normalized: normalize(text),
          top: rect.top,
          left: rect.left,
          number: /^\d+(?:\.\d+)?$/.test(numeric) ? Number(numeric) : null,
        };
      })
      .filter((leaf) => leaf.text);
  }

  function hasCourseSummary(element) {
    const text = (element.innerText || element.textContent || "").replace(/,/g, " ");
    const numbers = (text.match(/\b\d+(?:\.\d+)?\b/g) || []).map(Number);
    return numbers.some((present, index) => {
      const total = numbers[index + 1];
      const percentage = numbers[index + 2];
      return (
        Number.isInteger(present) &&
        Number.isInteger(total) &&
        total > 0 &&
        present <= total &&
        Number.isFinite(percentage) &&
        Math.abs((present / total) * 100 - percentage) < 0.1
      );
    });
  }

  function makeAttendanceRecord(course, type, present, totalSessions) {
    const attendancePercentage =
      Math.round((present / totalSessions) * 10000) / 100;
    return {
      course,
      type,
      subject: `${course} — ${type}`,
      present,
      totalSessions,
      absent: totalSessions - present,
      attendancePercentage,
      maxSkippablePeriods: Math.max(
        0,
        Math.floor((present - 0.75 * totalSessions) / 0.75),
      ),
      requiredRecoveryPeriods:
        present / totalSessions < 0.75
          ? Math.ceil((0.75 * totalSessions - present) / 0.25)
          : 0,
    };
  }

  async function expandAttendanceCards() {
    const selectors = [
      '[aria-expanded="false"]',
      ".accordion-header.collapsed",
      ".panel-heading.collapsed",
      ".course-header.collapsed",
      '[class*="chevron-down"]',
      '[class*="caret-down"]',
      '[class*="angle-down"]',
      '[class*="arrow-down"]',
      '[class*="expand-more"]',
    ];
    const attempted = new Set();
    let opened = 0;

    while (opened < 40) {
      const candidates = Array.from(
        document.querySelectorAll(selectors.join(",")),
      ).filter((element) => {
        if (
          !isVisible(element) ||
          element.closest("#bunkmate-attendance-summary")
        ) {
          return false;
        }
        let parent = element;
        for (let depth = 0; parent && depth < 8; depth += 1) {
          if (hasCourseSummary(parent)) {
            const signature = normalize(parent.innerText || parent.textContent);
            return signature && !attempted.has(signature);
          }
          parent = parent.parentElement;
        }
        return false;
      });
      const control = candidates[0];
      if (!control) break;

      let card = control;
      for (let depth = 0; card && depth < 8; depth += 1) {
        if (hasCourseSummary(card)) break;
        card = card.parentElement;
      }
      if (!card) break;

      attempted.add(normalize(card.innerText || card.textContent));
      (
        control.closest(
          "button, [role='button'], a, [aria-expanded='false']",
        ) || control
      ).click();
      opened += 1;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  function attendanceRows() {
    const ignored = new Set([
      "course name",
      "attended",
      "scheduled",
      "percentage",
      "attendance records",
      "term",
      "lecture",
      "practical",
    ]);
    const leaves = visibleTextLeaves(document.body);
    const typeLeaves = leaves.filter(
      (leaf) =>
        leaf.normalized === "lecture" || leaf.normalized === "practical",
    );
    const rows = new Map();

    for (const typeLeaf of typeLeaves) {
      let container = typeLeaf.element.parentElement;
      let match = null;
      for (let depth = 0; container && depth < 24; depth += 1) {
        if (container === document.body) break;
        const descendants = visibleTextLeaves(container);
        const numbers = descendants
          .filter(
            (leaf) =>
              leaf.number !== null && Math.abs(leaf.top - typeLeaf.top) <= 18,
          )
          .sort((a, b) => a.left - b.left);
        let values = null;
        for (let index = 0; index + 2 < numbers.length; index += 1) {
          const candidate = numbers
            .slice(index, index + 3)
            .map((leaf) => leaf.number);
          if (
            Number.isInteger(candidate[0]) &&
            Number.isInteger(candidate[1]) &&
            candidate[1] > 0 &&
            candidate[0] <= candidate[1] &&
            Math.abs((candidate[0] / candidate[1]) * 100 - candidate[2]) < 0.1
          ) {
            values = candidate;
            break;
          }
        }
        const courseLeaf = descendants
          .filter(
            (leaf) =>
              leaf.number === null &&
              leaf.top < typeLeaf.top &&
              /[a-z]/i.test(leaf.text) &&
              !ignored.has(leaf.normalized) &&
              !/^\d+(?:\.\d+)?%?$/.test(leaf.text),
          )
          .sort((a, b) => b.top - a.top)[0];
        if (values && courseLeaf) {
          match = {
            course: courseLeaf.text,
            type: typeLeaf.normalized,
            present: values[0],
            totalSessions: values[1],
          };
          break;
        }
        container = container.parentElement;
      }

      if (!match) continue;
      const key = `${normalize(match.course)}|${match.type}`;
      rows.set(
        key,
        makeAttendanceRecord(
          match.course,
          match.type,
          match.present,
          match.totalSessions,
        ),
      );
    }

    return Array.from(rows.values());
  }

  function showAttendance(rows) {
    document.getElementById("bunkmate-attendance-summary")?.remove();
    const panel = document.createElement("details");
    panel.id = "bunkmate-attendance-summary";
    panel.open = true;
    Object.assign(panel.style, {
      position: "fixed",
      right: "16px",
      bottom: "16px",
      zIndex: "2147483647",
      width: "min(440px, calc(100vw - 32px))",
      maxHeight: "50vh",
      overflow: "auto",
      padding: "12px",
      background: "#fff",
      color: "#222",
      border: "2px solid #e65350",
      borderRadius: "8px",
      boxShadow: "0 2px 12px #0005",
      font: "14px Arial, sans-serif",
    });

    const summary = document.createElement("summary");
    summary.textContent = `Attendance extracted: ${rows.length} separate slots`;
    panel.appendChild(summary);
    const table = document.createElement("table");
    Object.assign(table.style, {
      width: "100%",
      borderCollapse: "collapse",
      marginTop: "8px",
      fontSize: "12px",
      textAlign: "left",
    });

    const head = document.createElement("thead");
    const headingRow = document.createElement("tr");
    for (const label of [
      "Subject / type",
      "Attended",
      "Rate",
      "Safe skips now",
      "Classes to attend to reach 75%",
    ]) {
      const cell = document.createElement("th");
      cell.textContent = label;
      cell.style.padding = "5px";
      cell.style.borderBottom = "1px solid #ccc";
      headingRow.appendChild(cell);
    }
    head.appendChild(headingRow);
    table.appendChild(head);

    const body = document.createElement("tbody");
    for (const row of rows) {
      const line = document.createElement("tr");
      const values = [
        row.subject,
        `${row.present}/${row.totalSessions}`,
        `${row.attendancePercentage}%`,
        String(row.maxSkippablePeriods),
        row.requiredRecoveryPeriods
          ? String(row.requiredRecoveryPeriods)
          : "—",
      ];
      for (const value of values) {
        const cell = document.createElement("td");
        cell.textContent = value;
        cell.style.padding = "5px";
        cell.style.borderBottom = "1px solid #eee";
        line.appendChild(cell);
      }
      body.appendChild(line);
    }
    table.appendChild(body);
    panel.appendChild(table);
    document.body.appendChild(panel);
  }

  async function setStatus(phase, message) {
    await chrome.storage.local.set({
      [STATUS_KEY]: {
        phase,
        message,
        mode: "attendance-only",
        updatedAt: new Date().toISOString(),
      },
    });
  }

  async function runAttendanceSync() {
    if (syncRunning) throw new Error("Attendance sync is already running.");
    syncRunning = true;
    let completed = false;

    try {
      await chrome.storage.local.remove(ATTENDANCE_KEY);
      console.log("[Bunkmate] Reading attendance from the current page; no navigation will occur.");
      await setStatus(
        "attendance",
        "Reading attendance from the current page…",
      );
      document.getElementById("bunkmate-attendance-summary")?.remove();

      // The user navigates to Attendance; do not gate extraction on page labels
      // that may be hidden or renamed by the portal.
      await expandAttendanceCards();
      const records = attendanceRows();
      if (!records.length) {
        throw new Error(
          "No separate Lecture/Practical attendance rows were found on the current page. Make sure Profile → Academics → Attendance is open and the course rows are visible, then retry.",
        );
      }

      await chrome.storage.local.set({
        [ATTENDANCE_KEY]: {
          collectedAt: new Date().toISOString(),
          records,
        },
      });
      showAttendance(records);
      await setStatus(
        "complete",
        `Attendance sync complete: ${records.length} Lecture/Practical slots saved. Portal navigation and Calendar sync are disabled.`,
      );
      completed = true;
      console.log(`[Bunkmate] Saved ${records.length} attendance slots.`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error);
      console.error("[Bunkmate] Attendance sync failed:", error);
      await setStatus("error", message);
      completed = true;
    } finally {
      if (!completed) {
        try {
          await setStatus(
            "error",
            "Attendance sync stopped before it could finish. Retry from the Attendance page.",
          );
        } catch (statusError) {
          console.error("[Bunkmate] Could not save terminal status:", statusError);
        }
      }
      syncRunning = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "BUNKMATE_SYNC") return false;
    if (syncRunning) {
      sendResponse({ ok: false, error: "Attendance sync is already running." });
      return false;
    }

    void runAttendanceSync();
    sendResponse({ ok: true });
    return false;
  });
})();
