# attendance-scrapper
Chrome extension that reads subject-wise Lecture and Practical attendance from REC's DigiCampus portal, cross-checks your timetable, and recommends safe leave dates while flagging mandatory labs.
```markdown
# Bunkmate

A lightweight JavaScript, HTML, and CSS Chrome extension that pulls subject-wise Lecture and Practical attendance directly from Rajalakshmi Engineering College's **DigiCampus** portal, cross-references the timetable, and helps plan safe leave dates around mandatory labs.

## What It Does
- **Reads active portal sessions:** Pulls subject-wise Lecture and Practical attendance right from your logged-in DigiCampus browser session (no manual screenshots or external backend needed).
- **Timetable cross-check:** Matches your attendance numbers against the academic calendar timetable to suggest optimal leave dates while protecting your 75% cutoff.
- **Lab alerts:** Flags mandatory practical/lab sessions (like Physics, BEEE, and Electrical & Electronics Practices) so you don't accidentally skip the wrong day.

## Project Structure
- `manifest.json` – Chrome extension configuration (Manifest V3)
- `content.js` – Script that interacts with the DigiCampus page DOM
- `popup.html`, `popup.css`, `popup.js` – Extension popup interface and leave-calculation logic

## How to Install Locally (Developer Mode)
1. Download or clone this repository to your computer.
2. Open Chrome and go to `chrome://extensions/`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this project folder.
5. Log in to your **DigiCampus** portal and click the Bunkmate icon in your browser toolbar.

## Planned Next
- **Delayed attendance tracking:** Check individual subject records to spot dates where faculty haven't marked attendance yet.
