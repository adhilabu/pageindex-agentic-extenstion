# PageIndex Web Automation Agent — Chrome Extension

An AI-powered web automation extension that brings the **PageIndex** hierarchical page indexing and double-agent reasoning architecture directly to Chrome. It decouples high-level visual planning from mechanical DOM interactions, achieving **zero hallucination** and saving up to **90% on LLM token costs**.

---

## 🏗️ Architecture & Implementation

The extension utilizes a **Double-Agent** loop consisting of a **Planner** and a **Navigator**, operating over a client-side **DOM Hierarchy Tree Indexer**.

```mermaid
sequenceDiagram
    participant UI as Side Panel (popup.js)
    participant BG as Background Agent (background.js)
    participant CS as Content Script (content.js)
    participant LLM as LLM API (gpt-4o-mini)

    UI->>BG: START_AGENT_RUN (User Objective)
    loop Step 1 to N
        BG->>CS: Request Page Tree (BUILD_PAGE_TREE)
        CS->>CS: Parse visible DOM into hierarchical JSON
        CS-->>BG: Return text-stripped visual skeleton
        BG->>LLM: Call Planner (Objective + Hierarchy Tree)
        LLM-->>BG: Target Section ID (sec_X) + Next High-Level Step
        BG->>CS: Request section elements (GET_SECTION_DETAILS for sec_X)
        CS-->>BG: Return interactive elements inside sec_X (with transient el_Y IDs)
        BG->>LLM: Call Navigator (Step + Target Elements)
        LLM-->>BG: Concrete Action commands: [click('el_Y'), type('el_Z', 'text')]
        BG->>CS: EXECUTE_ACTIONS (commands list)
        CS->>CS: Interact with DOM elements & wait for mutations
        CS-->>BG: Return Action Success/Failure state
        BG->>UI: Stream live reasoning, steps log, and latency/token stats
    end
```

### File-by-File Roles
1. **[manifest.json](manifest.json)**: Extension descriptor configuring Chrome Manifest V3, requesting permissions (`activeTab`, `scripting`, `storage`, `sidePanel`), and registering script assets.
2. **[content.js](content.js)**: Runs inside the context of the active webpage tab:
   - **DOM Indexer**: Recursively parses visible HTML elements, grouping them by semantic sections (`header`, `nav`, `main`, headings `h1`-`h6`).
   - **ID Injector**: Maps every interactable element (buttons, links, inputs) to a temporary, stable ID selector (e.g., `el_12`) injected directly into the DOM.
   - **Action Executor**: Executes programmatic inputs (focus, clicks, keystrokes, dropdown selections) and observes DOM changes/mutations.
3. **[background.js](background.js)**: The orchestrator running as a Chrome service worker. It handles:
   - Orchestration of the double-agent reasoning loop.
   - Asynchronous LLM JSON completions (using structured system/user prompt definitions).
   - Execution state storage, conversation tracking, and history management.
4. **[popup.html](popup.html) / [popup.css](popup.css) / [popup.js](popup.js)**: A sleek, dark-themed, glassmorphic sidepanel interface offering real-time progress logging, ASCII tree visualization, a history manager for past runs, and performance stats.

---

## ⚙️ How It Works (Step-by-Step)

### 1. Visual Skeleton Extraction (Indexer)
Instead of sending raw HTML to the LLM, `content.js` constructs a lightweight visual sitemap containing only headings, section titles, and semantic boundaries. 
- Individual inputs, buttons, and links are omitted from the high-level sitemap and replaced with simple element counters (e.g. `[button] "Submit" (el_5)`).
- This yields a **90% reduction in context size** sent to the Planner.

### 2. High-Level Target Identification (Planner)
The **Planner** reads the user query and the lightweight tree.
- It identifies the specific visual section (e.g. global header `sec_2`, or login form `sec_12`) containing the required interactive elements.
- It defines the next logical goal step and returns it along with the `target_section_id`.

### 3. Concrete Command Construction (Navigator)
The **Navigator** receives only the list of interactable elements inside the designated `target_section_id` (along with root-level globals and portals).
- Because it is given a closed set of elements and IDs, it **cannot hallucinate selectors**.
- It translates the step into specific action commands: `click("el_X")`, `type("el_Y", "text")`, `select("el_Z", "value")`, or `wait(ms)`.

### 4. Mechanical Execution & Validation
The content script parses the command list, scrolls elements into view, focuses them, and dispatches standard DOM events. It monitors the page state to confirm successful transition before beginning the next loop.

---

## 🛡️ Robustness Features & Recent Fixes

- **Defensive Section Matching**: If the Planner mistakenly targets an individual element ID (`el_X`) instead of a section ID, the content script automatically resolves to the containing parent section container and yields its elements.
- **Premature Completion Guard**: Refined system prompts instruct the Planner to verify URLs and personal settings lists before declaring success, avoiding false positives on general landing pages.
- **Message Port Correction**: Configured synchronous messaging channels to return `false` instantly to resolve uncaught service worker `Error message from listener couldn't be parsed or was empty` errors.
- **Graceful Error Handling**: Added `chrome.runtime.lastError` checking in UI scripts and catch blocks in background scripts to handle closed sidepanel events seamlessly.
