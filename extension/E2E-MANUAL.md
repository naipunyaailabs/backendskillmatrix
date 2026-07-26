# Manual E2E Testing Checklist

Run this checklist locally with a live browser. You need:
- Backend running: `npm run dev` (`:5000`)
- Skillmatrix-apis running: usually `:3001` (for file-drop extraction)
- Chrome/Edge with Developer mode enabled
- A SkillMatrix recruiter account (email verified + approved + active trial)
- A logged-in LinkedIn session (your own profile or a test account)
- A Naukri profile page URL
- A sample PDF or Word file (any content)

## Setup

1. **Load the extension unpacked:**
   - `chrome://extensions` → Developer mode ON
   - Load unpacked → `backendskillmatrix/extension`

2. **Log in:**
   - Click extension icon → Settings → set API base to `http://localhost:5000`
   - Email & password → **Log in**
   - Expect: "Logged in ✓" status

3. **Verify API connection:**
   - Panel should show job dropdown populated with your job descriptions
   - If empty: backend `/api/extension/jobs` failed (check auth + backend logs)

## Test 1: LinkedIn Profile Scrape

1. Open your LinkedIn profile (or a colleague's — must be logged in to LinkedIn)
2. Look for **"＋ Save to SkillMatrix"** button (top-right, fixed)
3. Click it → expect "Opened panel ✓" and the side panel opens
4. Verify **name, headline, location, skills, experience** are populated
5. Edit one field (e.g., add a skill)
6. Optionally pick a job from the dropdown
7. Click **Save to SkillMatrix**
8. Expect: "Saved ✓" (green)
9. Verify: `GET http://localhost:5000/api/extension/candidates` lists the candidate

## Test 2: LinkedIn Re-Capture (Dedupe)

1. Same LinkedIn profile as Test 1
2. Click button again → side panel opens with the same candidate
3. Click Save (no edits)
4. Expect: **"Already in system — updated ✓"** (not "Saved ✓")
5. Timestamp should update in backend (check DB or API call)

## Test 3: Naukri Profile Scrape

1. Open a Naukri profile page (public or logged-in)
2. Look for the **"＋ Save to SkillMatrix"** button (same location)
3. Click → panel opens
4. Verify **name, email, phone, headline, skills, experience** populated
5. Save (with or without edits)
6. Expect: "Saved ✓"
7. Verify in backend candidates list

## Test 4: File Drop (PDF)

1. Prepare a PDF (any; sample resumes in `sample-data/` if they exist)
2. Any SkillMatrix page (or any page, really — the dock is global)
3. Look for **"Drop resume → SkillMatrix"** dock (bottom-right, dashed border)
4. Drag the PDF onto the dock
5. Expect: status changes to "Extracting…"
6. Wait 5-15 sec (depends on PDF size + `/resumeExtract` speed)
7. Expect: panel opens, populated with extracted name/email/experience
8. Verify extraction worked: name field filled, skills/experience present
9. Save
10. Expect: "Saved ✓" or "Already in system — updated ✓"

**Failure mode:** If extraction hangs or 404s:
- Check backend logs: does POST `/api/extension/resume-extract` land?
- Check apis service logs: does POST `/extract-resume` land?
- If 404 on backend, apis service may not be running (default `:3001`)

## Test 5: File Drop (Word)

1. Prepare a `.docx` file (any)
2. Drag onto the dock
3. Expect: "Extracting…" → panel opens after 5-15 sec
4. Verify populated
5. Save

## Test 6: Validation: Empty Name + Email

1. Open any profile or drop a file
2. Clear the **Name** field
3. Clear the **Email** field
4. Both should turn orange/yellow (missing state)
5. Click **Save to SkillMatrix**
6. Expect: **"Enter a name or an email first."** (red error)
7. Button stays enabled, no save attempt

## Test 7: Validation: Empty Job Dropdown

1. Capture any profile/file
2. Job dropdown: leave as **"— Talent pool only —"** (default)
3. Save
4. Expect: success, and candidate is saved to pool (no job attachment)

## Test 8: Cross-Check Backend API

1. All previous saves should be in the pool
2. Run: `curl -H "Authorization: Bearer <token>" http://localhost:5000/api/extension/candidates`
   - Or use a REST client (Postman, etc.)
   - Bearer token: from extension popup → localStorage (devtools → Application → chrome-extension://...)
3. Expect: JSON array with all 6+ candidates you saved
4. Verify: name, email, source (linkedin/naukri/pdf/docx), jobDescriptionId if set

## Known Issues / Edge Cases

- **Large pages (100KB+):** rawText is capped at 4000 chars to avoid 413 body limit. If scraper hangs, page DOM may be huge — reload and retry.
- **Gesture activation timeout:** If file-drop extraction takes >5 sec, `sidePanel.open()` may fail silently (gesture token expired). Panel doesn't auto-open, but data IS saved — open the panel manually via the extension popup or click another page's dock to recover.
- **Selectors drift:** LinkedIn/Naukri selectors in `src/lib/linkedin.js` and `src/lib/naukri.js` are best-effort. If they scrape empty fields, those sites may have changed their markup — note the selectors and file an issue.
- **CORS on file drop:** If the drop dock shows "Extract failed" but backend logs show success, the browser might be blocking the fetch response (unlikely with this setup, but possible if apis service is cross-origin and lacks proper CORS).

## Sign-Off

Once all 8 tests pass, Phase 1 is field-verified. Note any failures and file issues in the repo.
